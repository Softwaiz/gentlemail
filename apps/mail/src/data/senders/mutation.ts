import { env } from "cloudflare:workers";
import { normalizeEmail } from "@/lib/lists";
import type { DnsRecord, SenderStatus } from "@/lib/senders";
import { newId, now } from "@/lib/util";

/*
 * Changes to senders. Reads are in query.ts. What SES says about a domain is saved by lib/senders.ts, and only while the
 * keys it was asked with are still the ones in use. Deleting a mailbox can delete its sender in the same batch.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

type NewSender = {
  email: string;
  name: string;
  domain: string;
  status: SenderStatus;
  records: DnsRecord[];
  /** GentleMail added the domain to SES. */
  identityCreated: boolean;
  /** Made for a mailbox: in campaigns, only for people who can open it. */
  forMailbox: boolean;
};

export class SenderMutation {
  /** Saves a new sender with what SES said about its domain; throws (UNIQUE) if the address is one already. */
  static async add(s: NewSender): Promise<void> {
    const t = now();
    await env.DB.prepare(
      "INSERT INTO senders (id, email, name, domain, status, dns, checked_at, identity_created, for_mailbox, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(newId(), normalizeEmail(s.email), s.name, s.domain, s.status, JSON.stringify(s.records), t, s.identityCreated ? 1 : 0, s.forMailbox ? 1 : 0, t, t)
      .run();
  }

  /** Opens a sender made for a mailbox to everyone with the Campaigns right. */
  static async share(id: string, name: string): Promise<void> {
    await env.DB.prepare("UPDATE senders SET for_mailbox = 0, name = ?, updated_at = ? WHERE id = ?").bind(name, now(), id).run();
  }

  /** Remembers that GentleMail added this domain to SES, so it's removed from there with its last sender. */
  static async setIdentityCreated(domain: string): Promise<void> {
    await env.DB.prepare("UPDATE senders SET identity_created = 1 WHERE domain = ?").bind(domain).run();
  }

  /** Only the row: release it from SES first (releaseSender in app/actions/add-sender.ts). */
  static async remove(id: string): Promise<void> {
    await env.DB.prepare("DELETE FROM senders WHERE id = ?").bind(id).run();
  }

  /**
   * Deletes a sender nothing uses and that SES doesn't need to hear about: false, keeping it, when a mailbox has its
   * address (made meanwhile with it), a list or campaign chose it, or it's the last sender of a domain GentleMail added to
   * SES. That one needs releaseSender (app/actions/add-sender.ts) first, which asks SES and so leaves time for a mailbox
   * to be made on the domain meanwhile: an admin removes it, in Campaigns → Settings → Senders. The mailbox that sends
   * through SES is only created while its sender is here (MailboxMutation.add), so one of the two always wins.
   */
  static async removeUnused(id: string): Promise<boolean> {
    const r = await env.DB.prepare(
      `DELETE FROM senders WHERE id = ?
         AND NOT EXISTS (SELECT 1 FROM mailboxes WHERE address = senders.email)
         AND NOT EXISTS (SELECT 1 FROM lists WHERE sender_id = senders.id)
         AND NOT EXISTS (SELECT 1 FROM campaigns WHERE sender_id = senders.id)
         AND (identity_created = 0 OR EXISTS (SELECT 1 FROM senders o WHERE o.domain = senders.domain AND o.id != senders.id))`,
    )
      .bind(id)
      .run();
    return r.meta.changes > 0;
  }

}
