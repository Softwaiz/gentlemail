/*
 * Segments (PRD 19): a campaign can go only to the people on its lists whose fields match its conditions, all of
 * them (AND). Each condition is [what] [how] [value]: a field of the chosen lists, the person's language or their
 * email address. Turned into SQL here, once, for the count before sending, the preview and the rows written when it
 * starts, so they can never disagree.
 *
 * Nothing typed reaches SQL as text: a field's JSON path and every value are bound parameters, and a condition is
 * only used if its field is declared on one of the chosen lists, with an operator that fits its type. At most 10
 * conditions, at most 3 bound values each.
 *
 * No Worker imports: it takes the database, so the tests run it directly.
 */

export type FieldType = "text" | "number" | "date" | "data";
export type Field = { key: string; label: string; type: FieldType };

/** The two things to match that aren't fields: they can't clash with a field, whose key is a variable name. */
export const LANGUAGE = "@language";
export const EMAIL = "@email";

export type Operator = "is" | "is_not" | "one_of" | "contains" | "empty" | "not_empty" | "more" | "less" | "before" | "after" | "ends_with" | "not_ends_with";
export type Kind = FieldType | "language" | "email";
export type Condition = { field: string; op: Operator; value: string | string[] };

export const MAX_CONDITIONS = 10;
const MAX_VALUES = 50;
const MAX_TEXT = 200;

/** What each kind of field can be compared with, in the order the editor offers them. */
export const OPERATORS: Record<Kind, Operator[]> = {
  text: ["is", "is_not", "one_of", "contains", "empty", "not_empty"],
  number: ["is", "more", "less", "empty", "not_empty"],
  date: ["before", "after", "empty", "not_empty"],
  // Any JSON (PRD 37): only whether there is some. Comparing inside it is what campaign logic is for.
  data: ["empty", "not_empty"],
  language: ["is", "is_not"],
  // Text too, without "empty": everyone on a list has an address.
  email: ["is", "is_not", "one_of", "contains", "ends_with", "not_ends_with"],
};

/** Operators that take no value. */
export const NO_VALUE: Operator[] = ["empty", "not_empty"];

export function kindOf(field: string, fields: Field[]): Kind | null {
  if (field === LANGUAGE) return "language";
  if (field === EMAIL) return "email";
  return fields.find((f) => f.key === field)?.type ?? null;
}

/** Text as it's compared: without case, without spaces at the ends ("Female ", "FEMALE" and "female" match). */
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().slice(0, MAX_TEXT);

/**
 * A condition as it was sent, in a shape that can be stored: a known operator, a field name, a value of the right
 * shape. Whether it fits the lists' fields is decided later (`usable`), so a condition on a field that's gone is kept.
 */
export function readCondition(raw: unknown): Condition | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const field = typeof r.field === "string" ? r.field.trim().slice(0, 64) : "";
  const op = r.op as Operator;
  if (!field || !Object.values(OPERATORS).some((ops) => ops.includes(op))) return null;
  if (NO_VALUE.includes(op)) return { field, op, value: "" };
  if (op === "one_of") {
    const values = [...new Set((Array.isArray(r.value) ? r.value : String(r.value ?? "").split(",")).map(norm).filter(Boolean))].slice(0, MAX_VALUES);
    return { field, op, value: values };
  }
  return { field, op, value: String(r.value ?? "").trim().slice(0, MAX_TEXT) };
}

export const readConditions = (raw: unknown): Condition[] =>
  (Array.isArray(raw) ? raw : []).map(readCondition).filter((c): c is Condition => !!c).slice(0, MAX_CONDITIONS);

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether this condition can be used with these fields: its field is there, its operator fits, its value is valid. */
export function usable(c: Condition, fields: Field[]): boolean {
  const kind = kindOf(c.field, fields);
  if (!kind || !OPERATORS[kind].includes(c.op)) return false;
  if (NO_VALUE.includes(c.op)) return true;
  if (c.op === "one_of") return Array.isArray(c.value) && c.value.length > 0;
  const v = typeof c.value === "string" ? c.value.trim() : "";
  if (!v) return false;
  if (kind === "number") return /^-?\d+([.,]\d+)?$/.test(v);
  if (kind === "date") return DAY.test(v);
  return true;
}

/** A field's JSON path, quoted so any key is one label: bound, never written into the SQL. */
const path = (key: string) => `$."${key.replace(/["\\]/g, "")}"`;

/**
 * The SQL that keeps only people matching every usable condition (alias `s` is the subscriber), and its bound values.
 * Conditions that can't be used (their field isn't on these lists any more) are left out. Empty when none apply.
 */
export function conditionsWhere(conditions: Condition[], fields: Field[]): { sql: string; binds: unknown[] } {
  const parts: string[] = [];
  const binds: unknown[] = [];
  for (const c of conditions.slice(0, MAX_CONDITIONS)) {
    if (!usable(c, fields)) continue;
    const kind = kindOf(c.field, fields)!;
    const value = typeof c.value === "string" ? c.value.trim() : "";
    if (kind === "language") {
      parts.push(c.op === "is" ? "COALESCE(s.language, '') = ?" : "COALESCE(s.language, '') <> ?");
      binds.push(norm(value));
      continue;
    }
    if (kind === "email") {
      const v = norm(value);
      if (c.op === "one_of") {
        parts.push("lower(s.email) IN (SELECT value FROM json_each(?))");
        binds.push(JSON.stringify((c.value as string[]).map(norm)));
      } else if (c.op === "ends_with" || c.op === "not_ends_with") {
        parts.push(`substr(lower(s.email), -?) ${c.op === "ends_with" ? "=" : "<>"} ?`);
        binds.push(v.length, v);
      } else if (c.op === "contains") {
        parts.push("instr(lower(s.email), ?) > 0");
        binds.push(v);
      } else {
        parts.push(`lower(s.email) ${c.op === "is" ? "=" : "<>"} ?`);
        binds.push(v);
      }
      continue;
    }
    // The field's value as text (NULL when it has none), and as compared.
    // An empty list or object is no data either.
    const raw = kind === "data"
      ? "NULLIF(NULLIF(NULLIF(trim(CAST(json_extract(s.fields, ?) AS TEXT)), ''), '[]'), '{}')"
      : "NULLIF(trim(CAST(json_extract(s.fields, ?) AS TEXT)), '')";
    binds.push(path(c.field));
    switch (c.op) {
      case "empty":
        parts.push(`${raw} IS NULL`);
        break;
      case "not_empty":
        parts.push(`${raw} IS NOT NULL`);
        break;
      case "is":
        if (kind === "number") {
          parts.push(`CAST(${raw} AS REAL) = ?`);
          binds.push(Number(value.replace(",", ".")));
        } else {
          parts.push(`lower(${raw}) = ?`);
          binds.push(norm(value));
        }
        break;
      case "is_not":
        // Someone without a value isn't it either.
        parts.push(`COALESCE(lower(${raw}), '') <> ?`);
        binds.push(norm(value));
        break;
      case "one_of":
        parts.push(`lower(${raw}) IN (SELECT value FROM json_each(?))`);
        binds.push(JSON.stringify((c.value as string[]).map(norm)));
        break;
      case "contains":
        parts.push(`instr(lower(${raw}), ?) > 0`);
        binds.push(norm(value));
        break;
      case "more":
      case "less":
        parts.push(`CAST(${raw} AS REAL) ${c.op === "more" ? ">" : "<"} ?`);
        binds.push(Number(value.replace(",", ".")));
        break;
      case "before":
      case "after":
        parts.push(`${raw} ${c.op === "before" ? "<" : ">"} ?`);
        binds.push(value);
        break;
    }
  }
  return { sql: parts.map((p) => `(${p})`).join(" AND "), binds };
}

/** The fields of these lists, each key once (the first list's label and type when two lists share a key). */
export async function fieldsOf(db: D1Database, listIds: string[]): Promise<Field[]> {
  if (!listIds.length) return [];
  const { results } = await db
    .prepare("SELECT key, label, type FROM list_fields WHERE list_id IN (SELECT value FROM json_each(?)) ORDER BY position, key")
    .bind(JSON.stringify(listIds))
    .all<Field>();
  const seen = new Set<string>();
  return results.filter((f) => !seen.has(f.key) && seen.add(f.key));
}

export async function conditionsOf(db: D1Database, campaignId: string): Promise<Condition[]> {
  const { results } = await db
    .prepare("SELECT field, operator, value FROM campaign_conditions WHERE campaign_id = ? ORDER BY position")
    .bind(campaignId)
    .all<{ field: string; operator: string; value: string }>();
  return results.map((r) => {
    let value: unknown = "";
    try {
      value = JSON.parse(r.value);
    } catch {}
    return readCondition({ field: r.field, op: r.operator, value });
  }).filter((c): c is Condition => !!c);
}
