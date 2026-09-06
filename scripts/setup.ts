import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
let content: string;
try {
  content = await readFile(".env", "utf8");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  content = await readFile(".env.example", "utf8");
}
for (const key of ["SESSION_SECRET", "ENCRYPTION_KEY"]) {
  const pattern = new RegExp(`^${key}=\\s*$`, "m");
  if (pattern.test(content))
    content = content.replace(
      pattern,
      `${key}=${randomBytes(32).toString("hex")}`,
    );
}
await writeFile(".env", content, { mode: 0o600 });
console.log(
  "Local configuration is ready. Add your Google and Slack app credentials in .env. Existing non-empty values were preserved.",
);
