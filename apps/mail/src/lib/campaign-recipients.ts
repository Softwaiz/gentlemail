/*
 * Who a campaign goes to (PRD 16, item 22): people subscribed (confirmed) on any of its lists, each once however many
 * of them they're on, minus the do-not-send list and anyone whose address bounced. Pending, unsubscribed and bounced
 * members are never counted. Written once here, in SQL, for the count shown before sending and for the rows written
 * when it starts. The lists go in as one JSON value, so any number of them is one bound value (D1 allows 100).
 *
 * No Worker imports: it takes the database, so the tests run it directly.
 */

/** People who would get a campaign sent to the lists in the JSON array bound in its place. Alias `s` is the subscriber. */
export const RECIPIENT_WHERE = `
  EXISTS (SELECT 1 FROM list_members lm WHERE lm.subscriber_id = s.id AND lm.status = 'subscribed'
          AND lm.list_id IN (SELECT value FROM json_each(?)))
  AND NOT EXISTS (SELECT 1 FROM list_members b WHERE b.subscriber_id = s.id AND b.status = 'bounced')
  AND NOT EXISTS (SELECT 1 FROM do_not_send d WHERE d.email = s.email)`;

/** How many people a campaign to these lists would reach, each counted once. */
export async function countRecipients(db: D1Database, listIds: string[]): Promise<number> {
  if (!listIds.length) return 0;
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM subscribers s WHERE ${RECIPIENT_WHERE}`).bind(JSON.stringify(listIds)).first<{ n: number }>();
  return row?.n ?? 0;
}

/** A few of them, to preview the campaign as one of them. */
export async function someRecipients(db: D1Database, listIds: string[], limit = 20) {
  if (!listIds.length) return [];
  const { results } = await db
    .prepare(`SELECT s.id, s.email, s.first_name, s.last_name, s.language, s.fields FROM subscribers s WHERE ${RECIPIENT_WHERE} ORDER BY s.email LIMIT ?`)
    .bind(JSON.stringify(listIds), limit)
    .all<{ id: string; email: string; first_name: string; last_name: string; language: string | null; fields: string }>();
  return results;
}
