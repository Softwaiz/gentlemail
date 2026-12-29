import type { OpenClaim } from "../lists/links";

/*
 * Opens (PRD 16, item 28), off unless a campaign turns them on. Each email of such a campaign loads its header image,
 * or an invisible 1×1 image when it has none, from /o/<token>, an address of its own. The first load is recorded on
 * that person's row in campaign_sends, and every load is counted. It's approximate, and the campaign page says so:
 * Apple Mail loads images in advance, Gmail loads them once through its proxy, many apps block them.
 */

/** A transparent 1×1 GIF. */
export const PIXEL = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));

/**
 * Records one load of a person's image: the first time it happened, and one more in the count. Only for someone the
 * campaign was sent to (or may have been), and only while the campaign records opens.
 */
export async function recordOpen(db: D1Database, c: OpenClaim, at: number) {
  await db
    .prepare(
      `UPDATE campaign_sends SET opened_at = COALESCE(opened_at, ?), open_count = open_count + 1
       WHERE campaign_id = ? AND subscriber_id = ? AND status IN ('sent', 'unknown') AND (SELECT track_opens FROM campaigns WHERE id = ?) = 1`,
    )
    .bind(at, c.campaignId, c.subscriberId, c.campaignId)
    .run();
}

/** How many people opened a campaign (at least once), of those it was sent to. */
export async function openedCount(db: D1Database, campaignId: string): Promise<number> {
  return (await db.prepare("SELECT COUNT(*) AS n FROM campaign_sends WHERE campaign_id = ? AND opened_at IS NOT NULL").bind(campaignId).first<{ n: number }>())?.n ?? 0;
}

/**
 * Whether a list's emails may record when they're opened: some campaign to it has opens turned on. The subscribe page
 * says so (item 29), so people know before they subscribe.
 */
export async function listTracksOpens(db: D1Database, listId: string): Promise<boolean> {
  return !!(await db
    .prepare("SELECT 1 AS yes FROM campaign_lists cl JOIN campaigns c ON c.id = cl.campaign_id WHERE cl.list_id = ? AND c.track_opens = 1 LIMIT 1")
    .bind(listId)
    .first());
}

/**
 * The address every email of this campaign would load from without opens: what /o/ answers with. A designed campaign
 * (PRD 36) has no header image: an open of one that had no upload is the invisible image, never the image (or the
 * outside address) kept from before it was designed.
 */
export const campaignImageOf = (db: D1Database, campaignId: string) =>
  db
    .prepare("SELECT id, CASE WHEN document IS NULL THEN header_image ELSE '' END AS header_image FROM campaigns WHERE id = ?")
    .bind(campaignId)
    .first<{ id: string; header_image: string }>();
