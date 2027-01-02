import { sql } from "drizzle-orm";
import { check, customType, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/*
 * The tables, described for Drizzle (PRD 41). It describes what the migrations in migrations/ build, and
 * test/schema.test.mjs checks the two agree: a migration that changes a table described here changes this file too.
 *
 * Only the tables of the areas moved to Drizzle are here so far (do_not_send). Property names are the column names,
 * snake_case as in the SQL, so the rows Drizzle returns have the shape the hand-written row types had.
 *
 * Node runs this file directly in the tests: it imports Drizzle and nothing else.
 */

/** Text compared without case (`COLLATE NOCASE`), which Drizzle has no option for. */
const textNoCase = customType<{ data: string; driverData: string }>({ dataType: () => "text COLLATE NOCASE" });

/** Addresses nothing is sent to, on any list: they bounced for good, complained, or an admin added them (0015). */
export const doNotSend = sqliteTable(
  "do_not_send",
  {
    email: textNoCase().primaryKey(), // lowercased
    reason: text({ enum: ["bounce", "complaint", "manual"] }).notNull(),
    detail: text().notNull().default(""), // what SES said (the bounce's diagnostic), or the admin's note
    created_at: integer().notNull(),
  },
  (t) => [check("do_not_send_reason", sql`${t.reason} IN ('bounce', 'complaint', 'manual')`)],
);
