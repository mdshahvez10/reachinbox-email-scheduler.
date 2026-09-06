import { readFile, readdir } from "node:fs/promises";
import { db, transaction } from "./db.js";
await db.query(
  "CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
);
for (const name of (await readdir("server/migrations"))
  .filter((n) => n.endsWith(".sql"))
  .sort()) {
  await transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(472919)");
    if (
      (await c.query("SELECT 1 FROM schema_migrations WHERE name=$1", [name]))
        .rowCount
    )
      return;
    await c.query(await readFile(`server/migrations/${name}`, "utf8"));
    await c.query("INSERT INTO schema_migrations(name) VALUES($1)", [name]);
    console.log(`Applied ${name}`);
  });
}
await db.end();
