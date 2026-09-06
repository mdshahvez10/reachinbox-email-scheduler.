import { randomUUID } from "node:crypto";
import { decrypt } from "./crypto.js";
import { db, transaction } from "./db.js";
import { log } from "./logger.js";
import { indexEmail } from "./outbox.js";
import { jobId, queue, redis } from "./queue.js";
import { ensureIndex, indexDocument } from "./search.js";
let stopping = false;
type Outbox = {
  id: string;
  kind: string;
  aggregate_id: string;
  attempts: number;
  claim_token: string;
  payload: {
    userId: string;
    senderEmail: string;
    limit: number;
    windowEnd: string;
  };
};
async function enqueue(id: string) {
  const row = (
    await db.query("SELECT status,next_attempt_at FROM emails WHERE id=$1", [
      id,
    ])
  ).rows[0];
  if (!row || ["sent", "failed", "unknown"].includes(row.status)) return;
  const existing = await queue.getJob(jobId(id));
  if (existing) {
    const state = await existing.getState();
    if (state === "failed") await existing.retry();
    return;
  }
  await queue.add(
    "send-email",
    { emailId: id },
    {
      jobId: jobId(id),
      delay: Math.max(0, new Date(row.next_attempt_at).getTime() - Date.now()),
      attempts: 10,
      backoff: { type: "exponential", delay: 3000 },
    },
  );
}
async function notify(row: Outbox) {
  const p = row.payload;
  const connection = (
    await db.query(
      "SELECT * FROM slack_connections WHERE user_id=$1 AND connected=true",
      [p.userId],
    )
  ).rows[0];
  if (!connection) return "not_connected";
  if (new Date(p.windowEnd).getTime() < Date.now()) return "expired_window";
  const { url } = decrypt<{ url: string }>(connection.secret);
  const parsed = new URL(url);
  if (parsed.hostname !== "hooks.slack.com" || parsed.protocol !== "https:")
    throw new Error("INVALID_WEBHOOK");
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: `Email sending limit reached\nSender: ${p.senderEmail}\n${p.limit} sending attempts used this UTC hour. Remaining emails stay scheduled. Next hour begins ${p.windowEnd}.`,
      mrkdwn: false,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after")) || 60;
    throw Object.assign(new Error("SLACK_RATE_LIMIT"), {
      retryMs: Math.max(1000, seconds * 1000),
    });
  }
  if ([403, 404, 410].includes(response.status)) {
    await db.query(
      "UPDATE slack_connections SET connected=false WHERE user_id=$1 AND generation=$2",
      [p.userId, connection.generation],
    );
    return "not_connected";
  }
  if (!response.ok) throw new Error(`SLACK_HTTP_${response.status}`);
  return null;
}
async function runRow(row: Outbox) {
  try {
    let note: string | null = null;
    if (row.kind === "enqueue") await enqueue(row.aggregate_id);
    if (row.kind === "index") {
      await ensureIndex();
      await indexDocument(row.aggregate_id);
    }
    if (row.kind === "slack") note = await notify(row);
    await db.query(
      "UPDATE outbox SET completed_at=now(),claimed_until=NULL,last_error=$3 WHERE id=$1 AND claim_token=$2",
      [row.id, row.claim_token, note],
    );
  } catch (error) {
    const retryMs =
      (error as { retryMs?: number }).retryMs ||
      Math.min(60000, 1000 * 2 ** Math.min(row.attempts, 6));
    await db.query(
      "UPDATE outbox SET claimed_until=NULL,available_at=now()+($3::double precision*interval '1 millisecond'),last_error=$4 WHERE id=$1 AND claim_token=$2",
      [row.id, row.claim_token, retryMs, (error as Error).name],
    );
    log.warn(
      { eventId: row.id, kind: row.kind, retryMs },
      "Outbox action deferred",
    );
  }
}
async function reconcile() {
  // Recover in bounded pages. Terminal emails are never recreated.
  let after = "00000000-0000-0000-0000-000000000000";
  while (!stopping) {
    const r = await db.query(
      "SELECT id FROM emails WHERE id>$1 AND status IN('scheduled','deferred','retrying','sending') ORDER BY id LIMIT 250",
      [after],
    );
    if (!r.rowCount) break;
    for (const row of r.rows) {
      await enqueue(row.id);
      after = row.id;
    }
  }
}
async function recoverOrphanedSending() {
  // Only acquire an orphan's sender lock; never touch a live SMTP operation.
  const rows = (
    await db.query(
      "SELECT id,sender_id,attempt_id FROM emails WHERE status='sending' AND updated_at<now()-interval '2 minutes' LIMIT 100",
    )
  ).rows;
  for (const e of rows)
    await transaction(async (c) => {
      const lock = (
        await c.query(
          "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) ok",
          [e.sender_id],
        )
      ).rows[0].ok;
      if (!lock) return;
      const r = await c.query(
        "UPDATE emails SET status='unknown',last_error='INTERRUPTED_ATTEMPT',finished_at=now(),updated_at=now(),version=version+1 WHERE id=$1 AND status='sending' RETURNING id",
        [e.id],
      );
      if (!r.rowCount) return;
      await c.query(
        "UPDATE attempts SET status='unknown',error_code='INTERRUPTED_ATTEMPT',finished_at=now() WHERE id=$1",
        [e.attempt_id],
      );
      await c.query("UPDATE senders SET paused=true WHERE id=$1", [
        e.sender_id,
      ]);
      await indexEmail(c, e.id);
    });
}
async function loop() {
  let recovered = false;
  let lastRecovery = 0;
  while (!stopping) {
    try {
      if (!recovered) {
        await reconcile();
        recovered = true;
      }
      if (Date.now() - lastRecovery > 60000) {
        await recoverOrphanedSending();
        await reconcile();
        await db.query(
          "DELETE FROM imports WHERE created_at<now()-interval '24 hours'",
        );
        await db.query("DELETE FROM http_limits WHERE expires_at<now()");
        await db.query(
          "DELETE FROM attachments a WHERE created_at<now()-interval '24 hours' AND NOT EXISTS(SELECT 1 FROM campaign_attachments ca WHERE ca.attachment_id=a.id)",
        );
        lastRecovery = Date.now();
      }
      const token = randomUUID();
      const r = await db.query(
        `WITH picked AS(SELECT id FROM outbox WHERE completed_at IS NULL AND available_at<=now() AND (claimed_until IS NULL OR claimed_until<now()) ORDER BY CASE WHEN kind='slack' THEN 0 ELSE 1 END,available_at,id FOR UPDATE SKIP LOCKED LIMIT 10) UPDATE outbox SET claim_token=$1,claimed_until=now()+interval '60 seconds',attempts=attempts+1 FROM picked WHERE outbox.id=picked.id RETURNING outbox.*`,
        [token],
      );
      await Promise.all(r.rows.map(runRow));
      if (!r.rowCount) await new Promise((r) => setTimeout(r, 500));
    } catch (error) {
      recovered = false;
      log.warn(
        { errorType: (error as Error).name },
        "Relay recovering dependency connection",
      );
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  await queue.close();
  await redis.quit();
  await db.end();
}
process.on("SIGTERM", () => {
  stopping = true;
});
process.on("SIGINT", () => {
  stopping = true;
});
log.info("Outbox relay ready");
await loop();
