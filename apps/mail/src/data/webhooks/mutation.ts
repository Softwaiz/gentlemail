import { env } from "cloudflare:workers";
import { newId, now } from "@/lib/util";
import { newSecret } from "@/lib/webhooks";

/*
 * Everything an admin changes about webhooks. Reads are in query.ts; deliveries are recorded where they're sent, in
 * lib/webhooks.ts.
 *
 * Nothing here checks access or what was typed: callers do, before calling. So never add "use server" to this file:
 * browsers could then call these directly.
 */

export type WebhookFields = { name: string; url: string; events: string[]; /** null: every mailbox. */ mailboxId: string | null };

export class WebhookMutation {
  /** Adds it turned on, with a secret of its own; returns its id. */
  static async add(h: WebhookFields): Promise<string> {
    const id = newId();
    await env.DB.prepare("INSERT INTO webhooks (id, name, url, secret, mailbox_id, events, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)")
      .bind(id, h.name, h.url, newSecret(), h.mailboxId, h.events.join(","), now())
      .run();
    return id;
  }

  /** Its secret stays the same. */
  static async save(id: string, h: WebhookFields & { active: boolean }): Promise<void> {
    await env.DB.prepare("UPDATE webhooks SET name = ?, url = ?, mailbox_id = ?, events = ?, active = ? WHERE id = ?")
      .bind(h.name, h.url, h.mailboxId, h.events.join(","), h.active ? 1 : 0, id)
      .run();
  }

  /** The old secret stops working right away. */
  static async rotateSecret(id: string): Promise<void> {
    await env.DB.prepare("UPDATE webhooks SET secret = ? WHERE id = ?").bind(newSecret(), id).run();
  }

  /** With its deliveries (the database removes them with it). */
  static async remove(id: string): Promise<void> {
    await env.DB.prepare("DELETE FROM webhooks WHERE id = ?").bind(id).run();
  }
}
