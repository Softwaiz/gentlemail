-- Campaigns designed in the builder (PRD 36). The document is the design and the default language's words, as JSON
-- (src/lib/campaigns/document/); NULL for a campaign written in the editor before the builder, which is sent as it
-- was. Each other language keeps only its own words, by block (`words`, JSON), and its subject and preview as before.
ALTER TABLE campaigns ADD COLUMN document TEXT;
ALTER TABLE campaign_versions ADD COLUMN words TEXT;
