/*
 * Test values (PRD 37, amendment 2): values typed in the builder to see how the email looks with them, kept with the
 * campaign as named sets, used by Send a test. Pure, so the builder, the server and the tests share it.
 */
import { BUILT_IN_VARIABLES, type Person } from "./render.ts";
import { type Condition, type EmailDocument, type Item, columnsOf, isLogic, versionDocument } from "./document/index.ts";
import { pathsIn } from "./liquid.ts";
import { type VersionWords, wordsOfBlock } from "./problems.ts";

/** What an email reads from a person: a value, a group of named things (`address.city`), or a list of items. */
export type Shape = { kind: "value" } | { kind: "group"; keys: Record<string, Shape> } | { kind: "list"; item: Shape };
/** The values themselves, as a person's details and fields in one object: `{ first_name, plan, orders: [...] }`. */
export type TestValues = Record<string, unknown>;
/** A set kept with a campaign. */
export type TestSet = { id: string; name: string; values: TestValues };

export const MAX_TEST_SETS = 20;
export const MAX_TEST_BYTES = 64 * 1024;
export const MAX_TEST_NAME = 60;
const MAX_DEPTH = 8;

const VALUE: Shape = { kind: "value" };

/** Adds one path to a shape: "[]" makes a list, a name a group; a list and a group meeting keep the list. */
function insert(shape: Shape | undefined, path: string[]): Shape {
  if (!path.length) return shape ?? VALUE;
  const [seg, ...rest] = path;
  if (seg === "[]") return { kind: "list", item: insert(shape?.kind === "list" ? shape.item : undefined, rest) };
  if (shape?.kind === "list") return shape;
  const keys = shape?.kind === "group" ? shape.keys : {};
  return { kind: "group", keys: { ...keys, [seg]: insert(keys[seg], rest) } };
}

/** A dotted field ("order.price"), with a Repeat's item name turned into its list's path. */
function fieldPath(field: string, loops: ReadonlyMap<string, string[]>): string[] | null {
  if (!field || !/^[A-Za-z_]\w*(\.\w+)*$/.test(field)) return null;
  const [head, ...rest] = field.split(".");
  if (head === "forloop") return null;
  return [...(loops.get(head) ?? [head]), ...rest];
}

/**
 * Everything a campaign's email reads from a person, in its design (every language's words, conditions, Switch fields,
 * Repeat lists and their items) and its subject and preview text. The person's own details first, then the rest in
 * the order they appear.
 */
export function shapeOf(doc: EmailDocument | null, versions: Pick<VersionWords, "language" | "subject" | "preview" | "words">[], defaultLanguage: string): Shape & { kind: "group" } {
  let shape: Shape | undefined;
  const add = (p: string[] | null) => {
    if (p?.length) shape = insert(shape, p);
  };
  const condition = (c: Condition | undefined, loops: ReadonlyMap<string, string[]>) => {
    if (!c) return;
    if (c.liquid?.trim()) pathsIn(`{% if ${c.liquid} %}{% endif %}`, "text", loops).forEach(add);
    for (const r of c.rules) add(fieldPath(r.field, loops));
  };
  const walk = (list: Item[], loops: ReadonlyMap<string, string[]>, words: boolean) => {
    for (const it of list) {
      if (!words) condition((it.props as { when?: Condition }).when, loops);
      if (it.type === "Row") columnsOf(it).forEach((c) => walk(c, loops, words));
      else if (isLogic(it)) {
        if (!words) {
          if (it.type === "If") it.props.branches.forEach((b) => condition(b.when, loops));
          if (it.type === "Switch") add(fieldPath(it.props.field, loops));
        }
        if (it.type === "Repeat") {
          const list = fieldPath(it.props.list, loops);
          if (!words) add(list && [...list, "[]"]);
          const inner = list ? new Map(loops).set(it.props.as, [...list, "[]"]) : loops;
          walk(it.props.branches[0]?.content ?? [], inner, words);
          walk(it.props.branches[1]?.content ?? [], loops, words);
        } else it.props.branches.forEach((b) => walk(b.content, loops, words));
      } else if (words) for (const [, src, mode] of wordsOfBlock(it)) pathsIn(src, mode, loops).forEach(add);
    }
  };
  const none = new Map<string, string[]>();
  const sorted = [...versions].sort((a, b) => Number(b.language === defaultLanguage) - Number(a.language === defaultLanguage));
  for (const v of sorted) {
    pathsIn(v.subject, "text").forEach(add);
    pathsIn(v.preview, "text").forEach(add);
    if (doc) walk(versionDocument(doc, v.words ?? null, v.language === defaultLanguage).content, none, true);
  }
  if (doc) {
    if (!versions.length) walk(doc.content, none, true);
    walk(doc.content, none, false);
  }
  const keys = shape?.kind === "group" ? shape.keys : {};
  const own = ["first_name", "last_name", "email", "language"].filter((k) => k in keys);
  return { kind: "group", keys: Object.fromEntries([...own, ...Object.keys(keys).filter((k) => !own.includes(k))].map((k) => [k, keys[k]])) };
}

/** A person's details and fields as test values: their own details first. */
export function valuesOf(person: Person): TestValues {
  const out: TestValues = {};
  for (const k of BUILT_IN_VARIABLES) if (person[k]) out[k] = person[k];
  if (person.language) out.language = person.language;
  return { ...out, ...(person.fields ?? {}) };
}

const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** Test values as the person the email is made for: their own details out of the rest, which become fields. */
export function personOf(values: TestValues, email: string): Person {
  const { first_name, last_name, email: own, language, ...fields } = values;
  return { email: text(own) || email, first_name: text(first_name), last_name: text(last_name), language: text(language) || null, fields };
}

/** Why values can't be kept or sent, or the values: an object of at most 64 KB of JSON, 8 levels deep. */
export function checkValues(raw: unknown): { ok: true; values: TestValues } | { ok: false; error: "not_object" | "too_big" | "too_deep" } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "not_object" };
  let json: string;
  try {
    json = JSON.stringify(raw);
  } catch {
    return { ok: false, error: "not_object" };
  }
  if (new TextEncoder().encode(json).length > MAX_TEST_BYTES) return { ok: false, error: "too_big" };
  const depth = (v: unknown): number => (v && typeof v === "object" ? 1 + Math.max(0, ...Object.values(v as object).map(depth)) : 0);
  if (depth(raw) > MAX_DEPTH) return { ok: false, error: "too_deep" };
  return { ok: true, values: JSON.parse(json) as TestValues };
}

/** A set's name: trimmed, one line, at most 60 characters; empty if there's nothing left. */
export const setName = (name: unknown) => text(name).replace(/\s+/g, " ").trim().slice(0, MAX_TEST_NAME);

/** The value at a path of keys and indexes, undefined if any step is missing. */
export function valueAt(values: unknown, path: (string | number)[]): unknown {
  let v = values;
  for (const k of path) {
    if (!v || typeof v !== "object") return undefined;
    v = (v as Record<string | number, unknown>)[k];
  }
  return v;
}

/** The values with one changed (`undefined` removes it), the rest left as they were; missing steps are made. */
export function withValue<T>(values: T, path: (string | number)[], value: unknown): T {
  if (!path.length) return value as T;
  const [k, ...rest] = path;
  const here = values && typeof values === "object" ? values : typeof k === "number" ? [] : {};
  const next = withValue((here as Record<string | number, unknown>)[k], rest, value);
  if (Array.isArray(here)) {
    const copy = [...here];
    if (next === undefined && !rest.length) copy.splice(k as number, 1);
    else copy[k as number] = next;
    return copy as T;
  }
  const copy = { ...(here as Record<string, unknown>) };
  if (next === undefined && !rest.length) delete copy[k as string];
  else copy[k as string] = next;
  return copy as T;
}

/** An empty item for a list of this shape: blanks for each key a group has. */
export function blankOf(shape: Shape): unknown {
  if (shape.kind === "value") return "";
  if (shape.kind === "list") return [];
  return Object.fromEntries(Object.entries(shape.keys).map(([k, s]) => [k, blankOf(s)]));
}
