-- Senders (PRD 16, item 16): whether GentleMail created the sender's SES identity, so removing the last sender of a
-- domain deletes the identity only when GentleMail made it, never one that was in the SES account before.
ALTER TABLE senders ADD COLUMN identity_created INTEGER NOT NULL DEFAULT 0;
