import { and, desc, eq, ne, sql } from "drizzle-orm";
import { normalizeEmail } from "@/lib/lists";
import { type Sender, type SenderRow, toSender } from "@/lib/senders";
import { db } from "../db";
import { mailboxMembers, mailboxes, senders } from "../schema";

/*
 * Senders: the addresses that campaigns, confirmation emails and mailboxes send from through Amazon SES. Writes are in
 * mutation.ts. Asking SES about a domain, and saving what it says, is one piece of work, in lib/senders.ts. The campaign
 * engine reads its sender from the database it's given, so its tests can run it on their own.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type SenderName = Pick<SenderRow, "id" | "email" | "name">;
type Person = { id: string; role: string };

/** Whether a person may send campaigns from a sender: not from a mailbox's own address unless they can open that mailbox. */
const maySendFrom = (user: Person) =>
  sql`(${senders.for_mailbox} = 0 OR ${user.role === "admin" ? 1 : 0} = 1 OR EXISTS (
    SELECT 1 FROM ${mailboxes} m JOIN ${mailboxMembers} mm ON mm.mailbox_id = m.id WHERE m.address = ${senders.email} COLLATE NOCASE AND mm.user_id = ${user.id}))`;

const named = { id: senders.id, email: senders.email, name: senders.name };
const verified = eq(senders.status, "verified");

export class SenderQuery {
  /** Every sender, with its DNS records. */
  static async list(): Promise<Sender[]> {
    return (await db.select().from(senders).orderBy(sql`${senders.email} COLLATE NOCASE`)).map(toSender);
  }

  static async count(): Promise<number> {
    return db.$count(senders);
  }

  static async get(id: string): Promise<SenderRow | null> {
    return (await db.select().from(senders).where(eq(senders.id, id)).get()) ?? null;
  }

  static async byEmail(email: string): Promise<SenderRow | null> {
    return (await db.select().from(senders).where(eq(senders.email, normalizeEmail(email))).get()) ?? null;
  }

  /* ---------- Who may send from which ---------- */

  /** Whether there's a sender with this id and SES may send from it. */
  static async isVerified(id: string): Promise<boolean> {
    return !!(await db.select({ id: senders.id }).from(senders).where(and(eq(senders.id, id), verified)).get());
  }

  /** Every verified sender, mailboxes' own included. */
  static async verified(): Promise<SenderName[]> {
    return db.select(named).from(senders).where(verified).orderBy(senders.email);
  }

  /** The verified senders this person may send campaigns from. */
  static async verifiedFor(user: Person): Promise<SenderName[]> {
    return db.select(named).from(senders).where(and(verified, maySendFrom(user))).orderBy(senders.email);
  }

  /** Whether this person may send campaigns from this sender, verified or not. */
  static async maySendFrom(user: Person, id: string): Promise<boolean> {
    return !!(await db.select({ id: senders.id }).from(senders).where(and(eq(senders.id, id), maySendFrom(user))).get());
  }

  /* ---------- Their domains ---------- */

  /** The sender that says whether SES may send for a domain: a verified one first. */
  static async forDomain(domain: string): Promise<SenderRow | null> {
    const row = await db
      .select()
      .from(senders)
      .where(sql`${senders.domain} = ${domain} COLLATE NOCASE`)
      .orderBy(desc(verified), desc(senders.checked_at))
      .limit(1)
      .get();
    return row ?? null;
  }

  /** The domains SES may send for, in lowercase. */
  static async verifiedDomains(): Promise<Set<string>> {
    const found = await db.selectDistinct({ domain: senders.domain }).from(senders).where(verified);
    return new Set(found.map((d) => d.domain.toLowerCase()));
  }

  /** Whether a domain has a sender, and if GentleMail added it to SES. Null: no sender on it. */
  static async domain(domain: string): Promise<{ identity_created: number } | null> {
    return (await db.select({ identity_created: senders.identity_created }).from(senders).where(eq(senders.domain, domain)).limit(1).get()) ?? null;
  }

  /** Whether a domain has a sender other than this one. */
  static async domainHasOthers(domain: string, id: string): Promise<boolean> {
    return !!(await db.select({ id: senders.id }).from(senders).where(and(eq(senders.domain, domain), ne(senders.id, id))).limit(1).get());
  }

  /**
   * The sender with this address: how many lists and unfinished campaigns use it, and whether it's the last on a domain
   * GentleMail added. SQL: two counts and a test on other rows of the same table read better written out.
   */
  static async usage(email: string): Promise<{ uses: number; last: number } | null> {
    const row = await db.get<{ uses: number; last: number }>(
      sql`SELECT (SELECT COUNT(*) FROM lists l WHERE l.sender_id = s.id)
                 + (SELECT COUNT(*) FROM campaigns c WHERE c.sender_id = s.id AND c.status NOT IN ('done', 'cancelled')) AS uses,
                 s.identity_created = 1 AND NOT EXISTS (SELECT 1 FROM senders o WHERE o.domain = s.domain AND o.id != s.id) AS last
          FROM senders s WHERE s.email = ${normalizeEmail(email)}`,
    );
    return row ?? null;
  }
}
