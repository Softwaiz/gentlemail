-- The Campaigns permission of an API key (PRD 36): it may list, read, write and test draft campaigns through
-- /api/v1/campaigns. Apart from mailbox and list grants; off for every key that exists.
ALTER TABLE api_keys ADD COLUMN can_campaign INTEGER NOT NULL DEFAULT 0;
