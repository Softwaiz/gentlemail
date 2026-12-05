-- Lists people subscribe to (newsletters) and their subscribers. Lists belong to the whole instance.
-- Campaigns sent to them come later; nothing here sends mail.

-- Who may see and manage lists and subscribers, besides admins (who always can).
ALTER TABLE users ADD COLUMN can_campaign INTEGER NOT NULL DEFAULT 0;

CREATE TABLE lists (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',       -- shown on its subscribe page
  confirm     INTEGER NOT NULL DEFAULT 1,     -- people who subscribe on the page confirm by email first
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- Extra fields a list keeps about its subscribers (company, plan…), used as variables in campaigns.
CREATE TABLE list_fields (
  list_id  TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  key      TEXT NOT NULL,                      -- the variable's name: {{company}}
  label    TEXT NOT NULL,
  type     TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'number', 'date')),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (list_id, key)
);

-- One row per person on the instance, whatever lists they're on.
CREATE TABLE subscribers (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  first_name TEXT NOT NULL DEFAULT '',
  last_name  TEXT NOT NULL DEFAULT '',
  language   TEXT,                             -- 'en', 'fr'… or NULL: campaigns send their default version
  fields     TEXT NOT NULL DEFAULT '{}',       -- JSON: the values of list fields, by key
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- A person's place on one list. Someone who left stays, marked, so they're never added back by mistake.
CREATE TABLE list_members (
  list_id       TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  subscriber_id TEXT NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  status        TEXT NOT NULL CHECK (status IN ('pending', 'subscribed', 'unsubscribed', 'bounced')),
  source        TEXT NOT NULL CHECK (source IN ('page', 'api', 'import', 'manual')),
  joined_at     INTEGER,                       -- when they became subscribed
  left_at       INTEGER,                       -- when they unsubscribed or bounced
  left_via      TEXT,                          -- 'link', 'header', 'api', 'manual', 'bounce'
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (list_id, subscriber_id)
);
CREATE INDEX list_members_by_status ON list_members(list_id, status, created_at);
CREATE INDEX list_members_by_subscriber ON list_members(subscriber_id);

-- People erased at their request: only a hash of the address is kept, so an import or the API can't add them again.
CREATE TABLE erased_subscribers (
  email_hash TEXT PRIMARY KEY,                 -- SHA-256 of the lowercased address
  erased_at  INTEGER NOT NULL
);
