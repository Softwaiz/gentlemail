-- Notifications on phones and computers (Web Push).
-- IF NOT EXISTS: a server that ran this pull request before it was numbered 0021 already has these tables.

-- One row per browser or installed app that said yes to notifications.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint     TEXT NOT NULL UNIQUE,            -- the push service address of that browser
  p256dh       TEXT NOT NULL,                   -- its public key (base64url)
  auth         TEXT NOT NULL,                   -- its auth secret (base64url)
  label        TEXT NOT NULL DEFAULT '',        -- "Chrome on Android", from its user agent
  active       INTEGER NOT NULL DEFAULT 1,      -- 0 = paused on this device
  created_at   INTEGER NOT NULL,
  last_sent_at INTEGER,
  last_error   TEXT
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id);

-- A person's notification settings, for every mailbox. No row = the defaults.
CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preview     INTEGER NOT NULL DEFAULT 1,       -- 1 = show sender and subject; 0 = only "New message in …"
  quiet_start INTEGER,                          -- minutes after midnight; NULL = no quiet hours
  quiet_end   INTEGER,
  time_zone   TEXT,                             -- IANA name, from the browser ("Europe/Paris")
  updated_at  INTEGER NOT NULL
);

-- What a person is told about, for one mailbox. No row = every message that reaches the inbox for a
-- member, nothing for an admin who isn't one.
CREATE TABLE IF NOT EXISTS notification_rules (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  mode       TEXT NOT NULL DEFAULT 'all' CHECK (mode IN ('all', 'important', 'none')),
  senders    TEXT NOT NULL DEFAULT '',          -- important senders, one per line: jane@example.com or @example.com
  keywords   TEXT NOT NULL DEFAULT '',          -- important words in the subject, one per line
  replies    INTEGER NOT NULL DEFAULT 1,        -- 1 = a reply in a conversation this mailbox wrote in is important
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, mailbox_id)
);

-- Conversations a person asked not to be notified about.
CREATE TABLE IF NOT EXISTS muted_threads (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  thread_id  TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, mailbox_id, thread_id)
);
