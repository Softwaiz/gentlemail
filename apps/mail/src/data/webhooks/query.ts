import { and, desc, eq, getTableColumns, sql } from "drizzle-orm";
import type { DeliveryRow, WebhookRow } from "@/lib/webhooks";
import { db } from "../db";
import { webhookDeliveries, webhooks } from "../schema";

/*
 * Webhooks, and the log of what was sent to each. Writes are in mutation.ts. Choosing who hears about an event,
 * sending it, recording how it went and trying again are one piece of work, in lib/webhooks.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type WebhookSummary = WebhookRow & { last_status: string | null; failed: number };
type Page = { size: number; offset: number };

export class WebhookQuery {
  /** A page of webhooks, newest first, with how their last delivery went and how many failed. */
  static async list({ size, offset }: Page): Promise<WebhookSummary[]> {
    // Written out: in a select from one table, Drizzle writes columns without their table, which a subquery would misread.
    return db
      .select({
        ...getTableColumns(webhooks),
        last_status: sql<string | null>`(SELECT d.status FROM webhook_deliveries d WHERE d.webhook_id = webhooks.id ORDER BY d.created_at DESC LIMIT 1)`,
        failed: sql<number>`(SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id = webhooks.id AND d.status = 'failed')`,
      })
      .from(webhooks)
      .orderBy(desc(webhooks.created_at))
      .limit(size)
      .offset(offset);
  }

  static async exists(id: string): Promise<boolean> {
    return !!(await db.select({ id: webhooks.id }).from(webhooks).where(eq(webhooks.id, id)).get());
  }

  static async get(id: string): Promise<WebhookRow | null> {
    return (await db.select().from(webhooks).where(eq(webhooks.id, id)).get()) ?? null;
  }

  /** A webhook's last 30 deliveries, newest first. */
  static async deliveries(webhookId: string): Promise<DeliveryRow[]> {
    return db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhook_id, webhookId)).orderBy(desc(webhookDeliveries.created_at)).limit(30);
  }

  /** One of this webhook's deliveries; null if it's another's. */
  static async delivery(webhookId: string, id: string): Promise<DeliveryRow | null> {
    return (await db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.id, id), eq(webhookDeliveries.webhook_id, webhookId))).get()) ?? null;
  }
}
