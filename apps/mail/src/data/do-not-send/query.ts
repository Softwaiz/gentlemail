import { desc, inArray, type SQL, sql } from "drizzle-orm";
import { normalizeEmail } from "@/lib/lists";
import { chunks } from "@/lib/util";
import { db } from "../db";
import { likeText } from "../rows";
import { doNotSend } from "../schema";

/*
 * The do-not-send list (PRD 16, phase 0): addresses nothing is sent to, on any list, by any campaign or confirmation
 * email. Read before every send. Writes are in mutation.ts. The campaign engine leaves these addresses out in its own
 * query of who receives (lib/campaigns/recipients.ts).
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type DoNotSendRow = typeof doNotSend.$inferSelect;
export type DoNotSendReason = DoNotSendRow["reason"];
type Page = { size: number; offset: number };

/** The addresses matching a search ("" for all). Drizzle's like() has no ESCAPE, so this one stays SQL. */
function matching(q: string): SQL | undefined {
  if (!q) return undefined;
  return sql`${doNotSend.email} LIKE ${`%${likeText(q.toLowerCase())}%`} ESCAPE '\\'`;
}

export class DoNotSendQuery {
  /** A page of the addresses that match a search ("" for all), newest first. */
  static async list(q: string, { size, offset }: Page): Promise<DoNotSendRow[]> {
    return db.select().from(doNotSend).where(matching(q)).orderBy(desc(doNotSend.created_at), doNotSend.email).limit(size).offset(offset);
  }

  /** How many addresses match a search ("" for all). */
  static async count(q = ""): Promise<number> {
    return db.$count(doNotSend, matching(q));
  }

  /** Which of these addresses (any number) are on the list, in lowercase. */
  static async among(emails: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    for (const part of chunks([...new Set(emails.map(normalizeEmail))])) {
      const rows = await db.select({ email: doNotSend.email }).from(doNotSend).where(inArray(doNotSend.email, part));
      for (const r of rows) found.add(normalizeEmail(r.email));
    }
    return found;
  }

  static async has(email: string): Promise<boolean> {
    return (await DoNotSendQuery.among([email])).size > 0;
  }
}
