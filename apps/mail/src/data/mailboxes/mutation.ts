import { env } from "cloudflare:workers";
import { and, eq, ne, sql } from "drizzle-orm";
import type { Mailbox } from "@/lib/db";
import type { RuleKind } from "@/lib/spam";
import { newId, now } from "@/lib/util";
import { batch, db } from "../db";
import { apiKeyGrants, domains, mailboxMembers, mailboxes, senderRules, senders, users } from "../schema";

/*
 * Changes to mailboxes. Reads are in query.ts. Deleting a domain, or a mailbox's sender in SES, is checked by the action
 * first; adding a mailbox's sender to SES is in app/actions/add-sender.ts.
 *
 * Nothing here checks access: callers do, before calling (adminOnly, or that the person can open the mailbox). So never
 * add "use server" to this file: browsers could then call these directly.
 */

/** Replaces the member list of a mailbox (admins always have access, so they're skipped). Only of a mailbox that exists. */
function memberQueries(mailboxId: string, userIds: string[]) {
  return [
    db.delete(mailboxMembers).where(eq(mailboxMembers.mailbox_id, mailboxId)),
    ...userIds.map((uid) =>
      db
        .insert(mailboxMembers)
        .select(
          db
            .select({ mailbox_id: sql<string>`${mailboxId}`.as("mailbox_id"), user_id: users.id })
            .from(users)
            .where(and(eq(users.id, uid), ne(users.role, "admin"), sql`EXISTS (SELECT 1 FROM ${mailboxes} WHERE ${mailboxes.id} = ${mailboxId})`)),
        )
        .onConflictDoNothing(),
    ),
  ] as const;
}

export class MailboxMutation {
  /**
   * The mailbox and who can use it, or neither. Returns its id, or null if its domain was deleted or turned off
   * meanwhile (checked again here: an admin can do that between the action's check and this), or if it sends through SES
   * and its sender was deleted meanwhile (SenderMutation.removeUnused). Throws (UNIQUE) if the address is taken.
   */
  static async add(m: { address: string; domain: string; name: string; sendVia: Mailbox["send_via"]; memberIds: string[] }): Promise<string | null> {
    const id = newId();
    const [made] = await batch([
      // SQL: "insert only if", which the query builder can't write without a table to select from.
      sql`INSERT INTO ${mailboxes} (id, address, display_name, signature, active, created_at, send_via)
          SELECT ${id}, ${m.address}, ${m.name}, '', 1, ${now()}, ${m.sendVia}
          WHERE EXISTS (SELECT 1 FROM ${domains} WHERE ${domains.name} = ${m.domain} AND ${domains.active} = 1)
            AND (${m.sendVia} != 'ses' OR EXISTS (SELECT 1 FROM ${senders} WHERE ${senders.email} = ${m.address}))`,
      ...memberQueries(id, m.memberIds),
    ]);
    return made.meta.changes ? id : null;
  }

  /** `signature`: the statement readSignature (lib/signature.ts) gives, saved together with the rest. */
  static async save(id: string, m: { name: string; active: boolean; signature: D1PreparedStatement }): Promise<void> {
    await batch([m.signature, db.update(mailboxes).set({ display_name: m.name, active: m.active ? 1 : 0 }).where(eq(mailboxes.id, id))]);
  }

  static async setRoute(id: string, sendVia: Mailbox["send_via"]): Promise<void> {
    await db.update(mailboxes).set({ send_via: sendVia }).where(eq(mailboxes.id, id));
  }

  static async setMembers(id: string, userIds: string[]): Promise<void> {
    await db.batch(memberQueries(id, userIds));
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
    await db.batch([
      db.delete(mailboxes).where(eq(mailboxes.id, id)),
      db.delete(apiKeyGrants).where(and(eq(apiKeyGrants.target_type, "mailbox"), eq(apiKeyGrants.target_id, id))),
      ...(senderId ? [db.delete(senders).where(eq(senders.id, senderId))] : []),
    ]);
  }

  /**
   * What the people who use a mailbox change in its settings: its name (`name` empty keeps it), and `signature`, the
   * statement readSignature (lib/signature) gives, saved together.
   */
  static async saveSettings(id: string, s: { name: string; signature: D1PreparedStatement }): Promise<void> {
    await batch([s.signature, db.update(mailboxes).set({ display_name: s.name }).where(eq(mailboxes.id, id))]);
  }

  /* ---------- Blocked and trusted senders ---------- */

  /** Remembers a sender for a mailbox; a newer choice replaces the older one. */
  static async setSenderRule(mailboxId: string, sender: string, kind: RuleKind): Promise<void> {
    await db
      .insert(senderRules)
      .values({ id: newId(), mailbox_id: mailboxId, sender: sender.toLowerCase(), kind, created_at: now() })
      .onConflictDoUpdate({ target: [senderRules.mailbox_id, senderRules.sender], set: { kind: sql`excluded.kind`, created_at: sql`excluded.created_at` } });
  }

  /** Only a rule of this mailbox. */
  static async removeSenderRule(mailboxId: string, ruleId: string): Promise<void> {
    await db.delete(senderRules).where(and(eq(senderRules.id, ruleId), eq(senderRules.mailbox_id, mailboxId)));
  }
}
