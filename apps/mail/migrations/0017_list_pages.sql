-- Public list pages (PRD 16): subscribe, confirm and unsubscribe without signing in.

-- Someone asked on the subscribe page to join a list, and was sent a confirmation link. The link only works while
-- this row exists (a week), so an old link can't put back someone who left since. Until they confirm, the address
-- and what they typed are kept here only: no subscriber or list member is created or changed, so a stranger typing
-- an address (even an erased one) adds nobody.
CREATE TABLE subscribe_requests (
  id            TEXT PRIMARY KEY,                -- in the signed confirmation link
  list_id       TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  email         TEXT NOT NULL,
  first_name    TEXT NOT NULL DEFAULT '',
  last_name     TEXT NOT NULL DEFAULT '',
  language      TEXT,
  created_at    INTEGER NOT NULL,
  confirmed_at  INTEGER,                         -- clicked: the link then says "already subscribed"
  UNIQUE (list_id, email)
);
CREATE INDEX subscribe_requests_by_email ON subscribe_requests(email);

-- Counters for rate limits on the public pages, one row per key and time window. Old windows are purged hourly.
CREATE TABLE rate_counts (
  key          TEXT NOT NULL,                  -- what is counted: "subscribe:ip:<hash>", "subscribe:list:<id>"…
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
