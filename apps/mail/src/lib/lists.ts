import { env } from "cloudflare:workers";
import { sha256 } from "./auth";
import { isLocale } from "./i18n";
import { isEmail, newId, now } from "./util";

/*
 * Lists people subscribe to, and their subscribers. Lists belong to the whole instance; who may manage them is
 * checked by the callers (campaignsOnly, requireCampaigns). One rule matters above all: someone who left a list is
 * never made subscribed again by the operator (by hand, the API or an import), only by subscribing again themselves.
 */

export type ListRow = { id: string; name: string; description: string; confirm: number; created_at: number; updated_at: number };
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
export async function listMembers(listId: string, opts: { q?: string; status?: MemberStatus | null; page?: number }) {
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
  const from = `FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id WHERE ${where.join(" AND ")}`;
  const total = (await env.DB.prepare(`SELECT COUNT(*) AS n ${from}`).bind(...binds).first<{ n: number }>())?.n ?? 0;
  // A page past the end (the last people on it just left, or an old link) shows the last page, not "nobody".
  const page = Math.min(Math.max(1, Math.floor(opts.page ?? 1)), Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const [{ results }] = await Promise.all([
    env.DB.prepare(
      `SELECT s.id, s.email, s.first_name, s.last_name, s.language, s.fields, lm.status, lm.source, lm.joined_at, lm.left_at, lm.left_via, lm.created_at
       ${from} ORDER BY lm.created_at DESC, s.email LIMIT ? OFFSET ?`,
    )
      .bind(...binds, PAGE_SIZE, (page - 1) * PAGE_SIZE)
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

const erasedHash = (email: string) => sha256(`erased:${normalizeEmail(email)}`);

/**
 * Adds someone to a list (they agreed elsewhere: by hand, through the API or an import), or updates them if they're
 * there. Never makes someone who left subscribed again, and never brings back someone erased.
 */
export async function saveSubscriber(listId: string, input: SubscriberInput, source: Exclude<MemberSource, "page">): Promise<{ outcome: SaveOutcome; id?: string }> {
  const email = normalizeEmail(input.email);
  if (!isEmail(email)) return { outcome: "invalid_email" };
  const hash = await erasedHash(email);
  const [gone, before] = await env.DB.batch<any>([
    env.DB.prepare("SELECT 1 FROM erased_subscribers WHERE email_hash = ?").bind(hash),
    env.DB.prepare("SELECT lm.status FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id WHERE s.email = ? AND lm.list_id = ?").bind(email, listId),
  ]);
  if (gone.results.length) return { outcome: "erased" };
  const member = before.results[0] as { status: MemberStatus } | undefined;

  const t = now();
  const [, , found] = await env.DB.batch<{ id: string }>([...subscriberUpsert(email, hash, input, t), memberInsert(listId, email, source, t), idOf(email)]);
  const id = found.results[0]?.id;
  // Erased between the check above and the write: the write found nothing to do.
  if (!id) return { outcome: "erased" };
  if (!member) return { outcome: "added", id };
  if (member.status === "unsubscribed" || member.status === "bounced") return { outcome: "left", id };
  return { outcome: member.status === "pending" ? "added" : "updated", id };
}

/**
 * Creates the person, or updates them if the address is already known: only what `input` gives changes (a
 * field set to null is removed, json_patch's merge rules). It's keyed on the address, so two requests adding the
 * same new address at once both land on one row.
 */
function subscriberUpsert(email: string, hash: string, input: SubscriberInput, t: number) {
  const given: [string, unknown][] = [];
  if (input.firstName !== undefined) given.push(["first_name", cleanText(input.firstName)]);
  if (input.lastName !== undefined) given.push(["last_name", cleanText(input.lastName)]);
  if (input.language !== undefined) given.push(["language", isLocale(input.language) ? input.language : null]);
  const patch = JSON.stringify(input.fields ?? {});
  const value = (col: string, fallback: unknown) => given.find(([c]) => c === col)?.[1] ?? fallback;
  return [
    env.DB.prepare(
      `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, json_patch('{}', ?), ?, ? WHERE NOT EXISTS (SELECT 1 FROM erased_subscribers WHERE email_hash = ?)
       ON CONFLICT (email) DO UPDATE SET ${[...given.map(([c]) => `${c} = excluded.${c}`), "fields = json_patch(fields, ?)", "updated_at = excluded.updated_at"].join(", ")}`,
    ).bind(newId(), email, value("first_name", ""), value("last_name", ""), value("language", null), patch, t, t, hash, patch),
  ];
}

/** A new member, or a pending one the operator vouches for, is subscribed. Anyone who left stays as they are. */
const memberInsert = (listId: string, email: string, source: MemberSource, t: number) =>
  env.DB.prepare(
    `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at)
     SELECT ?, id, 'subscribed', ?, ?, ?, ? FROM subscribers WHERE email = ?
     ON CONFLICT (list_id, subscriber_id) DO UPDATE SET
       status = CASE WHEN status = 'pending' THEN 'subscribed' ELSE status END,
       joined_at = CASE WHEN status = 'pending' THEN excluded.joined_at ELSE joined_at END,
       updated_at = excluded.updated_at`,
  ).bind(listId, source, t, t, t, email);

const idOf = (email: string) => env.DB.prepare("SELECT id FROM subscribers WHERE email = ?").bind(email);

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

/** Takes someone off a list: marked unsubscribed, kept so they're never added back by mistake. */
export async function unsubscribe(listId: string, subscriberId: string, via: "link" | "header" | "api" | "manual") {
  const t = now();
  const r = await env.DB.prepare(
    "UPDATE list_members SET status = 'unsubscribed', left_at = ?, left_via = ?, updated_at = ? WHERE list_id = ? AND subscriber_id = ? AND status IN ('pending', 'subscribed')",
  )
    .bind(t, via, t, listId, subscriberId)
    .run();
  return r.meta.changes > 0;
}

/** Erases a person at their request: from every list, with their details. Only a hash of the address is kept. */
export async function eraseSubscriber(subscriberId: string) {
  const row = await env.DB.prepare("SELECT email FROM subscribers WHERE id = ?").bind(subscriberId).first<{ email: string }>();
  if (!row) return false;
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO erased_subscribers (email_hash, erased_at) VALUES (?, ?)").bind(await erasedHash(row.email), now()),
    env.DB.prepare("DELETE FROM subscribers WHERE id = ?").bind(subscriberId),
  ]);
  return true;
}

/** Deletes a list with its members. People left on no list at all are removed too: nothing is kept about them for nothing. */
export async function deleteList(listId: string) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM lists WHERE id = ?").bind(listId),
    env.DB.prepare("DELETE FROM subscribers WHERE NOT EXISTS (SELECT 1 FROM list_members lm WHERE lm.subscriber_id = subscribers.id)"),
  ]);
}
