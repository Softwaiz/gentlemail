/*
 * No database access in src/app/ (PRD 33): pages, actions, routes, the API and MCP call the classes in src/data/
 * (or a workflow in src/lib/), never env.DB or SQL of their own.
 *
 * Older files still have some, listed in LEFT with how many such lines each has. A file's number may only go down:
 * a new query fails here even in a file that has some already. Moving one out, lower its number (or remove the file
 * from the list at 0) in the same pull request: the test fails until you do, so the list stays exact.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const APP = fileURLToPath(new URL("../src/app/", import.meta.url));

/** A line that calls the database or holds SQL. */
const DATABASE = /\benv\.DB\b|\.(prepare|batch|exec)\(|\bSELECT\b.*\bFROM\b|\bINSERT( OR \w+)? INTO\b|\bDELETE FROM\b|\bUPDATE \w+ SET\b/;

/** What's left to move, by file (path from src/app/): lines that match DATABASE. */
const LEFT = {
  "access.tsx": 3,
  "actions/campaign-sending.ts": 5,
  "actions/campaigns.ts": 8,
  "actions/connections.ts": 4,
  "actions/drafts.ts": 12,
  "actions/language.ts": 1,
  "actions/lists.ts": 10,
  "actions/mail.ts": 11,
  "actions/notifications.ts": 7,
  "actions/security.ts": 3,
  "api/index.ts": 9,
  "mcp.ts": 3,
  "pages/auth/index.tsx": 3,
  "pages/campaigns/index.tsx": 9,
  "pages/compose.tsx": 1,
  "pages/drafts/index.tsx": 2,
  "pages/files.ts": 3,
  "pages/lists/csv.ts": 1,
  "pages/lists/index.tsx": 1,
  "pages/mailbox/index.tsx": 4,
  "pages/mailbox/layout.tsx": 5,
  "pages/notifications/index.tsx": 1,
  "pages/oauth/index.tsx": 2,
  "pages/security.tsx": 4,
};

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(e.name) && !/\.stories\.tsx$/.test(e.name) ? [path] : [];
  });
}

const found = Object.fromEntries(
  sourceFiles(APP)
    .map((path) => [relative(APP, path).split("\\").join("/"), readFileSync(path, "utf8").split("\n").filter((l) => DATABASE.test(l)).length])
    .filter(([, n]) => n > 0),
);

describe("database access in src/app/", () => {
  test("no new database calls or SQL", () => {
    const added = Object.entries(found)
      .filter(([file, n]) => n > (LEFT[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} lines with SQL or env.DB, ${LEFT[file] ?? 0} allowed`);
    assert.deepEqual(added, [], "Use (or add) a method in src/data/<area>/query.ts or mutation.ts instead; see AGENTS.md.");
  });

  test("the list of what's left is exact", () => {
    const fewer = Object.entries(LEFT)
      .filter(([file, n]) => (found[file] ?? 0) < n)
      .map(([file, n]) => `${file}: ${found[file] ?? 0} now, ${n} listed`);
    assert.deepEqual(fewer, [], "Some moved out: lower these numbers in LEFT (remove a file at 0).");
  });
});
