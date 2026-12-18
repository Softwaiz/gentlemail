-- A sender made because a mailbox sends through SES, not added for campaigns: only people who can open that mailbox may
-- send campaigns from it. Adding the address under Campaigns → Settings → Senders opens it to everyone with that right.
ALTER TABLE senders ADD COLUMN for_mailbox INTEGER NOT NULL DEFAULT 0;

-- Builds from before this release made such senders without the mark: those no list or campaign uses.
UPDATE senders SET for_mailbox = 1
WHERE email IN (SELECT lower(address) FROM mailboxes WHERE send_via = 'ses')
  AND id NOT IN (SELECT sender_id FROM lists WHERE sender_id IS NOT NULL)
  AND id NOT IN (SELECT sender_id FROM campaigns WHERE sender_id IS NOT NULL);
