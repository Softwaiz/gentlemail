import { and, eq, getTableColumns, like, sql } from "drizzle-orm";
import type { Mailbox } from "@/lib/db";
import { db } from "../db";
import { domains, mailboxes } from "../schema";

/*
 * The domains GentleMail receives and sends mail for. Writes are in mutation.ts. Whether a domain can send through
 * Amazon SES is about its senders (lib/senders.ts), not about this.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type Domain = typeof domains.$inferSelect;
export type DomainWithCount = Domain & { mailboxes: number };
type DomainName = Pick<Domain, "id" | "name">;

/** The mailboxes on a domain: their address ends in "@<name>". */
const onDomain = (name: string) => like(mailboxes.address, `%@${name}`);

export class DomainQuery {
  /** Every domain, with how many mailboxes it has. */
  static async list(): Promise<DomainWithCount[]> {
    return db
      .select({
        ...getTableColumns(domains),
        // Written out: in a select from one table, Drizzle writes columns without their table, which a subquery would misread.
        mailboxes: sql<number>`(SELECT COUNT(*) FROM mailboxes m WHERE m.address LIKE '%@' || domains.name)`,
      })
      .from(domains)
      .orderBy(domains.name);
  }

  /** Every domain's id and name: what a key or an assistant can be given. */
  static async names(): Promise<DomainName[]> {
    return db.select({ id: domains.id, name: domains.name }).from(domains).orderBy(domains.name);
  }

  /** The names of these domains, and of no other. SQL: the ids go in as one JSON value, however many there are. */
  static async namesOf(ids: string[]): Promise<DomainName[]> {
    return db
      .select({ id: domains.id, name: domains.name })
      .from(domains)
      .where(sql`${domains.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`);
  }

  static async exists(id: string): Promise<boolean> {
    return !!(await db.select({ id: domains.id }).from(domains).where(eq(domains.id, id)).get());
  }

  static async get(id: string): Promise<Domain | null> {
    return (await db.select().from(domains).where(eq(domains.id, id)).get()) ?? null;
  }

  static async byName(name: string): Promise<Domain | null> {
    return (await db.select().from(domains).where(eq(domains.name, name)).get()) ?? null;
  }

  /** Whether this domain is in the app and turned on: mail can be sent from it, and mailboxes made on it. */
  static async isActive(name: string): Promise<boolean> {
    return !!(await db.select({ id: domains.id }).from(domains).where(and(eq(domains.name, name), eq(domains.active, 1))).get());
  }

  static async mailboxes(name: string): Promise<Mailbox[]> {
    return db.select().from(mailboxes).where(onDomain(name)).orderBy(mailboxes.address);
  }

  static async hasMailboxes(name: string): Promise<boolean> {
    return !!(await db.select({ id: mailboxes.id }).from(mailboxes).where(onDomain(name)).limit(1).get());
  }
}
