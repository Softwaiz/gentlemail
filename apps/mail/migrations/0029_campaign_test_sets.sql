-- Test values (PRD 37, amendment 2): named sets of values a campaign's email is tried with in the builder and in Send
-- a test ("Pro in Paris", "No orders"). `data` is a JSON object, a person's details and fields in one: at most 64 KB
-- and 20 sets a campaign, checked by the app. Never sent to anyone; deleted with their campaign.
CREATE TABLE campaign_test_sets (
  id          TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  data        TEXT NOT NULL,
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX campaign_test_sets_campaign ON campaign_test_sets (campaign_id, created_at);
