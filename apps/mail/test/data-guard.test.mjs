/*
 * No database access in src/app/ (PRD 33): pages, actions, routes, the API and MCP call the classes in src/data/
 * (or a workflow in src/lib/), never env.DB or SQL of their own. Every file there is read with data-guard.mjs, which finds
 * SQL and uses of the database however they're written; finding any fails.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { databaseUses } from "./data-guard.mjs";

const APP = fileURLToPath(new URL("../src/app/", import.meta.url));
/*
 * Areas of src/lib/ moved to src/data/ entirely: what they decide stays there, every read and write is a method of
 * their classes. Add a folder here once its area has moved.
 */
const MOVED = ["lists"].map((area) => fileURLToPath(new URL(`../src/lib/${area}/`, import.meta.url)));

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(e.name) && !/\.stories\.tsx$/.test(e.name) ? [path] : [];
  });
}

const found = Object.fromEntries(
  sourceFiles(APP)
    .map((path) => relative(APP, path).split("\\").join("/"))
    .map((file) => [file, databaseUses(readFileSync(join(APP, file), "utf8"), file)])
    .filter(([, uses]) => uses.length),
);

describe("database access in src/app/", () => {
  test("none", () => {
    const uses = Object.entries(found).flatMap(([file, list]) => list.map((use) => `${file}: ${use}`));
    assert.equal(uses.length, 0, `Use (or add) a method in src/data/<area>/ instead; see AGENTS.md.\n${uses.join("\n")}`);
  });
});

describe("database access in the areas of src/lib/ that moved to src/data/", () => {
  test("none", () => {
    const uses = MOVED.flatMap((dir) =>
      sourceFiles(dir).flatMap((path) => databaseUses(readFileSync(path, "utf8"), path).map((use) => `${relative(dir, path)}: ${use}`)),
    );
    assert.equal(uses.length, 0, `Use (or add) a method in src/data/<area>/ instead; see AGENTS.md.\n${uses.join("\n")}`);
  });
});

describe("the guard sees", () => {
  const uses = (source) => databaseUses(source);

  test("one query changed into another", () => {
    assert.deepEqual(uses('env.DB.prepare("UPDATE users SET a = ?").run()'), ['prepare("UPDATE users SET a = ?")']);
    assert.deepEqual(uses('env.DB.prepare("DELETE FROM users").run()'), ['prepare("DELETE FROM users")']);
  });

  test("a change on any line of a statement, but not its layout", () => {
    const query = (order, space = "\n    ") => `env.DB.prepare(\`SELECT m.* FROM messages m${space}WHERE m.id = ?${space}ORDER BY m.date ${order}\`)`;
    assert.notDeepEqual(uses(query("DESC")), uses(query("ASC")));
    assert.notDeepEqual(uses(query("DESC")), uses(query("DESC").replace("WHERE m.id = ?", "")));
    assert.deepEqual(uses(query("DESC")), uses(query("DESC", "\n  \t  ")));
  });

  test("a change to what a statement is put together from", () => {
    const list = (filter, set) => `
      const ACTIONS = { read: "${set}" };
      const where = [];
      if (x) where.push("${filter}");
      env.DB.prepare(\`SELECT * FROM messages \${where.join(" AND ")}\`);
      env.DB.prepare(\`UPDATE messages SET \${ACTIONS[action]} WHERE id = ?\`);`;
    assert.notDeepEqual(uses(list("folder = ?", "is_read = 1")), uses(list("1 = 1", "is_read = 1")));
    assert.notDeepEqual(uses(list("folder = ?", "is_read = 1")), uses(list("folder = ?", "is_read = 0")));
    const select = (order) => `const select = (order) => env.DB.prepare(\`SELECT id FROM messages ORDER BY date \${order}\`); select("${order}");`;
    assert.notDeepEqual(uses(select("ASC")), uses(select("DESC")));
  });

  test("the database given away or renamed, and SQL kept outside a call", () => {
    assert.deepEqual(uses("countRecipients(env.DB, ids)"), ["countRecipients(env.DB, ids)"]);
    assert.deepEqual(uses("const db = env.DB; db.prepare(q)"), ["db = env.DB", "prepare(q)"]);
    assert.deepEqual(uses("const { DB } = env;"), ["{ DB } = env"]);
    assert.deepEqual(uses('run("SELECT id FROM users")'), ['"SELECT id FROM users"']);
  });

  test("SQL in lowercase or mixed case, or with brackets against its words", () => {
    assert.deepEqual(uses('run("select id from users")'), ['"select id from users"']);
    assert.deepEqual(uses('run(`Insert Or Ignore Into users (id) VALUES (?)`)'), ["`Insert Or Ignore Into users (id) VALUES (?)`"]);
    assert.deepEqual(uses('run("delete from users")'), ['"delete from users"']);
    assert.deepEqual(uses('run("SELECT(id) FROM messages")'), ['"SELECT(id) FROM messages"']);
    assert.deepEqual(uses('run("select count(*)from(select id from messages)")'), ['"select count(*)from(select id from messages)"']);
    assert.deepEqual(uses('run("update users set a = 1")'), ['"update users set a = 1"']);
  });

  test("Drizzle, db.ts or the schema imported, since a Drizzle query has no SQL to see", () => {
    assert.deepEqual(uses('import { db } from "@/data/db"; await db.delete(doNotSend);'), ['import { db } from "@/data/db";']);
    assert.deepEqual(uses('import { doNotSend } from "../../data/schema";'), ['import { doNotSend } from "../../data/schema";']);
    assert.deepEqual(uses('import type { Row } from "@/data/schema/messages";'), ['import type { Row } from "@/data/schema/messages";']);
    assert.deepEqual(uses('import { eq } from "drizzle-orm";'), ['import { eq } from "drizzle-orm";']);
    assert.deepEqual(uses('import { drizzle } from "drizzle-orm/d1";'), ['import { drizzle } from "drizzle-orm/d1";']);
    assert.deepEqual(uses('export { db } from "@/data/db";'), ['export { db } from "@/data/db";']);
    assert.deepEqual(uses('const { db } = await import("@/data/db");'), ['import("@/data/db")']);
  });

  test("nothing where there's no database", () => {
    assert.deepEqual(uses("/^(INPUT|SELECT)$/.exec(tag); // SELECT id FROM users"), []);
    assert.deepEqual(uses('cn("radix-select-content slide-in-from-top-2")'), []);
    assert.deepEqual(uses('import { MessageQuery } from "@/data/messages/query"; import { Database } from "lucide-react";'), []);
  });
});
