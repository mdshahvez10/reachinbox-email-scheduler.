import { db } from "../server/db.js";
import { ensureIndex, indexDocument } from "../server/search.js";
await ensureIndex();
let after = "00000000-0000-0000-0000-000000000000";
let total = 0;
for (;;) {
  const rows = (
    await db.query("SELECT id FROM emails WHERE id>$1 ORDER BY id LIMIT 100", [
      after,
    ])
  ).rows;
  if (!rows.length) break;
  for (const r of rows) {
    await indexDocument(r.id);
    after = r.id;
    total++;
  }
}
console.log(`Indexed ${total} email records.`);
await db.end();
