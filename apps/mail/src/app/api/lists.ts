import { waitUntil } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { type ListAuth, type ListPerm, apiError, apiJson, authenticateLists, canList } from "@/lib/apikeys";
import { ListMutation } from "@/data/lists/mutation";
import { ListQuery } from "@/data/lists/query";
import { LOCALES, isLocale } from "@/lib/i18n";
import {
  type Counts,
  type ListField,
  type ListRow,
  type SubscriberInput,
  emitMemberEvents,
  isStatus,
  normalizeEmail,
  DATA_MAX_DEPTH,
  FIELDS_MAX_BYTES,
  fieldsBytes,
  parseFields,
  readFieldValues,
  saveSubscribers,
  subscriberJson,
  updateSubscriber,
} from "@/lib/lists";
import { isEmail } from "@/lib/util";

/*
 * Lists through the public API, with API keys that hold the Lists permission (read and/or write, on every list
 * or on some). It's separate from mailbox grants: a mail key can't reach lists, and a lists key can't reach mail.
 *   GET    /api/v1/lists                              lists this key can read, with counts (read)
 *   GET    /api/v1/lists/:id                          one list, its counts and fields (read)
 *   GET    /api/v1/lists/:id/subscribers              its subscribers: status, q, page, limit (read)
 *   PUT    /api/v1/lists/:id/subscribers              add or update one person, or up to 100 (write)
 *   GET    /api/v1/lists/:id/subscribers/:subscriber  one person, by id or email (read)
 *   PATCH  /api/v1/lists/:id/subscribers/:subscriber  change their details (write)
 *   DELETE /api/v1/lists/:id/subscribers/:subscriber  unsubscribe them (write)
 *
 * Adding never subscribes again someone who left the list: their details are updated, and the answer says so.
 */

const BATCH_MAX = 100;

type Handler = (info: RequestInfo, auth: ListAuth) => Promise<Response>;

const withListKey =
  (perm: ListPerm, fn: Handler) =>
  async (info: RequestInfo): Promise<Response> => {
    const auth = await authenticateLists(info.request, perm);
    if (auth instanceof Response) return auth;
    try {
      return await fn(info, auth);
    } catch (e) {
      console.error("api error", e);
      return apiError(500, "internal", "Something went wrong on our side.");
    }
  };

/** The list in the path, if this key may use it as asked. One it can't see at all is "not found", as if it didn't exist. */
async function listFor(auth: ListAuth, id: string, perm: ListPerm): Promise<ListRow | Response> {
  const list = canList(auth, id, "read") || canList(auth, id, "write") ? await ListQuery.get(id) : null;
  if (!list) return apiError(404, "not_found", "No such list.");
  if (!canList(auth, id, perm)) return apiError(403, `${perm}_required`, `This needs the "${perm}" permission on this list.`);
  return list;
}

const listJson = (l: ListRow, counts: Counts) => ({
  id: l.id,
  name: l.name,
  description: l.description || null,
  confirm: !!l.confirm,
  counts,
  created_at: new Date(l.created_at).toISOString(),
});

/** A path segment as typed: decoded once, or as it is if it can't be (a stray "%"). */
const pathParam = (v: string) => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};

/** The person a path names, by id or by address. */
const subscriberInPath = (listId: string, segment: string) => {
  const who = pathParam(segment);
  return who.includes("@") ? ListQuery.subscriberByEmail(listId, who) : ListQuery.subscriber(listId, who);
};

const fieldKeys = async (listId: string) => (await ListQuery.fields(listId)).map((f) => f.key);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A person from a request body. `partial`: only what's given changes (PATCH); otherwise email is required.
 * Returns the reason when it isn't valid.
 */
function readPerson(
  b: unknown,
  fields: ListField[],
  partial = false,
): { input: Partial<SubscriberInput> } | { code: string; message: string } {
  if (!isObject(b)) return { code: "invalid_subscriber", message: "Each subscriber must be a JSON object." };
  const input: Partial<SubscriberInput> = {};
  if (b.email !== undefined || !partial) {
    if (typeof b.email !== "string") return { code: "invalid_email", message: '"email" must be an email address.' };
    input.email = b.email;
  }
  for (const [key, prop] of [
    ["first_name", "firstName"],
    ["last_name", "lastName"],
  ] as const) {
    if (b[key] === undefined) continue;
    if (b[key] !== null && typeof b[key] !== "string") return { code: `invalid_${key}`, message: `"${key}" must be a string or null.` };
    input[prop] = (b[key] as string | null) ?? "";
  }
  if (b.language !== undefined) {
    if (b.language !== null && !isLocale(b.language))
      return { code: "invalid_language", message: `"language" must be one of ${LOCALES.join(", ")}, or null.` };
    input.language = b.language as string | null;
  }
  if (b.fields !== undefined) {
    if (!isObject(b.fields)) return { code: "invalid_fields", message: '"fields" must be an object of the list\'s fields, such as {"company": "Acme"}.' };
    const unknown = Object.keys(b.fields).filter((k) => !fields.some((f) => f.key === k));
    if (unknown.length) return { code: "unknown_field", message: `This list has no field ${unknown.map((k) => `"${k}"`).join(", ")}. Add it on the list's page first.` };
    // A value is a string, a number or null; anything else (true, an object, a list) would be saved as its text.
    // A Data field takes any JSON: an object, a list, text, a number, true or false (null removes it).
    const isData = (k: string) => fields.some((f) => f.key === k && f.type === "data");
    const odd = Object.entries(b.fields).find(([k, v]) => !isData(k) && v !== null && typeof v !== "string" && typeof v !== "number");
    if (odd) return { code: "invalid_field", message: `"${odd[0]}" must be a string, a number or null.` };
    const { values, invalid } = readFieldValues(fields, b.fields, { data: true });
    if (invalid)
      return {
        code: "invalid_field",
        message:
          invalid.type === "data"
            ? `"${invalid.key}" nests too deep: a Data value can have at most ${DATA_MAX_DEPTH} levels of objects and lists.`
            : `"${invalid.key}" must be ${invalid.type === "number" ? "a number" : invalid.type === "date" ? "a date, YYYY-MM-DD" : "text"}.`,
      };
    if (fieldsBytes(values) > FIELDS_MAX_BYTES) return tooLarge();
    input.fields = values;
  }
  return { input };
}

const tooLarge = () => ({
  code: "too_large",
  message: `A person's fields can hold at most ${FIELDS_MAX_BYTES.toLocaleString("en")} bytes of JSON together, what one database row keeps.`,
});

/** What an add did, as the API names it. "not_resubscribed": they had left the list, so they stay off it. */
const RESULT = { added: "added", updated: "updated", left: "not_resubscribed", erased: "erased", invalid_email: "invalid_email" } as const;

type SubscriberJson = ReturnType<typeof subscriberJson>;

/**
 * A person in an answer as this call gave them: its own name, language and fields, nothing else known about them.
 * `dates`: also hide when they joined, left and were added (a key that can't read this list learns nothing it
 * didn't send, beyond the outcome itself).
 */
const asGiven = (json: SubscriberJson, input: Partial<SubscriberInput>, dates = false): SubscriberJson => ({
  ...json,
  first_name: input.firstName || null,
  last_name: input.lastName || null,
  language: input.language ?? null,
  fields: Object.fromEntries(Object.entries(json.fields).filter(([k]) => Object.hasOwn(input.fields ?? {}, k))),
  ...(dates ? { joined_at: null, left_at: null, left_via: null, created_at: null } : {}),
});

/** The person again after a write, or 404 if they're gone meanwhile (erased, or the list deleted). */
async function answerAfterWrite(auth: ListAuth, list: ListRow, id: string, input: Partial<SubscriberInput>) {
  const m = await ListQuery.subscriber(list.id, id);
  if (!m) return apiError(404, "not_found", "This person isn't on this list.");
  const json = subscriberJson(m, list, await fieldKeys(list.id));
  return apiJson(canList(auth, list.id, "read") ? json : asGiven(json, input, true));
}

/* ---------- GET /api/v1/lists ---------- */

export const listsHandler = withListKey("read", async (_info, auth) => readLists(auth));

/** The lists this key can read, with their counts. The MCP tools call these functions too. */
export async function readLists(auth: ListAuth) {
  const lists = (await ListQuery.list()).filter((l) => canList(auth, l.id, "read"));
  return apiJson({ data: lists.map(({ counts, ...l }) => listJson(l, counts)) });
}

/* ---------- GET /api/v1/lists/:id ---------- */

export const listHandler = withListKey("read", async ({ params }, auth) => {
  const list = await listFor(auth, params.id, "read");
  if (list instanceof Response) return list;
  const [counts, fields] = await Promise.all([ListQuery.counts(list.id), ListQuery.fields(list.id)]);
  return apiJson({ ...listJson(list, counts), fields: fields.map(({ key, label, type }) => ({ key, label, type })) });
});

/* ---------- GET /api/v1/lists/:id/subscribers ---------- */

export const subscribersHandler = withListKey("read", async ({ params, request }, auth) =>
  readSubscribers(auth, params.id, new URL(request.url).searchParams),
);

/**
 * The most a page of people's fields may hold, Data included, for the Worker to read and answer it: read, parsed into
 * objects and written out again, JSON takes several times its size in memory, and a Worker has 128 MB.
 */
const PAGE_MAX_BYTES = 5_000_000;

export async function readSubscribers(auth: ListAuth, listId: string, q: URLSearchParams) {
  const list = await listFor(auth, listId, "read");
  if (list instanceof Response) return list;
  const status = q.get("status");
  if (status && !isStatus(status)) return apiError(422, "invalid_status", "status must be subscribed, pending, unsubscribed or bounced.");
  const page = Number(q.get("page") ?? 1);
  const limit = Number(q.get("limit") ?? 50);
  // An integer the database can take as an offset: past that, there's nobody anyway.
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000) return apiError(422, "invalid_page", "page must be from 1 to 1000000.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return apiError(422, "invalid_limit", "limit must be from 1 to 100.");
  const search = { status: status && isStatus(status) ? status : null, q: (q.get("q") ?? "").slice(0, 200), page, limit, clamp: false };
  // Data fields can make a page too big to read in one go: measured first, without reading it.
  if ((await ListQuery.pageBytes(list.id, search)) > PAGE_MAX_BYTES)
    return apiError(413, "page_too_large", `These people's fields are over ${PAGE_MAX_BYTES.toLocaleString("en")} bytes together: ask for fewer at a time with a smaller "limit".`);
  const { rows, total } = await ListQuery.subscribers(list.id, search);
  const keys = (await ListQuery.fields(list.id)).map((f) => f.key);
  return apiJson({ data: rows.map((m) => subscriberJson(m, list, keys)), total, page, limit, has_more: page * limit < total });
}

/* ---------- PUT /api/v1/lists/:id/subscribers ---------- */

/** The most JSON one call that writes people may carry: what a Worker can read and save without running out of memory. */
export const CALL_MAX_BYTES = 20_000_000;
const callTooLarge = () =>
  apiError(413, "call_too_large", `A call carries at most ${CALL_MAX_BYTES.toLocaleString("en")} bytes of JSON. With large Data fields, send fewer people per call.`);

/** A write's JSON body, or why not: past CALL_MAX_BYTES (said by its Content-Length, or found reading it), "too_large". */
async function readBody(request: Request): Promise<Record<string, unknown> | null | "too_large"> {
  if (Number(request.headers.get("content-length") ?? 0) > CALL_MAX_BYTES) return "too_large";
  const text = await request.text();
  if (new TextEncoder().encode(text).length > CALL_MAX_BYTES) return "too_large";
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const putSubscribersHandler = withListKey("write", async ({ params, request }, auth) => {
  const body = await readBody(request);
  return body === "too_large" ? callTooLarge() : putSubscribers(auth, params.id, body);
});

/** Adds or updates one person (an object) or up to 100 ({ subscribers: [...] }). */
export async function putSubscribers(auth: ListAuth, listId: string, body: unknown) {
  const list = await listFor(auth, listId, "write");
  if (list instanceof Response) return list;
  const many = isObject(body) && Array.isArray(body.subscribers);
  const people: unknown[] = many ? (body.subscribers as unknown[]) : [body];
  if (!many && !isObject(body)) return apiError(400, "invalid_json", 'Send a subscriber object, or {"subscribers": [...]} for up to 100.');
  if (!people.length) return apiError(422, "no_subscribers", '"subscribers" is empty.');
  if (people.length > BATCH_MAX) return apiError(422, "too_many", `At most ${BATCH_MAX} subscribers per call. Split them into several calls.`);

  const fields = await ListQuery.fields(list.id);
  const inputs: SubscriberInput[] = [];
  const seen = new Set<string>();
  for (const [i, p] of people.entries()) {
    const read = readPerson(p, fields);
    const where = many ? `subscribers[${i}]: ` : "";
    if ("code" in read) return apiError(read.code === "too_large" ? 413 : 422, read.code, where + read.message);
    const email = normalizeEmail(read.input.email!);
    // An address that isn't valid gets its own invalid_email result below, however often it's there.
    if (isEmail(email) && seen.has(email)) return apiError(422, "duplicate_email", `${where}${email} is in this call twice.`);
    seen.add(email);
    inputs.push(read.input as SubscriberInput);
  }

  // What a person keeps besides the fields given here, plus what's given, must still fit in their row: an answer of
  // too_large for that person, rather than D1 refusing the whole call. Measured for everyone who exists, fields given
  // or not: the answer reads them back.
  const kept = await ListQuery.fieldsKept(inputs.map((p) => ({ email: normalizeEmail(p.email), keys: Object.keys(p.fields ?? {}) })));
  const readsList = canList(auth, list.id, "read");
  let answer = 0;
  for (const [i, p] of inputs.entries()) {
    const before = kept.get(normalizeEmail(p.email));
    const values = Object.entries(p.fields ?? {}).filter(([, v]) => v !== null);
    const added = values.length ? fieldsBytes(Object.fromEntries(values)) : 0;
    if (before !== undefined && before + added > FIELDS_MAX_BYTES) {
      const big = tooLarge();
      return apiError(413, big.code, (many ? `subscribers[${i}]: ` : "") + big.message);
    }
    answer += (readsList ? (before ?? 0) : 0) + added;
  }
  // The answer holds each person as the list has them: too big to read back, nothing is saved.
  if (answer > PAGE_MAX_BYTES)
    return apiError(
      413,
      "call_too_large",
      `These people's fields would be over ${PAGE_MAX_BYTES.toLocaleString("en")} bytes together once saved, too many to answer with. Send fewer people per call.`,
    );

  // A name and language are the person's on every list: a key that can't write every list only fills in empty ones.
  const saved = await saveSubscribers(list.id, inputs, "api", false, { keepShared: !canList(auth, "", "write") });
  const added = saved.filter((r) => r.outcome === "added").map((r) => r.id!);
  if (added.length) waitUntil(emitMemberEvents("subscriber.subscribed", list.id, added).catch((e) => console.error("list webhook failed", e)));
  const rows = new Map((await ListQuery.subscribersById(list.id, saved.flatMap((r) => (r.id ? [r.id] : [])))).map((m) => [m.id, m]));
  const keys = fields.map((f) => f.key);
  // What the answer shows about each person:
  // - a key without Read on this list: only what this call gave, whoever they are (it may add people, not look them up);
  // - someone just added, to a key that can't read every list: what this call gave, not the name or language other
  //   lists hold about them;
  // - otherwise, the person as the list has them.
  const seesAll = canList(auth, "", "read");
  const results = saved.map((r, i) => {
    const json = r.id && rows.has(r.id) ? subscriberJson(rows.get(r.id)!, list, keys) : null;
    return {
      email: normalizeEmail(inputs[i].email),
      result: RESULT[r.outcome],
      subscriber: !json ? null : !readsList ? asGiven(json, inputs[i], true) : r.outcome === "added" && !seesAll ? asGiven(json, inputs[i]) : json,
    };
  });

  if (many) return apiJson({ data: results });
  const [one] = results;
  if (one.result === "invalid_email") return apiError(422, "invalid_email", `${one.email} isn't a valid email address.`);
  if (one.result === "erased") return apiError(409, "erased", "This person asked to be erased. Only they can come back, by subscribing again themselves.");
  return apiJson({ result: one.result, subscriber: one.subscriber }, one.result === "added" ? 201 : 200);
}

/* ---------- One subscriber ---------- */

export const subscriberHandler = withListKey("read", async ({ params }, auth) => {
  const list = await listFor(auth, params.id, "read");
  if (list instanceof Response) return list;
  const m = await subscriberInPath(list.id, params.subscriber);
  if (!m) return apiError(404, "not_found", "This person isn't on this list.");
  return apiJson(subscriberJson(m, list, await fieldKeys(list.id)));
});

export const patchSubscriberHandler = withListKey("write", async ({ params, request }, auth) => {
  const list = await listFor(auth, params.id, "write");
  if (list instanceof Response) return list;
  const m = await subscriberInPath(list.id, params.subscriber);
  if (!m) return apiError(404, "not_found", "This person isn't on this list.");
  const body = await readBody(request);
  if (body === "too_large") return callTooLarge();
  const read = readPerson(body, await ListQuery.fields(list.id), true);
  if ("code" in read) return apiError(read.code === "invalid_subscriber" ? 400 : read.code === "too_large" ? 413 : 422, read.code === "invalid_subscriber" ? "invalid_json" : read.code, read.message);
  // An address, a name and a language are the person's on every list: only a key for all lists may change them
  // (one that's empty, it may fill in).
  if (!canList(auth, "", "write")) {
    if (read.input.email !== undefined && normalizeEmail(read.input.email) !== m.email)
      return apiError(403, "all_lists_required", 'Changing an address needs "write" on all lists: the person may be on lists this key can\'t see.');
    const shared = (
      [
        ["first_name", read.input.firstName, m.first_name],
        ["last_name", read.input.lastName, m.last_name],
        ["language", read.input.language, m.language],
      ] as const
    ).find(([, given, now]) => given !== undefined && !!now && (given || null) !== now); // filling in an empty one is fine
    if (shared)
      return apiError(403, "all_lists_required", `Changing "${shared[0]}" needs "write" on all lists: it's the person's on every list they're on, including lists this key can't see.`);
  }
  // What isn't given stays as it is.
  const current = parseFields(m.fields);
  if (fieldsBytes({ ...current, ...read.input.fields }) > FIELDS_MAX_BYTES) {
    const big = tooLarge();
    return apiError(413, big.code, big.message);
  }
  const result = await updateSubscriber(list.id, m.id, {
    email: read.input.email ?? m.email,
    firstName: read.input.firstName ?? m.first_name,
    lastName: read.input.lastName ?? m.last_name,
    language: read.input.language === undefined ? m.language : read.input.language,
    fields: { ...current, ...read.input.fields },
  });
  if (result === "invalid_email") return apiError(422, "invalid_email", '"email" isn\'t a valid email address.');
  if (result === "taken") return apiError(409, "email_taken", "Another subscriber already has this address.");
  if (result === "erased") return apiError(409, "erased", "That address belongs to someone who asked to be erased.");
  if (result === "missing") return apiError(404, "not_found", "This person isn't on this list.");
  return answerAfterWrite(auth, list, m.id, read.input);
});

export const deleteSubscriberHandler = withListKey("write", async ({ params }, auth) => {
  const list = await listFor(auth, params.id, "write");
  if (list instanceof Response) return list;
  const m = await subscriberInPath(list.id, params.subscriber);
  if (!m) return apiError(404, "not_found", "This person isn't on this list.");
  if (await ListMutation.unsubscribe(list.id, m.id, "api"))
    waitUntil(emitMemberEvents("subscriber.unsubscribed", list.id, [m.id]).catch((e) => console.error("list webhook failed", e)));
  // Unsubscribing twice is fine: the answer is the same.
  return answerAfterWrite(auth, list, m.id, { email: m.email });
});
