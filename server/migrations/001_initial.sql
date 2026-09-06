CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE users (
 id uuid PRIMARY KEY, google_sub text NOT NULL UNIQUE, email text NOT NULL, name text NOT NULL,
 avatar_url text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (sid varchar NOT NULL PRIMARY KEY, sess json NOT NULL, expire timestamp(6) NOT NULL);
CREATE INDEX sessions_expire_idx ON sessions(expire);
CREATE TABLE senders (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), name text NOT NULL, email text NOT NULL,
 credentials text NOT NULL, hourly_limit integer NOT NULL CHECK(hourly_limit>0), min_delay_ms integer NOT NULL CHECK(min_delay_ms>=0),
 next_allowed_at timestamptz NOT NULL DEFAULT now(), paused boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,id), UNIQUE(user_id,email)
);
CREATE TABLE imports (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), recipients jsonb NOT NULL,
 invalid_count integer NOT NULL, duplicate_count integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE campaigns (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), sender_id uuid NOT NULL,
 subject text NOT NULL, body text NOT NULL, start_at timestamptz NOT NULL, delay_ms integer NOT NULL CHECK(delay_ms>=0),
 hourly_limit integer NOT NULL CHECK(hourly_limit>0), idempotency_key text NOT NULL, request_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,idempotency_key), UNIQUE(user_id,id),
 FOREIGN KEY(user_id,sender_id) REFERENCES senders(user_id,id)
);
CREATE TABLE emails (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), campaign_id uuid NOT NULL, sender_id uuid NOT NULL,
 recipient text NOT NULL, sequence integer NOT NULL,
 requested_at timestamptz NOT NULL, next_attempt_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'scheduled' CHECK(status IN('scheduled','deferred','sending','retrying','sent','failed','unknown')),
 sent_at timestamptz, finished_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
 attempt_count integer NOT NULL DEFAULT 0, attempt_id uuid, last_error text, defer_reason text,
 version integer NOT NULL DEFAULT 1, UNIQUE(campaign_id,recipient), UNIQUE(campaign_id,sequence),
 FOREIGN KEY(user_id,campaign_id) REFERENCES campaigns(user_id,id),
 FOREIGN KEY(user_id,sender_id) REFERENCES senders(user_id,id)
);
CREATE INDEX emails_list ON emails(user_id,status,next_attempt_at,id);
CREATE INDEX emails_sent ON emails(user_id,status,finished_at DESC,id);
CREATE INDEX emails_sender ON emails(sender_id,status,next_attempt_at,sequence);
CREATE TABLE attempts (
 id uuid PRIMARY KEY, email_id uuid NOT NULL REFERENCES emails(id), number integer NOT NULL,
 status text NOT NULL, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 message_id text, preview_url text, error_code text, UNIQUE(email_id,number)
);
CREATE TABLE hourly_usage (
 scope text NOT NULL, scope_id uuid NOT NULL, window_start timestamptz NOT NULL,
 used integer NOT NULL CHECK(used>=0), PRIMARY KEY(scope,scope_id,window_start)
);
CREATE TABLE slack_connections (
 user_id uuid PRIMARY KEY REFERENCES users(id), secret text NOT NULL, team_name text NOT NULL,
 channel_name text NOT NULL, connected boolean NOT NULL DEFAULT true, generation uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE outbox (
 id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN('enqueue','index','slack')),
 aggregate_id uuid NOT NULL, payload jsonb NOT NULL DEFAULT '{}', dedupe_key text NOT NULL UNIQUE,
 available_at timestamptz NOT NULL DEFAULT now(), claimed_until timestamptz, claim_token uuid,
 completed_at timestamptz, attempts integer NOT NULL DEFAULT 0, last_error text
);
CREATE INDEX outbox_pending ON outbox(available_at,id) WHERE completed_at IS NULL;
CREATE TABLE http_limits (key text PRIMARY KEY, used integer NOT NULL, expires_at timestamptz NOT NULL);
