import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
export async function event(
  c: Pick<PoolClient, "query">,
  kind: "enqueue" | "index" | "slack",
  id: string,
  key: string,
  payload: unknown = {},
) {
  await c.query(
    "INSERT INTO outbox(id,kind,aggregate_id,dedupe_key,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(dedupe_key) DO NOTHING",
    [randomUUID(), kind, id, key, JSON.stringify(payload)],
  );
}
export async function indexEmail(c: Pick<PoolClient, "query">, id: string) {
  const r = await c.query("SELECT version FROM emails WHERE id=$1", [id]);
  if (r.rowCount)
    await event(c, "index", id, `index-${id}-${r.rows[0].version}`);
}
