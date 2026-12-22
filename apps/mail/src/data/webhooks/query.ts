import { env } from "cloudflare:workers";
import type { DeliveryRow, WebhookRow } from "@/lib/webhooks";
import { exists, rows } from "../rows";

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
    return rows<WebhookSummary>(
      env.DB.prepare(
        `SELECT w.*,
           (SELECT status FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY created_at DESC LIMIT 1) AS last_status,
           (SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.status = 'failed') AS failed
         FROM webhooks w ORDER BY w.created_at DESC LIMIT ? OFFSET ?`,
      ).bind(size, offset),
    );
  }

  static async exists(id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM webhooks WHERE id = ?").bind(id));
  }

  static async get(id: string): Promise<WebhookRow | null> {
    return env.DB.prepare("SELECT * FROM webhooks WHERE id = ?").bind(id).first<WebhookRow>();
  }

  /** A webhook's last 30 deliveries, newest first. */
  static async deliveries(webhookId: string): Promise<DeliveryRow[]> {
    return rows<DeliveryRow>(env.DB.prepare("SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT 30").bind(webhookId));
  }

  /** One of this webhook's deliveries; null if it's another's. */
  static async delivery(webhookId: string, id: string): Promise<DeliveryRow | null> {
    return env.DB.prepare("SELECT * FROM webhook_deliveries WHERE id = ? AND webhook_id = ?").bind(id, webhookId).first<DeliveryRow>();
  }
}
