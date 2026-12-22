import { env } from "cloudflare:workers";
import type { User } from "@/lib/auth";
import type { Mailbox } from "@/lib/db";
import type { MailboxSending } from "@/lib/route";
import type { FallbackReason } from "@/lib/send/errors";
import { toSender } from "@/lib/senders";
import { sesAccount } from "@/lib/ses";
import type { SenderRule } from "@/lib/spam";
import { domainOf } from "@/lib/util";
import { type Mailboxes, exists, rows } from "../rows";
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

/** SQL condition: this person can open mailbox `column` (a column or a bind). */
export function canOpen(user: Pick<User, "id" | "role">, column: string): { sql: string; binds: string[] } {
  if (opensEvery(user)) return { sql: "1 = 1", binds: [] };
  return { sql: `EXISTS (${MEMBERSHIPS} AND mailbox_id = ${column})`, binds: [user.id] };
}

/** The mailboxes a person can open, for `column IN (…)`. */
export function openableBy(user: Pick<User, "id" | "role">): Mailboxes {
  if (opensEvery(user)) return { sql: "SELECT id FROM mailboxes", binds: [] };
  return { sql: MEMBERSHIPS, binds: [user.id] };
}

/** The mailboxes a person can open, `columns` of `m`, by address. */
const mailboxesFor = (user: User, columns: string) => {
  const open = openableBy(user);
  return env.DB.prepare(`SELECT ${columns} FROM mailboxes m WHERE m.id IN (${open.sql}) ORDER BY m.address`).bind(...open.binds);
};

export class MailboxQuery {
  /** The mailboxes a person can open, with how many unread messages each inbox holds. */
  static async listFor(user: User): Promise<(Mailbox & { unread: number })[]> {
    const unread = "(SELECT COUNT(*) FROM messages x WHERE x.mailbox_id = m.id AND x.folder = 'inbox' AND x.is_read = 0) AS unread";
    return (await mailboxesFor(user, `m.*, ${unread}`).all<Mailbox & { unread: number }>()).results;
  }

  /** The same mailboxes, ids and addresses only (no unread counts). */
  static async addressesFor(user: User): Promise<{ id: string; address: string }[]> {
    return (await mailboxesFor(user, "m.id, m.address").all<{ id: string; address: string }>()).results;
  }

  /** The mailbox, if this person may open it. */
  static async getFor(user: User, mailboxId: string): Promise<Mailbox | null> {
    const open = canOpen(user, "m.id");
    return env.DB.prepare(`SELECT m.* FROM mailboxes m WHERE m.id = ? AND ${open.sql}`)
      .bind(mailboxId, ...open.binds)
      .first<Mailbox>();
  }

  /** Every mailbox, with its message count, the names of its members, and whether SES can send for its domain. */
  static async list(): Promise<MailboxListItem[]> {
    return rows<MailboxListItem>(
      env.DB.prepare(
        `SELECT m.*,
          (SELECT COUNT(*) FROM messages x WHERE x.mailbox_id = m.id) AS total,
          (SELECT GROUP_CONCAT(u.name, ', ') FROM mailbox_members mm JOIN users u ON u.id = mm.user_id WHERE mm.mailbox_id = m.id) AS member_names,
          (SELECT MAX(s.status = 'verified') FROM senders s WHERE s.domain = substr(m.address, instr(m.address, '@') + 1) COLLATE NOCASE) AS ses_ready
         FROM mailboxes m ORDER BY m.address`,
      ),
    );
  }

  static async addresses(): Promise<Pick<Mailbox, "id" | "address">[]> {
    return rows<Pick<Mailbox, "id" | "address">>(env.DB.prepare("SELECT id, address FROM mailboxes ORDER BY address"));
  }

  static async get(id: string): Promise<Mailbox | null> {
    return env.DB.prepare("SELECT * FROM mailboxes WHERE id = ?").bind(id).first<Mailbox>();
  }

  static async exists(id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM mailboxes WHERE id = ?").bind(id));
  }

  static async addressTaken(address: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM mailboxes WHERE address = ?").bind(address));
  }

  /** Who can open which mailbox. Admins open them all, so their rows don't matter. */
  static async memberships(): Promise<{ mailbox_id: string; user_id: string }[]> {
    return rows<{ mailbox_id: string; user_id: string }>(env.DB.prepare("SELECT mailbox_id, user_id FROM mailbox_members"));
  }

  /** How many people a mailbox was given to, admins not counted. */
  static async memberCount(id: string): Promise<number> {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM mailbox_members mm JOIN users u ON u.id = mm.user_id WHERE mm.mailbox_id = ? AND u.role != 'admin'",
    )
      .bind(id)
      .first<{ n: number }>();
    return row!.n;
  }

  /** Every user, and whether each is a member of this mailbox. */
  static async users(id: string): Promise<MailboxUser[]> {
    return rows<MailboxUser>(
      env.DB.prepare(
        `SELECT u.id, u.name, u.email, u.role,
           EXISTS(SELECT 1 FROM mailbox_members mm WHERE mm.user_id = u.id AND mm.mailbox_id = ?) AS member
         FROM users u ORDER BY u.name`,
      ).bind(id),
    );
  }

  /** A mailbox's way out, for its Sending tab and the New mailbox steps. */
  static async sending(mailbox: Pick<Mailbox, "id" | "address" | "send_via">): Promise<MailboxSending> {
    const [account, row] = await Promise.all([
      sesAccount(),
      SenderQuery.forDomain(domainOf(mailbox.address)),
    ]);
    const sender = row && toSender(row);
    return { id: mailbox.id, address: mailbox.address, send_via: mailbox.send_via, connected: !!account, status: sender?.status ?? null, records: sender?.records ?? [] };
  }

  /**
   * Mail that took Cloudflare because SES couldn't send it, by reason, since SES last sent one for the same mailbox; for
   * one mailbox, or all that use SES. A message too large for SES, or sent while the domain waits for its DNS records, is
   * expected: it isn't counted.
   */
  static async sesFallbacks(mailboxId: string | null = null): Promise<{ reason: FallbackReason; count: number; last: number }[]> {
    return rows<{ reason: FallbackReason; count: number; last: number }>(
      env.DB.prepare(
        `SELECT f.fallback_reason AS reason, COUNT(*) AS count, MAX(f.date) AS last FROM messages f
           JOIN mailboxes m ON m.id = f.mailbox_id AND m.send_via = 'ses'
           LEFT JOIN (SELECT mailbox_id, MAX(date) AS date FROM messages WHERE sent_via = 'ses' GROUP BY mailbox_id) s ON s.mailbox_id = f.mailbox_id
         WHERE f.fallback_reason IS NOT NULL AND f.fallback_reason NOT IN ('too_large', 'pending')
           AND f.date > COALESCE(s.date, 0) AND (?1 IS NULL OR f.mailbox_id = ?1)
         GROUP BY f.fallback_reason ORDER BY last DESC`,
      ).bind(mailboxId),
    );
  }

  /** The address of a mailbox, as people type it: capitals don't count. */
  static async byAddress(address: string): Promise<Mailbox | null> {
    return env.DB.prepare("SELECT * FROM mailboxes WHERE address = ? COLLATE NOCASE").bind(address.trim()).first<Mailbox>();
  }

  /** The addresses of these mailboxes, and of no other. */
  static async addressesOf(ids: string[]): Promise<Pick<Mailbox, "id" | "address">[]> {
    return rows(env.DB.prepare("SELECT id, address FROM mailboxes WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)));
  }

  /** The mailboxes this person was made a member of (an admin opens the others too). */
  static async memberOf(userId: string): Promise<string[]> {
    const found = await rows<{ mailbox_id: string }>(env.DB.prepare("SELECT mailbox_id FROM mailbox_members WHERE user_id = ?").bind(userId));
    return found.map((r) => r.mailbox_id);
  }

  /* ---------- Blocked and trusted senders ---------- */

  /** A mailbox's blocked and trusted senders, the latest first. */
  static async senderRules(mailboxId: string): Promise<SenderRule[]> {
    return rows(env.DB.prepare("SELECT * FROM sender_rules WHERE mailbox_id = ? ORDER BY created_at DESC").bind(mailboxId));
  }

  /** What a mailbox chose for this address: its own rule first, then its domain's (`domain`: "@example.com"). */
  static async senderRule(mailboxId: string, address: string, domain: string): Promise<SenderRule["kind"] | null> {
    const rule = await env.DB.prepare(
      `SELECT kind FROM sender_rules WHERE mailbox_id = ? AND sender IN (?, ?)
       ORDER BY CASE WHEN sender LIKE '@%' THEN 1 ELSE 0 END LIMIT 1`,
    )
      .bind(mailboxId, address, domain)
      .first<{ kind: SenderRule["kind"] }>();
    return rule?.kind ?? null;
  }

  /* ---------- Sending through Amazon SES ---------- */

  /** For the New mailbox steps: whether SES is connected, and the domains it may send for. */
  static async sesReadiness(): Promise<{ connected: boolean; ready: Set<string> }> {
    const [account, ready] = await Promise.all([
      sesAccount(),
      SenderQuery.verifiedDomains(),
    ]);
    return { connected: !!account, ready };
  }

  /** How many messages mailboxes sent through SES since the month began (UTC). Campaigns are counted apart. */
  static async sesSends(at = new Date()): Promise<number> {
    const from = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE sent_via = 'ses' AND date >= ?").bind(from).first<{ n: number }>();
    return row!.n;
  }

  /** A mailbox on this domain that sends through SES, other than `exceptId`. */
  static async sesOnDomain(domain: string, exceptId: string): Promise<{ address: string } | null> {
    return env.DB.prepare("SELECT address FROM mailboxes WHERE send_via = 'ses' AND id != ? AND substr(address, instr(address, '@') + 1) = ? COLLATE NOCASE LIMIT 1")
      .bind(exceptId, domain)
      .first<{ address: string }>();
  }}
