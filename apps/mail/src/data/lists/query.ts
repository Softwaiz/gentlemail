import { and, count, eq, getTableColumns, inArray, ne, type SQL, sql } from "drizzle-orm";
import { type Counts, type ListField, type ListRow, type MemberRow, type MemberStatus, PAGE_SIZE, normalizeEmail } from "@/lib/lists";
import { chunks } from "@/lib/util";
import { db } from "../db";
import { likeText } from "../rows";
import { erasedSubscribers, listFields, listMembers, lists, subscribeRequests, subscribers } from "../schema";

/*
 * Lists, their fields and who is on them. Lists belong to the whole instance. Writes are in mutation.ts. Deciding
 * who may be added, confirmed or kept off a list (someone who left is never put back by the operator) is
 * lib/lists/, which reads and writes through these two classes.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 *
 * A person on a list is read as SQL (SUBSCRIBER, and LIGHT with its JSON functions): the same columns of two tables for
 * every read of them, and their fields measured in SQL so a big one isn't read.
 */

export type ListWithCounts = ListRow & { counts: Counts };
/** Someone asking, on a list's public page, to be subscribed once they confirm by email. */
export type SubscribeRequest = Omit<typeof subscribeRequests.$inferSelect, "list_id">;
/** What the unsubscribe page needs about someone on a list. */
export type Leaving = { email: string; language: string | null; status: MemberStatus; name: string; sender_id: string | null };
type Named = { id: string; name: string };
type StatusCount = { status: MemberStatus; n: number };
/** `clamp`: a page past the end shows the last one. */
type Search = { q?: string; status?: MemberStatus | null; page?: number; limit?: number; clamp?: boolean; light?: boolean };

const SUBSCRIBER = `SELECT s.id, s.email, s.first_name, s.last_name, s.language, s.fields,
    lm.status, lm.source, lm.joined_at, lm.left_at, lm.left_via, lm.created_at
  FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id`;

/** A value read whole in a light read: text, a number, true, false, at most this long. Anything bigger is a preview. */
export const LIGHT_MAX = 4000;
const big = `(type IN ('object', 'array') OR (type = 'text' AND length(value) > ${LIGHT_MAX}))`;
const asJson = "CASE WHEN type IN ('object', 'array') THEN value ELSE json_quote(value) END";
/**
 * The same, for reads of many people at once (a page, an export, webhooks): a person's fields can hold up to a
 * database row of Data, too much to read for a hundred people in one Worker. `fields` keeps the short values;
 * `big` has, for each other one, its size and the start of its JSON: what a page shows of it.
 */
const LIGHT = SUBSCRIBER.replace(
  "s.fields,",
  `(SELECT json_group_object(key, CASE type WHEN 'true' THEN json('true') WHEN 'false' THEN json('false') WHEN 'null' THEN json('null') ELSE value END)
     FROM json_each(s.fields) WHERE NOT ${big}) AS fields,
   (SELECT json_group_object(key, json_object('bytes', length(CAST(${asJson} AS BLOB)), 'head', substr(${asJson}, 1, ${LIGHT_MAX})))
     FROM json_each(s.fields) WHERE ${big}) AS big,`,
);

/** Who a search of a list's people finds: its status and words. */
function searchWhere(listId: string, opts: Search): SQL {
  const q = opts.q?.trim();
  const like = `%${likeText(q ?? "")}%`;
  return sql.join(
    [
      sql`lm.list_id = ${listId}`,
      ...(opts.status ? [sql`lm.status = ${opts.status}`] : []),
      ...(q
        ? [sql`(s.email LIKE ${like} ESCAPE '\\' OR s.first_name LIKE ${like} ESCAPE '\\' OR s.last_name LIKE ${like} ESCAPE '\\' OR (s.first_name || ' ' || s.last_name) LIKE ${like} ESCAPE '\\')`]
        : []),
    ],
    sql` AND `,
  );
}

/** A person on a list, read whole (SUBSCRIBER) or light (LIGHT). */
const read = (light = false) => sql.raw(light ? LIGHT : SUBSCRIBER);

const noOne = (): Counts => ({ subscribed: 0, pending: 0, unsubscribed: 0, bounced: 0 });

export class ListQuery {
  /* ---------- Lists ---------- */

  /** Every list with how many people are in each status, by name. */
  static async list(): Promise<ListWithCounts[]> {
    const [all, counts] = await Promise.all([
      db.select().from(lists).orderBy(sql`${lists.name} COLLATE NOCASE`),
      db.select({ list_id: listMembers.list_id, status: listMembers.status, n: count() }).from(listMembers).groupBy(listMembers.list_id, listMembers.status),
    ]);
    const byList = new Map<string, Counts>();
    for (const c of counts) {
      const k = byList.get(c.list_id) ?? noOne();
      k[c.status] = c.n;
      byList.set(c.list_id, k);
    }
    return all.map((l) => ({ ...l, counts: byList.get(l.id) ?? noOne() }));
  }

  /** Every list's name, in order. */
  static async names(): Promise<Named[]> {
    return db.select({ id: lists.id, name: lists.name }).from(lists).orderBy(sql`${lists.name} COLLATE NOCASE`);
  }

  /** Whether there's any list yet. */
  static async any(): Promise<boolean> {
    return !!(await db.select({ id: lists.id }).from(lists).limit(1).get());
  }

  static async exists(id: string): Promise<boolean> {
    return !!(await db.select({ id: lists.id }).from(lists).where(eq(lists.id, id)).get());
  }

  static async get(id: string): Promise<ListRow | null> {
    return (await db.select().from(lists).where(eq(lists.id, id)).get()) ?? null;
  }

  /** How many of a list's people are in each status. */
  static async counts(id: string): Promise<Counts> {
    const counts = noOne();
    for (const r of await db.select({ status: listMembers.status, n: count() }).from(listMembers).where(eq(listMembers.list_id, id)).groupBy(listMembers.status))
      counts[r.status] = r.n;
    return counts;
  }

  /* ---------- Fields ---------- */

  static async fields(id: string): Promise<ListField[]> {
    return db
      .select({ key: listFields.key, label: listFields.label, type: listFields.type, position: listFields.position })
      .from(listFields)
      .where(eq(listFields.list_id, id))
      .orderBy(listFields.position, listFields.key);
  }

  /** The fields of every list. */
  static async allFields(): Promise<(Omit<ListField, "position"> & { list_id: string })[]> {
    return db
      .select({ list_id: listFields.list_id, key: listFields.key, label: listFields.label, type: listFields.type })
      .from(listFields)
      .orderBy(listFields.position, listFields.key);
  }

  /* ---------- Subscribers ---------- */

  /** A page of a list's subscribers, newest first, optionally searched (email or name) and filtered by status. */
  static async subscribers(listId: string, opts: Search): Promise<{ rows: MemberRow[]; total: number; page: number }> {
    const filter = searchWhere(listId, opts);
    const size = Math.min(100, Math.max(1, Math.floor(opts.limit ?? PAGE_SIZE)));
    const counted = await db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id WHERE ${filter}`);
    const total = counted?.n ?? 0;
    // On screen, a page past the end (the last people on it just left, or an old link) shows the last page. The API
    // (clamp: false) answers an empty page, which is how a client paging through knows it's done.
    const asked = Math.max(1, Math.floor(opts.page ?? 1));
    const page = opts.clamp === false ? asked : Math.min(asked, Math.max(1, Math.ceil(total / size)));
    const found = await db.all<MemberRow>(sql`${read(opts.light)} WHERE ${filter} ORDER BY lm.created_at DESC, s.email LIMIT ${size} OFFSET ${(page - 1) * size}`);
    return { rows: found, total, page };
  }

  /** How many bytes of fields a page of people holds, measured without reading them: whether it can be read whole. */
  static async pageBytes(listId: string, opts: Search): Promise<number> {
    const size = Math.min(100, Math.max(1, Math.floor(opts.limit ?? PAGE_SIZE)));
    const page = Math.max(1, Math.floor(opts.page ?? 1));
    const r = await db.get<{ n: number }>(
      sql`SELECT COALESCE(SUM(n), 0) AS n FROM (SELECT length(CAST(s.fields AS BLOB)) AS n FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id
          WHERE ${searchWhere(listId, opts)} ORDER BY lm.created_at DESC, s.email LIMIT ${size} OFFSET ${(page - 1) * size})`,
    );
    return r?.n ?? 0;
  }

  /** One person on a list; null if they aren't on it. */
  static async subscriber(listId: string, id: string): Promise<MemberRow | null> {
    return (await db.get<MemberRow>(sql`${read()} WHERE lm.list_id = ${listId} AND s.id = ${id}`)) ?? null;
  }

  /** One person on a list, by their address; null if they aren't on it. */
  static async subscriberByEmail(listId: string, email: string): Promise<MemberRow | null> {
    return (await db.get<MemberRow>(sql`${read()} WHERE lm.list_id = ${listId} AND s.email = ${normalizeEmail(email)}`)) ?? null;
  }

  /** Those of these people (any number of ids) who are on a list, in no particular order. */
  static async subscribersById(listId: string, ids: string[], { light = false }: { light?: boolean } = {}): Promise<MemberRow[]> {
    const found: MemberRow[] = [];
    for (const part of chunks([...new Set(ids)]))
      found.push(...(await db.all<MemberRow>(sql`${read(light)} WHERE lm.list_id = ${listId} AND s.id IN ${part}`)));
    return found;
  }

  /** The next 100 people on a list after this id ("" for the first), by id: to read them all, a part at a time. */
  static async subscribersAfter(listId: string, id: string): Promise<MemberRow[]> {
    return db.all<MemberRow>(sql`${read(true)} WHERE lm.list_id = ${listId} AND lm.subscriber_id > ${id} ORDER BY lm.subscriber_id LIMIT 100`);
  }

  /* ---------- For adding, confirming and leaving (lib/lists/) ---------- */

  /** Which of these erasure hashes are kept (any number): the people who asked to be erased. */
  static async erased(hashes: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    for (const part of chunks([...new Set(hashes)]))
      for (const r of await db.select({ email_hash: erasedSubscribers.email_hash }).from(erasedSubscribers).where(inArray(erasedSubscribers.email_hash, part)))
        found.add(r.email_hash);
    return found;
  }

  /**
   * For each of these people who exists already, how many bytes of their fields stay when the given keys are
   * replaced: measured in SQL, so the values themselves (up to a database row) aren't read. One statement for
   * everyone, with one bound value: who they are and which keys, as JSON.
   */
  static async fieldsKept(people: { email: string; keys: string[] }[]): Promise<Map<string, number>> {
    const found = new Map<string, number>();
    if (!people.length) return found;
    for (const row of await db.all<{ email: string; kept: number }>(
      sql`SELECT s.email, length(CAST(s.fields AS BLOB)) - COALESCE((SELECT SUM(length(CAST(json_quote(f.value) AS BLOB)) + length(CAST(f.key AS BLOB)) + 4)
            FROM json_each(s.fields) f WHERE f.key IN (SELECT value FROM json_each(p.value, '$.keys'))), 0) AS kept
          FROM json_each(${JSON.stringify(people)}) p JOIN subscribers s ON s.email = json_extract(p.value, '$.email')`,
    ))
      found.set(row.email, row.kept);
    return found;
  }

  /** The status on a list of those of these addresses (any number) who are on it. */
  static async statuses(listId: string, emails: string[]): Promise<Map<string, MemberStatus>> {
    const found = new Map<string, MemberStatus>();
    for (const part of chunks([...new Set(emails)]))
      for (const r of await db
        .select({ email: subscribers.email, status: listMembers.status })
        .from(subscribers)
        .innerJoin(listMembers, and(eq(listMembers.subscriber_id, subscribers.id), eq(listMembers.list_id, listId)))
        .where(inArray(subscribers.email, part)))
        found.set(r.email, r.status);
    return found;
  }

  /** Whoever has this address, on the list or not: `status` is null when they aren't on it. */
  static async person(listId: string, email: string): Promise<{ id: string; language: string | null; status: MemberStatus | null } | null> {
    const row = await db
      .select({ id: subscribers.id, language: subscribers.language, status: listMembers.status })
      .from(subscribers)
      .leftJoin(listMembers, and(eq(listMembers.subscriber_id, subscribers.id), eq(listMembers.list_id, listId)))
      .where(eq(subscribers.email, email))
      .get();
    return row ?? null;
  }

  /** Whether someone other than this subscriber has the address. */
  static async emailTaken(email: string, exceptId: string): Promise<boolean> {
    return !!(await db.select({ id: subscribers.id }).from(subscribers).where(and(eq(subscribers.email, email), ne(subscribers.id, exceptId))).get());
  }

  static async subscriberExists(id: string): Promise<boolean> {
    return !!(await db.select({ id: subscribers.id }).from(subscribers).where(eq(subscribers.id, id)).get());
  }

  /** A subscriber's address, whatever lists they're on; null if they're gone. */
  static async subscriberEmail(id: string): Promise<string | null> {
    return (await db.select({ email: subscribers.email }).from(subscribers).where(eq(subscribers.id, id)).get())?.email ?? null;
  }

  /** The id of a request already made for this address on this list, kept so a link sent earlier keeps working. */
  static async requestId(listId: string, email: string): Promise<string | null> {
    const row = await db
      .select({ id: subscribeRequests.id })
      .from(subscribeRequests)
      .where(and(eq(subscribeRequests.list_id, listId), eq(subscribeRequests.email, email)))
      .get();
    return row?.id ?? null;
  }

  static async request(id: string, listId: string): Promise<SubscribeRequest | null> {
    const { list_id, ...columns } = getTableColumns(subscribeRequests);
    return (await db.select(columns).from(subscribeRequests).where(and(eq(subscribeRequests.id, id), eq(list_id, listId))).get()) ?? null;
  }

  /** Someone on a list, with the list's name and sender, for its unsubscribe page; null if they aren't on it. */
  static async leaving(listId: string, subscriberId: string): Promise<Leaving | null> {
    const row = await db
      .select({ email: subscribers.email, language: subscribers.language, status: listMembers.status, name: lists.name, sender_id: lists.sender_id })
      .from(listMembers)
      .innerJoin(subscribers, eq(subscribers.id, listMembers.subscriber_id))
      .innerJoin(lists, eq(lists.id, listMembers.list_id))
      .where(and(eq(listMembers.list_id, listId), eq(listMembers.subscriber_id, subscriberId)))
      .get();
    return row ?? null;
  }

  /** The other lists from this sender someone is still on (waiting or subscribed), by name. */
  static async sameSender(subscriberId: string, senderId: string, except: string): Promise<Named[]> {
    return db
      .select({ id: lists.id, name: lists.name })
      .from(listMembers)
      .innerJoin(lists, eq(lists.id, listMembers.list_id))
      .where(
        and(
          eq(listMembers.subscriber_id, subscriberId),
          eq(lists.sender_id, senderId),
          ne(lists.id, except),
          inArray(listMembers.status, ["pending", "subscribed"]),
        ),
      )
      .orderBy(sql`${lists.name} COLLATE NOCASE`);
  }

  /**
   * The fields of these people (at most 100), in their order, as long as they fit in `budget` bytes together: the
   * first one that would go past it, and everyone after, isn't read. Their sizes are measured in SQL first.
   */
  static async fieldsWithin(ids: string[], budget: number): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const wanted = ids.slice(0, 100);
    if (!wanted.length) return found;
    const sizes = new Map(
      (
        await db
          .select({ id: subscribers.id, n: sql<number>`length(CAST(${subscribers.fields} AS BLOB))` })
          .from(subscribers)
          .where(inArray(subscribers.id, wanted))
      ).map((r) => [r.id, r.n]),
    );
    const read: string[] = [];
    let total = 0;
    for (const id of wanted) {
      const n = sizes.get(id);
      if (n === undefined) continue;
      if (total + n > budget) break;
      total += n;
      read.push(id);
    }
    if (!read.length) return found;
    for (const r of await db.select({ id: subscribers.id, fields: subscribers.fields }).from(subscribers).where(inArray(subscribers.id, read))) found.set(r.id, r.fields);
    return found;
  }
}
