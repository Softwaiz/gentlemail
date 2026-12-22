import { env } from "cloudflare:workers";
import type { Mailbox } from "@/lib/db";
import type { RuleKind } from "@/lib/spam";
import { newId, now } from "@/lib/util";

/*
 * Changes to mailboxes. Reads are in query.ts. Deleting a domain, or a mailbox's sender in SES, is checked by the action
 * first; adding a mailbox's sender to SES is in app/actions/add-sender.ts.
 *
 * Nothing here checks access: callers do, before calling (adminOnly, or that the person can open the mailbox). So never
 * add "use server" to this file: browsers could then call these directly.
 */

/** Replaces the member list of a mailbox (admins always have access, so they're skipped). Only of a mailbox that exists. */
function memberStatements(mailboxId: string, userIds: string[]): D1PreparedStatement[] {
  return [
    env.DB.prepare("DELETE FROM mailbox_members WHERE mailbox_id = ?").bind(mailboxId),
    ...userIds.map((uid) =>
      env.DB.prepare(
        "INSERT OR IGNORE INTO mailbox_members (mailbox_id, user_id) SELECT ?, id FROM users WHERE id = ? AND role != 'admin' AND EXISTS (SELECT 1 FROM mailboxes WHERE id = ?)",
      ).bind(mailboxId, uid, mailboxId),
    ),
  ];
}

export class MailboxMutation {
  /**
   * The mailbox and who can use it, or neither. Returns its id, or null if its domain was deleted or turned off
   * meanwhile (checked again here: an admin can do that between the action's check and this), or if it sends through SES
   * and its sender was deleted meanwhile (SenderMutation.removeUnused). Throws (UNIQUE) if the address is taken.
   */
  static async add(m: { address: string; domain: string; name: string; sendVia: Mailbox["send_via"]; memberIds: string[] }): Promise<string | null> {
    const id = newId();
    const [made] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO mailboxes (id, address, display_name, signature, active, created_at, send_via)
         SELECT ?, ?, ?, '', 1, ?, ? WHERE EXISTS (SELECT 1 FROM domains WHERE name = ? AND active = 1)
           AND (? != 'ses' OR EXISTS (SELECT 1 FROM senders WHERE email = ?))`,
      ).bind(id, m.address, m.name, now(), m.sendVia, m.domain, m.sendVia, m.address),
      ...memberStatements(id, m.memberIds),
    ]);
    return made.meta.changes ? id : null;
  }

  /** `signature`: the statement readSignature (lib/signature.ts) gives, saved together with the rest. */
  static async save(id: string, m: { name: string; active: boolean; signature: D1PreparedStatement }): Promise<void> {
    await env.DB.batch([m.signature, env.DB.prepare("UPDATE mailboxes SET display_name = ?, active = ? WHERE id = ?").bind(m.name, m.active ? 1 : 0, id)]);
  }

  static async setRoute(id: string, sendVia: Mailbox["send_via"]): Promise<void> {
    await env.DB.prepare("UPDATE mailboxes SET send_via = ? WHERE id = ?").bind(sendVia, id).run();
  }

  static async setMembers(id: string, userIds: string[]): Promise<void> {
    await env.DB.batch(memberStatements(id, userIds));
  }

  /** Deletes a mailbox with its mail and files, and `senderId`, its SES sender, if given (released from SES first). */
  static async remove(id: string, senderId?: string): Promise<void> {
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

  /**
   * What the people who use a mailbox change in its settings: its name (`name` empty keeps it), and `signature`, the
   * statement readSignature (lib/signature) gives, saved together.
   */
  static async saveSettings(id: string, s: { name: string; signature: D1PreparedStatement }): Promise<void> {
    await env.DB.batch([s.signature, env.DB.prepare("UPDATE mailboxes SET display_name = ? WHERE id = ?").bind(s.name, id)]);
  }

  /* ---------- Blocked and trusted senders ---------- */

  /** Remembers a sender for a mailbox; a newer choice replaces the older one. */
  static async setSenderRule(mailboxId: string, sender: string, kind: RuleKind): Promise<void> {
    await env.DB.prepare(
      `INSERT INTO sender_rules (id, mailbox_id, sender, kind, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (mailbox_id, sender) DO UPDATE SET kind = excluded.kind, created_at = excluded.created_at`,
    )
      .bind(newId(), mailboxId, sender.toLowerCase(), kind, now())
      .run();
  }

  /** Only a rule of this mailbox. */
  static async removeSenderRule(mailboxId: string, ruleId: string): Promise<void> {
    await env.DB.prepare("DELETE FROM sender_rules WHERE id = ? AND mailbox_id = ?").bind(ruleId, mailboxId).run();
  }
}
