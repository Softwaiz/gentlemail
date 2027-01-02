/*
 * The tables, described for Drizzle (PRD 41), one file per area. They describe what the migrations in migrations/ build,
 * and test/schema.test.mjs checks the two agree: a migration that changes a table changes its file here too.
 *
 * Property names are the column names, snake_case as in the SQL, so the rows Drizzle returns have the shape the
 * hand-written row types had. Column order follows the table's (columns added later come last).
 *
 * Node runs these files directly in the tests: they import Drizzle and each other (with .ts), nothing else.
 */
export * from "./api-keys.ts";
export * from "./campaigns.ts";
export * from "./contacts.ts";
export * from "./drafts.ts";
export * from "./lists.ts";
export * from "./mailboxes.ts";
export * from "./messages.ts";
export * from "./notifications.ts";
export * from "./senders.ts";
export * from "./settings.ts";
export * from "./users.ts";
export * from "./webhooks.ts";
