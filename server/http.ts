import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { config } from "./config.js";
import { db } from "./db.js";
import { log } from "./logger.js";
declare module "express-session" {
  interface SessionData {
    userId: string;
    csrf: string;
    googleState: { value: string; at: number };
    slackState: { value: string; at: number };
  }
}
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function auth(req: Request, _res: Response, next: NextFunction) {
  if (!req.session.userId)
    return next(new HttpError(401, "UNAUTHENTICATED", "Please sign in."));
  next();
}
export function csrf(req: Request, _res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (
    req.headers.origin !== config.APP_ORIGIN ||
    !req.session.csrf ||
    req.headers["x-csrf-token"] !== req.session.csrf
  )
    return next(
      new HttpError(403, "CSRF_REJECTED", "Refresh the page and try again."),
    );
  next();
}
export async function admin(req: Request, _res: Response, next: NextFunction) {
  if (!req.session.userId)
    return next(new HttpError(401, "UNAUTHENTICATED", "Please sign in."));
  const r = await db.query("SELECT email FROM users WHERE id=$1", [
    req.session.userId,
  ]);
  if (
    !r.rowCount ||
    !config.ADMIN_EMAILS.toLowerCase()
      .split(",")
      .map((s) => s.trim())
      .includes(r.rows[0].email.toLowerCase())
  )
    return next(
      new HttpError(403, "FORBIDDEN", "Administrator access required."),
    );
  next();
}
export function limit(label: string, max: number) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const key = `${label}:${req.session.userId || req.ip}`;
      const r = await db.query(
        `INSERT INTO http_limits(key,used,expires_at) VALUES($1,1,now()+interval '1 minute') ON CONFLICT(key) DO UPDATE SET used=CASE WHEN http_limits.expires_at<=now() THEN 1 ELSE http_limits.used+1 END, expires_at=CASE WHEN http_limits.expires_at<=now() THEN now()+interval '1 minute' ELSE http_limits.expires_at END RETURNING used`,
        [key],
      );
      if (r.rows[0].used > max) {
        res.setHeader("Retry-After", "60");
        throw new HttpError(
          429,
          "RATE_LIMITED",
          "Too many requests. Try again in a minute.",
        );
      }
      next();
    } catch (e) {
      next(e);
    }
  };
}
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
) {
  const requestId = res.locals.requestId || randomUUID();
  if (err instanceof ZodError) {
    res
      .status(422)
      .json({
        error: {
          code: "VALIDATION_ERROR",
          message: err.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; "),
          requestId,
        },
      });
    return;
  }
  if (err instanceof HttpError) {
    res
      .status(err.status)
      .json({ error: { code: err.code, message: err.message, requestId } });
    return;
  }
  if ((err as { type?: string }).type === "entity.too.large") {
    res
      .status(413)
      .json({
        error: {
          code: "UPLOAD_TOO_LARGE",
          message: "Upload is too large.",
          requestId,
        },
      });
    return;
  }
  log.error(
    { requestId, errorType: err instanceof Error ? err.name : "unknown" },
    "Unhandled request failure",
  );
  res
    .status(500)
    .json({
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Please try again.",
        requestId,
      },
    });
}
