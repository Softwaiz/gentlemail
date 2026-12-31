import { eq, sql } from "drizzle-orm";
import { newId, now } from "@/lib/util";
import { db } from "../db";
import { apiKeyGrants, domains, mailboxes } from "../schema";

/*
 * Everything written about the domains GentleMail receives and sends mail for. Reads are in query.ts.
 *
 * Nothing here checks access or what was typed: callers do, before calling. So never add "use server" to this file:
 * browsers could then call these directly.
 */

export class DomainMutation {
  /** Adds it turned on; returns its id. Throws (UNIQUE) if it's already there. */
  static async add(name: string): Promise<string> {
    const id = newId();
    await db.insert(domains).values({ id, name, active: 1, created_at: now() });
    return id;
  }

  static async setActive(id: string, active: boolean): Promise<void> {
    await db.update(domains).set({ active: active ? 1 : 0 }).where(eq(domains.id, id));
  }

  /**
   * With what API keys and assistants were given on it, only while no mailbox is on it (checked again here: a mailbox
   * can be created between the action's check and this). False if it has one.
   */
  static async remove(id: string): Promise<boolean> {
    const [removed] = await db.batch([
      db.delete(domains).where(sql`${domains.id} = ${id} AND NOT EXISTS (SELECT 1 FROM ${mailboxes} WHERE ${mailboxes.address} LIKE '%@' || ${domains.name})`),
      db.delete(apiKeyGrants).where(sql`${apiKeyGrants.target_type} = 'domain' AND ${apiKeyGrants.target_id} = ${id} AND NOT EXISTS (SELECT 1 FROM ${domains} WHERE ${domains.id} = ${id})`),
    ]);
    return removed.meta.changes > 0;
  }
}
