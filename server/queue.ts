import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { config } from "./config.js";
export const redis = new Redis(config.REDIS_URL, {
  maxRetriesPerRequest: null,
});
export const queue = new Queue("email-deliveries", {
  connection: redis,
  defaultJobOptions: {
    removeOnComplete: { age: 7 * 86400, count: 20000 },
    removeOnFail: { age: 30 * 86400 },
  },
});
export const jobId = (id: string) => `email-${id}`;
