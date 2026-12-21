import { env } from "cloudflare:workers";
import { normalizeEmail } from "@/lib/lists";
import { type Sender, type SenderRow, toSender } from "@/lib/senders";
import { exists, rows } from "../rows";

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

/** Whether a person may send campaigns from a sender `s`: not from a mailbox's own address unless they can open that mailbox. Binds: maySendBinds. */
const MAY_SEND_FROM = `(s.for_mailbox = 0 OR ? = 1 OR EXISTS (
  SELECT 1 FROM mailboxes m JOIN mailbox_members mm ON mm.mailbox_id = m.id WHERE m.address = s.email COLLATE NOCASE AND mm.user_id = ?))`;
const maySendBinds = (user: Person) => [user.role === "admin" ? 1 : 0, user.id] as const;

export class SenderQuery {
  /** Every sender, with its DNS records. */
  static async list(): Promise<Sender[]> {
    return (await rows<SenderRow>(env.DB.prepare("SELECT * FROM senders ORDER BY email COLLATE NOCASE"))).map(toSender);
  }

  static async count(): Promise<number> {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM senders").first<{ n: number }>();
    return row!.n;
  }

  static async get(id: string): Promise<SenderRow | null> {
    return env.DB.prepare("SELECT * FROM senders WHERE id = ?").bind(id).first<SenderRow>();
  }

  static async byEmail(email: string): Promise<SenderRow | null> {
    return env.DB.prepare("SELECT * FROM senders WHERE email = ?").bind(normalizeEmail(email)).first<SenderRow>();
  }

  /* ---------- Who may send from which ---------- */

  /** Whether there's a sender with this id and SES may send from it. */
  static async isVerified(id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM senders WHERE id = ? AND status = 'verified'").bind(id));
  }

  /** Every verified sender, mailboxes' own included. */
  static async verified(): Promise<SenderName[]> {
    return rows<SenderName>(env.DB.prepare("SELECT id, email, name FROM senders WHERE status = 'verified' ORDER BY email"));
  }

  /** The verified senders this person may send campaigns from. */
  static async verifiedFor(user: Person): Promise<SenderName[]> {
    return rows<SenderName>(
      env.DB.prepare(`SELECT s.id, s.email, s.name FROM senders s WHERE s.status = 'verified' AND ${MAY_SEND_FROM} ORDER BY s.email`).bind(...maySendBinds(user)),
    );
  }

  /** Whether this person may send campaigns from this sender, verified or not. */
  static async maySendFrom(user: Person, id: string): Promise<boolean> {
    return exists(env.DB.prepare(`SELECT 1 FROM senders s WHERE s.id = ? AND ${MAY_SEND_FROM}`).bind(id, ...maySendBinds(user)));
  }

  /* ---------- Their domains ---------- */

  /** The sender that says whether SES may send for a domain: a verified one first. */
  static async forDomain(domain: string): Promise<SenderRow | null> {
    return env.DB.prepare("SELECT * FROM senders WHERE domain = ? COLLATE NOCASE ORDER BY status = 'verified' DESC, checked_at DESC LIMIT 1").bind(domain).first<SenderRow>();
  }

  /** The domains SES may send for, in lowercase. */
  static async verifiedDomains(): Promise<Set<string>> {
    const found = await rows<{ domain: string }>(env.DB.prepare("SELECT DISTINCT domain FROM senders WHERE status = 'verified'"));
    return new Set(found.map((d) => d.domain.toLowerCase()));
  }

  /** Whether a domain has a sender, and if GentleMail added it to SES. Null: no sender on it. */
  static async domain(domain: string): Promise<{ identity_created: number } | null> {
    return env.DB.prepare("SELECT identity_created FROM senders WHERE domain = ? LIMIT 1").bind(domain).first<{ identity_created: number }>();
  }

  /** Whether a domain has a sender other than this one. */
  static async domainHasOthers(domain: string, id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM senders WHERE domain = ? AND id != ? LIMIT 1").bind(domain, id));
  }

  /** The sender with this address: how many lists and unfinished campaigns use it, and whether it's the last on a domain GentleMail added. */
  static async usage(email: string): Promise<{ uses: number; last: number } | null> {
    return env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM lists l WHERE l.sender_id = s.id)
         + (SELECT COUNT(*) FROM campaigns c WHERE c.sender_id = s.id AND c.status NOT IN ('done', 'cancelled')) AS uses,
         s.identity_created = 1 AND NOT EXISTS (SELECT 1 FROM senders o WHERE o.domain = s.domain AND o.id != s.id) AS last
       FROM senders s WHERE s.email = ?`,
    )
      .bind(normalizeEmail(email))
      .first<{ uses: number; last: number }>();
  }
}
