/** Some mailboxes, as the SQL that finds their ids, for `column IN (…)`. */
export type Mailboxes = { sql: string; binds: string[] };

/** Every row a statement finds. */
export async function rows<T>(statement: D1PreparedStatement): Promise<T[]> {
  const { results } = await statement.all<T>();
  return results;
}

/** Whether a statement finds anything. */
export async function exists(statement: D1PreparedStatement): Promise<boolean> {
  return !!(await statement.first());
}

/** What's typed in a search, as a LIKE pattern's text: % and _ match themselves (with ESCAPE '\\'). */
export const likeText = (q: string) => q.replace(/[\\%_]/g, "\\$&");
