import { and, eq, sql } from "drizzle-orm";
import type { NotificationPrefs, NotificationRule } from "@/lib/notifications";
import { now } from "@/lib/util";
import type { PushSubscriptionKeys } from "@/lib/webpush";
import { db } from "../db";
import { mutedThreads, notificationPrefs, notificationRules, pushSubscriptions } from "../schema";
import { isMissingTable } from "../errors";

/*
 * Writes to what each person set about their notifications (see query.ts). What a delivery notes on a device is in
 * lib/notifications.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

/** `SET column = excluded.column` for each of these, in an upsert. */
const fromExcluded = <K extends string>(...columns: K[]) => Object.fromEntries(columns.map((c) => [c, sql.raw(`excluded.${c}`)])) as Record<K, ReturnType<typeof sql.raw>>;

export class NotificationMutation {
  static async savePrefs(userId: string, p: NotificationPrefs): Promise<void> {
    await db
      .insert(notificationPrefs)
      .values({ user_id: userId, preview: p.preview ? 1 : 0, quiet_start: p.quietStart, quiet_end: p.quietEnd, time_zone: p.timeZone, updated_at: now() })
      .onConflictDoUpdate({ target: notificationPrefs.user_id, set: fromExcluded("preview", "quiet_start", "quiet_end", "time_zone", "updated_at") });
  }

  static async saveRule(userId: string, mailboxId: string, r: NotificationRule): Promise<void> {
    await db
      .insert(notificationRules)
      .values({
        user_id: userId,
        mailbox_id: mailboxId,
        mode: r.mode,
        senders: r.senders.join("\n"),
        keywords: r.keywords.join("\n"),
        replies: r.replies ? 1 : 0,
        updated_at: now(),
      })
      .onConflictDoUpdate({
        target: [notificationRules.user_id, notificationRules.mailbox_id],
        set: fromExcluded("mode", "senders", "keywords", "replies", "updated_at"),
      });
  }

  static async setMuted(userId: string, mailboxId: string, threadId: string, muted: boolean): Promise<void> {
    if (muted) await db.insert(mutedThreads).values({ user_id: userId, mailbox_id: mailboxId, thread_id: threadId, created_at: now() }).onConflictDoNothing();
    else
      await db
        .delete(mutedThreads)
        .where(and(eq(mutedThreads.user_id, userId), eq(mutedThreads.mailbox_id, mailboxId), eq(mutedThreads.thread_id, threadId)));
  }

  /* ---------- Devices ---------- */

  /**
   * Turning notifications on (the person pressed the button on this device): saves it, or moves an
   * existing one (same endpoint) to this person. The only way a device is added. Returns its id.
   */
  static async addDevice(userId: string, sub: PushSubscriptionKeys, label: string): Promise<string> {
    await db
      .insert(pushSubscriptions)
      .values({ id: crypto.randomUUID(), user_id: userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, label: label.slice(0, 80), active: 1, created_at: now() })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { ...fromExcluded("user_id", "p256dh", "auth", "label"), last_error: null } });
    return (await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sub.endpoint)).get())!.id;
  }

  /**
   * Pauses a device, or turns it back on. False if it isn't this person's: checked in the same statement, since a
   * browser's subscription moves to whoever turns notifications on there next (addDevice).
   */
  static async setDeviceActive(userId: string, id: string, active: boolean): Promise<boolean> {
    const { meta } = await db
      .update(pushSubscriptions)
      .set({ active: active ? 1 : 0 })
      .where(and(eq(pushSubscriptions.id, id), eq(pushSubscriptions.user_id, userId)));
    return meta.changes > 0;
  }

  /** Only this person's own. */
  static async removeDevice(userId: string, id: string): Promise<void> {
    await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.id, id), eq(pushSubscriptions.user_id, userId)));
  }

  /** Signing out on a device: its subscription for this person is forgotten. */
  static async signOutDevice(userId: string, endpoint: string): Promise<void> {
    await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.user_id, userId)));
  }

  /**
   * Removes every device of this person: their password or two-step was reset, so a lost or stolen phone stops
   * showing their mail. Each browser unsubscribes on its next visit (the device is unknown). Nothing to do before the
   * notifications migration is applied.
   */
  static async removeAllDevices(userId: string): Promise<void> {
    try {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.user_id, userId));
    } catch (e) {
      if (!isMissingTable(e)) throw e;
    }
  }
}
