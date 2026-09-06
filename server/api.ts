import { cleanHtml, detectAttachment } from "./content.js";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import connectPgSimple from "connect-pg-simple";
import express from "express";
import session from "express-session";
import helmet from "helmet";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import nodemailer from "nodemailer";
import { z } from "zod";
import { campaignSchema, senderSchema } from "../shared/contracts.js";
import { authRouter } from "./auth.js";
import { config } from "./config.js";
import { encrypt } from "./crypto.js";
import { db, transaction } from "./db.js";
import { parseLeads } from "./domain.js";
import { admin, auth, csrf, errorHandler, HttpError, limit } from "./http.js";
import { log } from "./logger.js";
import { indexEmail } from "./outbox.js";
import { queue, redis } from "./queue.js";
import { search, searchIndex } from "./search.js";
export const app = express();
app.disable("x-powered-by");
if (config.TRUST_PROXY_HOPS) app.set("trust proxy", config.TRUST_PROXY_HOPS);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "img-src": ["'self'", "data:", "https://*.googleusercontent.com"],
        "script-src": ["'self'"],
        "style-src": ["'self'", "'unsafe-inline'"],
      },
    },
  }),
);
app.use((req, res, next) => {
  res.locals.requestId = randomUUID();
  res.setHeader("X-Request-Id", res.locals.requestId);
  const start = Date.now();
  res.on("finish", () =>
    log.info(
      {
        requestId: res.locals.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
      },
      "HTTP request",
    ),
  );
  next();
});
const PgStore = connectPgSimple(session);
app.use(
  session({
    name: "reachinbox.sid",
    secret: config.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    store: new PgStore({ pool: db, tableName: "sessions" }),
    cookie: {
      httpOnly: true,
      secure: config.APP_ORIGIN.startsWith("https:"),
      sameSite: "lax",
      maxAge: 7 * 86400000,
    },
  }),
);
app.use(express.json({ limit: "8mb" }));
app.get("/health/live", (_req, res) => res.json({ status: "ok" }));
app.get("/health/ready", async (_req, res) => {
  try {
    await db.query("SELECT 1");
    await redis.ping();
    res.json({ status: "ready" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});
app.get("/api/session", async (req, res) => {
  if (!req.session.csrf) req.session.csrf = randomBytes(32).toString("hex");
  const row = req.session.userId
    ? (
        await db.query(
          "SELECT id,email,name,avatar_url FROM users WHERE id=$1",
          [req.session.userId],
        )
      ).rows[0]
    : null;
  res.setHeader("Cache-Control", "no-store");
  res.json({
    user: row
      ? {
          ...row,
          admin: config.ADMIN_EMAILS.toLowerCase()
            .split(",")
            .map((s) => s.trim())
            .includes(row.email.toLowerCase()),
        }
      : null,
    csrfToken: req.session.csrf,
    config: {
      googleConfigured: !!config.GOOGLE_CLIENT_ID,
      slackConfigured: !!config.SLACK_CLIENT_ID,
      minDelayMs: config.MIN_DELAY_MS,
      maxHourlyLimit: config.MAX_EMAILS_PER_HOUR,
      maxRecipients: config.MAX_RECIPIENTS,
    },
  });
});
app.use("/auth", authRouter);
app.post("/auth/logout", auth, csrf, async (req, res) => {
  await new Promise<void>((resolve, reject) =>
    req.session.destroy((e) => (e ? reject(e) : resolve())),
  );
  res.clearCookie("reachinbox.sid");
  res.status(204).end();
});
const api = express.Router();
api.use(auth, csrf, limit("api", 180));
api.get("/senders", async (req, res) =>
  res.json({
    items: (
      await db.query(
        "SELECT id,name,email,hourly_limit,min_delay_ms,paused FROM senders WHERE user_id=$1 ORDER BY created_at",
        [req.session.userId],
      )
    ).rows,
  }),
);
api.post("/senders", limit("sender-create", 5), async (req, res) => {
  const input = senderSchema.parse(req.body);
  if (
    input.hourlyLimit > config.MAX_EMAILS_PER_HOUR ||
    input.minDelayMs < config.MIN_DELAY_MS
  )
    throw new HttpError(
      422,
      "INVALID_LIMIT",
      "Sender limits exceed configured bounds.",
    );
  const t = nodemailer.createTransport({
    host: "smtp.ethereal.email",
    port: 587,
    secure: false,
    requireTLS: true,
    auth: { user: input.email, pass: input.password },
    connectionTimeout: 10000,
    socketTimeout: 15000,
  });
  try {
    await t.verify();
  } catch {
    throw new HttpError(
      422,
      "SMTP_VERIFICATION_FAILED",
      "Could not verify these Ethereal credentials.",
    );
  } finally {
    t.close();
  }
  try {
    const r = await db.query(
      "INSERT INTO senders(id,user_id,name,email,credentials,hourly_limit,min_delay_ms) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,name,email,hourly_limit,min_delay_ms,paused",
      [
        randomUUID(),
        req.session.userId,
        input.name,
        input.email,
        encrypt({ user: input.email, pass: input.password }),
        input.hourlyLimit,
        input.minDelayMs,
      ],
    );
    res.status(201).json(r.rows[0]);
  } catch (e) {
    if ((e as { code?: string }).code === "23505")
      throw new HttpError(
        409,
        "SENDER_EXISTS",
        "This sender is already connected.",
      );
    throw e;
  }
});
api.post("/imports", limit("import", 10), async (req, res) => {
  const input = z
    .object({ filename: z.string().max(200), content: z.string().max(2000000) })
    .parse(req.body);
  let parsed;
  try {
    parsed = parseLeads(input.content, input.filename, config.MAX_RECIPIENTS);
  } catch (e) {
    throw new HttpError(422, "INVALID_FILE", (e as Error).message);
  }
  if (!parsed.recipients.length)
    throw new HttpError(
      422,
      "NO_RECIPIENTS",
      "No valid email addresses were found.",
    );
  const id = randomUUID();
  await db.query(
    "INSERT INTO imports(id,user_id,recipients,invalid_count,duplicate_count) VALUES($1,$2,$3,$4,$5)",
    [
      id,
      req.session.userId,
      JSON.stringify(parsed.recipients),
      parsed.invalidCount,
      parsed.duplicateCount,
    ],
  );
  res.status(201).json({
    id,
    validCount: parsed.recipients.length,
    recipientsPreview: parsed.recipients.slice(0, 3),
    invalidCount: parsed.invalidCount,
    duplicateCount: parsed.duplicateCount,
    invalidSamples: parsed.invalidSamples,
  });
});
api.post("/campaigns", limit("campaign-create", 15), async (req, res) => {
  const input = campaignSchema.parse(req.body);
  const key = z.uuid().parse(req.headers["idempotency-key"]);
  const canonicalInput = { ...input } as Record<string, unknown>;
  if (!input.attachmentIds.length) delete canonicalInput.attachmentIds;
  if (!input.bodyHtml) delete canonicalInput.bodyHtml;
  const hash = createHash("sha256")
    .update(JSON.stringify(canonicalInput))
    .digest("hex");
  const outcome = await transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      `${req.session.userId}-${key}`,
    ]);
    const existing = (
      await c.query(
        "SELECT id,request_hash FROM campaigns WHERE user_id=$1 AND idempotency_key=$2",
        [req.session.userId, key],
      )
    ).rows[0];
    if (existing) {
      if (existing.request_hash !== hash)
        throw new HttpError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "This request key was used with different content.",
        );
      return { id: existing.id, replayed: true };
    }
    const s = (
      await c.query("SELECT * FROM senders WHERE id=$1 AND user_id=$2", [
        input.senderId,
        req.session.userId,
      ])
    ).rows[0];
    if (!s) throw new HttpError(404, "SENDER_NOT_FOUND", "Sender not found.");
    if (s.paused)
      throw new HttpError(
        409,
        "SENDER_PAUSED",
        "This sender requires review before scheduling.",
      );
    if (
      input.hourlyLimit > config.MAX_EMAILS_PER_HOUR ||
      input.delayMs < config.MIN_DELAY_MS
    )
      throw new HttpError(
        422,
        "INVALID_LIMIT",
        "Limits exceed server configuration.",
      );
    if (new Date(input.startAt).getTime() < Date.now())
      throw new HttpError(422, "START_IN_PAST", "Choose a future start time.");
    const imported = (
      await c.query(
        "SELECT * FROM imports WHERE id=$1 AND user_id=$2 AND created_at>now()-interval '24 hours'",
        [input.importId, req.session.userId],
      )
    ).rows[0];
    if (!imported)
      throw new HttpError(404, "IMPORT_EXPIRED", "Upload your leads again.");
    if (imported.invalid_count && !input.acceptValidOnly)
      throw new HttpError(
        422,
        "CONFIRM_VALID_ONLY",
        "Confirm scheduling only the valid addresses.",
      );
    const id = randomUUID();
    await c.query(
      "INSERT INTO campaigns(id,user_id,sender_id,subject,body,start_at,delay_ms,hourly_limit,idempotency_key,request_hash,body_html) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [
        id,
        req.session.userId,
        input.senderId,
        input.subject,
        input.body,
        input.startAt,
        input.delayMs,
        input.hourlyLimit,
        key,
        hash,
        input.bodyHtml ? cleanHtml(input.bodyHtml) : null,
      ],
    );
    if (input.attachmentIds.length) {
      const attached = await c.query(
        "SELECT id FROM attachments WHERE id=ANY($1::uuid[]) AND user_id=$2",
        [input.attachmentIds, req.session.userId],
      );
      if (attached.rowCount !== new Set(input.attachmentIds).size)
        throw new HttpError(
          404,
          "ATTACHMENT_NOT_FOUND",
          "An attachment could not be found.",
        );
      for (const aid of new Set(input.attachmentIds))
        await c.query(
          "INSERT INTO campaign_attachments(campaign_id,attachment_id,user_id) VALUES($1,$2,$3)",
          [id, aid, req.session.userId],
        );
    }
    const records = (imported.recipients as string[]).map((recipient, i) => ({
      id: randomUUID(),
      recipient,
      sequence: i,
      at: new Date(
        new Date(input.startAt).getTime() + i * input.delayMs,
      ).toISOString(),
    }));
    for (let offset = 0; offset < records.length; offset += 250) {
      const batch = records.slice(offset, offset + 250);
      await c.query(
        `INSERT INTO emails(id,user_id,campaign_id,sender_id,recipient,sequence,requested_at,next_attempt_at) SELECT x.id,$1,$2,$3,x.recipient,x.sequence,x.at,x.at FROM jsonb_to_recordset($4::jsonb) AS x(id uuid,recipient text,sequence integer,at timestamptz)`,
        [req.session.userId, id, input.senderId, JSON.stringify(batch)],
      );
      const events = batch.flatMap((e) => [
        {
          id: randomUUID(),
          kind: "enqueue",
          aggregate_id: e.id,
          dedupe_key: `enqueue-${e.id}`,
        },
        {
          id: randomUUID(),
          kind: "index",
          aggregate_id: e.id,
          dedupe_key: `index-${e.id}-1`,
        },
      ]);
      await c.query(
        `INSERT INTO outbox(id,kind,aggregate_id,dedupe_key) SELECT id,kind,aggregate_id,dedupe_key FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,kind text,aggregate_id uuid,dedupe_key text)`,
        [JSON.stringify(events)],
      );
    }
    return { id, emailCount: records.length, replayed: false };
  });
  res.status(202).json({ ...outcome, status: "accepted" });
});
api.get("/emails", limit("email-search", 90), async (req, res) => {
  const q = z
    .object({
      view: z.enum(["scheduled", "sent", "review"]).default("scheduled"),
      status: z
        .enum([
          "",
          "scheduled",
          "deferred",
          "sending",
          "retrying",
          "sent",
          "failed",
          "unknown",
        ])
        .default(""),
      q: z.string().max(200).default(""),
      page: z.coerce.number().int().min(1).max(400).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(25),
    })
    .parse(req.query);
  let states =
    q.view === "scheduled"
      ? ["scheduled", "deferred", "sending", "retrying"]
      : q.view === "sent"
        ? ["sent", "failed"]
        : ["unknown"];
  if (q.status) states = states.filter((s) => s === q.status);
  let ids: string[] | null = null;
  let searchTotal: number | undefined;
  if (q.q) {
    try {
      const found = await search.search({
        index: searchIndex,
        from: (q.page - 1) * q.limit,
        size: q.limit,
        track_total_hits: true,
        query: {
          bool: {
            filter: [
              { term: { user_id: req.session.userId! } },
              { terms: { status: states } },
            ],
            must: [
              {
                multi_match: {
                  query: q.q,
                  fields: ["subject^3", "recipient.search^2", "body"],
                  operator: "and",
                },
              },
            ],
          },
        },
        sort: [{ updated_at: "desc" }],
      });
      ids = found.hits.hits.map((h) => h._id!);
      searchTotal =
        typeof found.hits.total === "number"
          ? found.hits.total
          : found.hits.total?.value || 0;
    } catch {
      throw new HttpError(
        503,
        "SEARCH_UNAVAILABLE",
        "Search is temporarily unavailable. Clear the search to view emails.",
      );
    }
  }
  const filter = ids
    ? "e.user_id=$1 AND e.status=ANY($2) AND e.id=ANY($3::uuid[])"
    : "e.user_id=$1 AND e.status=ANY($2)";
  const params: unknown[] = [req.session.userId, states];
  if (ids) params.push(ids);
  const total =
    searchTotal ??
    Number(
      (await db.query(`SELECT count(*) FROM emails e WHERE ${filter}`, params))
        .rows[0].count,
    );
  const r = await db.query(
    `SELECT e.id,e.recipient,e.status,e.requested_at,e.next_attempt_at,e.sent_at,e.finished_at,e.defer_reason,e.last_error,c.subject,left(c.body,160) body_preview,e.starred,s.email sender_email FROM emails e JOIN campaigns c ON c.id=e.campaign_id JOIN senders s ON s.id=e.sender_id WHERE ${filter} ORDER BY ${q.view === "scheduled" ? "e.next_attempt_at ASC" : "e.updated_at DESC"},e.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, q.limit, ids ? 0 : (q.page - 1) * q.limit],
  );
  res.json({ items: r.rows, total, page: q.page, limit: q.limit });
});
api.patch("/emails/:id/star", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const { starred } = z.object({ starred: z.boolean() }).parse(req.body);
  const result = await db.query(
    "UPDATE emails SET starred=$3 WHERE id=$1 AND user_id=$2 RETURNING starred",
    [id, req.session.userId, starred],
  );
  if (!result.rowCount)
    throw new HttpError(404, "NOT_FOUND", "Email not found.");
  res.json(result.rows[0]);
});
api.post("/attachments", limit("attachment-upload", 10), async (req, res) => {
  const raw = z
    .object({
      filename: z
        .string()
        .min(1)
        .max(200)
        .refine((s) => !/[\r\n/\\]/.test(s)),
      // Strip any whitespace/newlines browsers may inject, then validate
      base64: z
        .string()
        .max(7340032) // 5 MB binary * 4/3 * ~1.05 safety margin
        .transform((s) => s.replace(/\s/g, ""))
        .refine((s) => /^[A-Za-z0-9+/]*={0,2}$/.test(s), "Invalid base64"),
    })
    .parse(req.body);
  const data = Buffer.from(raw.base64, "base64");
  if (!data.length || data.length > 5242880)
    throw new HttpError(
      413,
      "ATTACHMENT_TOO_LARGE",
      "Attachments must be at most 5 MB.",
    );
  const type = detectAttachment(data);
  if (!type)
    throw new HttpError(
      422,
      "UNSUPPORTED_ATTACHMENT",
      "Unsupported file type. Supported: PNG, JPEG, GIF, WebP, PDF, Word, Excel, PowerPoint, plain text.",
    );
  const id = randomUUID();
  await db.query(
    "INSERT INTO attachments(id,user_id,filename,content_type,size,data) VALUES($1,$2,$3,$4,$5,$6)",
    [id, req.session.userId, raw.filename, type, data.length, data],
  );
  res.status(201).json({
    id,
    filename: raw.filename,
    content_type: type,
    size: data.length,
  });
});
api.get("/attachments/:id", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const a = (
    await db.query("SELECT * FROM attachments WHERE id=$1 AND user_id=$2", [
      id,
      req.session.userId,
    ])
  ).rows[0];
  if (!a) throw new HttpError(404, "NOT_FOUND", "Attachment not found.");
  res.setHeader("Content-Type", a.content_type);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader(
    "Content-Disposition",
    `${a.content_type.startsWith("image/") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
  );
  res.send(a.data);
});
api.get("/stats", async (req, res) => {
  const r = await db.query(
    "SELECT status,count(*)::int count FROM emails WHERE user_id=$1 GROUP BY status",
    [req.session.userId],
  );
  res.json(Object.fromEntries(r.rows.map((r) => [r.status, r.count])));
});
api.get("/emails/:id", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const e = (
    await db.query(
      "SELECT e.*,c.subject,c.body,c.body_html,s.name sender_name,s.email sender_email FROM emails e JOIN campaigns c ON c.id=e.campaign_id JOIN senders s ON s.id=e.sender_id WHERE e.id=$1 AND e.user_id=$2",
      [id, req.session.userId],
    )
  ).rows[0];
  if (!e) throw new HttpError(404, "NOT_FOUND", "Email not found.");
  res.json({
    ...e,
    body_html: e.body_html ? cleanHtml(e.body_html) : null,
    attachments: (
      await db.query(
        "SELECT a.id,a.filename,a.content_type,a.size FROM attachments a JOIN campaign_attachments ca ON ca.attachment_id=a.id WHERE ca.campaign_id=$1 AND a.user_id=$2",
        [e.campaign_id, req.session.userId],
      )
    ).rows,
    attempts: (
      await db.query(
        "SELECT number,status,started_at,finished_at,message_id,preview_url,error_code FROM attempts WHERE email_id=$1 ORDER BY number",
        [id],
      )
    ).rows,
  });
});
api.post("/emails/:id/resolve", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const input = z
    .object({ outcome: z.enum(["sent", "failed"]) })
    .parse(req.body);
  await transaction(async (c) => {
    const initial = (
      await c.query("SELECT sender_id FROM emails WHERE id=$1 AND user_id=$2", [
        id,
        req.session.userId,
      ])
    ).rows[0];
    if (!initial) throw new HttpError(404, "NOT_FOUND", "Email not found.");
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      initial.sender_id,
    ]);
    const e = (
      await c.query("SELECT * FROM emails WHERE id=$1 FOR UPDATE", [id])
    ).rows[0];
    if (e.status !== "unknown")
      throw new HttpError(
        409,
        "NOT_UNKNOWN",
        "Only uncertain outcomes can be resolved.",
      );
    await c.query(
      "UPDATE emails SET status=$2,last_error='MANUALLY_RESOLVED',sent_at=CASE WHEN $2='sent' THEN now() ELSE NULL END,finished_at=now(),updated_at=now(),version=version+1 WHERE id=$1",
      [id, input.outcome],
    );
    await c.query(
      "UPDATE senders SET paused=EXISTS(SELECT 1 FROM emails WHERE sender_id=$1 AND status='unknown'),next_allowed_at=GREATEST(next_allowed_at,now()+($2::double precision*interval '1 millisecond')) WHERE id=$1",
      [initial.sender_id, config.MIN_DELAY_MS],
    );
    await indexEmail(c, id);
  });
  res.json({ status: input.outcome });
});
api.get("/slack", async (req, res) => {
  const row = (
    await db.query(
      "SELECT connected,team_name,channel_name FROM slack_connections WHERE user_id=$1",
      [req.session.userId],
    )
  ).rows[0];
  res.json(row || { connected: false });
});
api.delete("/slack", async (req, res) => {
  await db.query(
    "UPDATE slack_connections SET connected=false,secret='',generation=$2,updated_at=now() WHERE user_id=$1",
    [req.session.userId, randomUUID()],
  );
  res.status(204).end();
});
app.use("/api", api);
const board = new ExpressAdapter();
board.setBasePath("/admin/queues");
createBullBoard({
  queues: [new BullMQAdapter(queue, { readOnlyMode: true })],
  serverAdapter: board,
});
app.use("/admin/queues", admin, board.getRouter());
app.use("/api", (_req, _res, next) =>
  next(new HttpError(404, "NOT_FOUND", "Endpoint not found.")),
);
app.use(express.static(path.resolve("dist/web")));
app.get("/", (_req, res) => res.sendFile(path.resolve("dist/web/index.html")));
app.use(errorHandler);
const server = app.listen(config.PORT, () =>
  log.info({ port: config.PORT }, "API ready"),
);
async function shutdown() {
  server.close(async () => {
    await queue.close();
    await redis.quit();
    await db.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 15000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
