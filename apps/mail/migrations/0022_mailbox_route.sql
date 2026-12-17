-- How each mailbox's mail goes out: 'cloudflare' (Email Sending) or 'ses' (the connected Amazon SES account). No CHECK:
-- SQLite can't change one without rebuilding the table, and more ways may come. The app checks it.
ALTER TABLE mailboxes ADD COLUMN send_via TEXT NOT NULL DEFAULT 'cloudflare';

-- The route a sent message really took (NULL: received, or sent before this), and why it wasn't the mailbox's own.
ALTER TABLE messages ADD COLUMN sent_via TEXT;
ALTER TABLE messages ADD COLUMN fallback_reason TEXT;

CREATE INDEX messages_sent_via ON messages(sent_via, date) WHERE sent_via = 'ses';
CREATE INDEX messages_fallback ON messages(date) WHERE fallback_reason IS NOT NULL;
