import pino from "pino";
import { config } from "./config.js";
export const log = pino({
  level: config.LOG_LEVEL,
  redact: [
    "password",
    "credentials",
    "secret",
    "token",
    "cookie",
    "body",
    "webhook",
  ],
});
