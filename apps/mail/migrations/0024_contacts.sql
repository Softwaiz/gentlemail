-- People saved from a mailbox's mail. A contact belongs to the mailbox it was saved from.
CREATE TABLE contacts (
  id              TEXT PRIMARY KEY,
  mailbox_id      TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  search          TEXT NOT NULL,               -- the name in small letters, without accents, with a space before it
  phone           TEXT NOT NULL DEFAULT '',
  company         TEXT NOT NULL DEFAULT '',
  company_search  TEXT NOT NULL DEFAULT '',    -- the company, written as `search` is
  note            TEXT NOT NULL DEFAULT '',
  created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL,               -- still shown once that person is gone
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX contacts_mailbox ON contacts(mailbox_id, search);

-- A contact's addresses: an address is in one contact per mailbox.
CREATE TABLE contact_addresses (
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  email      TEXT NOT NULL COLLATE NOCASE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (mailbox_id, email)
);
CREATE INDEX contact_addresses_contact ON contact_addresses(contact_id);

-- Who sees a mailbox's contacts, besides the people who can open it: nobody ('members'), everyone who signs in
-- ('everyone'), or the people in contact_viewers ('people').
ALTER TABLE mailboxes ADD COLUMN contacts_for TEXT NOT NULL DEFAULT 'members';

CREATE TABLE contact_viewers (
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (mailbox_id, user_id)
);
CREATE INDEX contact_viewers_user ON contact_viewers(user_id);

-- The addresses a mailbox wrote to, suggested while composing even when they aren't contacts.
CREATE TABLE written_to (
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  email      TEXT NOT NULL COLLATE NOCASE,
  name       TEXT NOT NULL DEFAULT '',
  last_at    INTEGER NOT NULL,
  PRIMARY KEY (mailbox_id, email)
);

-- Mail sent before this.
INSERT INTO written_to (mailbox_id, email, name, last_at)
SELECT mailbox_id, email, MAX(name), MAX(date) FROM (
  SELECT m.mailbox_id, lower(json_extract(a.value, '$.address')) AS email, COALESCE(json_extract(a.value, '$.name'), '') AS name, m.date
    FROM messages m, json_each(CASE WHEN json_valid(m.to_json) THEN m.to_json ELSE '[]' END) a WHERE m.direction = 'out'
  UNION ALL
  SELECT m.mailbox_id, lower(json_extract(a.value, '$.address')), COALESCE(json_extract(a.value, '$.name'), ''), m.date
    FROM messages m, json_each(CASE WHEN json_valid(m.cc_json) THEN m.cc_json ELSE '[]' END) a WHERE m.direction = 'out'
  UNION ALL
  SELECT m.mailbox_id, lower(json_extract(a.value, '$.address')), COALESCE(json_extract(a.value, '$.name'), ''), m.date
    FROM messages m, json_each(CASE WHEN json_valid(m.bcc_json) THEN m.bcc_json ELSE '[]' END) a WHERE m.direction = 'out'
) WHERE email IS NOT NULL AND email != '' GROUP BY mailbox_id, email;

-- A contact's page lists the mail exchanged with their addresses: what came from them, and, message by message, who
-- each one sent from here went to.
CREATE INDEX messages_from ON messages(from_addr COLLATE NOCASE) WHERE direction = 'in';

CREATE TABLE sent_to (
  email      TEXT NOT NULL COLLATE NOCASE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (email, message_id)
) WITHOUT ROWID;
CREATE INDEX sent_to_message ON sent_to(message_id);

-- Mail sent before this.
INSERT OR IGNORE INTO sent_to (email, message_id)
SELECT email, id FROM (
  SELECT lower(json_extract(a.value, '$.address')) AS email, m.id
    FROM messages m, json_each(CASE WHEN json_valid(m.to_json) THEN m.to_json ELSE '[]' END) a WHERE m.direction = 'out'
  UNION ALL
  SELECT lower(json_extract(a.value, '$.address')), m.id
    FROM messages m, json_each(CASE WHEN json_valid(m.cc_json) THEN m.cc_json ELSE '[]' END) a WHERE m.direction = 'out'
  UNION ALL
  SELECT lower(json_extract(a.value, '$.address')), m.id
    FROM messages m, json_each(CASE WHEN json_valid(m.bcc_json) THEN m.bcc_json ELSE '[]' END) a WHERE m.direction = 'out'
) WHERE email IS NOT NULL AND email != '';

-- Contacts through the API and AI assistants: two permissions of their own on each mailbox. Keys and assistants that exist get neither.
ALTER TABLE api_key_grants ADD COLUMN can_contacts_read INTEGER NOT NULL DEFAULT 0;
ALTER TABLE api_key_grants ADD COLUMN can_contacts_write INTEGER NOT NULL DEFAULT 0;
