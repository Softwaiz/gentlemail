-- Campaigns, shared ground (PRD 16): who campaigns and confirmation emails are sent from, and who is never sent to.
-- Nothing here sends mail yet.

-- A From address on a domain verified in Amazon SES, such as news@news.example.com.
CREATE TABLE senders (
  id           TEXT PRIMARY KEY,
  email        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name         TEXT NOT NULL DEFAULT '',         -- the From name: "GentleMail updates"
  domain       TEXT NOT NULL COLLATE NOCASE,     -- the SES identity: news.example.com
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'failed')),
  dns          TEXT NOT NULL DEFAULT '[]',       -- JSON: the records to add (DKIM CNAMEs, MAIL FROM MX and SPF), as SES gave them
  checked_at   INTEGER,                          -- when SES was last asked about it
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

-- The sender a list's confirmation emails come from, and its campaigns' default sender.
ALTER TABLE lists ADD COLUMN sender_id TEXT REFERENCES senders(id) ON DELETE SET NULL;

-- Addresses nothing is sent to, on any list: they bounced for good, complained, or an admin added them.
CREATE TABLE do_not_send (
  email      TEXT PRIMARY KEY COLLATE NOCASE,    -- lowercased
  reason     TEXT NOT NULL CHECK (reason IN ('bounce', 'complaint', 'manual')),
  detail     TEXT NOT NULL DEFAULT '',           -- what SES said (the bounce's diagnostic), or the admin's note
  created_at INTEGER NOT NULL
);
