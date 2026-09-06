# ReachInbox email scheduler

A full-stack TypeScript implementation of the ReachInbox intern assignment. React dashboard, Express API, PostgreSQL business records, BullMQ delayed jobs on Redis, Ethereal SMTP, Google login, Slack OAuth notifications, Elasticsearch, and protected Bull Board.

**Status:** Core features are implemented and tested. The production build, TypeScript checks, and 30+ unit/schema tests are passing locally. Real Google/Slack/Ethereal flows will require your own API credentials as described below. The UI has been carefully matched against the seven supplied Figma screenshots.
## Screenshot alignment update

If updating an existing checkout, run `npm ci` and **`npm run migrate` before starting the updated API/worker**. Migration `002_design_features.sql` adds HTML bodies, persistent stars, attachment bytes and ownership-checked campaign attachment relations. Rebuild the Docker images if using the app profile.

The dashboard now uses the reference's white canvas, compact sidebar/profile, green Compose outline, mint selected folder, pill-shaped search, compact email rows, orange scheduled-time badges, and gray sent badges. Compose and details are full-page surfaces. The clock opens a Send Later panel with real date/time selection; uploads show actual recipient chips and counts. Rich formatting, attachment uploads/previews, starring, status filtering and refresh are functional.

The mockup's email/password login is omitted because this assignment mandates Google OAuth and no separate password-login backend exists. The centered form and pale-green Google action follow the reference without presenting a nonfunctional password form. The ONB wordmark is a typographic approximation because the exact logo asset was not supplied. Archive/delete controls from the reference are not included; they would require additional email lifecycle rules. Required Slack/sender/queue controls remain accessible in the sidebar. No reference sample names or messages are inserted into the real inbox.

## 1. Start locally

Prerequisites: Node.js 22 or newer, npm, Docker Desktop with Compose, and approximately 3 GB free RAM for the local services. On Windows, run these commands in a terminal in this folder. Docker Desktop must be running.

```bash
npm ci
```

Generate local configuration and independent encryption/session keys:

```bash
npm run setup
```

This creates `.env` from the example, fills empty security keys, and preserves existing values. Add Google and Slack credentials as described below. Do not rotate the encryption key without migrating stored secrets, and do not commit `.env`.

```bash
docker compose up -d db redis elasticsearch
npm run migrate
```

Run each of these commands in its own terminal:

```bash
npm run dev
```

```bash
npm run worker
```

```bash
npm run relay
```

```bash
npm run web
```

Open [the local dashboard](http://localhost:5173). Vite proxies `/api`, `/auth`, and `/admin` to Express. The UI intentionally has no mock login or fabricated email data. You need the Google configuration below to enter the workspace.

## 2. Configure Google login

1. Create a Google Cloud project and configure its OAuth consent screen for your test users.
2. Create an OAuth **web application** client.
3. Add the authorized redirect URI `http://localhost:5173/auth/google/callback` exactly.
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` in `.env`.
5. Restart the API after environment changes and click **Continue with Google**.
6. To access Bull Board, put your verified Google email in `ADMIN_EMAILS` and restart the API.

Google login uses the authorization-code flow, one-use expiring state, Google ID-token verification, and PostgreSQL-backed sessions. Logout destroys the server session. App data is scoped to the authenticated user. Google login does not authorize Gmail sending; SMTP is configured separately.

## 3. Configure multiple Ethereal senders

Run this explicitly once for each sender you want to create:

```bash
npm run seed:ethereal
```

The command prints a newly provisioned Ethereal account and its password to your terminal. Treat the output as a secret. It is never run automatically on boot.

After Google login, open **Sender accounts**. Enter the generated name, email and SMTP password. The server verifies the account using `smtp.ethereal.email:587` with required STARTTLS, then encrypts the credentials in PostgreSQL. Repeat for a second account. Select a sender in the compose form.

Ethereal captures messages for testing; it does not deliver to the recipients' real inboxes. A sent email's details expose its Ethereal preview link. `sent` means SMTP acceptance, not inbox delivery.

## 4. Connect Slack through actual OAuth

1. Create a Slack app for a workspace you can install apps into.
2. Enable **Incoming Webhooks** and the `incoming-webhook` OAuth scope.
3. Configure redirect URL `http://localhost:5173/auth/slack/callback`.
4. Set `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, and `SLACK_CALLBACK_URL` in `.env`.
5. Restart the API, click **Connect Slack**, authorize the app and select a channel.

The OAuth response supplies the webhook; there is no global hardcoded webhook. Credentials are encrypted per logged-in user. When a sender's hourly counter reaches its cap, the same transaction writes a unique Slack outbox event. The relay makes the real HTTP request, retries transient failures and respects `Retry-After`. Notifications contain sender/quota information, not recipient lists or email bodies.

Disconnect disables the stored connection and removes its secret. Reconnect changes the stored connection without a worker restart or redeploy. A current-hour alert skipped while disconnected can resume when connected; historic alerts are not replayed. Missing/revoked connections do not crash sending. Disable/reconnect in this dashboard controls this app's use of the webhook; uninstall the app in Slack to revoke the installation itself.

External calls cannot be literally instantaneous or exactly-once under all network failures. An ambiguous Slack timeout can lead to a duplicate alert on retry; normal events are deduplicated by sender/hour.

## 5. Schedule and search

- Compose a subject and rich-text body using the working formatting toolbar. Both a plain-text alternative and server-sanitized HTML are sent.
- Attach up to three PNG/JPEG/PDF files, at most 5 MB each. Uploaded bytes persist in PostgreSQL and remain available to workers after restart.
- Use the clock button to select a date/time or a tomorrow preset, then confirm with Done and schedule with Send Later.
- Upload `examples/leads.csv`, a CSV with an `email` header, or TXT with one address per line.
- The server previews valid/duplicate/invalid counts. Mixed files require confirmation before scheduling valid addresses only.
- Choose a future local start time, delay, hourly campaign cap, and sender.
- Scheduling returns HTTP 202 after the database transaction commits. Enqueueing and indexing follow asynchronously.
- Scheduled, Sent, and Needs review tabs show actual database records. Lists refresh every ten seconds while visible.
- Search runs through Elasticsearch across subject, recipient and body with the authenticated user's ownership filter. If search is unavailable, clear the search to use DB-backed listing.

The relay initializes the Elasticsearch mapping automatically and indexes initial/changed emails. To rebuild:

```bash
npm run reindex
```

Elasticsearch is eventually consistent. Documents carry monotonic DB versions so older events cannot overwrite newer states. Search is never an authorization authority.

## 6. Architecture

```mermaid
flowchart TD
    Web["React dashboard"] --> API["Express API"]
    API --> DB["PostgreSQL"]
    DB --> Relay["Outbox relay"]
    Relay --> Queue["BullMQ and Redis"]
    Queue --> Worker["Email worker"]
    Worker --> DB
    Worker --> SMTP["Ethereal SMTP"]
    Relay --> Search["Elasticsearch"]
    Relay --> Slack["Slack channel"]
    API --> Search
    Board["Admin Bull Board"] --> Queue
```

The source uses the `pg` driver and explicit parameterized SQL rather than an ORM. The brief allows the database access choice; explicit SQL keeps locking and transactional operations visible for review.

- `server/api.ts`: HTTP routes, sessions, validation, ownership, static production frontend.
- `server/auth.ts`, `http.ts`: OAuth and request/security middleware.
- `server/email-processor.ts`: atomic claims, quotas, pacing and SMTP outcomes.
- `server/worker.ts`: BullMQ worker lifecycle.
- `server/relay.ts`: recoverable outbox processing, indexing, Slack and reconciliation.
- `server/migrations/`: versioned relational schema.
- `server/domain.ts`, `outbox.ts`, `crypto.ts`, `search.ts`, `queue.ts`: focused domain/infrastructure helpers.
- `web/pages/`: login and dashboard.
- `web/components/`: compose, sender setup, email details, reusable dialogs and controls.
- `shared/contracts.ts`: typed public schemas and DTOs.
- `tests/`: unit, schema, and optional real PostgreSQL/Redis integration checks.
- `scripts/`: explicit Ethereal provisioning and reindexing.

### Persistence and idempotency

A single transaction creates the campaign, individual email records and outbox events. If the process stops before queue insertion, the relay resumes pending events. BullMQ IDs are stable (`email-<uuid>`); retained jobs deduplicate enqueue replays. DB status checks remain authoritative even after queue history is removed.

The frontend preserves its request idempotency key for identical retries. The API enforces a unique user/key pair, checks a canonical request hash, and rejects changed content under the same key. Recipients are unique within a campaign. Intentional future campaigns may reuse a recipient.

Redis has AOF enabled with `everysec`, no eviction, and a named volume. PostgreSQL has its own named volume. An application restart does not reset schedules, accounts, or quotas. The relay reconciles missing queue work against nonterminal DB records. A Redis disaster can lose roughly one second of queue writes with this AOF policy, so durable DB records remain necessary. Deleting Docker volumes deletes their data; do not use `docker compose down -v` for the restart demo.

The relay has a continuous bounded loop for durable outbox delivery and maintenance. It is not cron and does not schedule emails using in-memory timers. Email eligibility lives in PostgreSQL and BullMQ delayed jobs. BullMQ may have `cron-parser` as a transitive dependency; this app invokes no cron, cron-expression scheduler, or repeating email jobs.

### Hourly quotas, minimum gap, and concurrency

`WORKER_CONCURRENCY` defaults to 5 per worker instance. PostgreSQL session advisory locks serialize SMTP per sender across instances. Other senders can run concurrently. Locks are held over SMTP, but DB transactions are not: quota/claim transactions commit before the network call.

Hourly counters are keyed by scope (`sender` or `campaign`), scope ID, and fixed **UTC clock hour**. Transactions atomically increment the sender and campaign counters. The sender cap is shared across all its campaigns and cannot exceed `MAX_EMAILS_PER_HOUR`. The compose limit adds a campaign cap; it never raises sender capacity.

`MIN_DELAY_MS` defaults to 2000. After SMTP completes, the sender's next eligible time becomes completion time plus the largest of the server, sender, and current campaign gaps. This is deliberately conservative pacing. The gap is **per sender**, not global across unrelated sender accounts.

Count admitted SMTP attempts, including retries, rather than only successful deliveries. Crashes before SMTP can waste capacity, which is safer than exceeding quotas. At a limit, persist the next UTC hour as eligibility and move the active job back to delayed using its BullMQ lock token and `DelayedError`. Rate deferrals do not consume SMTP failure attempts.

With 1,000 emails, one sender and a cap of 200/hour, the backlog occupies at least five UTC hour windows. Actual duration also depends on start time, SMTP latency and retry attempts. Initial sequence order is reflected in eligibility times; exact fairness/order across concurrent campaigns or retries is not guaranteed. Jobs deferred together recheck the durable gate at the boundary; this implementation does not preallocate every future quota slot.

### SMTP outcome boundary

There is no universal exactly-once SMTP transaction. If SMTP accepts a message and the worker dies before persisting the result, re-sending may duplicate it. This implementation quarantines interrupted/ambiguous `sending` attempts as `unknown`, pauses their sender and does **not** automatically resend them. A stable Message-ID is for tracing, not a delivery deduplication guarantee.

The owner can review the message in Ethereal, then resolve it as confirmed sent or closed failed. Resolving never sends another email and resumes the sender only when no unknown attempts remain. The original attempt history remains recorded; a manually confirmed sent timestamp is the review timestamp.

This policy favors avoiding duplicates over guaranteed automatic delivery after ambiguous failures. It does not claim that every accepted request will eventually send successfully under every crash scenario. DB connection loss during SMTP closes the transport and leaves the attempt for conservative recovery; no DB lock can make a remote SMTP effect transactional.

## 7. API reference

Browser mutations require the session cookie, exact configured Origin and `X-CSRF-Token` from `GET /api/session`. Example placeholders below are replaced with actual UUIDs from the corresponding endpoints.

| Method       | Route                                           | Purpose                                                           |
| ------------ | ----------------------------------------------- | ----------------------------------------------------------------- |
| GET          | `/api/session`                                  | User, CSRF token, public limits/configuration flags               |
| GET          | `/auth/google`                                  | Begin Google login                                                |
| GET          | `/auth/google/callback`                         | Complete Google login                                             |
| POST         | `/auth/logout`                                  | Destroy session                                                   |
| GET / POST   | `/api/senders`                                  | List/connect owned Ethereal sender                                |
| POST         | `/api/imports`                                  | Parse uploaded file contents as bounded JSON                      |
| POST         | `/api/campaigns`                                | Persist campaign with `Idempotency-Key` UUID header               |
| GET          | `/api/emails?view=scheduled&q=&page=1&limit=25` | Lists; `sent` and `review` views also supported                   |
| GET          | `/api/stats`                                    | Counts grouped by email status                                    |
| GET          | `/api/emails/:id`                               | Email, body and attempt history                                   |
| POST         | `/api/emails/:id/resolve`                       | Resolve unknown outcome; body `{ "outcome": "sent" }` or `failed` |
| GET          | `/auth/slack`                                   | Start actual Slack OAuth                                          |
| GET          | `/auth/slack/callback`                          | Complete Slack OAuth                                              |
| GET / DELETE | `/api/slack`                                    | Connection status / disconnect                                    |
| GET          | `/admin/queues`                                 | Admin-only read-only Bull Board                                   |
| GET          | `/health/live` / `/health/ready`                | Process / DB and Redis health                                     |

`PATCH /api/emails/:id/star` persists a star for an owned email. `POST /api/attachments` accepts filename/base64 and `GET /api/attachments/:id` serves only owned files. Campaign requests may include `bodyHtml` and up to three `attachmentIds`. PNG/JPEG/PDF signatures are checked; this is not malware scanning. PDF responses download as attachments; image responses are served with nosniff. Unused uploads expire after 24 hours.

The browser reads file bytes, but it does **not** perform authoritative validation. `POST /api/imports` accepts `{ "filename": "leads.csv", "content": "email\nlead@example.com" }` and returns an import ID, counts and invalid row samples. This JSON upload is bounded at 2 MB lead-file content / 8 MB request body (to accommodate base64 attachments) rather than using multipart storage. Imports expire after 24 hours.

Campaign request:

```json
{
  "senderId": "<sender UUID>",
  "importId": "<import UUID>",
  "acceptValidOnly": false,
  "subject": "Hello from our team",
  "body": "A short introduction.",
  "startAt": "2026-09-10T10:00:00+05:30",
  "delayMs": 2000,
  "hourlyLimit": 100
}
```

Choose an actually future time when running. HTTP 202 response: `{ "id": "<campaign UUID>", "emailCount": 3, "replayed": false, "status": "accepted" }`. Identical replay returns the same campaign ID without new emails.

Errors use `{ "error": { "code": "...", "message": "...", "requestId": "..." } }`. Validation is 422, unauthenticated 401, unauthorized 403, unknown/inaccessible owned resources 404, idempotency conflicts 409, oversized bodies 413, HTTP abuse 429, unconfigured/unavailable integrations 503. Worker quota exhaustion is a deferral, not a permanent failure or a delayed HTTP response.

## 8. Verification

```bash
npm run typecheck
npm test
npm run build
npm audit --omit=dev
```

The default test command runs pure behavior tests and SQL schema tests against PGlite's PostgreSQL engine. It does not claim to run Docker, real SMTP, OAuth, Elasticsearch, Slack or multi-instance service tests. `tests/services.test.ts` is skipped unless explicitly enabled.

For real DB/queue tests, use a **separate disposable database named `reachinbox_test` and isolated Redis instance/database**. They erase the test DB schema and the `email-deliveries` test queue. Never point them at development or production data. Configure `DATABASE_URL`, `REDIS_URL`, session/encryption keys and `MIN_DELAY_MS=50`, then set `RUN_SERVICE_TESTS=1` and run `npm test`. SMTP is a controlled test adapter. CI provides disposable PostgreSQL and Redis services and enables this suite automatically.

Included service cases: two Worker instances enforcing shared quota/cooldown, future jobs surviving worker close/reopen, sent row replay suppression, and ambiguous SMTP quarantine. These are worker-instance tests, not a claim of separately deployed process or Redis-disaster testing. Broader failure injection and external integrations should be verified before submission.

## 9. Deployment

For a local all-container application:

1. Set `APP_ORIGIN=http://localhost:3000` and both OAuth callbacks to port 3000; update the registered callbacks too.
2. Start dependencies and migrate as above (migration is an explicit operation, not automatic on every process startup).
3. Run `docker compose --profile app up --build -d`.
4. Open [the container-served application](http://localhost:3000).

Express serves the built React assets on port 3000. Worker and relay are separate always-running processes. To migrate using the app image, use `docker compose --profile app run --rm api node dist/server/migrate.js` after its image is built and PostgreSQL is healthy.

For an actual hosted deployment, use a persistent Node/container host with HTTPS, outbound SMTP and access to PostgreSQL/Redis/Elasticsearch. A static-only or short-lived serverless host cannot run this full backend as designed. Behind a single trusted HTTPS reverse proxy, set `TRUST_PROXY_HOPS=1` and ensure the API cannot also be reached by untrusted direct connections. Use the public HTTPS origin/callbacks, secret management and properly authenticated network-isolated services. The supplied Compose passwords and disabled Elasticsearch auth are for loopback-only local development.

The Docker image runs as an unprivileged Node user. Redis is configured against key eviction. Dependencies are captured in the npm lockfile. Health endpoints and structured Pino logs provide basic operational visibility; a hosted metrics/alert platform is not included.

## 10. Submission checklist and demo

- [ ] Create a **private** GitHub repository and push this source plus lockfile.
- [ ] Verify the intended GitHub accounts, then grant `Mitrajit` and `Yadav036` access.
- [ ] Configure real Google and Slack apps and two Ethereal accounts.
- [ ] Run all service tests and manually test the actual OAuth integrations.
- [ ] Confirm scheduled/sent Elasticsearch search and admin Bull Board.
- [ ] Run a final browser comparison with the supplied screenshots. The implementation now follows their white/green inbox, centered login card, sidebar, message rows, full-page compose, send-time picker, rich editor, attachments, and detail view. Exact logo assets and browser pixel comparison remain unavailable.
- [ ] Schedule emails a few minutes ahead; stop **API and worker**, retain DB/Redis, restart, and show preserved absolute schedules.
- [ ] Use a sender limit of 2/hour and 3+ leads to show an actual Slack alert and deferred backlog.
- [ ] Test Slack disconnect/reconnect without worker redeploy.
- [ ] Check two senders, same-sender concurrent workers, and the timezone boundary.
- [ ] Record a video no longer than five minutes; include login, compose/upload, restart, sent preview, quota/Slack, search and queue dashboard.
- [ ] Add the final video link and actual verification results to this README.

Suggested demo allocation: 35 seconds Google login; 35 seconds Slack OAuth; 40 seconds compose; 50 seconds restart; 40 seconds Ethereal/results; 40 seconds quota and live Slack; 40 seconds search/queue/second sender; 20 seconds trade-offs.

### Requirement mapping

| Requirement                            | Implementation                                                               |
| -------------------------------------- | ---------------------------------------------------------------------------- |
| TypeScript + Express                   | `server/api.ts`, strict TypeScript                                           |
| BullMQ + Redis, no cron                | `queue.ts`, `worker.ts`, persistent delayed jobs                             |
| SQL records and restart recovery       | SQL migrations, transactional outbox, relay reconciliation                   |
| Multiple SMTP senders                  | Verified encrypted Ethereal credentials and sender selector                  |
| Configurable concurrency/pacing/quotas | `email-processor.ts`, shared DB locks/counters                               |
| Slack real OAuth and live delivery     | `auth.ts`, `relay.ts`; credentials still required for live verification      |
| Elasticsearch                          | Versioned indexing and owner-filtered search                                 |
| BullMQ dashboard                       | Read-only, admin-protected `/admin/queues`                                   |
| Google login/profile/logout            | Server-side OAuth and sessions; credentials required                         |
| Compose/uploads/tables                 | React components, validation, pagination and feedback states                 |
| Figma fidelity                         | Revised from seven supplied screenshots; pixel fidelity not browser-verified |
| CI                                     | GitHub Actions with disposable PostgreSQL/Redis integration fixtures         |
| Video and reviewer invitations         | Remaining manual submission steps                                            |

### Deliberate limits

One user is one tenant; one sender per campaign; body supports sanitized rich text with a plain-text alternative; CSV/TXT recipients are case-folded for deduplication without stripping dots or plus tags; quotas count attempts in fixed UTC hours; pacing is per sender; search is eventual; pagination uses bounded offsets; Bull Board is read-only; malformed/expired uploads must be re-uploaded. There is no unsubscribe engine, real outreach provider, multi-user team roles, inbox delivery tracking, or generic SMTP-host configuration. These are outside this assignment's current scope.

## Technical references

- [BullMQ delayed jobs](https://docs.bullmq.io/guide/jobs/delayed)
- [BullMQ active-job delaying and special errors](https://docs.bullmq.io/patterns/process-step-jobs)
- [BullMQ job IDs](https://docs.bullmq.io/guide/jobs/job-ids)
- [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
- [Slack incoming webhooks and OAuth](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/)
- [Redis persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
- [Bull Board](https://github.com/felixmosh/bull-board)
