import { DelayedError, Job, UnrecoverableError } from "bullmq";
import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import { config } from "./config.js";
import { decrypt } from "./crypto.js";
import { db } from "./db.js";
import { classifySmtpError, hourWindow, retryDelay } from "./domain.js";
import { log } from "./logger.js";
import { event, indexEmail } from "./outbox.js";

async function delay(job: Job, at: number, token?: string): Promise<never> {
  await job.moveToDelayed(Math.max(Date.now() + 100, at), token);
  throw new DelayedError();
}

export async function processEmail(
  job: Job<{ emailId: string }>,
  token?: string,
) {
  const c = await db.connect();
  let senderId: string | undefined;
  let locked = false;
  let inTransaction = false;
  try {
    const initial = (
      await c.query(
        "SELECT sender_id,status,next_attempt_at FROM emails WHERE id=$1",
        [job.data.emailId],
      )
    ).rows[0];
    if (!initial || ["sent", "failed", "unknown"].includes(initial.status))
      return { skipped: true };
    senderId = initial.sender_id;
    // Session advisory lock survives commits and serializes SMTP per sender across worker instances.
    locked = (
      await c.query(
        "SELECT pg_try_advisory_lock(hashtextextended($1,0)) acquired",
        [senderId],
      )
    ).rows[0].acquired;
    if (!locked)
      return await delay(job, Date.now() + config.MIN_DELAY_MS, token);
    await c.query("BEGIN");
    inTransaction = true;
    const e = (
      await c.query(
        "SELECT e.*,c.subject,c.body,c.body_html,c.delay_ms,c.hourly_limit campaign_limit FROM emails e JOIN campaigns c ON c.id=e.campaign_id WHERE e.id=$1 FOR UPDATE OF e",
        [job.data.emailId],
      )
    ).rows[0];
    if (!e || ["sent", "failed", "unknown"].includes(e.status)) {
      await c.query("COMMIT");
      inTransaction = false;
      return { skipped: true };
    }
    // An unfinalized prior SMTP attempt is ambiguous, never reset it on redelivery.
    if (e.status === "sending") {
      await c.query(
        "UPDATE emails SET status='unknown',last_error='WORKER_INTERRUPTED',finished_at=now(),updated_at=now(),version=version+1 WHERE id=$1",
        [e.id],
      );
      await c.query(
        "UPDATE attempts SET status='unknown',error_code='WORKER_INTERRUPTED',finished_at=now() WHERE id=$1",
        [e.attempt_id],
      );
      await c.query("UPDATE senders SET paused=true WHERE id=$1", [senderId]);
      await indexEmail(c, e.id);
      await c.query("COMMIT");
      inTransaction = false;
      return { unknown: true };
    }
    const s = (
      await c.query(
        "SELECT *,clock_timestamp() db_now FROM senders WHERE id=$1 FOR UPDATE",
        [senderId],
      )
    ).rows[0];
    const now = new Date(s.db_now).getTime();
    const window = hourWindow(now);
    let retryAt = Math.max(
      new Date(e.next_attempt_at).getTime(),
      new Date(s.next_allowed_at).getTime(),
    );
    let reason = "SENDER_COOLDOWN";
    if (s.paused) {
      retryAt = now + 60000;
      reason = "SENDER_REVIEW_REQUIRED";
    }
    if (!s.paused && retryAt <= now) {
      for (const [scope, id] of [
        ["sender", senderId],
        ["campaign", e.campaign_id],
      ])
        await c.query(
          "INSERT INTO hourly_usage(scope,scope_id,window_start,used) VALUES($1,$2,$3,0) ON CONFLICT DO NOTHING",
          [scope, id, new Date(window.start)],
        );
      const usage = (
        await c.query(
          "SELECT scope,used FROM hourly_usage WHERE window_start=$1 AND ((scope=$2 AND scope_id=$3) OR (scope=$4 AND scope_id=$5)) ORDER BY scope FOR UPDATE",
          [
            new Date(window.start),
            "sender",
            senderId,
            "campaign",
            e.campaign_id,
          ],
        )
      ).rows;
      const senderUsed = usage.find((r) => r.scope === "sender")!.used;
      const campaignUsed = usage.find((r) => r.scope === "campaign")!.used;
      const cap = Math.min(s.hourly_limit, config.MAX_EMAILS_PER_HOUR);
      if (senderUsed >= cap || campaignUsed >= e.campaign_limit) {
        retryAt = window.end;
        reason =
          senderUsed >= cap ? "SENDER_HOURLY_LIMIT" : "CAMPAIGN_HOURLY_LIMIT";
      } else {
        await c.query(
          "UPDATE hourly_usage SET used=used+1 WHERE window_start=$1 AND ((scope=$2 AND scope_id=$3) OR (scope=$4 AND scope_id=$5))",
          [
            new Date(window.start),
            "sender",
            senderId,
            "campaign",
            e.campaign_id,
          ],
        );
        if (senderUsed + 1 === cap)
          await event(
            c,
            "slack",
            senderId!,
            `quota-${senderId}-${window.start}`,
            {
              userId: e.user_id,
              senderId,
              senderEmail: s.email,
              limit: cap,
              windowEnd: new Date(window.end).toISOString(),
            },
          );
        const attemptId = randomUUID();
        await c.query(
          "INSERT INTO attempts(id,email_id,number,status) VALUES($1,$2,$3,'sending')",
          [attemptId, e.id, e.attempt_count + 1],
        );
        await c.query(
          "UPDATE emails SET status='sending',attempt_id=$2,attempt_count=attempt_count+1,defer_reason=NULL,updated_at=now(),version=version+1 WHERE id=$1",
          [e.id, attemptId],
        );
        await indexEmail(c, e.id);
        await c.query("COMMIT");
        inTransaction = false;
        const smtp = nodemailer.createTransport({
          host: "smtp.ethereal.email",
          port: 587,
          secure: false,
          requireTLS: true,
          auth: decrypt<{ user: string; pass: string }>(s.credentials),
          connectionTimeout: config.SMTP_TIMEOUT_MS,
          greetingTimeout: config.SMTP_TIMEOUT_MS,
          socketTimeout: config.SMTP_TIMEOUT_MS,
        });
        let outcome: "sent" | "retrying" | "failed" | "unknown" = "sent";
        let code: string | null = null;
        let messageId: string | null = null;
        let preview: string | null = null;
        // If the DB connection dies during SMTP, close transport and let recovery quarantine the attempt.
        let lostConnection = false;
        const onConnectionError = () => {
          lostConnection = true;
          smtp.close();
        };
        c.on("error", onConnectionError);
        try {
          const attachments = (
            await c.query(
              "SELECT a.filename,a.content_type,a.data FROM attachments a JOIN campaign_attachments ca ON ca.attachment_id=a.id WHERE ca.campaign_id=$1 AND a.user_id=$2",
              [e.campaign_id, e.user_id],
            )
          ).rows;
          const info = await smtp.sendMail({
            from: { name: s.name, address: s.email },
            to: e.recipient,
            subject: e.subject,
            text: e.body,
            html: e.body_html || undefined,
            attachments: attachments.map((a) => ({
              filename: a.filename,
              contentType: a.content_type,
              content: a.data,
            })),
            messageId: `<${e.id}@scheduler.reachinbox.local>`,
          });
          if (!info.accepted?.length) throw { code: "EENVELOPE" };
          messageId = info.messageId;
          preview = nodemailer.getTestMessageUrl(info) || null;
        } catch (error) {
          const err = error as {
            code?: string;
            command?: string;
            responseCode?: number;
          };
          const category = classifySmtpError(err);
          outcome =
            category === "retry"
              ? e.attempt_count + 1 >= config.MAX_SEND_ATTEMPTS
                ? "failed"
                : "retrying"
              : category;
          code = err.code || `SMTP_${err.responseCode || "UNKNOWN"}`;
        } finally {
          smtp.close();
          c.off("error", onConnectionError);
        }
        if (lostConnection) throw new Error("DB_CONNECTION_LOST_DURING_SMTP");
        await c.query("BEGIN");
        inTransaction = true;
        const at = new Date(Date.now() + retryDelay(e.attempt_count + 1));
        const result = await c.query(
          `UPDATE emails SET status=$3,sent_at=CASE WHEN $3='sent' THEN now() ELSE NULL END,finished_at=CASE WHEN $3 IN('sent','failed','unknown') THEN now() ELSE NULL END,next_attempt_at=CASE WHEN $3='retrying' THEN $4 ELSE next_attempt_at END,last_error=$5,updated_at=now(),version=version+1 WHERE id=$1 AND attempt_id=$2 AND status='sending' RETURNING id`,
          [e.id, attemptId, outcome, at, code],
        );
        if (!result.rowCount) throw new Error("ATTEMPT_OWNERSHIP_LOST");
        await c.query(
          "UPDATE attempts SET status=$2,finished_at=now(),message_id=$3,preview_url=$4,error_code=$5 WHERE id=$1",
          [attemptId, outcome, messageId, preview, code],
        );
        await c.query(
          "UPDATE senders SET next_allowed_at=clock_timestamp()+($2::double precision*interval '1 millisecond'),paused=paused OR $3 WHERE id=$1",
          [
            senderId,
            Math.max(config.MIN_DELAY_MS, s.min_delay_ms, e.delay_ms),
            outcome === "unknown",
          ],
        );
        await indexEmail(c, e.id);
        await c.query("COMMIT");
        inTransaction = false;
        log.info(
          { emailId: e.id, attemptId, senderId, status: outcome },
          "SMTP attempt completed",
        );
        if (outcome === "retrying")
          return await delay(job, at.getTime(), token);
        if (outcome === "failed")
          throw new UnrecoverableError(code || "SMTP failed");
        return { status: outcome };
      }
    }
    await c.query(
      "UPDATE emails SET status='deferred',next_attempt_at=$2,defer_reason=$3,updated_at=now(),version=version+1 WHERE id=$1",
      [e.id, new Date(retryAt), reason],
    );
    await indexEmail(c, e.id);
    await c.query("COMMIT");
    inTransaction = false;
    return await delay(job, retryAt, token);
  } catch (e) {
    if (inTransaction) await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    if (locked)
      await c
        .query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [senderId])
        .catch(() => {});
    c.release();
  }
}
