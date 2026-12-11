"use server";

import { env } from "cloudflare:workers";
import { requestInfo, serverAction, serverQuery } from "rwsdk/worker";
import { type ActionResult, fail, ok, signedIn, text } from "@/app/actions/guards";
import { getMailboxForUser } from "@/lib/db";
import {
  type DeviceRow,
  type NotifyMode,
  NOTIFY_MODES,
  type DeviceState,
  deviceLabel,
  deviceState,
  listLines,
  pushToDevices,
  saveDevice,
  savePrefs,
  saveRule,
  setThreadMuted,
  testText,
} from "@/lib/notifications";
import { publicUrl } from "@/lib/webhooks";
import { isPushEndpoint, vapidKeys } from "@/lib/webpush";
import { t } from "@lingui/core/macro";

const me = () => requestInfo.ctx.user!;

/**
 * The key a browser subscribes with (its applicationServerKey). Asked for when someone turns
 * notifications on; the first time anyone does, it's made and saved, so it's an action.
 */
export const pushPublicKey = serverAction([
  signedIn,
  async (): Promise<string> => {
    const origin = publicUrl() || new URL(requestInfo.request.url).origin;
    return (await vapidKeys(origin)).publicKey;
  },
]);

type SubscriptionInput = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };

/** A browser's subscription as sent, checked: a known push service and keys of the right shape. */
function subscriptionFrom(sub: SubscriptionInput) {
  const endpoint = typeof sub?.endpoint === "string" ? sub.endpoint : "";
  const p256dh = typeof sub?.keys?.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = typeof sub?.keys?.auth === "string" ? sub.keys.auth : "";
  if (!isPushEndpoint(endpoint) || endpoint.length > 1000 || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) {
    return null;
  }
  return { endpoint, p256dh, auth };
}

/**
 * Turning notifications on for this browser: saves its subscription for the person signed in. The
 * only way a device is added; also how the browser's new keys are saved when it changed them.
 */
export const registerDevice = serverAction([
  signedIn,
  async (input: SubscriptionInput): Promise<{ ok: true; id: string } | { ok: false }> => {
    const sub = subscriptionFrom(input);
    if (!sub) return { ok: false };
    const id = await saveDevice(me().id, sub, deviceLabel(requestInfo.request.headers.get("User-Agent") ?? ""));
    return { ok: true, id };
  },
]);

/**
 * On each visit, the browser asks whether the server still has its subscription for this person. A
 * read: it never adds a device back. "unknown" (removed, or someone else's) tells the browser to
 * unsubscribe; "stale" (the browser changed its keys) tells it to save them with `registerDevice`.
 */
export const checkDevice = serverQuery(
  [
    signedIn,
    async (input: SubscriptionInput): Promise<DeviceState> => {
      const sub = subscriptionFrom(input);
      return sub ? deviceState(me().id, sub) : { status: "unknown" };
    },
  ],
  // A read, sent as a POST: a GET would put the subscription's address and secret in the URL (and in logs).
  { method: "POST" },
);

/** This person's own device, or null. */
const ownDevice = (id: string) =>
  env.DB.prepare("SELECT * FROM push_subscriptions WHERE id = ? AND user_id = ?").bind(String(id), me().id).first<DeviceRow>();

export const setDeviceActive = serverAction([
  signedIn,
  async (id: string, active: boolean): Promise<ActionResult> => {
    if (!(await ownDevice(id))) return fail(t({ id: "notify.device_missing", message: "That device isn't set up any more." }));
    await env.DB.prepare("UPDATE push_subscriptions SET active = ? WHERE id = ?").bind(active ? 1 : 0, id).run();
    return ok(
      active
        ? t({ id: "notify.device_resumed", message: "Notifications are back on for this device." })
        : t({ id: "notify.device_paused", message: "Notifications are paused on this device." }),
    );
  },
]);

/** Forgets a device. The browser on it also unsubscribes when it's the one asking (client side). */
export const removeDevice = serverAction([
  signedIn,
  async (id: string): Promise<ActionResult> => {
    await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?").bind(String(id), me().id).run();
    return ok(t({ id: "notify.device_removed", message: "Device removed. It won't get notifications any more." }));
  },
]);

/** Sends a test notification to one device of this person's, or all of them. */
export const sendTestNotification = serverAction([
  signedIn,
  async (id: string | null): Promise<ActionResult> => {
    const user = me();
    const { results: devices } = id
      ? await env.DB.prepare("SELECT * FROM push_subscriptions WHERE id = ? AND user_id = ?").bind(String(id), user.id).all<DeviceRow>()
      : await env.DB.prepare("SELECT * FROM push_subscriptions WHERE user_id = ? AND active = 1").bind(user.id).all<DeviceRow>();
    if (!devices.length) return fail(t({ id: "notify.test_none", message: "Turn notifications on for a device first." }));
    const r = await pushToDevices(devices, { ...testText(user.language), url: "/account/notifications", tag: "test", test: true });
    if (!r.sent) return fail(t({ id: "notify.test_failed", message: "The notification couldn't be sent. Try turning notifications off and on again on that device." }));
    return ok(t({ id: "notify.test_sent", message: "Test sent. It should show in a few seconds." }));
  },
]);

/** "22:30" → 1350; anything else → null. */
const minutes = (s: string) => {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const validZone = (z: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: z });
    return true;
  } catch {
    return false;
  }
};

/** What notifications show, and quiet hours. The same for every mailbox and device. */
export const saveNotificationPrefs = serverAction([
  signedIn,
  async (form: FormData): Promise<ActionResult> => {
    const quiet = form.get("quiet") === "on";
    const start = minutes(text(form, "quiet_start"));
    const end = minutes(text(form, "quiet_end"));
    if (quiet && (start === null || end === null)) return fail(t({ id: "notify.quiet_invalid", message: "Give a start and an end time for quiet hours." }));
    if (quiet && start === end) return fail(t({ id: "notify.quiet_same", message: "Quiet hours need to start and end at different times." }));
    const zone = text(form, "time_zone");
    await savePrefs(me().id, {
      preview: form.get("preview") === "on",
      quietStart: quiet ? start : null,
      quietEnd: quiet ? end : null,
      timeZone: zone && zone.length < 64 && validZone(zone) ? zone : null,
    });
    return ok(t({ id: "notify.prefs_saved", message: "Notification settings saved." }));
  },
]);

/** What this person is told about for one mailbox they can open. */
export const saveNotificationRule = serverAction([
  signedIn,
  async (form: FormData): Promise<ActionResult> => {
    const user = me();
    const mailbox = await getMailboxForUser(user, text(form, "mailbox_id"));
    if (!mailbox) return fail(t({ id: "errors.no_mailbox_access", message: "You don't have access to this mailbox." }));
    const mode = text(form, "mode") as NotifyMode;
    if (!NOTIFY_MODES.includes(mode)) return fail(t({ id: "notify.mode_invalid", message: "Pick what to be notified about." }));
    await saveRule(user.id, mailbox.id, {
      mode,
      senders: listLines(String(form.get("senders") ?? "")).map((s) => s.slice(0, 254)),
      keywords: listLines(String(form.get("keywords") ?? "")).map((s) => s.slice(0, 100)),
      replies: form.get("replies") === "on",
    });
    const address = mailbox.address;
    return ok(t({ id: "notify.rule_saved", message: `Saved for ${address}.` }));
  },
]);

/** Mutes or unmutes notifications for one conversation, for this person only. */
export const muteThread = serverAction([
  signedIn,
  async (input: { mailboxId: string; threadId: string; muted: boolean }): Promise<ActionResult> => {
    const user = me();
    const mailbox = await getMailboxForUser(user, String(input?.mailboxId));
    if (!mailbox) return fail(t({ id: "errors.no_mailbox_access", message: "You don't have access to this mailbox." }));
    const threadId = String(input.threadId);
    const exists = await env.DB.prepare("SELECT 1 FROM messages WHERE mailbox_id = ? AND thread_id = ? LIMIT 1").bind(mailbox.id, threadId).first();
    if (!exists) return fail(t({ id: "errors.thread_missing", message: "That conversation doesn't exist any more." }));
    await setThreadMuted(user.id, mailbox.id, threadId, !!input.muted);
    return ok(
      input.muted
        ? t({ id: "notify.muted", message: "Muted. You won't be notified about this conversation." })
        : t({ id: "notify.unmuted", message: "Unmuted. You'll be notified about this conversation again." }),
    );
  },
]);
