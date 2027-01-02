import { and, desc, eq } from "drizzle-orm";
import { type DeviceRow, type NotificationPrefs, type NotificationRule, prefsFrom, ruleFrom } from "@/lib/notifications";
import type { PushSubscriptionKeys } from "@/lib/webpush";
import { db } from "../db";
import { mutedThreads, notificationPrefs, notificationRules, pushSubscriptions } from "../schema";
import { isMissingTable } from "../errors";

/*
 * What each person set about their notifications: their devices, what's shown, their rules by mailbox and the
 * conversations they muted. Always for one person. Writes are in mutation.ts. Who is told about a new message, and
 * sending it, is in lib/notifications.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type DeviceState = { status: "ok"; id: string } | { status: "stale"; id: string } | { status: "unknown" };

const theirs = (userId: string) => eq(pushSubscriptions.user_id, userId);

export class NotificationQuery {
  static async prefs(userId: string): Promise<NotificationPrefs> {
    return prefsFrom((await db.select().from(notificationPrefs).where(eq(notificationPrefs.user_id, userId)).get()) ?? null);
  }

  /** This person's rules, by mailbox id; mailboxes without a row have the default. */
  static async rules(userId: string): Promise<Map<string, NotificationRule>> {
    const found = await db.select().from(notificationRules).where(eq(notificationRules.user_id, userId));
    return new Map(found.map((r) => [r.mailbox_id, ruleFrom(r)]));
  }

  /** Whether one person muted this conversation. False until the notifications migration is applied, so conversations still open. */
  static async isMuted(userId: string, mailboxId: string, threadId: string): Promise<boolean> {
    try {
      const row = await db
        .select({ thread_id: mutedThreads.thread_id })
        .from(mutedThreads)
        .where(and(eq(mutedThreads.user_id, userId), eq(mutedThreads.mailbox_id, mailboxId), eq(mutedThreads.thread_id, threadId)))
        .get();
      return !!row;
    } catch (e) {
      if (isMissingTable(e)) return false;
      throw e;
    }
  }

  /* ---------- Devices ---------- */

  static async devices(userId: string): Promise<DeviceRow[]> {
    return db.select().from(pushSubscriptions).where(theirs(userId)).orderBy(desc(pushSubscriptions.created_at));
  }

  /** Those not paused. */
  static async activeDevices(userId: string): Promise<DeviceRow[]> {
    return db.select().from(pushSubscriptions).where(and(theirs(userId), eq(pushSubscriptions.active, 1)));
  }

  /** This person's own device, or null. */
  static async device(userId: string, id: string): Promise<DeviceRow | null> {
    return (await db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.id, id), theirs(userId))).get()) ?? null;
  }

  /**
   * Whether the server has this browser's subscription for this person, and with the browser's current
   * keys. A device is added or updated by turning notifications on, never by a visit.
   */
  static async deviceState(userId: string, sub: PushSubscriptionKeys): Promise<DeviceState> {
    const row = await db
      .select({ id: pushSubscriptions.id, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
      .from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.endpoint, sub.endpoint), theirs(userId)))
      .get();
    if (!row) return { status: "unknown" };
    return row.p256dh === sub.p256dh && row.auth === sub.auth ? { status: "ok", id: row.id } : { status: "stale", id: row.id };
  }
}
