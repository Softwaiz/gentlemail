/*
 * No database access in src/app/ (PRD 33): pages, actions, routes, the API and MCP call the classes in src/data/
 * (or a workflow in src/lib/), never env.DB or SQL of their own.
 *
 * Older files still have some. data-guard.left.json lists it by file (path from src/app/): each whole statement, and the
 * pieces it's put together from in that file (see data-guard.mjs). Anything else fails, even in a file that has others: a
 * new query, or an old one changed anywhere in its text.
 *
 * Passing doesn't mean a query still returns the same: when a piece is added, the values bound and the access checks
 * aren't seen (the full list is in data-guard.mjs). A change to those needs a test of what it does.
 *
 * Moving one out, remove its entry in the same pull request (and the file once it's empty). Fixing one where it is,
 * replace its entry with the text the failure shows, so the review sees the change. Never add one for new code.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { databaseUses } from "./data-guard.mjs";

const APP = fileURLToPath(new URL("../src/app/", import.meta.url));
const LEFT = JSON.parse(readFileSync(new URL("./data-guard.left.json", import.meta.url), "utf8"));

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(e.name) && !/\.stories\.tsx$/.test(e.name) ? [path] : [];
  });
}

/** What's in `a` and not in `b`, each counted as many times as it's there. */
function missing(a, b) {
  const left = [...b];
  return a.filter((entry) => {
    const i = left.indexOf(entry);
    if (i === -1) return true;
    left.splice(i, 1);
    return false;
  });
}

const found = Object.fromEntries(
  sourceFiles(APP)
    .map((path) => relative(APP, path).split("\\").join("/"))
    .map((file) => [file, databaseUses(readFileSync(join(APP, file), "utf8"), file)])
    .filter(([, uses]) => uses.length),
);

/** Entries of `a` missing from `b`, as they'd be written in the list. */
const differences = (a, b) => Object.entries(a).flatMap(([file, uses]) => missing(uses, b[file] ?? []).map((entry) => `${file}: ${JSON.stringify(entry)}`));

describe("database access in src/app/", () => {
  test("nothing new, and nothing changed", () => {
    const added = differences(found, LEFT);
    assert.equal(added.length, 0, `Not in data-guard.left.json. Use (or add) a method in src/data/<area>/ instead; see AGENTS.md.\n${added.join("\n")}`);
  });

  test("the list of what's left is exact", () => {
    const gone = differences(LEFT, found);
    assert.equal(gone.length, 0, `Moved out or changed: remove these from data-guard.left.json (and a file once it's empty).\n${gone.join("\n")}`);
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

  test("nothing where there's no database", () => {
    assert.deepEqual(uses("/^(INPUT|SELECT)$/.exec(tag); // SELECT id FROM users"), []);
  });
});
