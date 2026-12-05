-- Public list pages (PRD 16): subscribe, confirm and unsubscribe without signing in.

-- Someone asked on the subscribe page to join a list and hasn't clicked the confirmation link yet. The link only
-- works while this row exists (a week), so an old link can't put back someone who left since. What they typed is
-- kept here and applied once they confirm: an unconfirmed request never changes a subscriber's details.
CREATE TABLE subscribe_requests (
  list_id       TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  subscriber_id TEXT NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  first_name    TEXT NOT NULL DEFAULT '',
  last_name     TEXT NOT NULL DEFAULT '',
  language      TEXT,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (list_id, subscriber_id)
);

-- Counters for rate limits on the public pages, one row per key and time window. Old windows are purged hourly.
CREATE TABLE rate_counts (
  key          TEXT NOT NULL,                  -- what is counted: "subscribe:ip:<hash>", "subscribe:list:<id>"…
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
