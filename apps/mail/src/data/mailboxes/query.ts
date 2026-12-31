import { and, count, desc, eq, getTableColumns, gte, inArray, ne, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { User } from "@/lib/auth";
import type { Mailbox } from "@/lib/db";
import type { MailboxSending } from "@/lib/route";
import type { FallbackReason } from "@/lib/send/errors";
import { toSender } from "@/lib/senders";
import { sesAccount } from "@/lib/ses";
import type { SenderRule } from "@/lib/spam";
import { domainOf } from "@/lib/util";
import { db } from "../db";
import { type Mailboxes, fragment } from "../rows";
import { mailboxMembers, mailboxes, messages, senderRules, users } from "../schema";
import { SenderQuery } from "../senders/query";

/*
 * Mailboxes: the addresses people read and send from, who can open each, the senders each blocks or trusts, and how
 * each sends. Writes are in mutation.ts. Its messages are another area. Receiving and sending mail are pieces of work of
 * their own (lib/inbound.ts, lib/route.ts); deciding what's spam is in lib/spam.ts.
 *
 * Who may open a mailbox is written once, here (canOpen and openableBy, below). The methods that end in For take the
 * person and apply it in their SQL, and so do other areas' reads.
 *
 * Nothing else here checks access: callers do, before calling. So never add "use server" to this file: browsers could
 * then call these directly.
 */

export type MailboxListItem = Mailbox & { total: number; member_names: string | null; ses_ready: number | null };
export type MailboxUser = { id: string; name: string; email: string; role: string; member: number };

/*
 * Who may open a mailbox: an admin opens every one, anyone else those they're a member of. The only place this rule is
 * written, in two shapes that read only what they need: canOpen for one mailbox (a single membership looked up) and
 * openableBy for lists (the person's memberships). Every read of what one person may open, here and in other areas
 * (contacts), goes through one of them.
 */
const opensEvery = (user: Pick<User, "role">) => user.role === "admin";
const MEMBERSHIPS = "SELECT mailbox_id FROM mailbox_members WHERE user_id = ?";

/** SQL condition: this person can open mailbox `column` (a column, or a value). */
export function canOpen(user: Pick<User, "id" | "role">, column: SQLWrapper | string): SQL {
  if (opensEvery(user)) return sql`1 = 1`;
  return sql`EXISTS (SELECT 1 FROM ${mailboxMembers} WHERE ${mailboxMembers.user_id} = ${user.id} AND ${mailboxMembers.mailbox_id} = ${column})`;
}

/** The mailboxes a person can open, for `column IN (…)` (as text with its binds: the shape lib/apikeys.ts gives for keys). */
export function openableBy(user: Pick<User, "id" | "role">): Mailboxes {
  if (opensEvery(user)) return { sql: "SELECT id FROM mailboxes", binds: [] };
  return { sql: MEMBERSHIPS, binds: [user.id] };
}

/** The mailboxes a person can open. */
const openFor = (user: User) => sql`${mailboxes.id} IN (${fragment(openableBy(user))})`;

export class MailboxQuery {
  /** The mailboxes a person can open, with how many unread messages each inbox holds. */
  static async listFor(user: User): Promise<(Mailbox & { unread: number })[]> {
    return db
      .select({
        ...getTableColumns(mailboxes),
        // Written out: in a select from one table, Drizzle writes columns without their table, which a subquery would misread.
        unread: sql<number>`(SELECT COUNT(*) FROM messages x WHERE x.mailbox_id = mailboxes.id AND x.folder = 'inbox' AND x.is_read = 0)`,
      })
      .from(mailboxes)
      .where(openFor(user))
      .orderBy(mailboxes.address);
  }

  /** The same mailboxes, ids and addresses only (no unread counts). */
  static async addressesFor(user: User): Promise<{ id: string; address: string }[]> {
    return db.select({ id: mailboxes.id, address: mailboxes.address }).from(mailboxes).where(openFor(user)).orderBy(mailboxes.address);
  }

  /** The mailbox, if this person may open it. */
  static async getFor(user: User, mailboxId: string): Promise<Mailbox | null> {
    return (await db.select().from(mailboxes).where(and(eq(mailboxes.id, mailboxId), canOpen(user, mailboxes.id))).get()) ?? null;
  }

  /** Every mailbox, with its message count, the names of its members, and whether SES can send for its domain. */
  static async list(): Promise<MailboxListItem[]> {
    // Written out: in a select from one table, Drizzle writes columns without their table, which a subquery would misread.
    return db
      .select({
        ...getTableColumns(mailboxes),
        total: sql<number>`(SELECT COUNT(*) FROM messages x WHERE x.mailbox_id = mailboxes.id)`,
        member_names: sql<string | null>`(SELECT GROUP_CONCAT(u.name, ', ') FROM mailbox_members mm JOIN users u ON u.id = mm.user_id WHERE mm.mailbox_id = mailboxes.id)`,
        ses_ready: sql<number | null>`(SELECT MAX(s.status = 'verified') FROM senders s
          WHERE s.domain = substr(mailboxes.address, instr(mailboxes.address, '@') + 1) COLLATE NOCASE)`,
      })
      .from(mailboxes)
      .orderBy(mailboxes.address);
  }

  static async addresses(): Promise<Pick<Mailbox, "id" | "address">[]> {
    return db.select({ id: mailboxes.id, address: mailboxes.address }).from(mailboxes).orderBy(mailboxes.address);
  }

  static async get(id: string): Promise<Mailbox | null> {
    return (await db.select().from(mailboxes).where(eq(mailboxes.id, id)).get()) ?? null;
  }

  static async exists(id: string): Promise<boolean> {
    return !!(await db.select({ id: mailboxes.id }).from(mailboxes).where(eq(mailboxes.id, id)).get());
  }

  static async addressTaken(address: string): Promise<boolean> {
    return !!(await db.select({ id: mailboxes.id }).from(mailboxes).where(eq(mailboxes.address, address)).get());
  }

  /** Who can open which mailbox. Admins open them all, so their rows don't matter. */
  static async memberships(): Promise<{ mailbox_id: string; user_id: string }[]> {
    return db.select().from(mailboxMembers);
  }

  /** How many people a mailbox was given to, admins not counted. */
  static async memberCount(id: string): Promise<number> {
    const row = await db
      .select({ n: count() })
      .from(mailboxMembers)
      .innerJoin(users, eq(users.id, mailboxMembers.user_id))
      .where(and(eq(mailboxMembers.mailbox_id, id), ne(users.role, "admin")))
      .get();
    return row!.n;
  }

  /** Every user, and whether each is a member of this mailbox. */
  static async users(id: string): Promise<MailboxUser[]> {
    return db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        // Written out, as in list().
        member: sql<number>`EXISTS (SELECT 1 FROM mailbox_members mm WHERE mm.user_id = users.id AND mm.mailbox_id = ${id})`,
      })
      .from(users)
      .orderBy(users.name);
  }

  /** A mailbox's way out, for its Sending tab and the New mailbox steps. */
  static async sending(mailbox: Pick<Mailbox, "id" | "address" | "send_via">): Promise<MailboxSending> {
    const [account, row] = await Promise.all([sesAccount(), SenderQuery.forDomain(domainOf(mailbox.address))]);
    const sender = row && toSender(row);
    return { id: mailbox.id, address: mailbox.address, send_via: mailbox.send_via, connected: !!account, status: sender?.status ?? null, records: sender?.records ?? [] };
  }

  /**
   * Mail that took Cloudflare because SES couldn't send it, by reason, since SES last sent one for the same mailbox; for
   * one mailbox, or all that use SES. A message too large for SES, or sent while the domain waits for its DNS records, is
   * expected: it isn't counted. SQL: a join on a grouped subquery reads better written out.
   */
  static async sesFallbacks(mailboxId: string | null = null): Promise<{ reason: FallbackReason; count: number; last: number }[]> {
    return db.all<{ reason: FallbackReason; count: number; last: number }>(
      sql`SELECT f.fallback_reason AS reason, COUNT(*) AS count, MAX(f.date) AS last FROM messages f
            JOIN mailboxes m ON m.id = f.mailbox_id AND m.send_via = 'ses'
            LEFT JOIN (SELECT mailbox_id, MAX(date) AS date FROM messages WHERE sent_via = 'ses' GROUP BY mailbox_id) s ON s.mailbox_id = f.mailbox_id
          WHERE f.fallback_reason IS NOT NULL AND f.fallback_reason NOT IN ('too_large', 'pending')
            AND f.date > COALESCE(s.date, 0) AND (${mailboxId} IS NULL OR f.mailbox_id = ${mailboxId})
          GROUP BY f.fallback_reason ORDER BY last DESC`,
    );
  }

  /** The address of a mailbox, as people type it: capitals don't count. */
  static async byAddress(address: string): Promise<Mailbox | null> {
    return (await db.select().from(mailboxes).where(sql`${mailboxes.address} = ${address.trim()} COLLATE NOCASE`).get()) ?? null;
  }

  /** The addresses of these mailboxes, and of no other. SQL: the ids go in as one JSON value, however many there are. */
  static async addressesOf(ids: string[]): Promise<Pick<Mailbox, "id" | "address">[]> {
    return db
      .select({ id: mailboxes.id, address: mailboxes.address })
      .from(mailboxes)
      .where(sql`${mailboxes.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`);
  }

  /** The mailboxes this person was made a member of (an admin opens the others too). */
  static async memberOf(userId: string): Promise<string[]> {
    const found = await db.select({ mailbox_id: mailboxMembers.mailbox_id }).from(mailboxMembers).where(eq(mailboxMembers.user_id, userId));
    return found.map((r) => r.mailbox_id);
  }

  /* ---------- Blocked and trusted senders ---------- */

  /** A mailbox's blocked and trusted senders, the latest first. */
  static async senderRules(mailboxId: string): Promise<SenderRule[]> {
    return db.select().from(senderRules).where(eq(senderRules.mailbox_id, mailboxId)).orderBy(desc(senderRules.created_at));
  }

  /** What a mailbox chose for this address: its own rule first, then its domain's (`domain`: "@example.com"). */
  static async senderRule(mailboxId: string, address: string, domain: string): Promise<SenderRule["kind"] | null> {
    const rule = await db
      .select({ kind: senderRules.kind })
      .from(senderRules)
      .where(and(eq(senderRules.mailbox_id, mailboxId), inArray(senderRules.sender, [address, domain])))
      .orderBy(sql`CASE WHEN ${senderRules.sender} LIKE '@%' THEN 1 ELSE 0 END`)
      .limit(1)
      .get();
    return rule?.kind ?? null;
  }

  /* ---------- Sending through Amazon SES ---------- */

  /** For the New mailbox steps: whether SES is connected, and the domains it may send for. */
  static async sesReadiness(): Promise<{ connected: boolean; ready: Set<string> }> {
    const [account, ready] = await Promise.all([sesAccount(), SenderQuery.verifiedDomains()]);
    return { connected: !!account, ready };
  }

  /** How many messages mailboxes sent through SES since the month began (UTC). Campaigns are counted apart. */
  static async sesSends(at = new Date()): Promise<number> {
    const from = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
    return db.$count(messages, and(eq(messages.sent_via, "ses"), gte(messages.date, from)));
  }

  /** A mailbox on this domain that sends through SES, other than `exceptId`. */
  static async sesOnDomain(domain: string, exceptId: string): Promise<{ address: string } | null> {
    const row = await db
      .select({ address: mailboxes.address })
      .from(mailboxes)
      .where(
        and(
          eq(mailboxes.send_via, "ses"),
          ne(mailboxes.id, exceptId),
          sql`substr(${mailboxes.address}, instr(${mailboxes.address}, '@') + 1) = ${domain} COLLATE NOCASE`,
        ),
      )
      .limit(1)
      .get();
    return row ?? null;
  }
}
