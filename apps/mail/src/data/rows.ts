import { type Column, type SQL, sql } from "drizzle-orm";

/** Some mailboxes, as the SQL that finds their ids, for `column IN (…)`. */
export type Mailboxes = { sql: string; binds: string[] };

/** Every row a statement finds (areas not on Drizzle yet). */
export async function rows<T>(statement: D1PreparedStatement): Promise<T[]> {
  const { results } = await statement.all<T>();
  return results;
}

/** Whether a statement finds anything (areas not on Drizzle yet). */
export async function exists(statement: D1PreparedStatement): Promise<boolean> {
  return !!(await statement.first());
}

/**
 * SQL written as text with `?` for its values (what src/lib/ still hands over: the mailboxes a key may reach, a grant's
 * rule), as a piece of a Drizzle query: each `?` becomes one of `binds`, in order.
 */
export function fragment(piece: { sql: string; binds: readonly unknown[] }): SQL {
  const parts = piece.sql.split("?");
  if (parts.length - 1 !== piece.binds.length) throw new Error(`fragment: ${parts.length - 1} "?" for ${piece.binds.length} values`);
  return sql.join(parts.flatMap((p, i) => (i === 0 ? [sql.raw(p)] : [sql`${piece.binds[i - 1]}`, sql.raw(p)])));
}

/** What's typed in a search, as a LIKE pattern's text: % and _ match themselves (with ESCAPE '\\'). */
export const likeText = (q: string) => q.replace(/[\\%_]/g, "\\$&");

/** `column LIKE pattern ESCAPE '\'`, which Drizzle's like() can't write: a search for what's typed, % and _ included. */
export const likeEscaped = (column: SQL | Column, pattern: string): SQL => sql`${column} LIKE ${pattern} ESCAPE '\\'`;
