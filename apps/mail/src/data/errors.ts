import { DrizzleQueryError } from "drizzle-orm";

/*
 * What went wrong in the database, asked here rather than by matching D1's text elsewhere. db.ts throws D1's own error
 * rather than Drizzle's wrapper ("Failed query: …", with D1's error as its cause); these look through the wrapper anyway,
 * so callers get the same answer from Drizzle, env.DB or a batch whatever Drizzle does.
 */

/** D1's own message for an error, under Drizzle's wrapper if there is one. */
export function databaseMessage(e: unknown): string {
  const inner = e instanceof DrizzleQueryError && e.cause ? e.cause : e;
  return inner instanceof Error ? inner.message : String(inner);
}

/** The write broke a UNIQUE constraint: the address, key or name is taken already. */
export const isUniqueViolation = (e: unknown) => /UNIQUE constraint/i.test(databaseMessage(e));

/** The table isn't there yet (a migration not applied). */
export const isMissingTable = (e: unknown) => /no such table/i.test(databaseMessage(e));
