-- Drafts: what a person is writing, saved as they write. Private to the writer: only user_id reads it.
CREATE TABLE drafts (
  id          TEXT PRIMARY KEY,
  mailbox_id  TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode        TEXT,                              -- 'reply', 'forward', or NULL for a new message
  original_id TEXT,                              -- the message replied to or forwarded (it may be deleted since)
  thread_id   TEXT,                              -- a reply's conversation, where the draft is shown
  to_text     TEXT NOT NULL DEFAULT '',          -- recipients as typed
  cc_text     TEXT NOT NULL DEFAULT '',
  bcc_text    TEXT NOT NULL DEFAULT '',
  subject     TEXT NOT NULL DEFAULT '',
  html        TEXT NOT NULL DEFAULT '',          -- the composer's HTML, cleaned as for sending
  body        TEXT NOT NULL DEFAULT '',          -- plain text: from html, or typed in the editor's plain fallback
  signature   INTEGER NOT NULL DEFAULT 1,        -- add the mailbox's signature
  version     INTEGER NOT NULL DEFAULT 1,        -- +1 on each save, so two windows don't overwrite each other
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER                            -- deleted from the list: hidden, removed for good a few minutes later (until then, Undo)
);
CREATE INDEX drafts_by_writer ON drafts(mailbox_id, user_id, updated_at);
CREATE INDEX drafts_by_thread ON drafts(mailbox_id, thread_id);
CREATE INDEX drafts_deleted ON drafts(deleted_at) WHERE deleted_at IS NOT NULL;

-- Files attached to a draft, uploaded when added (storage key drafts/<mailbox>/<draft>/<id>).
CREATE TABLE draft_files (
  id           TEXT PRIMARY KEY,
  draft_id     TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  filename     TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  r2_key       TEXT NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL
);
CREATE INDEX draft_files_by_draft ON draft_files(draft_id);
