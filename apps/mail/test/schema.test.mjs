/*
 * The schema and the migrations agree (PRD 41). Two fresh databases: one built by migrations/, one by the SQL drizzle-kit
 * writes from src/data/schema/index.ts. Each table the schema describes must come out the same in both: its columns (type,
 * NOT NULL, default, primary key, collation), its CHECKs, indexes and foreign keys. A migration that changes a table
 * without the schema, or the reverse, fails here.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from "drizzle-kit/api";
import { sql } from "drizzle-orm";
import { check, customType, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { APP } from "./harness.mjs";

const schema = await import(join(APP, "src/data/schema/index.ts"));

/** A database built by every migration, in order. */
function fromMigrations() {
  const db = new DatabaseSync(":memory:");
  const dir = join(APP, "migrations");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  return db;
}

/** A database built by what drizzle-kit would write for these tables, from nothing. */
async function fromSchema(tables) {
  const db = new DatabaseSync(":memory:");
  for (const statement of await generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(tables))) db.exec(statement);
  return db;
}

/** The pieces of a CREATE TABLE's body, split on the commas outside brackets and quotes. */
function parts(createSql) {
  const body = createSql.replace(/--[^\n]*/g, "").replace(/^[^(]*\(/, "").replace(/\)\s*$/, "");
  const out = [];
  let depth = 0, quote = "", start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) quote = c === quote ? "" : quote;
    else if ("'\"`".includes(c)) quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) (out.push(body.slice(start, i)), (start = i + 1));
  }
  return [...out, body.slice(start)].map((p) => p.trim()).filter(Boolean);
}

/** The expression inside each CHECK (…), with quoting, the table's name before columns and spacing taken out. */
function checks(createSql, table) {
  const found = [];
  const s = createSql.replace(/--[^\n]*/g, "");
  for (const m of s.matchAll(/\bCHECK\s*\(/gi)) {
    let depth = 1, i = m.index + m[0].length;
    for (; depth && i < s.length; i++) depth += s[i] === "(" ? 1 : s[i] === ")" ? -1 : 0;
    const expression = s.slice(m.index + m[0].length, i - 1);
    found.push(expression.replace(/[`"]/g, "").replaceAll(`${table}.`, "").replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1").trim().toLowerCase());
  }
  return found.sort();
}

/** What a partial index covers: its WHERE, with quoting, the table's name before columns and spacing taken out. */
function condition(db, index, table) {
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(index);
  return sql.replace(/^[\s\S]*?\bWHERE\b/i, "").replace(/[`"]/g, "").replaceAll(`${table}.`, "").replace(/\s+/g, " ").trim().toLowerCase();
}

const unquote = (name) => name.replace(/^[`"[]|[`"\]]$/g, "");

/** What a table is, in a form both databases can be compared on. */
function describeTable(db, table) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  if (!row) return null;
  const collations = Object.fromEntries(
    parts(row.sql).flatMap((p) => {
      const collate = /\bCOLLATE\s+(\w+)/i.exec(p);
      return collate ? [[unquote(p.split(/\s+/)[0]), collate[1].toUpperCase()]] : [];
    }),
  );
  const columns = db.prepare(`SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_xinfo(?) ORDER BY cid`).all(table).map((c) => ({
    name: c.name,
    type: c.type.toLowerCase(),
    // SQLite lets a TEXT primary key hold NULL unless it says NOT NULL; drizzle-kit always says it. Nothing stores NULL there.
    notnull: c.notnull === 1 || c.pk > 0,
    default: c.dflt_value,
    pk: c.pk,
    collate: collations[c.name] ?? "BINARY",
  }));
  const indexes = db.prepare("SELECT name, \"unique\", origin, partial FROM pragma_index_list(?)").all(table).map((i) => ({
    // An index made by PRIMARY KEY or UNIQUE has a name SQLite picks: only what it covers counts. drizzle-kit writes a
    // UNIQUE as its own index, <table>_<columns>_unique: the same rule, so it counts as the UNIQUE the migrations wrote.
    name: i.origin === "pk" ? "(pk)" : i.origin === "u" || (i.unique && !i.partial && i.name.endsWith("_unique")) ? "(unique)" : i.name,
    unique: i.unique,
    partial: i.partial,
    where: i.partial ? condition(db, i.name, table) : null,
    columns: db.prepare("SELECT name, \"desc\", coll FROM pragma_index_xinfo(?) WHERE key = 1 ORDER BY seqno").all(i.name).map((c) => `${c.name} ${c.desc ? "DESC" : "ASC"} ${c.coll}`),
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const foreignKeys = db.prepare('SELECT "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?)').all(table)
    .map((f) => ({ ...f }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return { columns, checks: checks(row.sql, table), indexes, foreignKeys };
}

const tableNames = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);

describe("the schema and the migrations", async () => {
  const migrated = fromMigrations();
  const described = await fromSchema(schema);

  test("describe every table", () => assert.deepEqual(tableNames(described), tableNames(migrated)));

  for (const table of tableNames(described)) {
    test(`agree on ${table}`, () => {
      assert.deepEqual(describeTable(described, table), describeTable(migrated, table), `src/data/schema/index.ts and migrations/ disagree on ${table}`);
    });
  }
});

describe("the comparison sees", () => {
  const migrated = fromMigrations();
  const noCase = customType({ dataType: () => "text COLLATE NOCASE" });
  const columns = () => ({
    email: noCase().primaryKey(),
    reason: text().notNull(),
    detail: text().notNull().default(""),
    created_at: integer().notNull(),
  });
  const reasons = (t) => [check("r", sql`${t.reason} IN ('bounce', 'complaint', 'manual')`)];
  const variant = (cols, extras = reasons) => fromSchema({ t: sqliteTable("do_not_send", cols, extras) }).then((db) => describeTable(db, "do_not_send"));

  test("nothing when the table is the same", async () => {
    assert.deepEqual(await variant(columns()), describeTable(migrated, "do_not_send"));
  });

  test("a missing collation, CHECK or column, a different default or type, an index too many", async () => {
    const expected = describeTable(migrated, "do_not_send");
    assert.notDeepEqual(await variant({ ...columns(), email: text().primaryKey() }), expected);
    assert.notDeepEqual(await variant(columns(), () => []), expected);
    const { detail, ...withoutDetail } = columns();
    assert.notDeepEqual(await variant(withoutDetail), expected);
    assert.notDeepEqual(await variant({ ...columns(), detail: text().notNull().default("x") }), expected);
    assert.notDeepEqual(await variant({ ...columns(), created_at: text().notNull() }), expected);
    assert.notDeepEqual(await variant(columns(), (t) => [...reasons(t), index("by_date").on(t.created_at)]), expected);
  });
});
