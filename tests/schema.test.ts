import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
const db = new PGlite();
const user = randomUUID(),
  other = randomUUID(),
  sender = randomUUID(),
  campaign = randomUUID();
beforeAll(async () => {
  await db.exec(await readFile("server/migrations/001_initial.sql", "utf8"));
  await db.exec(
    await readFile("server/migrations/002_design_features.sql", "utf8"),
  );
  await db.query(
    "INSERT INTO users(id,google_sub,email,name) VALUES($1,'sub-one','one@example.com','One'),($2,'sub-two','two@example.com','Two')",
    [user, other],
  );
  await db.query(
    "INSERT INTO senders(id,user_id,name,email,credentials,hourly_limit,min_delay_ms) VALUES($1,$2,'Sender','sender@ethereal.email','encrypted',2,2000)",
    [sender, user],
  );
  await db.query(
    "INSERT INTO campaigns(id,user_id,sender_id,subject,body,start_at,delay_ms,hourly_limit,idempotency_key,request_hash) VALUES($1,$2,$3,'Test','Body',now(),2000,2,'same-key','hash')",
    [campaign, user, sender],
  );
}, 20000);
afterAll(async () => db.close());
describe("actual PostgreSQL schema constraints (PGlite)", () => {
  it("rejects cross-owner sender references", async () => {
    await expect(
      db.query(
        "INSERT INTO campaigns(id,user_id,sender_id,subject,body,start_at,delay_ms,hourly_limit,idempotency_key,request_hash) VALUES($1,$2,$3,'Test','Body',now(),2000,2,'new-key','hash')",
        [randomUUID(), other, sender],
      ),
    ).rejects.toThrow();
  });
  it("enforces durable API idempotency uniqueness", async () => {
    await expect(
      db.query(
        "INSERT INTO campaigns(id,user_id,sender_id,subject,body,start_at,delay_ms,hourly_limit,idempotency_key,request_hash) VALUES($1,$2,$3,'Test','Body',now(),2000,2,'same-key','hash')",
        [randomUUID(), user, sender],
      ),
    ).rejects.toThrow();
  });
  it("enforces one logical email per campaign recipient", async () => {
    const args = [randomUUID(), user, campaign, sender];
    await db.query(
      "INSERT INTO emails(id,user_id,campaign_id,sender_id,recipient,sequence,requested_at,next_attempt_at) VALUES($1,$2,$3,$4,'lead@example.com',0,now(),now())",
      args,
    );
    await expect(
      db.query(
        "INSERT INTO emails(id,user_id,campaign_id,sender_id,recipient,sequence,requested_at,next_attempt_at) VALUES($1,$2,$3,$4,'lead@example.com',1,now(),now())",
        [randomUUID(), user, campaign, sender],
      ),
    ).rejects.toThrow();
  });
  it("rolls back scheduling records together with their outbox", async () => {
    const id = randomUUID();
    await db.exec("BEGIN");
    await db.query(
      "INSERT INTO emails(id,user_id,campaign_id,sender_id,recipient,sequence,requested_at,next_attempt_at) VALUES($1,$2,$3,$4,'rollback@example.com',9,now(),now())",
      [id, user, campaign, sender],
    );
    await db.query(
      "INSERT INTO outbox(id,kind,aggregate_id,dedupe_key) VALUES($1,'enqueue',$2,$3)",
      [randomUUID(), id, `enqueue-${id}`],
    );
    await db.exec("ROLLBACK");
    expect(
      (await db.query("SELECT id FROM emails WHERE id=$1", [id])).rows,
    ).toHaveLength(0);
    expect(
      (await db.query("SELECT id FROM outbox WHERE aggregate_id=$1", [id]))
        .rows,
    ).toHaveLength(0);
  });
  it("deduplicates rate-limit alerts at a sender/hour key", async () => {
    const key = `quota-${sender}-20260907T10`;
    for (let i = 0; i < 2; i++)
      await db.query(
        "INSERT INTO outbox(id,kind,aggregate_id,dedupe_key) VALUES($1,'slack',$2,$3) ON CONFLICT(dedupe_key) DO NOTHING",
        [randomUUID(), sender, key],
      );
    expect(
      (await db.query("SELECT id FROM outbox WHERE dedupe_key=$1", [key])).rows,
    ).toHaveLength(1);
  });
  it("supports 1000 durable email records and outbox entries in one transaction", async () => {
    const records = Array.from({ length: 1000 }, (_, i) => ({
      id: randomUUID(),
      recipient: `load-${i}@example.com`,
      sequence: i + 100,
      at: new Date(Date.now() + i * 2000).toISOString(),
    }));
    await db.exec("BEGIN");
    await db.query(
      `INSERT INTO emails(id,user_id,campaign_id,sender_id,recipient,sequence,requested_at,next_attempt_at) SELECT x.id,$1,$2,$3,x.recipient,x.sequence,x.at,x.at FROM jsonb_to_recordset($4::jsonb) AS x(id uuid,recipient text,sequence integer,at timestamptz)`,
      [user, campaign, sender, JSON.stringify(records)],
    );
    for (const record of records)
      await db.query(
        "INSERT INTO outbox(id,kind,aggregate_id,dedupe_key) VALUES($1,'enqueue',$2,$3)",
        [randomUUID(), record.id, `enqueue-${record.id}`],
      );
    await db.exec("COMMIT");
    expect(
      (
        await db.query<{ count: number }>(
          "SELECT count(*)::int count FROM emails WHERE recipient LIKE 'load-%'",
        )
      ).rows[0].count,
    ).toBe(1000);
  }, 20000);
});
