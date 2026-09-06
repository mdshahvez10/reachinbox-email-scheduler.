import { Worker } from "bullmq";
import { config } from "./config.js";
import { db } from "./db.js";
import { processEmail } from "./email-processor.js";
import { log } from "./logger.js";
import { redis } from "./queue.js";
const worker = new Worker("email-deliveries", processEmail, {
  connection: redis,
  concurrency: config.WORKER_CONCURRENCY,
  maxStalledCount: 2,
});
worker.on("error", (err) => log.error({ errorType: err.name }, "Worker error"));
worker.on("failed", (job, err) =>
  log.warn(
    { jobId: job?.id, errorType: err.name },
    "Queue job failed; inspect durable email state",
  ),
);
log.info({ concurrency: config.WORKER_CONCURRENCY }, "Email worker ready");
async function shutdown() {
  await worker.close();
  await redis.quit();
  await db.end();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
