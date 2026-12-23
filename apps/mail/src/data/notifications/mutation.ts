import { env } from "cloudflare:workers";
import type { NotificationPrefs, NotificationRule } from "@/lib/notifications";
import { now } from "@/lib/util";
import type { PushSubscriptionKeys } from "@/lib/webpush";

/*
 * Writes to what each person set about their notifications (see query.ts). What a delivery notes on a device is in
 * lib/notifications.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export class NotificationMutation {
  static async savePrefs(userId: string, p: NotificationPrefs): Promise<void> {
    await env.DB.prepare(
      `INSERT INTO notification_prefs (user_id, preview, quiet_start, quiet_end, time_zone, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET preview = excluded.preview, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end,
         time_zone = excluded.time_zone, updated_at = excluded.updated_at`,
    )
      .bind(userId, p.preview ? 1 : 0, p.quietStart, p.quietEnd, p.timeZone, now())
      .run();
  }

  static async saveRule(userId: string, mailboxId: string, r: NotificationRule): Promise<void> {
    await env.DB.prepare(
      `INSERT INTO notification_rules (user_id, mailbox_id, mode, senders, keywords, replies, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, mailbox_id) DO UPDATE SET mode = excluded.mode, senders = excluded.senders, keywords = excluded.keywords,
         replies = excluded.replies, updated_at = excluded.updated_at`,
    )
      .bind(userId, mailboxId, r.mode, r.senders.join("\n"), r.keywords.join("\n"), r.replies ? 1 : 0, now())
      .run();
  }

  static async setMuted(userId: string, mailboxId: string, threadId: string, muted: boolean): Promise<void> {
    await (muted
      ? env.DB.prepare("INSERT INTO muted_threads (user_id, mailbox_id, thread_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(
          userId,
          mailboxId,
          threadId,
          now(),
        )
      : env.DB.prepare("DELETE FROM muted_threads WHERE user_id = ? AND mailbox_id = ? AND thread_id = ?").bind(userId, mailboxId, threadId)
    ).run();
  }

  /* ---------- Devices ---------- */

  /**
   * Turning notifications on (the person pressed the button on this device): saves it, or moves an
   * existing one (same endpoint) to this person. The only way a device is added. Returns its id.
   */
  static async addDevice(userId: string, sub: PushSubscriptionKeys, label: string): Promise<string> {
    await env.DB.prepare(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, label, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
         label = excluded.label, last_error = NULL`,
    )
      .bind(crypto.randomUUID(), userId, sub.endpoint, sub.p256dh, sub.auth, label.slice(0, 80), now())
      .run();
    return (await env.DB.prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).first<{ id: string }>())!.id;
  }

  /**
   * Pauses a device, or turns it back on. False if it isn't this person's: checked in the same statement, since a
   * browser's subscription moves to whoever turns notifications on there next (addDevice).
   */
  static async setDeviceActive(userId: string, id: string, active: boolean): Promise<boolean> {
    const { meta } = await env.DB.prepare("UPDATE push_subscriptions SET active = ? WHERE id = ? AND user_id = ?").bind(active ? 1 : 0, id, userId).run();
    return meta.changes > 0;
  }

  /** Only this person's own. */
  static async removeDevice(userId: string, id: string): Promise<void> {
    await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?").bind(id, userId).run();
  }

  /** Signing out on a device: its subscription for this person is forgotten. */
  static async signOutDevice(userId: string, endpoint: string): Promise<void> {
    await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(endpoint, userId).run();
  }

  /**
   * Removes every device of this person: their password or two-step was reset, so a lost or stolen phone stops
   * showing their mail. Each browser unsubscribes on its next visit (the device is unknown). Nothing to do before the
   * notifications migration is applied.
   */
  static async removeAllDevices(userId: string): Promise<void> {
    try {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").bind(userId).run();
    } catch (e) {
      if (!/no such table/i.test(String(e))) throw e;
    }
  }
}
