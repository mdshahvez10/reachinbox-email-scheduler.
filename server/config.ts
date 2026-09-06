import "dotenv/config";
import { z } from "zod";
const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  APP_ORIGIN: z.url().default("http://localhost:5173"),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(2).default(0),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  ELASTICSEARCH_URL: z.url(),
  SESSION_SECRET: z.string().min(32),
  ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/),
  GOOGLE_CLIENT_ID: z.string().default(""),
  GOOGLE_CLIENT_SECRET: z.string().default(""),
  GOOGLE_CALLBACK_URL: z.string().default(""),
  SLACK_CLIENT_ID: z.string().default(""),
  SLACK_CLIENT_SECRET: z.string().default(""),
  SLACK_CALLBACK_URL: z.string().default(""),
  ADMIN_EMAILS: z.string().default(""),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  MIN_DELAY_MS: z.coerce.number().int().min(1).default(2000),
  MAX_EMAILS_PER_HOUR: z.coerce.number().int().min(1).default(200),
  MAX_RECIPIENTS: z.coerce.number().int().min(1000).max(50000).default(10000),
  MAX_SEND_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  SMTP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(30000),
  LOG_LEVEL: z.string().default("info"),
});
const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error(
    "Invalid configuration:",
    parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("\n"),
  );
  process.exit(1);
}
export const config = parsed.data;
