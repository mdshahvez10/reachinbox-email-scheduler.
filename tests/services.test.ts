import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Worker } from "bullmq";
// Controlled SMTP for integration tests only. Application runtime always uses Ethereal.
const smtp = vi.hoisted(() => ({
  calls: [] as { to: string; at: number }[],
  ambiguous: false,
}));
vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({
      sendMail: async (m: { to: string }) => {
        smtp.calls.push({ to: m.to, at: Date.now() });
        if (smtp.ambiguous) throw { code: "ETIMEDOUT", command: "DATA" };
        return { accepted: [m.to], messageId: "test-id" };
      },
      close: () => {},
    }),
    getTestMessageUrl: () => false,
  },
}));
const enabled = process.env.RUN_SERVICE_TESTS === "1";
describe.skipIf(!enabled)("PostgreSQL and Redis worker integration", () => {
  let db: (typeof import("../server/db"))["db"];
  let redis: (typeof import("../server/queue"))["redis"];
  let queue: (typeof import("../server/queue"))["queue"];
  let processor: (typeof import("../server/email-processor"))["processEmail"];
  let encrypt: (typeof import("../server/crypto"))["encrypt"];
  let workers: Worker[] = [];
  const user = randomUUID();
  async function start() {
    workers = [
      new Worker("email-deliveries", processor, {
        connection: redis,
        concurrency: 3,
      }),
      new Worker("email-deliveries", processor, {
        connection: redis,
        concurrency: 3,
      }),
    ];
    await Promise.all(workers.map((w) => w.waitUntilReady()));
  }
  async function stop() {
    await Promise.all(workers.map((w) => w.close()));
    workers = [];
  }
  async function waitFor(check: () => Promise<boolean>, timeout = 15000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("Timed out waiting for integration assertion");
  }
  async function seed(count: number, cap: number, due = Date.now()) {
    const sender = randomUUID(),
      campaign = randomUUID();
    await db.query(
      "INSERT INTO senders(id,user_id,name,email,credentials,hourly_limit,min_delay_ms) VALUES($1,$2,$3,$4,$5,$6,50)",
      [
        sender,
        user,
        "Test",
        `${sender}@ethereal.email`,
        encrypt({ user: "test", pass: "test" }),
        cap,
      ],
    );
    await db.query(
      "INSERT INTO campaigns(id,user_id,sender_id,subject,body,start_at,delay_ms,hourly_limit,idempotency_key,request_hash) VALUES($1,$2,$3,'Test','Body',$4,50,$5,$6,'hash')",
      [campaign, user, sender, new Date(due), cap, randomUUID()],
    );
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const id = randomUUID();
      ids.push(id);
      await db.query(
        "INSERT INTO emails(id,user_id,campaign_id,sender_id,recipient,sequence,requested_at,next_attempt_at) VALUES($1,$2,$3,$4,$5,$6,$7,$7)",
        [id, user, campaign, sender, `${id}@example.com`, i, new Date(due)],
      );
      await queue.add(
        "send-email",
        { emailId: id },
        { jobId: `email-${id}`, delay: Math.max(0, due - Date.now()) },
      );
    }
    return { sender, campaign, ids };
  }
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("reachinbox_test"))
      throw new Error(
        "Integration tests require an isolated reachinbox_test database.",
      );
    ({ db } = await import("../server/db"));
    ({ redis, queue } = await import("../server/queue"));
    ({ processEmail: processor } = await import("../server/email-processor"));
    ({ encrypt } = await import("../server/crypto"));
    await queue.obliterate({ force: true });
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await db.query(await readFile("server/migrations/001_initial.sql", "utf8"));
    await db.query(
      await readFile("server/migrations/002_design_features.sql", "utf8"),
    );
    await db.query(
      "INSERT INTO users(id,google_sub,email,name) VALUES($1,'test-sub','test@example.com','Test')",
      [user],
    );
    await start();
  }, 30000);
  afterAll(async () => {
    await stop();
    if (queue) await queue.close();
    if (redis) await redis.quit();
    if (db) await db.end();
  });
  it("two worker instances share a sender quota and cooldown", async () => {
    const { campaign, sender } = await seed(8, 3);
    await waitFor(
      async () =>
        Number(
          (
            await db.query(
              "SELECT count(*) FROM emails WHERE campaign_id=$1 AND status='deferred'",
              [campaign],
            )
          ).rows[0].count,
        ) === 5,
    );
    const sent = await db.query(
      "SELECT count(*)::int n FROM emails WHERE campaign_id=$1 AND status='sent'",
      [campaign],
    );
    expect(sent.rows[0].n).toBe(3);
    expect(smtp.calls).toHaveLength(3);
    for (let i = 1; i < 3; i++)
      expect(smtp.calls[i].at - smtp.calls[i - 1].at).toBeGreaterThanOrEqual(
        45,
      );
    expect(
      (
        await db.query(
          "SELECT count(*)::int n FROM outbox WHERE kind='slack' AND aggregate_id=$1",
          [sender],
        )
      ).rows[0].n,
    ).toBe(1);
    expect(
      (
        await db.query(
          "SELECT used FROM hourly_usage WHERE scope='sender' AND scope_id=$1",
          [sender],
        )
      ).rows[0].used,
    ).toBe(3);
  }, 20000);
  it("retains a delayed job across worker shutdown and does not resend a sent row", async () => {
    await stop();
    const due = Date.now() + 1200;
    const { ids } = await seed(1, 10, due);
    const before = smtp.calls.length;
    await new Promise((r) => setTimeout(r, 100));
    expect(smtp.calls.length).toBe(before);
    await start();
    await waitFor(
      async () =>
        (await db.query("SELECT status FROM emails WHERE id=$1", [ids[0]]))
          .rows[0].status === "sent",
    );
    expect(smtp.calls.at(-1)!.at).toBeGreaterThanOrEqual(due);
    expect(smtp.calls.length).toBe(before + 1);
    await queue.add(
      "replay",
      { emailId: ids[0] },
      { jobId: `replay-${ids[0]}` },
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(smtp.calls.length).toBe(before + 1);
  }, 20000);
  it("quarantines an ambiguous SMTP result without retry", async () => {
    smtp.ambiguous = true;
    const { ids, sender } = await seed(1, 10);
    await waitFor(
      async () =>
        (await db.query("SELECT status FROM emails WHERE id=$1", [ids[0]]))
          .rows[0].status === "unknown",
    );
    expect(
      (await db.query("SELECT paused FROM senders WHERE id=$1", [sender]))
        .rows[0].paused,
    ).toBe(true);
    const before = smtp.calls.length;
    await queue.add(
      "replay",
      { emailId: ids[0] },
      { jobId: `replay-${ids[0]}` },
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(smtp.calls.length).toBe(before);
    smtp.ambiguous = false;
  }, 20000);
});
