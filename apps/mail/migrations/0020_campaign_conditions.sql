-- Segments (PRD 19): a campaign goes only to the people on its lists who match all of its conditions.
-- A condition is [field] [operator] [value]: a field of the campaign's lists (its key), or '@language' / '@email'.
-- The value is JSON: a string, or an array of strings for 'one_of'. A condition whose field isn't on the lists any
-- more is kept, and ignored when counting and sending.
CREATE TABLE campaign_conditions (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  field       TEXT NOT NULL,
  operator    TEXT NOT NULL,
  value       TEXT NOT NULL DEFAULT '""',
  PRIMARY KEY (campaign_id, position)
);
