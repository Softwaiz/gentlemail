import { env } from "cloudflare:workers";
import type { ContactsFor } from "@/lib/contacts";
import type { Mailbox } from "@/lib/db";
import { closeUpdateNews, setUpdateCheck } from "@/lib/updates";
import { newId, now } from "@/lib/util";

/*
 * What only admins write to the database and no area owns yet: it moves to its own pair (as users/ and api-keys/ did),
 * area by area. What needs the insides of a module (update checks) has its SQL in src/lib/, and is called
 * from here. Reads are in query.ts.
 *
 * Called only from the server actions in app/actions/, which check that it's an admin (adminOnly), check what
 * was typed and choose the message shown. Nothing here does, so never add "use server" to this file: browsers
 * could then call these directly.
 */

/** Replaces the member list of a mailbox (admins always have access, so they're skipped). */
function memberStatements(mailboxId: string, userIds: string[]): D1PreparedStatement[] {
  return [
    env.DB.prepare("DELETE FROM mailbox_members WHERE mailbox_id = ?").bind(mailboxId),
    ...userIds.map((uid) =>
      env.DB.prepare("INSERT OR IGNORE INTO mailbox_members (mailbox_id, user_id) SELECT ?, id FROM users WHERE id = ? AND role != 'admin'").bind(mailboxId, uid),
    ),
  ];
}

export class AdminMutation {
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

  /* ---------- Updates ---------- */

  static async setUpdateCheck(on: boolean): Promise<void> {
    await setUpdateCheck(on);
  }

  /** Closes the notice for this version, for this person. */
  static async closeUpdateNews(userId: string, version: string): Promise<void> {
    await closeUpdateNews(userId, version);
  }
}
