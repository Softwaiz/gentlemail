-- The Lists permission on API keys: read and/or write on every list (list_id = '') or on one list. It's separate
-- from the mailbox grants: a key that adds signups to a list can't touch mail, and a mail key can't touch lists.
CREATE TABLE api_key_list_grants (
  key_id    TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  list_id   TEXT NOT NULL DEFAULT '',  -- lists.id, or '' for every list, now and later
  can_read  INTEGER NOT NULL DEFAULT 0,
  can_write INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key_id, list_id)
);
CREATE INDEX api_key_list_grants_list ON api_key_list_grants(list_id);
