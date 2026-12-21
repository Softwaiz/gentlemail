/*
 * No database access in src/app/ (PRD 33): pages, actions, routes, the API and MCP call the classes in src/data/
 * (or a workflow in src/lib/), never env.DB or SQL of their own.
 *
 * Older files still have some. data-guard.left.json lists each such line as it is today (spaces collapsed), by file
 * (path from src/app/). A line that isn't there fails, even in a file that has others: a new query, or an old one
 * changed into another, can't use an old line's place. Moving one out, remove its line from the list in the same pull
 * request (and the file once it's empty): the test fails until you do, so the list stays exact.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const APP = fileURLToPath(new URL("../src/app/", import.meta.url));
const LEFT = JSON.parse(readFileSync(new URL("./data-guard.left.json", import.meta.url), "utf8"));

/** A line that calls the database or holds SQL. */
const DATABASE = /\benv\.DB\b|\.(prepare|batch|exec)\(|\bSELECT\b.*\bFROM\b|\bINSERT( OR \w+)? INTO\b|\bDELETE FROM\b|\bUPDATE \w+ SET\b/;

const normal = (line) => line.trim().replace(/\s+/g, " ");

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(e.name) && !/\.stories\.tsx$/.test(e.name) ? [path] : [];
  });
}

/** Each file's lines with SQL or env.DB, as written in data-guard.left.json. */
const found = Object.fromEntries(
  sourceFiles(APP)
    .map((path) => [relative(APP, path).split("\\").join("/"), readFileSync(path, "utf8").split("\n").filter((l) => DATABASE.test(l)).map(normal)])
    .filter(([, lines]) => lines.length),
);

/** The lines of `a` not in `b`, each counted as many times as it's written. */
function missing(a, b) {
  const left = [...b];
  return a.filter((line) => {
    const i = left.indexOf(line);
    if (i === -1) return true;
    left.splice(i, 1);
    return false;
  });
}

describe("database access in src/app/", () => {
  test("no new database calls or SQL", () => {
    const added = Object.entries(found).flatMap(([file, lines]) => missing(lines, LEFT[file] ?? []).map((line) => `${file}: ${line}`));
    assert.deepEqual(added, [], "Use (or add) a method in src/data/<area>/query.ts or mutation.ts instead; see AGENTS.md.");
  });

  test("the list of what's left is exact", () => {
    const gone = Object.entries(LEFT).flatMap(([file, lines]) => missing(lines, found[file] ?? []).map((line) => `${file}: ${line}`));
    assert.deepEqual(gone, [], "These moved out or changed: remove them from data-guard.left.json (and a file once it's empty).");
  });
});
