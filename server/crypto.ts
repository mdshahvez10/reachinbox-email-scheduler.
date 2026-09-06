import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config } from "./config.js";
export function encrypt(value: unknown) {
  const iv = randomBytes(12);
  const c = createCipheriv(
    "aes-256-gcm",
    Buffer.from(config.ENCRYPTION_KEY, "hex"),
    iv,
  );
  const data = Buffer.concat([
    c.update(JSON.stringify(value), "utf8"),
    c.final(),
  ]);
  return [iv, c.getAuthTag(), data]
    .map((b) => b.toString("base64url"))
    .join(".");
}
export function decrypt<T>(value: string): T {
  const parts = value.split(".").map((p) => Buffer.from(p, "base64url"));
  if (parts.length !== 3) throw new Error("Invalid encrypted secret");
  const d = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(config.ENCRYPTION_KEY, "hex"),
    parts[0],
  );
  d.setAuthTag(parts[1]);
  return JSON.parse(Buffer.concat([d.update(parts[2]), d.final()]).toString());
}
