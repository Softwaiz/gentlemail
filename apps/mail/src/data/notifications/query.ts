import { env } from "cloudflare:workers";
import { type DeviceRow, type NotificationPrefs, type NotificationRule, type PrefsRow, type RuleRow, prefsFrom, ruleFrom } from "@/lib/notifications";
import type { PushSubscriptionKeys } from "@/lib/webpush";
import { exists, rows } from "../rows";

/*
 * What each person set about their notifications: their devices, what's shown, their rules by mailbox and the
 * conversations they muted. Always for one person. Writes are in mutation.ts. Who is told about a new message, and
 * sending it, is in lib/notifications.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type DeviceState = { status: "ok"; id: string } | { status: "stale"; id: string } | { status: "unknown" };

export class NotificationQuery {
  static async prefs(userId: string): Promise<NotificationPrefs> {
    return prefsFrom(await env.DB.prepare("SELECT * FROM notification_prefs WHERE user_id = ?").bind(userId).first<PrefsRow>());
  }

  /** This person's rules, by mailbox id; mailboxes without a row have the default. */
  static async rules(userId: string): Promise<Map<string, NotificationRule>> {
    const found = await rows<RuleRow>(env.DB.prepare("SELECT * FROM notification_rules WHERE user_id = ?").bind(userId));
    return new Map(found.map((r) => [r.mailbox_id, ruleFrom(r)]));
  }

  /** Whether one person muted this conversation. False until the notifications migration is applied, so conversations still open. */
  static async isMuted(userId: string, mailboxId: string, threadId: string): Promise<boolean> {
    try {
      return await exists(env.DB.prepare("SELECT 1 FROM muted_threads WHERE user_id = ? AND mailbox_id = ? AND thread_id = ?").bind(userId, mailboxId, threadId));
    } catch (e) {
      if (/no such table/i.test(String(e))) return false;
      throw e;
    }
  }

  /* ---------- Devices ---------- */

  static async devices(userId: string): Promise<DeviceRow[]> {
    return rows<DeviceRow>(env.DB.prepare("SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY created_at DESC").bind(userId));
  }

  /** Those not paused. */
  static async activeDevices(userId: string): Promise<DeviceRow[]> {
    return rows<DeviceRow>(env.DB.prepare("SELECT * FROM push_subscriptions WHERE user_id = ? AND active = 1").bind(userId));
  }

  /** This person's own device, or null. */
  static async device(userId: string, id: string): Promise<DeviceRow | null> {
    return env.DB.prepare("SELECT * FROM push_subscriptions WHERE id = ? AND user_id = ?").bind(id, userId).first<DeviceRow>();
  }

  /**
   * Whether the server has this browser's subscription for this person, and with the browser's current
   * keys. A device is added or updated by turning notifications on, never by a visit.
   */
  static async deviceState(userId: string, sub: PushSubscriptionKeys): Promise<DeviceState> {
    const row = await env.DB.prepare("SELECT id, p256dh, auth FROM push_subscriptions WHERE endpoint = ? AND user_id = ?")
      .bind(sub.endpoint, userId)
      .first<{ id: string; p256dh: string; auth: string }>();
    if (!row) return { status: "unknown" };
    return row.p256dh === sub.p256dh && row.auth === sub.auth ? { status: "ok", id: row.id } : { status: "stale", id: row.id };
  }
}
