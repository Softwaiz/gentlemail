import { env } from "cloudflare:workers";
import { type Grant, type ListGrant, endConnections, grantStatements, listGrantStatements } from "@/lib/apikeys";
import { createUser, sha256 } from "@/lib/auth";
import type { AwsCredentials } from "@/lib/aws";
import { type CampaignSettings, saveCampaignSettings } from "@/lib/campaigns";
import type { ContactsFor } from "@/lib/contacts";
import type { Mailbox } from "@/lib/db";
import { block } from "@/lib/do-not-send";
import { normalizeEmail } from "@/lib/lists";
import { clearMfa } from "@/lib/mfa";
import { forgetAllDevices } from "@/lib/notifications";
import type { DnsRecord, SenderStatus } from "@/lib/senders";
import { type SesAccount, forgetSes, saveSes, saveSesAccount } from "@/lib/ses";
import { closeUpdateNews, forgetUpdateNews, setUpdateCheck } from "@/lib/updates";
import { b64url, newId, now } from "@/lib/util";
import { newSecret } from "@/lib/webhooks";

/*
 * Everything only admins write to the database: the Admin section and Campaign settings. Their actions write through
 * AdminMutation alone. What the rest of the app writes too, or what needs the insides of a module (SES's sealed keys), has
 * its SQL in src/lib/, and is called from here. Reads are in admin-query.ts.
 *
 * Called only from the server actions in app/actions/, which check that it's an admin (adminOnly), check what
 * was typed and choose the message shown. Nothing here does, so never add "use server" to this file: browsers
 * could then call these directly.
 */

type Role = "admin" | "member";
type UserFields = { name: string; email: string; role: Role; canCampaign: boolean; /** Only kept for members: admins open every mailbox. */ mailboxIds: string[] };
type WebhookFields = { name: string; url: string; events: string[]; mailboxId: string | null };

/** Replaces the member list of a mailbox (admins always have access, so they're skipped). */
function memberStatements(mailboxId: string, userIds: string[]): D1PreparedStatement[] {
  return [
    env.DB.prepare("DELETE FROM mailbox_members WHERE mailbox_id = ?").bind(mailboxId),
    ...userIds.map((uid) =>
      env.DB.prepare("INSERT OR IGNORE INTO mailbox_members (mailbox_id, user_id) SELECT ?, id FROM users WHERE id = ? AND role != 'admin'").bind(mailboxId, uid),
    ),
  ];
}

/** Replaces the mailboxes a user can open. */
function accessStatements(userId: string, mailboxIds: string[]): D1PreparedStatement[] {
  return [
    env.DB.prepare("DELETE FROM mailbox_members WHERE user_id = ?").bind(userId),
    ...mailboxIds.map((mid) =>
      env.DB.prepare("INSERT OR IGNORE INTO mailbox_members (mailbox_id, user_id) SELECT id, ? FROM mailboxes WHERE id = ?").bind(userId, mid),
    ),
  ];
}

export class AdminMutation {
  /* ---------- Domains ---------- */

  /** Returns the new domain's id. */
  static async addDomain(name: string): Promise<string> {
    const id = newId();
    await env.DB.prepare("INSERT INTO domains (id, name, active, created_at) VALUES (?, ?, 1, ?)").bind(id, name, now()).run();
    return id;
  }

  static async setDomainActive(id: string, active: boolean): Promise<void> {
    await env.DB.prepare("UPDATE domains SET active = ? WHERE id = ?").bind(active ? 1 : 0, id).run();
  }

  /** With what API keys were given on it. */
  static async removeDomain(id: string): Promise<void> {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM domains WHERE id = ?").bind(id),
      env.DB.prepare("DELETE FROM api_key_grants WHERE target_type = 'domain' AND target_id = ?").bind(id),
    ]);
  }

  /* ---------- Mailboxes ---------- */

  /** The mailbox and who can use it, or neither. Returns its id; throws (UNIQUE) if the address is taken. */
  static async addMailbox(m: { address: string; name: string; sendVia: Mailbox["send_via"]; memberIds: string[] }): Promise<string> {
    const id = newId();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO mailboxes (id, address, display_name, signature, active, created_at, send_via) VALUES (?, ?, ?, '', 1, ?, ?)").bind(
        id,
        m.address,
        m.name,
        now(),
        m.sendVia,
      ),
      ...memberStatements(id, m.memberIds),
    ]);
    return id;
  }

  /** `signature`: the statement readSignature (lib/signature.ts) gives, saved together with the rest. */
  static async saveMailbox(id: string, m: { name: string; active: boolean; signature: D1PreparedStatement }): Promise<void> {
    await env.DB.batch([m.signature, env.DB.prepare("UPDATE mailboxes SET display_name = ?, active = ? WHERE id = ?").bind(m.name, m.active ? 1 : 0, id)]);
  }

  static async setMailboxRoute(id: string, sendVia: Mailbox["send_via"]): Promise<void> {
    await env.DB.prepare("UPDATE mailboxes SET send_via = ? WHERE id = ?").bind(sendVia, id).run();
  }

  static async setMailboxMembers(id: string, userIds: string[]): Promise<void> {
    await env.DB.batch(memberStatements(id, userIds));
  }

  /** Who sees a mailbox's contacts besides those who can open it. `userIds` only counts for "people"; otherwise none is kept. */
  static async setContactsFor(id: string, who: ContactsFor, userIds: string[]): Promise<void> {
    await env.DB.batch([
      env.DB.prepare("UPDATE mailboxes SET contacts_for = ? WHERE id = ?").bind(who, id),
      env.DB.prepare("DELETE FROM contact_viewers WHERE mailbox_id = ?").bind(id),
      ...(who === "people" ? userIds : []).map((uid) =>
        env.DB.prepare("INSERT OR IGNORE INTO contact_viewers (mailbox_id, user_id) SELECT ?, id FROM users WHERE id = ?").bind(id, uid),
      ),
    ]);
  }

  /** Deletes a mailbox with its mail and files, and `senderId`, its SES sender, if given (released from SES first). */
  static async removeMailbox(id: string, senderId?: string): Promise<void> {
    // Files first, then rows (messages, attachments and drafts cascade).
    for (const prefix of [`raw/${id}/`, `att/${id}/`, `bodies/${id}/`, `drafts/${id}/`]) {
      let cursor: string | undefined;
      do {
        const list = await env.MAIL_BUCKET.list({ prefix, cursor });
        if (list.objects.length) await env.MAIL_BUCKET.delete(list.objects.map((o) => o.key));
        cursor = list.truncated ? list.cursor : undefined;
      } while (cursor);
    }
    await env.DB.batch([
      env.DB.prepare("DELETE FROM mailboxes WHERE id = ?").bind(id),
      env.DB.prepare("DELETE FROM api_key_grants WHERE target_type = 'mailbox' AND target_id = ?").bind(id),
      ...(senderId ? [env.DB.prepare("DELETE FROM senders WHERE id = ?").bind(senderId)] : []),
    ]);
  }

  /* ---------- Users ---------- */

  static async addUser({ name, email, role, canCampaign, mailboxIds, password }: UserFields & { password: string }): Promise<void> {
    const id = await createUser({ email, name, password, role });
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET can_campaign = ? WHERE id = ?").bind(canCampaign ? 1 : 0, id),
      ...(role === "member" ? accessStatements(id, mailboxIds) : []),
    ]);
  }

  /**
   * Saves a user, all or nothing; throws if the email is someone else's. `password`, when it changes, also ends their
   * assistants' connections and their sessions, except `keepSession`.
   */
  static async saveUser(id: string, u: UserFields & { password?: { hash: string; keepSession: string | null } }): Promise<void> {
    const statements = [
      env.DB.prepare("UPDATE users SET name = ?, email = ?, role = ?, can_campaign = ? WHERE id = ?").bind(u.name, u.email, u.role, u.canCampaign ? 1 : 0, id),
    ];
    if (u.password) {
      statements.push(
        env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(u.password.hash, id),
        ...endConnections(id),
        env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND id IS NOT ?").bind(id, u.password.keepSession),
      );
    }
    if (u.role === "member") statements.push(...accessStatements(id, u.mailboxIds));
    await env.DB.batch(statements);
  }

  static async removeUser(id: string): Promise<void> {
    await env.DB.batch([env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id), forgetUpdateNews(id)]);
  }

  /** Turns off notifications on every device of this person. */
  static async forgetUserDevices(id: string): Promise<void> {
    await forgetAllDevices(id);
  }

  /* ---------- Two-step verification ---------- */

  static async setMfaRequired(on: boolean): Promise<void> {
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('require_mfa', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(on ? "1" : "0")
      .run();
  }

  /** Turns someone's two-step off, signs them out everywhere and ends their assistants' connections. */
  static async resetUserMfa(id: string): Promise<void> {
    await env.DB.batch([...clearMfa(id), env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id), ...endConnections(id)]);
  }

  /* ---------- API keys ---------- */

  /** Creates a key and returns the plain value. It is shown once and only its hash is stored. */
  static async addKey(k: { name: string; grants: Grant[]; listGrants: ListGrant[]; userId: string }): Promise<string> {
    const key = `gm_${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
    const id = newId();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO api_keys (id, name, prefix, key_hash, mailbox_id, scopes, created_by, created_at)
         VALUES (?, ?, ?, ?, NULL, '', ?, ?)`,
      ).bind(id, k.name, key.slice(0, 10), await sha256(key), k.userId, now()),
      ...grantStatements(id, k.grants),
      ...listGrantStatements(id, k.listGrants),
    ]);
    return key;
  }

  /**
   * Replaces a key's grants; the key itself is unchanged. Also clears the legacy
   * api_keys.mailbox_id, whose ON DELETE CASCADE would otherwise delete the key
   * along with that mailbox.
   */
  static async setKeyGrants(id: string, grants: Grant[], listGrants: ListGrant[]): Promise<void> {
    await env.DB.batch([
      env.DB.prepare("UPDATE api_keys SET mailbox_id = NULL WHERE id = ?").bind(id),
      ...grantStatements(id, grants),
      ...listGrantStatements(id, listGrants),
    ]);
  }

  static async revokeKey(id: string): Promise<void> {
    await env.DB.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL AND user_id IS NULL").bind(now(), id).run();
  }

  /* ---------- Webhooks ---------- */

  /** Returns the new webhook's id. */
  static async addWebhook(h: WebhookFields): Promise<string> {
    const id = newId();
    await env.DB.prepare("INSERT INTO webhooks (id, name, url, secret, mailbox_id, events, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)")
      .bind(id, h.name, h.url, newSecret(), h.mailboxId, h.events.join(","), now())
      .run();
    return id;
  }

  static async saveWebhook(id: string, h: WebhookFields & { active: boolean }): Promise<void> {
    await env.DB.prepare("UPDATE webhooks SET name = ?, url = ?, mailbox_id = ?, events = ?, active = ? WHERE id = ?")
      .bind(h.name, h.url, h.mailboxId, h.events.join(","), h.active ? 1 : 0, id)
      .run();
  }

  static async rotateWebhookSecret(id: string): Promise<void> {
    await env.DB.prepare("UPDATE webhooks SET secret = ? WHERE id = ?").bind(newSecret(), id).run();
  }

  static async removeWebhook(id: string): Promise<void> {
    await env.DB.prepare("DELETE FROM webhooks WHERE id = ?").bind(id).run();
  }

  /* ---------- Updates ---------- */

  static async setUpdateCheck(on: boolean): Promise<void> {
    await setUpdateCheck(on);
  }

  /** Closes the notice for this version, for this person. */
  static async closeUpdateNews(userId: string, version: string): Promise<void> {
    await closeUpdateNews(userId, version);
  }

  /* ---------- Campaign settings: Amazon SES ---------- */

  /** Saves the keys (sealed) and what SES said, with `changes`: all of it or nothing. */
  static async saveSes(creds: AwsCredentials, account: SesAccount, changes: D1PreparedStatement[]): Promise<void> {
    await saveSes(creds, account, changes);
  }

  static async saveSesAccount(account: SesAccount): Promise<void> {
    await saveSesAccount(account);
  }

  /** Deletes the keys and what SES said, with `change`: both or neither. */
  static async forgetSes(change: D1PreparedStatement): Promise<void> {
    await forgetSes(change);
  }

  /* ---------- Campaign settings: senders ---------- */

  /** Saves a new sender with what SES said about its domain; throws (UNIQUE) if the address is one already. */
  static async addSender(s: {
    email: string;
    name: string;
    domain: string;
    status: SenderStatus;
    records: DnsRecord[];
    identityCreated: boolean;
    forMailbox: boolean;
  }): Promise<void> {
    const t = now();
    await env.DB.prepare(
      "INSERT INTO senders (id, email, name, domain, status, dns, checked_at, identity_created, for_mailbox, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(newId(), normalizeEmail(s.email), s.name, s.domain, s.status, JSON.stringify(s.records), t, s.identityCreated ? 1 : 0, s.forMailbox ? 1 : 0, t, t)
      .run();
  }

  /** Opens a sender made for a mailbox to everyone with the Campaigns right. */
  static async shareSender(id: string, name: string): Promise<void> {
    await env.DB.prepare("UPDATE senders SET for_mailbox = 0, name = ?, updated_at = ? WHERE id = ?").bind(name, now(), id).run();
  }

  /** Remembers that GentleMail added this domain to SES, so it's removed from there with its last sender. */
  static async setIdentityCreated(domain: string): Promise<void> {
    await env.DB.prepare("UPDATE senders SET identity_created = 1 WHERE domain = ?").bind(domain).run();
  }

  /** Only the row: release it from SES first (releaseSender in app/actions/add-sender.ts). */
  static async removeSender(id: string): Promise<void> {
    await env.DB.prepare("DELETE FROM senders WHERE id = ?").bind(id).run();
  }

  /* ---------- Campaign settings: do not send, and sending ---------- */

  /** Puts an address on the do-not-send list by hand. */
  static async blockAddress(email: string, detail: string): Promise<void> {
    await block(email, "manual", detail);
  }

  /** Takes an address off the do-not-send list. */
  static async unblockAddress(email: string): Promise<void> {
    await env.DB.prepare("DELETE FROM do_not_send WHERE email = ?").bind(normalizeEmail(email)).run();
  }

  static async saveCampaignSettings(settings: CampaignSettings): Promise<void> {
    await saveCampaignSettings(settings);
  }
}
