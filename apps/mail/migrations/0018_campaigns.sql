-- Campaigns (PRD 16, phase 3): one email, written once (in one or more languages), sent to one or more lists a few
-- at a time through Amazon SES. Instance settings (postal address, default pace and its limits, default language)
-- live in `settings`, as campaign_postal_address, campaign_pace and campaign_language.

CREATE TABLE campaigns (
  id               TEXT PRIMARY KEY,
  -- A short number for the tagged Reply-To (hello+c42@example.com), given in order.
  number           INTEGER NOT NULL UNIQUE,
  name             TEXT NOT NULL,                     -- for the team only: subscribers never see it
  sender_id        TEXT REFERENCES senders(id) ON DELETE SET NULL,
  reply_mailbox_id TEXT REFERENCES mailboxes(id) ON DELETE SET NULL, -- required before sending, no default
  default_language TEXT NOT NULL DEFAULT 'en',        -- the version people without one (or in another) get
  -- The image shown above the content: an uploaded image's id (in R2 under campaigns/<id>/header/, served at
  -- /campaign-image/<id>/<image id>), or ''. A campaign saved before uploads may hold an https address instead.
  header_image     TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'paused', 'done', 'cancelled')),
  batch_size       INTEGER,                           -- the pace: NULL takes the instance's default
  interval_minutes INTEGER,
  scheduled_at     INTEGER,                           -- when sending starts, for a scheduled campaign
  started_at       INTEGER,
  finished_at      INTEGER,
  next_batch_at    INTEGER,                           -- when the next batch is due, while sending
  stopped_reason   TEXT,                              -- why sending stopped by itself (SES not connected…)
  replies          INTEGER NOT NULL DEFAULT 0,        -- replies received (not automatic ones)
  created_by       TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX campaigns_by_date ON campaigns(updated_at);

-- The lists a campaign goes to. Someone on several of them gets it once.
CREATE TABLE campaign_lists (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  list_id     TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  PRIMARY KEY (campaign_id, list_id)
);
CREATE INDEX campaign_lists_by_list ON campaign_lists(list_id);

-- One version per language: what each person reads, in theirs or in the campaign's default.
CREATE TABLE campaign_versions (
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  language     TEXT NOT NULL,                         -- 'en', 'fr'…
  subject      TEXT NOT NULL DEFAULT '',
  preview      TEXT NOT NULL DEFAULT '',              -- the line inboxes show after the subject
  html         TEXT NOT NULL DEFAULT '',              -- written in the composer, cleaned; may hold {{variables}}
  text         TEXT NOT NULL DEFAULT '',              -- its plain-text version, written from the HTML
  button_label TEXT NOT NULL DEFAULT '',              -- an optional button after the content
  button_url   TEXT NOT NULL DEFAULT '',
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (campaign_id, language)
);

-- Templates people saved to start campaigns from. GentleMail's own ready templates are in the code.
CREATE TABLE campaign_templates (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  subject      TEXT NOT NULL DEFAULT '',
  preview      TEXT NOT NULL DEFAULT '',
  html         TEXT NOT NULL DEFAULT '',
  text         TEXT NOT NULL DEFAULT '',
  button_label TEXT NOT NULL DEFAULT '',
  button_url   TEXT NOT NULL DEFAULT '',
  header_image TEXT NOT NULL DEFAULT '',
  created_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

-- One row per person a campaign goes to, written when it starts. A person is claimed (sending) before their email is
-- handed to SES, and marked sent with SES's id after: someone left "sending" by a crash becomes "unknown" and is never
-- sent again, so nobody gets the same campaign twice.
CREATE TABLE campaign_sends (
  campaign_id   TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  subscriber_id TEXT NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  list_id       TEXT NOT NULL,                        -- the list named in their footer ("you subscribed to…")
  status        TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sending', 'sent', 'unknown', 'failed', 'skipped', 'cancelled')),
  language      TEXT,                                 -- the version they were sent
  message_id    TEXT NOT NULL,                        -- our Message-ID, unique to the campaign and the person
  provider_id   TEXT,                                 -- SES's message id, once sent
  error         TEXT,                                 -- why it failed or was skipped
  position      INTEGER NOT NULL,                     -- the order people are sent in
  claimed_at    INTEGER,
  sent_at       INTEGER,
  replied_at    INTEGER,                              -- their first reply
  PRIMARY KEY (campaign_id, subscriber_id)
);
CREATE INDEX campaign_sends_queue ON campaign_sends(campaign_id, status, position);
CREATE INDEX campaign_sends_by_subscriber ON campaign_sends(subscriber_id);
CREATE UNIQUE INDEX campaign_sends_by_message_id ON campaign_sends(message_id);
-- Replies quoting the Message-ID SES gave an email.
CREATE INDEX campaign_sends_by_provider_id ON campaign_sends(provider_id) WHERE provider_id IS NOT NULL;

-- A reply to a campaign, in the mailbox that received it: labelled with the campaign and the subscriber.
ALTER TABLE messages ADD COLUMN campaign_id TEXT;
ALTER TABLE messages ADD COLUMN campaign_subscriber_id TEXT;
CREATE INDEX messages_by_campaign ON messages(campaign_id) WHERE campaign_id IS NOT NULL;
