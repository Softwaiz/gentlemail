import { env } from "cloudflare:workers";
import { type Counts, type ListField, type ListRow, type MemberRow, type MemberStatus, PAGE_SIZE, normalizeEmail } from "@/lib/lists";
import { chunks } from "@/lib/util";
import { exists, likeText, rows } from "../rows";

/*
 * Lists, their fields and who is on them. Lists belong to the whole instance. Writes are in mutation.ts. Deciding
 * who may be added, confirmed or kept off a list (someone who left is never put back by the operator) is
 * lib/lists/, which reads and writes through these two classes.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type ListWithCounts = ListRow & { counts: Counts };
/** Someone asking, on a list's public page, to be subscribed once they confirm by email. */
export type SubscribeRequest = { id: string; email: string; first_name: string; last_name: string; language: string | null; created_at: number; confirmed_at: number | null };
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
function searchWhere(listId: string, opts: Search): { filter: string; binds: (string | number)[] } {
    const where = ["lm.list_id = ?"];
    const binds: (string | number)[] = [listId];
    if (opts.status) {
      where.push("lm.status = ?");
      binds.push(opts.status);
    }
    const q = opts.q?.trim();
    if (q) {
      const like = `%${likeText(q)}%`;
      where.push("(s.email LIKE ? ESCAPE '\\' OR s.first_name LIKE ? ESCAPE '\\' OR s.last_name LIKE ? ESCAPE '\\' OR (s.first_name || ' ' || s.last_name) LIKE ? ESCAPE '\\')");
      binds.push(like, like, like, like);
    }
  return { filter: where.join(" AND "), binds };
}

const noOne = (): Counts => ({ subscribed: 0, pending: 0, unsubscribed: 0, bounced: 0 });

export class ListQuery {
  /* ---------- Lists ---------- */

  /** Every list with how many people are in each status, by name. */
  static async list(): Promise<ListWithCounts[]> {
    const [lists, counts] = await Promise.all([
      rows<ListRow>(env.DB.prepare("SELECT * FROM lists ORDER BY name COLLATE NOCASE")),
      rows<StatusCount & { list_id: string }>(env.DB.prepare("SELECT list_id, status, COUNT(*) AS n FROM list_members GROUP BY list_id, status")),
    ]);
    const byList = new Map<string, Counts>();
    for (const c of counts) {
      const k = byList.get(c.list_id) ?? noOne();
      k[c.status] = c.n;
      byList.set(c.list_id, k);
    }
    return lists.map((l) => ({ ...l, counts: byList.get(l.id) ?? noOne() }));
  }

  /** Every list's name, in order. */
  static async names(): Promise<Named[]> {
    return rows<Named>(env.DB.prepare("SELECT id, name FROM lists ORDER BY name COLLATE NOCASE"));
  }

  /** Whether there's any list yet. */
  static async any(): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM lists LIMIT 1"));
  }

  static async exists(id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM lists WHERE id = ?").bind(id));
  }

  static async get(id: string): Promise<ListRow | null> {
    return env.DB.prepare("SELECT * FROM lists WHERE id = ?").bind(id).first<ListRow>();
  }

  /** How many of a list's people are in each status. */
  static async counts(id: string): Promise<Counts> {
    const counts = noOne();
    for (const r of await rows<StatusCount>(env.DB.prepare("SELECT status, COUNT(*) AS n FROM list_members WHERE list_id = ? GROUP BY status").bind(id)))
      counts[r.status] = r.n;
    return counts;
  }

  /* ---------- Fields ---------- */

  static async fields(id: string): Promise<ListField[]> {
    return rows<ListField>(env.DB.prepare("SELECT key, label, type, position FROM list_fields WHERE list_id = ? ORDER BY position, key").bind(id));
  }

  /** The fields of every list. */
  static async allFields(): Promise<(Omit<ListField, "position"> & { list_id: string })[]> {
    return rows(env.DB.prepare("SELECT list_id, key, label, type FROM list_fields ORDER BY position, key"));
  }

  /* ---------- Subscribers ---------- */

  /** A page of a list's subscribers, newest first, optionally searched (email or name) and filtered by status. */
  static async subscribers(listId: string, opts: Search): Promise<{ rows: MemberRow[]; total: number; page: number }> {
    const { filter, binds } = searchWhere(listId, opts);
    const size = Math.min(100, Math.max(1, Math.floor(opts.limit ?? PAGE_SIZE)));
    const count = await env.DB.prepare(`SELECT COUNT(*) AS n FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id WHERE ${filter}`)
      .bind(...binds)
      .first<{ n: number }>();
    const total = count?.n ?? 0;
    // On screen, a page past the end (the last people on it just left, or an old link) shows the last page. The API
    // (clamp: false) answers an empty page, which is how a client paging through knows it's done.
    const asked = Math.max(1, Math.floor(opts.page ?? 1));
    const page = opts.clamp === false ? asked : Math.min(asked, Math.max(1, Math.ceil(total / size)));
    const found = await rows<MemberRow>(
      env.DB.prepare(`${opts.light ? LIGHT : SUBSCRIBER} WHERE ${filter} ORDER BY lm.created_at DESC, s.email LIMIT ? OFFSET ?`).bind(...binds, size, (page - 1) * size),
    );
    return { rows: found, total, page };
  }

  /** How many bytes of fields a page of people holds, measured without reading them: whether it can be read whole. */
  static async pageBytes(listId: string, opts: Search): Promise<number> {
    const size = Math.min(100, Math.max(1, Math.floor(opts.limit ?? PAGE_SIZE)));
    const page = Math.max(1, Math.floor(opts.page ?? 1));
    const { filter, binds } = searchWhere(listId, opts);
    const r = await env.DB.prepare(
      `SELECT COALESCE(SUM(n), 0) AS n FROM (SELECT length(CAST(s.fields AS BLOB)) AS n FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id
       WHERE ${filter} ORDER BY lm.created_at DESC, s.email LIMIT ? OFFSET ?)`,
    )
      .bind(...binds, size, (page - 1) * size)
      .first<{ n: number }>();
    return r?.n ?? 0;
  }

  /** One person on a list; null if they aren't on it. */
  static async subscriber(listId: string, id: string): Promise<MemberRow | null> {
    return env.DB.prepare(`${SUBSCRIBER} WHERE lm.list_id = ? AND s.id = ?`).bind(listId, id).first<MemberRow>();
  }

  /** One person on a list, by their address; null if they aren't on it. */
  static async subscriberByEmail(listId: string, email: string): Promise<MemberRow | null> {
    return env.DB.prepare(`${SUBSCRIBER} WHERE lm.list_id = ? AND s.email = ?`).bind(listId, normalizeEmail(email)).first<MemberRow>();
  }

  /** Those of these people (any number of ids) who are on a list, in no particular order. */
  static async subscribersById(listId: string, ids: string[], { light = false }: { light?: boolean } = {}): Promise<MemberRow[]> {
    const found: MemberRow[] = [];
    for (const part of chunks([...new Set(ids)]))
      found.push(...(await rows<MemberRow>(env.DB.prepare(`${light ? LIGHT : SUBSCRIBER} WHERE lm.list_id = ? AND s.id IN (${part.map(() => "?").join(", ")})`).bind(listId, ...part))));
    return found;
  }

  /** The next 100 people on a list after this id ("" for the first), by id: to read them all, a part at a time. */
  static async subscribersAfter(listId: string, id: string): Promise<MemberRow[]> {
    return rows<MemberRow>(env.DB.prepare(`${LIGHT} WHERE lm.list_id = ? AND lm.subscriber_id > ? ORDER BY lm.subscriber_id LIMIT 100`).bind(listId, id));
  }

  /* ---------- For adding, confirming and leaving (lib/lists/) ---------- */

  /** Which of these erasure hashes are kept (any number): the people who asked to be erased. */
  static async erased(hashes: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    for (const part of chunks([...new Set(hashes)]))
      for (const r of await rows<{ email_hash: string }>(
        env.DB.prepare(`SELECT email_hash FROM erased_subscribers WHERE email_hash IN (${part.map(() => "?").join(", ")})`).bind(...part),
      ))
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
    for (const row of await rows<{ email: string; kept: number }>(
      env.DB.prepare(
        `SELECT s.email, length(CAST(s.fields AS BLOB)) - COALESCE((SELECT SUM(length(CAST(json_quote(f.value) AS BLOB)) + length(CAST(f.key AS BLOB)) + 4)
           FROM json_each(s.fields) f WHERE f.key IN (SELECT value FROM json_each(p.value, '$.keys'))), 0) AS kept
         FROM json_each(?) p JOIN subscribers s ON s.email = json_extract(p.value, '$.email')`,
      ).bind(JSON.stringify(people)),
    ))
      found.set(row.email, row.kept);
    return found;
  }

  /** The status on a list of those of these addresses (any number) who are on it. */
  static async statuses(listId: string, emails: string[]): Promise<Map<string, MemberStatus>> {
    const found = new Map<string, MemberStatus>();
    for (const part of chunks([...new Set(emails)]))
      for (const r of await rows<{ email: string; status: MemberStatus }>(
        env.DB.prepare(
          `SELECT s.email, lm.status FROM subscribers s JOIN list_members lm ON lm.subscriber_id = s.id AND lm.list_id = ? WHERE s.email IN (${part.map(() => "?").join(", ")})`,
        ).bind(listId, ...part),
      ))
        found.set(r.email, r.status);
    return found;
  }

  /** Whoever has this address, on the list or not: `status` is null when they aren't on it. */
  static async person(listId: string, email: string): Promise<{ id: string; language: string | null; status: MemberStatus | null } | null> {
    return env.DB.prepare("SELECT s.id, s.language, lm.status FROM subscribers s LEFT JOIN list_members lm ON lm.subscriber_id = s.id AND lm.list_id = ? WHERE s.email = ?")
      .bind(listId, email)
      .first();
  }

  /** Whether someone other than this subscriber has the address. */
  static async emailTaken(email: string, exceptId: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM subscribers WHERE email = ? AND id != ?").bind(email, exceptId));
  }

  static async subscriberExists(id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM subscribers WHERE id = ?").bind(id));
  }

  /** A subscriber's address, whatever lists they're on; null if they're gone. */
  static async subscriberEmail(id: string): Promise<string | null> {
    return env.DB.prepare("SELECT email FROM subscribers WHERE id = ?").bind(id).first<string>("email");
  }

  /** The id of a request already made for this address on this list, kept so a link sent earlier keeps working. */
  static async requestId(listId: string, email: string): Promise<string | null> {
    return env.DB.prepare("SELECT id FROM subscribe_requests WHERE list_id = ? AND email = ?").bind(listId, email).first<string>("id");
  }

  static async request(id: string, listId: string): Promise<SubscribeRequest | null> {
    return env.DB.prepare("SELECT id, email, first_name, last_name, language, created_at, confirmed_at FROM subscribe_requests WHERE id = ? AND list_id = ?")
      .bind(id, listId)
      .first<SubscribeRequest>();
  }

  /** Someone on a list, with the list's name and sender, for its unsubscribe page; null if they aren't on it. */
  static async leaving(listId: string, subscriberId: string): Promise<Leaving | null> {
    return env.DB.prepare(
      `SELECT s.email, s.language, lm.status, l.name, l.sender_id FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id JOIN lists l ON l.id = lm.list_id
       WHERE lm.list_id = ? AND lm.subscriber_id = ?`,
    )
      .bind(listId, subscriberId)
      .first<Leaving>();
  }

  /** The other lists from this sender someone is still on (waiting or subscribed), by name. */
  static async sameSender(subscriberId: string, senderId: string, except: string): Promise<Named[]> {
    return rows<Named>(
      env.DB.prepare(
        `SELECT l.id, l.name FROM list_members lm JOIN lists l ON l.id = lm.list_id
         WHERE lm.subscriber_id = ? AND l.sender_id = ? AND l.id != ? AND lm.status IN ('pending', 'subscribed') ORDER BY l.name COLLATE NOCASE`,
      ).bind(subscriberId, senderId, except),
    );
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
        await rows<{ id: string; n: number }>(
          env.DB.prepare(`SELECT id, length(CAST(fields AS BLOB)) AS n FROM subscribers WHERE id IN (${wanted.map(() => "?").join(", ")})`).bind(...wanted),
        )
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
    for (const r of await rows<{ id: string; fields: string }>(
      env.DB.prepare(`SELECT id, fields FROM subscribers WHERE id IN (${read.map(() => "?").join(", ")})`).bind(...read),
    ))
      found.set(r.id, r.fields);
    return found;
  }
}
