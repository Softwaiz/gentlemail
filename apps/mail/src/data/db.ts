import { env } from "cloudflare:workers";
import { DrizzleQueryError, SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { SQLiteAsyncDialect, SQLitePreparedQuery } from "drizzle-orm/sqlite-core";
import * as schema from "./schema";

/*
 * Drizzle wraps what D1 throws in an error of its own whose message holds the query and every value bound to it
 * ("Failed query: … params: …"): email addresses, names, password hashes, secrets. Errors get logged, so that message
 * must never leave here: D1's own error, which holds only SQLite's message, is thrown as it was before Drizzle.
 * queryWithCache is where Drizzle 0.45 wraps every query it runs; test/senders.test.mjs checks that no bound value
 * reaches the logs, so an upgrade that moves it fails there. Batches aren't wrapped.
 */
const prepared = SQLitePreparedQuery.prototype as unknown as { queryWithCache: (this: unknown, ...args: unknown[]) => Promise<unknown> };
const queryWithCache = prepared.queryWithCache;
if (typeof queryWithCache !== "function") throw new Error("Drizzle no longer has SQLitePreparedQuery.queryWithCache: see db.ts");
prepared.queryWithCache = async function (...args) {
  try {
    return await queryWithCache.apply(this, args);
  } catch (e) {
    throw e instanceof DrizzleQueryError && e.cause ? e.cause : e;
  }
};

/*
 * The database through Drizzle (PRD 41): queries written against schema/, run on the same D1 binding. Only the
 * classes in src/data/ (and the workflows in src/lib/) use it, as with env.DB.
 */
export const db = drizzle(env.DB, { schema });

const dialect = new SQLiteAsyncDialect();

/**
 * A Drizzle query (or SQL written with sql``) as a D1 statement, for the methods that hand one to a workflow in src/lib/ to run in its own
 * env.DB.batch (it can't mix Drizzle's queries with its own statements). The SQL and values are the ones Drizzle runs.
 */
export function statement(query: SQL | { toSQL(): { sql: string; params: unknown[] } }): D1PreparedStatement {
  const { sql, params } = query instanceof SQL ? dialect.sqlToQuery(query) : query.toSQL();
  return env.DB.prepare(sql).bind(...params);
}

/**
 * Runs these as one transaction, as env.DB.batch does: for a batch that holds SQL written with sql`` or a statement from
 * src/lib/, which Drizzle's own db.batch can't run (it binds only its query builder's). Answers D1's results.
 */
export function batch(items: (D1PreparedStatement | SQL | { toSQL(): { sql: string; params: unknown[] } })[]): Promise<D1Result[]> {
  return env.DB.batch(items.map((i) => (i instanceof SQL || "toSQL" in i ? statement(i) : i)));
}
