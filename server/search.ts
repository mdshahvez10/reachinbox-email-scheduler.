import { Client } from "@elastic/elasticsearch";
import { config } from "./config.js";
import { db } from "./db.js";
export const search = new Client({
  node: config.ELASTICSEARCH_URL,
  requestTimeout: 10000,
});
export const searchIndex = "reachinbox-emails-v1";
export async function ensureIndex() {
  if (await search.indices.exists({ index: searchIndex })) return;
  try {
    await search.indices.create({
      index: searchIndex,
      mappings: {
        properties: {
          user_id: { type: "keyword" },
          recipient: { type: "keyword", fields: { search: { type: "text" } } },
          subject: { type: "text" },
          body: { type: "text" },
          status: { type: "keyword" },
          next_attempt_at: { type: "date" },
          sent_at: { type: "date" },
          updated_at: { type: "date" },
        },
      },
    });
  } catch (e) {
    if (!(await search.indices.exists({ index: searchIndex }))) throw e;
  }
}
export async function indexDocument(id: string) {
  const r = await db.query(
    "SELECT e.*,c.subject,c.body FROM emails e JOIN campaigns c ON c.id=e.campaign_id WHERE e.id=$1",
    [id],
  );
  if (!r.rowCount) return;
  const e = r.rows[0];
  try {
    await search.index({
      index: searchIndex,
      id,
      version: e.version,
      version_type: "external_gte",
      document: {
        user_id: e.user_id,
        recipient: e.recipient,
        subject: e.subject,
        body: e.body,
        status: e.status,
        next_attempt_at: e.next_attempt_at,
        sent_at: e.sent_at,
        updated_at: e.updated_at,
      },
    });
  } catch (err) {
    if ((err as { meta?: { statusCode?: number } }).meta?.statusCode !== 409)
      throw err;
  }
}
