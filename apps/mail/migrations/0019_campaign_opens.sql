-- Opens (PRD 16, item 28): off by default, a switch per campaign. With it on, each email loads its header image (or an
-- invisible 1×1 image) from an address of its own, /o/<token>, and the first load is recorded on that person's row.
ALTER TABLE campaigns ADD COLUMN track_opens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaign_sends ADD COLUMN opened_at INTEGER;                       -- the first time their email's image loaded
ALTER TABLE campaign_sends ADD COLUMN open_count INTEGER NOT NULL DEFAULT 0;   -- how many times it loaded
