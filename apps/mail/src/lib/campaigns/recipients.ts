/*
 * Who a campaign goes to (PRD 16, item 22): people subscribed (confirmed) on any of its lists, each once however many
 * of them they're on, minus the do-not-send list and anyone whose address bounced. Pending, unsubscribed and bounced
 * members are never counted. Written once here, in SQL, for the count shown before sending and for the rows written
 * when it starts. The lists go in as one JSON value, so any number of them is one bound value (D1 allows 100).
 *
 * No Worker imports: it takes the database, so the tests run it directly.
 */
import { type Condition, conditionsWhere, fieldsOf } from "./conditions.ts";

/** People who would get a campaign sent to the lists in the JSON array bound in its place. Alias `s` is the subscriber. */
export const RECIPIENT_WHERE = `
  EXISTS (SELECT 1 FROM list_members lm WHERE lm.subscriber_id = s.id AND lm.status = 'subscribed'
          AND lm.list_id IN (SELECT value FROM json_each(?)))
  AND NOT EXISTS (SELECT 1 FROM list_members b WHERE b.subscriber_id = s.id AND b.status = 'bounced')
  AND NOT EXISTS (SELECT 1 FROM do_not_send d WHERE d.email = s.email)`;

/**
 * The WHERE for a campaign to these lists with these conditions (PRD 19): who's on the lists, then only those
 * matching every condition whose field is on them. Its first bound value is the lists.
 */
export async function recipientsWhere(db: D1Database, listIds: string[], conditions: Condition[] = []): Promise<{ sql: string; binds: unknown[] }> {
  const lists = JSON.stringify(listIds);
  if (!conditions.length) return { sql: RECIPIENT_WHERE, binds: [lists] };
  const match = conditionsWhere(conditions, await fieldsOf(db, listIds));
  return match.sql ? { sql: `${RECIPIENT_WHERE} AND ${match.sql}`, binds: [lists, ...match.binds] } : { sql: RECIPIENT_WHERE, binds: [lists] };
}

/** How many people a campaign to these lists (and matching these conditions) would reach, each counted once. */
export async function countRecipients(db: D1Database, listIds: string[], conditions: Condition[] = []): Promise<number> {
  if (!listIds.length) return 0;
  const where = await recipientsWhere(db, listIds, conditions);
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM subscribers s WHERE ${where.sql}`).bind(...where.binds).first<{ n: number }>();
  return row?.n ?? 0;
}

/** A few of them, to preview the campaign as one of them: who they are, without their fields (Data ones can be big). */
export async function someRecipients(db: D1Database, listIds: string[], limit = 20, conditions: Condition[] = []) {
  if (!listIds.length) return [];
  const where = await recipientsWhere(db, listIds, conditions);
  const { results } = await db
    .prepare(`SELECT s.id, s.email, s.first_name, s.last_name, s.language FROM subscribers s WHERE ${where.sql} ORDER BY s.email LIMIT ?`)
    .bind(...where.binds, limit)
    .all<{ id: string; email: string; first_name: string; last_name: string; language: string | null }>();
  return results;
}

/** A person the preview can be shown as. */
export type PreviewPerson = { value: string; label: string };

export const personOption = (s: { id: string; email: string; first_name: string; last_name: string }): PreviewPerson => {
  const name = [s.first_name, s.last_name].filter(Boolean).join(" ");
  return { value: s.id, label: name ? `${name} <${s.email}>` : s.email };
};
