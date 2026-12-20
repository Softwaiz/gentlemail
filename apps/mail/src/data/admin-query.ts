import { env } from "cloudflare:workers";
import { type ApiKeyRow, type Connection, type Grant, type ListGrant, listActiveGrants, listActiveListGrants, listConnections } from "@/lib/apikeys";
import type { User } from "@/lib/auth";
import type { AwsCredentials } from "@/lib/aws";
import { type CampaignSettings, campaignSettings } from "@/lib/campaigns";
import { type Domain, type Mailbox, isDomainActive } from "@/lib/db";
import { type DoNotSendReason, isBlocked } from "@/lib/do-not-send";
import { isMfaRequired } from "@/lib/mfa";
import { type MailboxSending, domainSender } from "@/lib/route";
import type { FallbackReason } from "@/lib/send-errors";
import { type Sender, type SenderRow, type SesEvents, readySesEvents, senderByEmail, sesEvents, toSender } from "@/lib/senders";
import { type SesAccount, sesAccount, sesCredentials } from "@/lib/ses";
import { type UpdateNews, isUpdateCheckOn, updateNews } from "@/lib/updates";
import { domainOf } from "@/lib/util";
import type { DeliveryRow, WebhookRow } from "@/lib/webhooks";
import { exists, likeText, rows } from "./rows";

/*
 * Everything only admins read from the database: the Admin section and Campaign settings. Their pages and actions read
 * through AdminQuery alone. What the rest of the app reads too (whether two-step is required, the SES account…) has its
 * SQL in src/lib/, and is called from here. Writes are in admin-mutation.ts.
 *
 * Nothing here checks access: the routes (requireAdmin) and each action (adminOnly) do, before calling it.
 * So never add "use server" to this file: browsers could then call these directly.
 */

export type DomainWithCount = Domain & { mailboxes: number };
export type AdminMailbox = Mailbox & { total: number; member_names: string | null; ses_ready: number | null };
export type AdminUser = { id: string; email: string; name: string; role: string; created_at: number; mfa_enabled_at: number | null; can_campaign: number };
export type MailboxUser = { id: string; name: string; email: string; role: string; member: number };
export type AdminWebhook = WebhookRow & { last_status: string | null; failed: number };
export type BlockedRow = { email: string; reason: DoNotSendReason; detail: string; created_at: number };
export type AdminCounts = Record<"domains" | "users" | "mailboxes" | "keys" | "assistants" | "webhooks", number>;

type Named = { id: string; name: string };
type KeyKind = "keys" | "connections";
type Page = { size: number; offset: number };

/** The do-not-send addresses matching a search: a WHERE and its binds. */
function blockedWhere(q: string): { where: string; binds: string[] } {
  if (!q) return { where: "", binds: [] };
  return { where: "WHERE email LIKE ? ESCAPE '\\'", binds: [`%${likeText(q.toLowerCase())}%`] };
}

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

  /* ---------- Domains ---------- */

  /** Every domain, with how many mailboxes it has. */
  static async domains(): Promise<DomainWithCount[]> {
    return rows<DomainWithCount>(
      env.DB.prepare(
        `SELECT d.*, (SELECT COUNT(*) FROM mailboxes m WHERE m.address LIKE '%@' || d.name) AS mailboxes
         FROM domains d ORDER BY d.name`,
      ),
    );
  }

  static async domainNames(): Promise<Named[]> {
    return rows<Named>(env.DB.prepare("SELECT id, name FROM domains ORDER BY name"));
  }

  static async domain(id: string): Promise<Domain | null> {
    return env.DB.prepare("SELECT * FROM domains WHERE id = ?").bind(id).first<Domain>();
  }

  static async domainByName(name: string): Promise<Domain | null> {
    return env.DB.prepare("SELECT * FROM domains WHERE name = ?").bind(name).first<Domain>();
  }

  static async mailboxesOnDomain(name: string): Promise<Mailbox[]> {
    return rows<Mailbox>(env.DB.prepare("SELECT * FROM mailboxes WHERE address LIKE ? ORDER BY address").bind(`%@${name}`));
  }

  static async domainHasMailboxes(name: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM mailboxes WHERE address LIKE ? LIMIT 1").bind(`%@${name}`));
  }

  static async isDomainActive(name: string): Promise<boolean> {
    return isDomainActive(name);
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

  /** The domain a mailbox is on, if it's still in the app. */
  static async mailboxDomain(mailbox: Mailbox): Promise<Domain | null> {
    return AdminQuery.domainByName(domainOf(mailbox.address));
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

  /** The SES sender with a mailbox's address: how many lists and campaigns use it, and whether it's the last on a domain GentleMail added. */
  static async mailboxSender(address: string): Promise<{ uses: number; last: number } | null> {
    return env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM lists l WHERE l.sender_id = s.id)
         + (SELECT COUNT(*) FROM campaigns c WHERE c.sender_id = s.id AND c.status NOT IN ('done', 'cancelled')) AS uses,
         s.identity_created = 1 AND NOT EXISTS (SELECT 1 FROM senders o WHERE o.domain = s.domain AND o.id != s.id) AS last
       FROM senders s WHERE s.email = ?`,
    )
      .bind(address.toLowerCase())
      .first<{ uses: number; last: number }>();
  }

  /** A mailbox's way out, for its Sending tab and the New mailbox steps. */
  static async mailboxSending(mailbox: Pick<Mailbox, "id" | "address" | "send_via">): Promise<MailboxSending> {
    const [account, row] = await Promise.all([
      sesAccount(),
      domainSender(domainOf(mailbox.address)),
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

  /* ---------- Users ---------- */

  static async users(): Promise<AdminUser[]> {
    return rows<AdminUser>(env.DB.prepare("SELECT id, email, name, role, created_at, mfa_enabled_at, can_campaign FROM users ORDER BY created_at"));
  }

  static async user(id: string): Promise<Pick<AdminUser, "id" | "name" | "role"> | null> {
    return env.DB.prepare("SELECT id, name, role FROM users WHERE id = ?").bind(id).first<Pick<AdminUser, "id" | "name" | "role">>();
  }

  static async emailTaken(email: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email));
  }

  /** Whether everyone must use two-step verification. */
  static async isMfaRequired(): Promise<boolean> {
    return isMfaRequired();
  }

  /* ---------- API keys and assistants ---------- */

  /** A page of the keys made here, active ones first. Assistants are in connections(). */
  static async apiKeys({ size, offset }: Page): Promise<ApiKeyRow[]> {
    return rows<ApiKeyRow>(
      env.DB.prepare("SELECT * FROM api_keys WHERE user_id IS NULL ORDER BY revoked_at IS NOT NULL, created_at DESC LIMIT ? OFFSET ?").bind(size, offset),
    );
  }

  static async activeKeyExists(id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM api_keys WHERE id = ? AND revoked_at IS NULL AND user_id IS NULL").bind(id));
  }

  /** A page of the assistants connected by signing in, everyone's. */
  static async connections({ size, offset }: Page): Promise<Connection[]> {
    return listConnections(undefined, { limit: size, offset });
  }

  /** What every live key, or every live assistant, may do on mailboxes. */
  static async grants(kind: KeyKind): Promise<(Grant & { key_id: string })[]> {
    return listActiveGrants(kind);
  }

  /** What every live key, or every live assistant, may do on lists. */
  static async listGrants(kind: KeyKind): Promise<(ListGrant & { key_id: string })[]> {
    return listActiveListGrants(kind);
  }

  /** The lists a key can be given. */
  static async listNames(): Promise<Named[]> {
    return rows<Named>(env.DB.prepare("SELECT id, name FROM lists ORDER BY name COLLATE NOCASE"));
  }

  /* ---------- Webhooks ---------- */

  /** A page of webhooks, newest first, with how their last delivery went and how many failed. */
  static async webhooks({ size, offset }: Page): Promise<AdminWebhook[]> {
    return rows<AdminWebhook>(
      env.DB.prepare(
        `SELECT w.*,
           (SELECT status FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY created_at DESC LIMIT 1) AS last_status,
           (SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.status = 'failed') AS failed
         FROM webhooks w ORDER BY w.created_at DESC LIMIT ? OFFSET ?`,
      ).bind(size, offset),
    );
  }

  static async webhook(id: string): Promise<WebhookRow | null> {
    return env.DB.prepare("SELECT * FROM webhooks WHERE id = ?").bind(id).first<WebhookRow>();
  }

  /** A webhook's last 30 deliveries. */
  static async deliveries(webhookId: string): Promise<DeliveryRow[]> {
    return rows<DeliveryRow>(env.DB.prepare("SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT 30").bind(webhookId));
  }

  static async delivery(id: string, webhookId: string): Promise<DeliveryRow | null> {
    return env.DB.prepare("SELECT * FROM webhook_deliveries WHERE id = ? AND webhook_id = ?").bind(id, webhookId).first<DeliveryRow>();
  }

  /* ---------- Updates ---------- */

  static async isUpdateCheckOn(): Promise<boolean> {
    return isUpdateCheckOn();
  }

  static async updateNews(user: User): Promise<UpdateNews | null> {
    return updateNews(user);
  }

  /* ---------- Campaign settings: Amazon SES ---------- */

  /** What SES said last time, or null when it isn't connected. */
  static async sesAccount(): Promise<SesAccount | null> {
    return sesAccount();
  }

  /** The saved keys, opened: only to call Amazon with, never to show. */
  static async sesCredentials(): Promise<AwsCredentials | null> {
    return sesCredentials();
  }

  /** How bounce reports reach this app, even if their set-up stopped half way. */
  static async sesEvents(): Promise<SesEvents | null> {
    return sesEvents();
  }

  /** The same, only once their set-up is complete. */
  static async readySesEvents(): Promise<SesEvents | null> {
    return readySesEvents();
  }

  /** For the New mailbox steps: whether SES is connected, and the domains it may send for. */
  static async sesReadiness(): Promise<{ connected: boolean; ready: Set<string> }> {
    const [account, domains] = await Promise.all([
      sesAccount(),
      rows<{ domain: string }>(env.DB.prepare("SELECT DISTINCT domain FROM senders WHERE status = 'verified'")),
    ]);
    return { connected: !!account, ready: new Set(domains.map((d) => d.domain.toLowerCase())) };
  }

  /** How many messages mailboxes sent through SES since the month began (UTC). Campaigns are counted apart. */
  static async sesMailboxSends(at = new Date()): Promise<number> {
    const from = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE sent_via = 'ses' AND date >= ?").bind(from).first<{ n: number }>();
    return row!.n;
  }

  /* ---------- Campaign settings: senders ---------- */

  static async senders(): Promise<Sender[]> {
    const senders = await rows<SenderRow>(env.DB.prepare("SELECT * FROM senders ORDER BY email COLLATE NOCASE"));
    return senders.map(toSender);
  }

  static async sender(id: string): Promise<SenderRow | null> {
    return env.DB.prepare("SELECT * FROM senders WHERE id = ?").bind(id).first<SenderRow>();
  }

  static async senderByEmail(email: string): Promise<SenderRow | null> {
    return senderByEmail(email);
  }

  /** Whether a domain has a sender, and if GentleMail added it to SES. Null: no sender on it. */
  static async senderDomain(domain: string): Promise<{ identity_created: number } | null> {
    return env.DB.prepare("SELECT identity_created FROM senders WHERE domain = ? LIMIT 1").bind(domain).first<{ identity_created: number }>();
  }

  static async domainHasOtherSenders(domain: string, senderId: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM senders WHERE domain = ? AND id != ? LIMIT 1").bind(domain, senderId));
  }

  /** A mailbox on this domain that sends through SES, other than `exceptId`. */
  static async sesMailboxOnDomain(domain: string, exceptId: string): Promise<{ address: string } | null> {
    return env.DB.prepare("SELECT address FROM mailboxes WHERE send_via = 'ses' AND id != ? AND substr(address, instr(address, '@') + 1) = ? COLLATE NOCASE LIMIT 1")
      .bind(exceptId, domain)
      .first<{ address: string }>();
  }

  /* ---------- Campaign settings: do not send, and sending ---------- */

  /** How many the Senders and Do not send tabs hold. */
  static async campaignSettingsCounts(): Promise<{ senders: number; blocked: number }> {
    const counts = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM senders) AS senders, (SELECT COUNT(*) FROM do_not_send) AS blocked").first<{
      senders: number;
      blocked: number;
    }>();
    return counts!;
  }

  /** How many do-not-send addresses match a search. */
  static async blockedCount(q: string): Promise<number> {
    const { where, binds } = blockedWhere(q);
    const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM do_not_send ${where}`).bind(...binds).first<{ n: number }>();
    return row!.n;
  }

  /** A page of the do-not-send addresses that match a search, newest first. */
  static async blockedAddresses(q: string, { size, offset }: Page): Promise<BlockedRow[]> {
    const { where, binds } = blockedWhere(q);
    return rows<BlockedRow>(
      env.DB.prepare(`SELECT email, reason, detail, created_at FROM do_not_send ${where} ORDER BY created_at DESC, email LIMIT ? OFFSET ?`).bind(...binds, size, offset),
    );
  }

  static async isBlocked(email: string): Promise<boolean> {
    return isBlocked(email);
  }

  /** The postal address, language and pace new campaigns start with. */
  static async campaignSettings(): Promise<CampaignSettings> {
    return campaignSettings();
  }
}
