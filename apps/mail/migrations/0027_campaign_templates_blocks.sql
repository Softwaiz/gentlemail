-- The email builder's templates and saved blocks (PRD 36, phase 3). A saved template can hold a design (the document,
-- as campaigns.document, in the template's one language). A saved block is one row or block of a design, kept to drop
-- into any campaign. Their images are copies of their own, kept in the bucket under their id.
ALTER TABLE campaign_templates ADD COLUMN document TEXT;

CREATE TABLE campaign_blocks (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  item       TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
