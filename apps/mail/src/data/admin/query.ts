import { env } from "cloudflare:workers";
import type { User } from "@/lib/auth";
import type { Mailbox } from "@/lib/db";
import type { MailboxSending } from "@/lib/route";
import type { FallbackReason } from "@/lib/send/errors";
import { toSender } from "@/lib/senders";
import { sesAccount } from "@/lib/ses";
import { type UpdateNews, isUpdateCheckOn, updateNews } from "@/lib/updates";
import { domainOf } from "@/lib/util";
import { exists, rows } from "../rows";
import { SenderQuery } from "../senders/query";

/*
 * What only admins read from the database and no area owns yet: it moves to its own pair (as users/ and api-keys/ did),
 * area by area. What the rest of the app reads too (the news of an update) has its
 * SQL in src/lib/, and is called from here. Writes are in mutation.ts.
 *
 * Nothing here checks access: the routes (requireAdmin) and each action (adminOnly) do, before calling it.
 * So never add "use server" to this file: browsers could then call these directly.
 */

export type AdminMailbox = Mailbox & { total: number; member_names: string | null; ses_ready: number | null };
export type MailboxUser = { id: string; name: string; email: string; role: string; member: number };
export type AdminCounts = Record<"domains" | "users" | "mailboxes" | "keys" | "assistants" | "webhooks", number>;

export class AdminQuery {
  /** How many each of Admin's tabs holds. */
  static async counts(): Promise<AdminCounts> {
    const counts = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM domains) AS domains,
              (SELECT COUNT(*) FROM users) AS users,
              (SELECT COUNT(*) FROM mailboxes) AS mailboxes,
              (SELECT COUNT(*) FROM api_keys WHERE user_id IS NULL) AS keys,
              (SELECT COUNT(*) FROM api_keys WHERE user_id IS NOT NULL AND revoked_at IS NULL) AS assistants,
              (SELECT COUNT(*) FROM webhooks) AS webhooks`,
    ).first<AdminCounts>();
    return counts!;
  }

  /* ---------- Mailboxes ---------- */

  /** Every mailbox, with its message count, the names of its members, and whether SES can send for its domain. */
  static async mailboxes(): Promise<AdminMailbox[]> {
    return rows<AdminMailbox>(
      env.DB.prepare(
        `SELECT m.*,
          (SELECT COUNT(*) FROM messages x WHERE x.mailbox_id = m.id) AS total,
          (SELECT GROUP_CONCAT(u.name, ', ') FROM mailbox_members mm JOIN users u ON u.id = mm.user_id WHERE mm.mailbox_id = m.id) AS member_names,
          (SELECT MAX(s.status = 'verified') FROM senders s WHERE s.domain = substr(m.address, instr(m.address, '@') + 1) COLLATE NOCASE) AS ses_ready
         FROM mailboxes m ORDER BY m.address`,
      ),
    );
  }

  static async mailboxAddresses(): Promise<Pick<Mailbox, "id" | "address">[]> {
    return rows<Pick<Mailbox, "id" | "address">>(env.DB.prepare("SELECT id, address FROM mailboxes ORDER BY address"));
  }

  static async mailbox(id: string): Promise<Mailbox | null> {
    return env.DB.prepare("SELECT * FROM mailboxes WHERE id = ?").bind(id).first<Mailbox>();
  }

  static async mailboxExists(id: string): Promise<boolean> {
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
  static async mailboxMemberCount(id: string): Promise<number> {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM mailbox_members mm JOIN users u ON u.id = mm.user_id WHERE mm.mailbox_id = ? AND u.role != 'admin'",
    )
      .bind(id)
      .first<{ n: number }>();
    return row!.n;
  }

  /** Every user, and whether each is a member of this mailbox. */
  static async mailboxUsers(id: string): Promise<MailboxUser[]> {
    return rows<MailboxUser>(
      env.DB.prepare(
        `SELECT u.id, u.name, u.email, u.role,
           EXISTS(SELECT 1 FROM mailbox_members mm WHERE mm.user_id = u.id AND mm.mailbox_id = ?) AS member
         FROM users u ORDER BY u.name`,
      ).bind(id),
    );
  }

  /** Every user who can't open this mailbox, and whether each was ticked to see its contacts. */
  static async contactViewers(id: string): Promise<{ id: string; name: string; email: string; sees: number }[]> {
    return rows<{ id: string; name: string; email: string; sees: number }>(
      env.DB.prepare(
        `SELECT u.id, u.name, u.email, EXISTS(SELECT 1 FROM contact_viewers v WHERE v.user_id = u.id AND v.mailbox_id = ?1) AS sees
         FROM users u WHERE u.role != 'admin' AND NOT EXISTS (SELECT 1 FROM mailbox_members mm WHERE mm.user_id = u.id AND mm.mailbox_id = ?1)
         ORDER BY u.name`,
      ).bind(id),
    );
  }

  /** A mailbox's way out, for its Sending tab and the New mailbox steps. */
  static async mailboxSending(mailbox: Pick<Mailbox, "id" | "address" | "send_via">): Promise<MailboxSending> {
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

  /* ---------- Updates ---------- */

  static async isUpdateCheckOn(): Promise<boolean> {
    return isUpdateCheckOn();
  }

  static async updateNews(user: User): Promise<UpdateNews | null> {
    return updateNews(user);
  }

  /* ---------- Amazon SES ---------- */

  /** For the New mailbox steps: whether SES is connected, and the domains it may send for. */
  static async sesReadiness(): Promise<{ connected: boolean; ready: Set<string> }> {
    const [account, ready] = await Promise.all([
      sesAccount(),
      SenderQuery.verifiedDomains(),
    ]);
    return { connected: !!account, ready };
  }

  /** How many messages mailboxes sent through SES since the month began (UTC). Campaigns are counted apart. */
  static async sesMailboxSends(at = new Date()): Promise<number> {
    const from = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE sent_via = 'ses' AND date >= ?").bind(from).first<{ n: number }>();
    return row!.n;
  }

  /** A mailbox on this domain that sends through SES, other than `exceptId`. */
  static async sesMailboxOnDomain(domain: string, exceptId: string): Promise<{ address: string } | null> {
    return env.DB.prepare("SELECT address FROM mailboxes WHERE send_via = 'ses' AND id != ? AND substr(address, instr(address, '@') + 1) = ? COLLATE NOCASE LIMIT 1")
      .bind(exceptId, domain)
      .first<{ address: string }>();
  }
}
