import { Router } from "express";
import { OAuth2Client } from "google-auth-library";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { encrypt } from "./crypto.js";
import { db, transaction } from "./db.js";
import { HttpError, auth, limit } from "./http.js";
export const authRouter = Router();
const google = new OAuth2Client(
  config.GOOGLE_CLIENT_ID,
  config.GOOGLE_CLIENT_SECRET,
  config.GOOGLE_CALLBACK_URL,
);
function validState(actual: unknown, stored?: { value: string; at: number }) {
  if (typeof actual !== "string" || !stored || Date.now() - stored.at > 600000)
    return false;
  const a = Buffer.from(actual),
    b = Buffer.from(stored.value);
  return a.length === b.length && timingSafeEqual(a, b);
}
authRouter.get("/google", limit("google", 15), async (req, res) => {
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET)
    throw new HttpError(
      503,
      "GOOGLE_NOT_CONFIGURED",
      "Google sign-in is not configured yet.",
    );
  const state = randomBytes(32).toString("hex");
  req.session.googleState = { value: state, at: Date.now() };
  await new Promise<void>((resolve, reject) =>
    req.session.save((e) => (e ? reject(e) : resolve())),
  );
  res.redirect(
    google.generateAuthUrl({
      scope: ["openid", "email", "profile"],
      state,
      prompt: "select_account",
    }),
  );
});
authRouter.get("/google/callback", async (req, res) => {
  const state = req.session.googleState;
  delete req.session.googleState;
  if (!validState(req.query.state, state))
    throw new HttpError(
      400,
      "OAUTH_STATE_INVALID",
      "Login expired. Please try again.",
    );
  if (typeof req.query.code !== "string")
    throw new HttpError(
      400,
      "OAUTH_CANCELLED",
      "Google sign-in was cancelled.",
    );
  const { tokens } = await google.getToken(req.query.code);
  if (!tokens.id_token)
    throw new HttpError(
      401,
      "INVALID_IDENTITY",
      "Google did not return an identity token.",
    );
  const ticket = await google.verifyIdToken({
    idToken: tokens.id_token,
    audience: config.GOOGLE_CLIENT_ID,
  });
  const p = ticket.getPayload();
  if (!p?.sub || !p.email || !p.email_verified)
    throw new HttpError(
      401,
      "INVALID_IDENTITY",
      "A verified Google email is required.",
    );
  const r = await db.query(
    `INSERT INTO users(id,google_sub,email,name,avatar_url) VALUES($1,$2,$3,$4,$5) ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email,name=excluded.name,avatar_url=excluded.avatar_url RETURNING id`,
    [randomUUID(), p.sub, p.email, p.name || p.email, p.picture || null],
  );
  await new Promise<void>((resolve, reject) =>
    req.session.regenerate((e) => (e ? reject(e) : resolve())),
  );
  req.session.userId = r.rows[0].id;
  req.session.csrf = randomBytes(32).toString("hex");
  await new Promise<void>((resolve, reject) =>
    req.session.save((e) => (e ? reject(e) : resolve())),
  );
  res.redirect(config.APP_ORIGIN);
});
authRouter.get("/slack", auth, limit("slack-connect", 10), async (req, res) => {
  if (!config.SLACK_CLIENT_ID || !config.SLACK_CLIENT_SECRET)
    throw new HttpError(
      503,
      "SLACK_NOT_CONFIGURED",
      "Slack OAuth is not configured yet.",
    );
  const state = randomBytes(32).toString("hex");
  req.session.slackState = { value: state, at: Date.now() };
  await new Promise<void>((resolve, reject) =>
    req.session.save((e) => (e ? reject(e) : resolve())),
  );
  const q = new URLSearchParams({
    client_id: config.SLACK_CLIENT_ID,
    scope: "incoming-webhook",
    redirect_uri: config.SLACK_CALLBACK_URL,
    state,
  });
  res.redirect(`https://slack.com/oauth/v2/authorize?${q}`);
});
authRouter.get("/slack/callback", auth, async (req, res) => {
  const state = req.session.slackState;
  delete req.session.slackState;
  if (!validState(req.query.state, state))
    throw new HttpError(
      400,
      "OAUTH_STATE_INVALID",
      "Slack connection expired. Try again.",
    );
  if (typeof req.query.code !== "string")
    throw new HttpError(
      400,
      "OAUTH_CANCELLED",
      "Slack connection was cancelled.",
    );
  const response = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    body: new URLSearchParams({
      client_id: config.SLACK_CLIENT_ID,
      client_secret: config.SLACK_CLIENT_SECRET,
      code: req.query.code,
      redirect_uri: config.SLACK_CALLBACK_URL,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const result = (await response.json()) as {
    ok: boolean;
    incoming_webhook?: { url: string; channel: string };
    team?: { name: string };
  };
  if (!result.ok || !result.incoming_webhook)
    throw new HttpError(
      502,
      "SLACK_OAUTH_FAILED",
      "Slack could not be connected. Try again.",
    );
  const hook = new URL(result.incoming_webhook.url);
  if (hook.protocol !== "https:" || hook.hostname !== "hooks.slack.com")
    throw new HttpError(
      502,
      "SLACK_OAUTH_FAILED",
      "Unexpected Slack webhook address.",
    );
  await transaction(async (c) => {
    await c.query(
      `INSERT INTO slack_connections(user_id,secret,team_name,channel_name,generation) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id) DO UPDATE SET secret=excluded.secret,team_name=excluded.team_name,channel_name=excluded.channel_name,connected=true,generation=excluded.generation,updated_at=now()`,
      [
        req.session.userId,
        encrypt({ url: hook.toString() }),
        result.team?.name || "Slack",
        result.incoming_webhook!.channel,
        randomUUID(),
      ],
    );
    // Only skipped, current-hour quota events are eligible to resume; successful alerts stay complete.
    await c.query(
      `UPDATE outbox SET completed_at=NULL,available_at=now(),last_error=NULL WHERE kind='slack' AND payload->>'userId'=$1 AND last_error='not_connected' AND (payload->>'windowEnd')::timestamptz>now()`,
      [req.session.userId],
    );
  });
  res.redirect(`${config.APP_ORIGIN}/?slack=connected`);
});
