import { env } from "cloudflare:workers";
import { sha256 } from "../auth";
import { isLocale } from "../i18n";
import { chunks, isEmail, newId, now } from "../util";
import { emitEvents } from "../webhooks";

/*
 * Lists people subscribe to, and their subscribers. Lists belong to the whole instance; who may manage them is
 * checked by the callers (campaignsOnly, requireCampaigns). One rule matters above all: someone who left a list is
 * never made subscribed again by the operator (by hand, the API or an import), only by subscribing again themselves.
 */

export type ListRow = {
  id: string;
  name: string;
  description: string;
  confirm: number;
  /** The sender its confirmation emails (and campaigns, by default) come from. */
  sender_id?: string | null;
  created_at: number;
  updated_at: number;
};
export type MemberStatus = "pending" | "subscribed" | "unsubscribed" | "bounced";
export type MemberSource = "page" | "api" | "import" | "manual";
export const STATUSES: MemberStatus[] = ["subscribed", "pending", "unsubscribed", "bounced"];
export const isStatus = (s: unknown): s is MemberStatus => typeof s === "string" && (STATUSES as string[]).includes(s);

export type Counts = Record<MemberStatus, number>;
export type FieldType = "text" | "number" | "date";
export const FIELD_TYPES: FieldType[] = ["text", "number", "date"];
export type ListField = { key: string; label: string; type: FieldType; position: number };

export type MemberRow = {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  language: string | null;
  fields: string;
  status: MemberStatus;
  source: MemberSource;
  joined_at: number | null;
  left_at: number | null;
  left_via: string | null;
  created_at: number;
};

export const PAGE_SIZE = 50;
const NAME_MAX = 120;
const TEXT_MAX = 200;

const emptyCounts = (): Counts => ({ subscribed: 0, pending: 0, unsubscribed: 0, bounced: 0 });

/** Every list with how many people are in each status, by name. */
export async function listLists(): Promise<(ListRow & { counts: Counts })[]> {
  const [{ results: lists }, { results: counts }] = await Promise.all([
    env.DB.prepare("SELECT * FROM lists ORDER BY name COLLATE NOCASE").all<ListRow>(),
    env.DB.prepare("SELECT list_id, status, COUNT(*) AS n FROM list_members GROUP BY list_id, status").all<{ list_id: string; status: MemberStatus; n: number }>(),
  ]);
  const byList = new Map<string, Counts>();
  for (const c of counts) {
    const k = byList.get(c.list_id) ?? emptyCounts();
    k[c.status] = c.n;
    byList.set(c.list_id, k);
  }
  return lists.map((l) => ({ ...l, counts: byList.get(l.id) ?? emptyCounts() }));
}

export const getList = (id: string) => env.DB.prepare("SELECT * FROM lists WHERE id = ?").bind(id).first<ListRow>();

export async function countsOf(listId: string): Promise<Counts> {
  const { results } = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM list_members WHERE list_id = ? GROUP BY status")
    .bind(listId)
    .all<{ status: MemberStatus; n: number }>();
  const counts = emptyCounts();
  for (const r of results) counts[r.status] = r.n;
  return counts;
}

export async function fieldsOf(listId: string): Promise<ListField[]> {
  const { results } = await env.DB.prepare("SELECT key, label, type, position FROM list_fields WHERE list_id = ? ORDER BY position, key")
    .bind(listId)
    .all<ListField>();
  return results;
}

/** A page of a list's subscribers, newest first, optionally searched (email or name) and filtered by status. */
export async function listMembers(listId: string, opts: { q?: string; status?: MemberStatus | null; page?: number; limit?: number; clamp?: boolean }) {
  const where = ["lm.list_id = ?"];
  const binds: (string | number)[] = [listId];
  if (opts.status) {
    where.push("lm.status = ?");
    binds.push(opts.status);
  }
  const q = opts.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
    where.push("(s.email LIKE ? ESCAPE '\\' OR s.first_name LIKE ? ESCAPE '\\' OR s.last_name LIKE ? ESCAPE '\\' OR (s.first_name || ' ' || s.last_name) LIKE ? ESCAPE '\\')");
    binds.push(like, like, like, like);
  }
  const size = Math.min(100, Math.max(1, Math.floor(opts.limit ?? PAGE_SIZE)));
  const from = `FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id WHERE ${where.join(" AND ")}`;
  const total = (await env.DB.prepare(`SELECT COUNT(*) AS n ${from}`).bind(...binds).first<{ n: number }>())?.n ?? 0;
  // On screen, a page past the end (the last people on it just left, or an old link) shows the last page. The API
  // (clamp: false) answers an empty page, which is how a client paging through knows it's done.
  const asked = Math.max(1, Math.floor(opts.page ?? 1));
  const page = opts.clamp === false ? asked : Math.min(asked, Math.max(1, Math.ceil(total / size)));
  const [{ results }] = await Promise.all([
    env.DB.prepare(
      `SELECT ${MEMBER_COLUMNS} ${from} ORDER BY lm.created_at DESC, s.email LIMIT ? OFFSET ?`,
    )
      .bind(...binds, size, (page - 1) * size)
      .all<MemberRow>(),
  ]);
  return { rows: results, total, page };
}

/* ---------- Checking what's typed ---------- */

export const cleanName = (s: string) => s.trim().replace(/\s+/g, " ").slice(0, NAME_MAX);
const cleanText = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, TEXT_MAX);
export const normalizeEmail = (s: string) => s.trim().toLowerCase();

/** A field's key is its variable name in campaigns: lowercase letters, digits and _, starting with a letter. */
const KEY_RE = /^[a-z][a-z0-9_]{0,31}$/;
const RESERVED = new Set([
  "email",
  "first_name",
  "last_name",
  "language",
  "name",
  "id",
  "unsubscribe_url",
  // Names every JavaScript object already has: kept out so a field can never read them by mistake.
  ...Object.getOwnPropertyNames(Object.prototype),
]);
export type FieldKeyProblem = "format" | "reserved" | null;
export function fieldKeyProblem(key: string): FieldKeyProblem {
  if (!KEY_RE.test(key)) return "format";
  if (RESERVED.has(key)) return "reserved";
  return null;
}
/** "Company size" → "company_size". */
export const keyFromLabel = (label: string) =>
  label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 32);

/**
 * The values given for a list's fields, kept only for fields it declares, as their type: a number, or a date as
 * YYYY-MM-DD. Empty means "remove this value". Returns the field that isn't valid, if one isn't.
 */
export function readFieldValues(fields: ListField[], input: Record<string, unknown>): { values: Record<string, string | number | null>; invalid: ListField | null } {
  const values: Record<string, string | number | null> = {};
  for (const f of fields) {
    if (!Object.hasOwn(input, f.key)) continue;
    const raw = cleanText(input[f.key]);
    if (!raw) {
      values[f.key] = null;
      continue;
    }
    if (f.type === "number") {
      // A plain decimal, with "." or "," as its decimal mark: "12", "-3.5", "3,5". Never thousands separators
      // ("1,234" would be 1.234), hex or exponents.
      // At most 15 digits, what a number keeps exactly: longer IDs or phone numbers belong in a text field.
      if (!/^-?\d+([.,]\d+)?$/.test(raw) || raw.replace(/\D/g, "").length > 15) return { values, invalid: f };
      values[f.key] = Number(raw.replace(",", "."));
    } else if (f.type === "date") {
      // A day that exists: 2026-02-31 doesn't, though Date.parse would roll it over into March.
      const day = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : null;
      if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== raw) return { values, invalid: f };
      values[f.key] = raw;
    } else values[f.key] = raw;
  }
  return { values, invalid: null };
}

const mergeFields = (json: string, values: Record<string, string | number | null>) => {
  let current: Record<string, unknown> = {};
  try {
    current = JSON.parse(json) ?? {};
  } catch {}
  for (const [k, v] of Object.entries(values)) {
    if (v === null) delete current[k];
    else current[k] = v;
  }
  return JSON.stringify(current);
};

export const parseFields = (json: string): Record<string, string | number> => {
  try {
    const v = JSON.parse(json);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

/* ---------- Adding, changing, leaving, erasing ---------- */

export type SubscriberInput = {
  email: string;
  firstName?: string;
  lastName?: string;
  /** A locale such as "fr"; null clears it; undefined keeps it. */
  language?: string | null;
  fields?: Record<string, string | number | null>;
};

export type SaveOutcome =
  /** Now on the list as subscribed. */
  | "added"
  /** Already subscribed (or pending): their details were updated. */
  | "updated"
  /** They left this list (or bounced): their details were updated, but they stay off it. */
  | "left"
  /** They asked to be erased: nothing was saved. */
  | "erased"
  | "invalid_email";

export const erasedHash = (email: string) => sha256(`erased:${normalizeEmail(email)}`);

/**
 * Adds someone to a list (they agreed elsewhere: by hand, through the API or an import), or updates them if they're
 * there. Never makes someone who left subscribed again, and never brings back someone erased.
 */
export async function saveSubscriber(listId: string, input: SubscriberInput, source: Exclude<MemberSource, "page">): Promise<{ outcome: SaveOutcome; id?: string }> {
  return (await saveSubscribers(listId, [input], source))[0];
}

type Given = { first_name?: string; last_name?: string; language?: string | null; fields: Record<string, unknown> };

/**
 * saveSubscriber() for many people at once (up to a few hundred), in a handful of statements however many there
 * are, so a call of 100 stays far within D1's limits. One outcome per input, in order; the same address twice counts
 * once, with the later details on top.
 *
 * A person is upserted on their address, so two requests adding the same new address at once land on one row. Only
 * the details given change, and fields merge in SQL (json_patch: a null removes the value). Someone who asked to be
 * erased, or whose address isn't valid, is never written.
 *
 * `keepShared`: a name and language are the person's on every list. A caller that can't see every list (an API key
 * for some lists) only fills them in where they're empty, never replaces them.
 */
export async function saveSubscribers(
  listId: string,
  inputs: SubscriberInput[],
  source: Exclude<MemberSource, "page">,
  preview = false,
  { keepShared = false }: { keepShared?: boolean } = {},
): Promise<{ outcome: SaveOutcome; id?: string }[]> {
  const emails = inputs.map((i) => normalizeEmail(i.email));
  const valid = [...new Set(emails.filter(isEmail))];
  const hashOf = new Map(await Promise.all(valid.map(async (e) => [e, await erasedHash(e)] as const)));

  // Who asked to be erased: they're not written (and the write checks again, in case it happened since).
  const erased = new Set<string>();
  for (const part of chunks(valid)) {
    const { results } = await env.DB.prepare(`SELECT email_hash FROM erased_subscribers WHERE email_hash IN (${part.map(() => "?").join(", ")})`)
      .bind(...part.map((e) => hashOf.get(e)))
      .all<{ email_hash: string }>();
    for (const g of results) erased.add(g.email_hash);
  }

  // A preview (the CSV review) works the outcomes out from each person's status now, as the write would, and
  // writes nothing. Callers still check access.
  if (preview) {
    const status = new Map<string, MemberStatus>();
    for (const part of chunks(valid)) {
      const { results } = await env.DB.prepare(
        `SELECT s.email, lm.status FROM subscribers s JOIN list_members lm ON lm.subscriber_id = s.id AND lm.list_id = ? WHERE s.email IN (${part.map(() => "?").join(", ")})`,
      )
        .bind(listId, ...part)
        .all<{ email: string; status: MemberStatus }>();
      for (const r of results) status.set(r.email, r.status);
    }
    return emails.map((email) => {
      if (!isEmail(email)) return { outcome: "invalid_email" as const };
      if (erased.has(hashOf.get(email)!)) return { outcome: "erased" as const };
      const before = status.get(email);
      status.set(email, !before || before === "pending" ? "subscribed" : before);
      return { outcome: !before || before === "pending" ? ("added" as const) : before === "subscribed" ? ("updated" as const) : ("left" as const) };
    });
  }

  // Per address, everything given, later on top. Outcomes come from the write itself (below), so two calls adding
  // the same person at once don't both say "added".
  const given = new Map<string, Given>();
  inputs.forEach((input, i) => {
    const email = emails[i];
    if (!isEmail(email) || erased.has(hashOf.get(email)!)) return;
    const g = given.get(email) ?? { fields: {} };
    if (input.firstName !== undefined) g.first_name = cleanText(input.firstName);
    if (input.lastName !== undefined) g.last_name = cleanText(input.lastName);
    if (input.language !== undefined) g.language = isLocale(input.language) ? input.language : null;
    Object.assign(g.fields, input.fields ?? {});
    given.set(email, g);
  });

  const t = now();
  const statements: D1PreparedStatement[] = [];
  // Upserts, grouped by which details were given (each group updates only those), 11 people a statement. A row
  // is skipped if the address was erased since the check above.
  const groups = new Map<string, [string, Given][]>();
  for (const entry of given) {
    const cols = (["first_name", "last_name", "language"] as const).filter((c) => c in entry[1]).join(",");
    groups.set(cols, [...(groups.get(cols) ?? []), entry]);
  }
  for (const [cols, people] of groups) {
    const shared = (c: string) =>
      !keepShared ? `${c} = excluded.${c}`
      : c === "language" ? "language = COALESCE(subscribers.language, excluded.language)"
      : `${c} = CASE WHEN subscribers.${c} = '' THEN excluded.${c} ELSE subscribers.${c} END`;
    const set = [...(cols ? cols.split(",") : []).map(shared), "fields = json_patch(fields, excluded.fields)", "updated_at = excluded.updated_at"];
    for (const part of chunks(people, 11))
      statements.push(
        env.DB.prepare(
          `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at)
           SELECT column1, column2, column3, column4, column5, column6, column7, column8
           FROM (VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")})
           WHERE column9 NOT IN (SELECT email_hash FROM erased_subscribers)
           ON CONFLICT (email) DO UPDATE SET ${set.join(", ")}`,
        ).bind(
          ...part.flatMap(([email, g]) => [newId(), email, g.first_name ?? "", g.last_name ?? "", g.language ?? null, JSON.stringify(g.fields), t, t, hashOf.get(email)]),
        ),
      );
  }
  const joined: number[] = []; // statements whose rows are people who just joined
  const finals: number[] = []; // statements reading each person's id and status after the write
  for (const part of chunks([...given.keys()])) {
    const marks = part.map(() => "?").join(", ");
    statements.push(
      // The patch went in as it was given: a new person keeps no "removed" (null) values.
      env.DB.prepare(`UPDATE subscribers SET fields = json_patch('{}', fields) WHERE email IN (${marks}) AND fields LIKE '%null%'`).bind(...part),
    );
    // Someone already on the list was touched now, whatever their status (it doesn't change).
    statements.push(
      env.DB.prepare(`UPDATE list_members SET updated_at = ? WHERE list_id = ? AND subscriber_id IN (SELECT id FROM subscribers WHERE email IN (${marks}))`).bind(
        t,
        listId,
        ...part,
      ),
    );
    joined.push(statements.length);
    statements.push(
      env.DB.prepare(
        `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at)
         SELECT ?, id, 'subscribed', ?, ?, ?, ? FROM subscribers WHERE email IN (${marks})
         ON CONFLICT (list_id, subscriber_id) DO NOTHING RETURNING subscriber_id`,
      ).bind(listId, source, t, t, t, ...part),
    );
    // A pending member the operator vouches for is subscribed. Anyone who left stays as they are.
    joined.push(statements.length);
    statements.push(
      env.DB.prepare(
        `UPDATE list_members SET status = 'subscribed', joined_at = ?, updated_at = ?
         WHERE list_id = ? AND status = 'pending' AND subscriber_id IN (SELECT id FROM subscribers WHERE email IN (${marks})) RETURNING subscriber_id`,
      ).bind(t, t, listId, ...part),
    );
    finals.push(statements.length);
    statements.push(
      env.DB.prepare(
        `SELECT s.id, s.email, lm.status FROM subscribers s JOIN list_members lm ON lm.subscriber_id = s.id AND lm.list_id = ? WHERE s.email IN (${marks})`,
      ).bind(listId, ...part),
    );
  }
  const results = statements.length ? await env.DB.batch<any>(statements) : [];
  const justJoined = new Set(joined.flatMap((i) => (results[i].results as { subscriber_id: string }[]).map((r) => r.subscriber_id)));
  const after = new Map(finals.flatMap((i) => (results[i].results as { id: string; email: string; status: MemberStatus }[]).map((r) => [r.email, r] as const)));

  const seen = new Set<string>();
  return emails.map((email) => {
    if (!isEmail(email)) return { outcome: "invalid_email" as const };
    const row = after.get(email);
    if (!row) return { outcome: "erased" as const }; // erased before, or while this call ran
    const first = !seen.has(email);
    seen.add(email);
    const outcome: SaveOutcome = first && justJoined.has(row.id) ? "added" : row.status === "subscribed" ? "updated" : "left";
    return { outcome, id: row.id };
  });
}


/** Changes a subscriber's details as seen from one list. The address can change if nobody else has it. */
export async function updateSubscriber(listId: string, subscriberId: string, input: SubscriberInput): Promise<"saved" | "missing" | "invalid_email" | "taken" | "erased"> {
  const row = await env.DB.prepare(
    "SELECT s.email, s.fields FROM subscribers s JOIN list_members lm ON lm.subscriber_id = s.id WHERE s.id = ? AND lm.list_id = ?",
  )
    .bind(subscriberId, listId)
    .first<{ email: string; fields: string }>();
  if (!row) return "missing";
  const email = normalizeEmail(input.email);
  if (!isEmail(email)) return "invalid_email";
  if (email !== row.email) {
    if (await env.DB.prepare("SELECT 1 FROM subscribers WHERE email = ? AND id != ?").bind(email, subscriberId).first()) return "taken";
    if (await env.DB.prepare("SELECT 1 FROM erased_subscribers WHERE email_hash = ?").bind(await erasedHash(email)).first()) return "erased";
  }
  try {
    // Checked again as it's written: the address may have been erased since.
    const r = await env.DB.prepare(
      "UPDATE subscribers SET email = ?, first_name = ?, last_name = ?, language = ?, fields = ?, updated_at = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM erased_subscribers WHERE email_hash = ?)",
    )
      .bind(
        email,
        cleanText(input.firstName),
        cleanText(input.lastName),
        isLocale(input.language) ? input.language : null,
        mergeFields(row.fields, input.fields ?? {}),
        now(),
        subscriberId,
        await erasedHash(email),
      )
      .run();
    if (!r.meta.changes) return (await env.DB.prepare("SELECT 1 FROM subscribers WHERE id = ?").bind(subscriberId).first()) ? "erased" : "missing";
  } catch (e) {
    // Someone else was given the address since the check above.
    if (String(e).includes("UNIQUE")) return "taken";
    throw e;
  }
  return "saved";
}

/**
 * Takes someone off a list: marked unsubscribed, kept so they're never added back by mistake. A confirmation link
 * still waiting stops working, so an old email can't put them back.
 */
export async function unsubscribe(listId: string, subscriberId: string, via: "link" | "header" | "api" | "manual") {
  const t = now();
  const [r] = await env.DB.batch([
    env.DB.prepare(
      "UPDATE list_members SET status = 'unsubscribed', left_at = ?, left_via = ?, updated_at = ? WHERE list_id = ? AND subscriber_id = ? AND status IN ('pending', 'subscribed')",
    ).bind(t, via, t, listId, subscriberId),
    env.DB.prepare("DELETE FROM subscribe_requests WHERE list_id = ? AND email = (SELECT email FROM subscribers WHERE id = ?)").bind(listId, subscriberId),
  ]);
  return r.meta.changes > 0;
}

/**
 * Erases a person at their request: from every list, with their details. Only a hash of the address is kept.
 * Webhook deliveries about them go too, sent or not, so nothing about them is kept or sent afterwards.
 */
export async function eraseSubscriber(subscriberId: string) {
  const row = await env.DB.prepare("SELECT email FROM subscribers WHERE id = ?").bind(subscriberId).first<{ email: string }>();
  if (!row) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM webhook_deliveries WHERE event LIKE 'subscriber.%' AND json_extract(payload, '$.data.id') = ?").bind(subscriberId),
    env.DB.prepare("INSERT OR IGNORE INTO erased_subscribers (email_hash, erased_at) VALUES (?, ?)").bind(await erasedHash(row.email), now()),
    // A confirmation link waiting for them stops working too.
    env.DB.prepare("DELETE FROM subscribe_requests WHERE email = ?").bind(row.email),
    env.DB.prepare("DELETE FROM subscribers WHERE id = ?").bind(subscriberId),
  ]);
  return true;
}

/** Deletes a list with its members. People left on no list at all are removed too: nothing is kept about them for nothing. */
export async function deleteList(listId: string) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM lists WHERE id = ?").bind(listId),
    env.DB.prepare("DELETE FROM api_key_list_grants WHERE list_id = ?").bind(listId),
    env.DB.prepare("DELETE FROM subscribers WHERE NOT EXISTS (SELECT 1 FROM list_members lm WHERE lm.subscriber_id = subscribers.id)"),
  ]);
}

/* ---------- For the API and webhooks ---------- */

const iso = (t: number | null) => (t ? new Date(t).toISOString() : null);

/**
 * The JSON shape of a subscriber on a list, shared by the API and webhooks. `fields` holds only this list's own
 * fields: values kept for other lists aren't shown to whoever reads this one.
 */
export function subscriberJson(m: MemberRow, list: { id: string; name: string }, fieldKeys: string[]) {
  const all = parseFields(m.fields);
  return {
    id: m.id,
    email: m.email,
    first_name: m.first_name || null,
    last_name: m.last_name || null,
    language: m.language,
    fields: Object.fromEntries(fieldKeys.filter((k) => Object.hasOwn(all, k)).map((k) => [k, all[k]])),
    list: { id: list.id, name: list.name },
    status: m.status,
    source: m.source,
    joined_at: iso(m.joined_at),
    left_at: iso(m.left_at),
    left_via: m.left_via,
    created_at: iso(m.created_at),
  };
}

const MEMBER_COLUMNS = "s.id, s.email, s.first_name, s.last_name, s.language, s.fields, lm.status, lm.source, lm.joined_at, lm.left_at, lm.left_via, lm.created_at";

/** These people as members of this list (any number of ids), in no particular order. */
export async function membersById(listId: string, ids: string[]): Promise<MemberRow[]> {
  const rows: MemberRow[] = [];
  for (const part of chunks([...new Set(ids)])) {
    const { results } = await env.DB.prepare(
      `SELECT ${MEMBER_COLUMNS} FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id
       WHERE lm.list_id = ? AND s.id IN (${part.map(() => "?").join(", ")})`,
    )
      .bind(listId, ...part)
      .all<MemberRow>();
    rows.push(...results);
  }
  return rows;
}

/** One member of a list, by id or by email address. */
export const memberOf = (listId: string, idOrEmail: string) =>
  env.DB.prepare(
    `SELECT ${MEMBER_COLUMNS} FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id
     WHERE lm.list_id = ? AND ${idOrEmail.includes("@") ? "s.email = ?" : "s.id = ?"}`,
  )
    .bind(listId, idOrEmail.includes("@") ? normalizeEmail(idOrEmail) : idOrEmail)
    .first<MemberRow>();

/** Tells webhooks that these people joined or left a list. Call it after the change, in waitUntil(). */
export async function emitMemberEvents(event: "subscriber.subscribed" | "subscriber.unsubscribed", listId: string, ids: string[]) {
  if (!ids.length) return;
  const list = await getList(listId);
  if (!list) return;
  const [rows, fields] = await Promise.all([membersById(listId, ids), fieldsOf(listId)]);
  const keys = fields.map((f) => f.key);
  // Each delivery is only recorded if the person still exists: someone erased meanwhile is never sent.
  await emitEvents(rows.map((m) => ({ event, data: subscriberJson(m, list, keys), subscriberId: m.id })));
}
