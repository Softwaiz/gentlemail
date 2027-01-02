import { eq } from "drizzle-orm";
import { newId, now } from "@/lib/util";
import { newSecret } from "@/lib/webhooks";
import { db } from "../db";
import { webhooks } from "../schema";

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
    await db
      .insert(webhooks)
      .values({ id, name: h.name, url: h.url, secret: newSecret(), mailbox_id: h.mailboxId, events: h.events.join(","), active: 1, created_at: now() });
    return id;
  }

  /** Its secret stays the same. */
  static async save(id: string, h: WebhookFields & { active: boolean }): Promise<void> {
    await db
      .update(webhooks)
      .set({ name: h.name, url: h.url, mailbox_id: h.mailboxId, events: h.events.join(","), active: h.active ? 1 : 0 })
      .where(eq(webhooks.id, id));
  }

  /** The old secret stops working right away. */
  static async rotateSecret(id: string): Promise<void> {
    await db.update(webhooks).set({ secret: newSecret() }).where(eq(webhooks.id, id));
  }

  /** With its deliveries (the database removes them with it). */
  static async remove(id: string): Promise<void> {
    await db.delete(webhooks).where(eq(webhooks.id, id));
  }
}
