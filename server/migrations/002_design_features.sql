ALTER TABLE campaigns ADD COLUMN body_html text;
ALTER TABLE emails ADD COLUMN starred boolean NOT NULL DEFAULT false;
CREATE TABLE attachments (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), filename text NOT NULL,
 content_type text NOT NULL, size integer NOT NULL CHECK(size>0 AND size<=5242880),
 data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,id)
);
CREATE TABLE campaign_attachments (
 campaign_id uuid NOT NULL, attachment_id uuid NOT NULL, user_id uuid NOT NULL,
 PRIMARY KEY(campaign_id,attachment_id),
 FOREIGN KEY(user_id,campaign_id) REFERENCES campaigns(user_id,id),
 FOREIGN KEY(user_id,attachment_id) REFERENCES attachments(user_id,id)
);
