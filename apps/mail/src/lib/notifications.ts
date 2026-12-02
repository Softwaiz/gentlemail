import { env } from "cloudflare:workers";
import { msg } from "@lingui/core/macro";
import type { MessageRow } from "./db";
import { createI18n, isLocale } from "./i18n";
import { type PushSubscriptionKeys, sendPush, savedVapidKeys } from "./webpush";
import { now } from "./util";

/*
 * Notifications on phones and computers. When a message reaches an inbox, everyone who can open
 * that mailbox and has a device set up is told, unless their rules for it say otherwise.
 *
 * Rules, per person and mailbox: every message, only important ones, or none. Important means
 * from a sender on their list, a word of their list in the subject, or a reply in a conversation
 * the mailbox wrote in. A muted conversation never notifies. Quiet hours (per person, in their
 * time zone) hold back everything but important mail. Spam never notifies.
 */

export type NotifyMode = "all" | "important" | "none";
export const NOTIFY_MODES: NotifyMode[] = ["all", "important", "none"];

export type NotificationPrefs = { preview: boolean; quietStart: number | null; quietEnd: number | null; timeZone: string | null };
export type NotificationRule = { mode: NotifyMode; senders: string[]; keywords: string[]; replies: boolean };

export const DEFAULT_PREFS: NotificationPrefs = { preview: true, quietStart: null, quietEnd: null, timeZone: null };
export const DEFAULT_RULE: NotificationRule = { mode: "all", senders: [], keywords: [], replies: true };

/** Lines of a list field: trimmed, lower case, no blanks or repeats, 100 at most. */
export const listLines = (s: string) => [...new Set(s.split(/[\n,;]+/).map((l) => l.trim().toLowerCase()).filter(Boolean))].slice(0, 100);

/** A sender line matches a full address (jane@example.com) or a whole domain (@example.com, or example.com). */
export function senderMatches(line: string, from: string) {
  const f = from.toLowerCase();
  if (line.startsWith("@")) return f.endsWith(line);
  if (!line.includes("@")) return f.endsWith(`@${line}`) || f.endsWith(`.${line}`);
  return f === line;
}

/** Why a message is important for this rule, or null. */
export function importantBecause(
  rule: NotificationRule,
  m: { from: string; subject: string; isReply: boolean },
): "sender" | "keyword" | "reply" | null {
  if (rule.senders.some((s) => senderMatches(s, m.from))) return "sender";
  const subject = m.subject.toLowerCase();
  if (rule.keywords.some((k) => subject.includes(k))) return "keyword";
  if (rule.replies && m.isReply) return "reply";
  return null;
}

/** Minutes after midnight in `timeZone` (UTC when it's missing or unknown). */
export function minutesIn(timeZone: string | null, at: number) {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", { timeZone: timeZone || "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  } catch {
    parts = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  }
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return n("hour") * 60 + n("minute");
}

/** Within quiet hours: start included, end excluded; a range that crosses midnight (22:00 to 07:00) works. */
export function inQuietHours(prefs: NotificationPrefs, at: number) {
  const { quietStart: s, quietEnd: e } = prefs;
  if (s === null || e === null || s === e) return false;
  const m = minutesIn(prefs.timeZone, at);
  return s < e ? m >= s && m < e : m >= s || m < e;
}

/**
 * Whether one person is told about one message, and how loudly. Pure: the caller loads the data.
 * Important mail during quiet hours still notifies; everything else waits until the person looks.
 */
export function decide(
  rule: NotificationRule,
  prefs: NotificationPrefs,
  m: { from: string; subject: string; isReply: boolean; muted: boolean; at: number },
): { notify: false } | { notify: true; important: boolean } {
  if (m.muted || rule.mode === "none") return { notify: false };
  const important = importantBecause(rule, m) !== null;
  if (rule.mode === "important" && !important) return { notify: false };
  if (!important && inQuietHours(prefs, m.at)) return { notify: false };
  return { notify: true, important };
}

/* ---------- Reading and saving settings ---------- */

type PrefsRow = { preview: number; quiet_start: number | null; quiet_end: number | null; time_zone: string | null };
type RuleRow = { mailbox_id: string; mode: NotifyMode; senders: string; keywords: string; replies: number };

const prefsFrom = (r: PrefsRow | null): NotificationPrefs =>
  r ? { preview: !!r.preview, quietStart: r.quiet_start, quietEnd: r.quiet_end, timeZone: r.time_zone } : DEFAULT_PREFS;
const ruleFrom = (r: RuleRow | undefined | null): NotificationRule =>
  r ? { mode: r.mode, senders: listLines(r.senders), keywords: listLines(r.keywords), replies: !!r.replies } : DEFAULT_RULE;

export async function getPrefs(userId: string) {
  return prefsFrom(await env.DB.prepare("SELECT * FROM notification_prefs WHERE user_id = ?").bind(userId).first<PrefsRow>());
}

export async function savePrefs(userId: string, p: NotificationPrefs) {
  await env.DB.prepare(
    `INSERT INTO notification_prefs (user_id, preview, quiet_start, quiet_end, time_zone, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET preview = excluded.preview, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end,
       time_zone = excluded.time_zone, updated_at = excluded.updated_at`,
  )
    .bind(userId, p.preview ? 1 : 0, p.quietStart, p.quietEnd, p.timeZone, now())
    .run();
}

/** This person's rules, by mailbox id; mailboxes without a row have the default. */
export async function getRules(userId: string): Promise<Map<string, NotificationRule>> {
  const { results } = await env.DB.prepare("SELECT * FROM notification_rules WHERE user_id = ?").bind(userId).all<RuleRow>();
  return new Map(results.map((r) => [r.mailbox_id, ruleFrom(r)]));
}

export async function saveRule(userId: string, mailboxId: string, r: NotificationRule) {
  await env.DB.prepare(
    `INSERT INTO notification_rules (user_id, mailbox_id, mode, senders, keywords, replies, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, mailbox_id) DO UPDATE SET mode = excluded.mode, senders = excluded.senders, keywords = excluded.keywords,
       replies = excluded.replies, updated_at = excluded.updated_at`,
  )
    .bind(userId, mailboxId, r.mode, r.senders.join("\n"), r.keywords.join("\n"), r.replies ? 1 : 0, now())
    .run();
}

export async function isThreadMuted(userId: string, mailboxId: string, threadId: string) {
  return !!(await env.DB.prepare("SELECT 1 FROM muted_threads WHERE user_id = ? AND mailbox_id = ? AND thread_id = ?")
    .bind(userId, mailboxId, threadId)
    .first());
}

export async function setThreadMuted(userId: string, mailboxId: string, threadId: string, muted: boolean) {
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

export type DeviceRow = {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string;
  active: number;
  created_at: number;
  last_sent_at: number | null;
  last_error: string | null;
};

export async function listDevices(userId: string) {
  return (await env.DB.prepare("SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY created_at DESC").bind(userId).all<DeviceRow>()).results;
}

/** A short name for a device from its user agent: "Chrome on Android", "Safari on iPhone". */
export function deviceLabel(ua: string) {
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS/.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS/.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "Browser";
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "Mac"
            : /CrOS/.test(ua)
              ? "ChromeOS"
              : /Linux/.test(ua)
                ? "Linux"
                : "";
  return os ? `${browser} · ${os}` : browser;
}

/** Saves a device, or moves an existing one (same endpoint) to this person: a shared computer follows who signed in last. */
export async function saveDevice(userId: string, sub: PushSubscriptionKeys, label: string) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, label, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
       label = excluded.label, last_error = NULL`,
  )
    .bind(id, userId, sub.endpoint, sub.p256dh, sub.auth, label.slice(0, 80), now())
    .run();
  return (await env.DB.prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).first<{ id: string }>())!.id;
}

/* ---------- Sending ---------- */

/** What the service worker gets (public/sw.js). Kept small: push services take 4 KB at most. */
export type PushPayload = {
  title: string;
  body: string;
  url: string;
  /** One notification per conversation: a new message replaces the last one of its thread. */
  tag: string;
  /** Inbox unread messages across this person's mailboxes, for the app icon's badge. */
  badge?: number;
  /** Ring even in a quiet moment (important mail). */
  important?: boolean;
  test?: boolean;
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const T = {
  newIn: msg({ id: "notify.new_in", message: "New message in {mailbox}" }),
  noSubject: msg({ id: "common.no_subject", message: "(no subject)" }),
  testTitle: msg({ id: "notify.test_title", message: "Notifications are on" }),
  testBody: msg({ id: "notify.test_body", message: "New mail will show here on this device." }),
};

/** The text of one notification, in the person's language. */
export function notificationText(
  language: string | null,
  preview: boolean,
  m: { fromName: string; fromAddr: string; subject: string; snippet: string; mailbox: string },
) {
  const i18n = createI18n(isLocale(language) ? language : "en");
  if (!preview) return { title: i18n._({ ...T.newIn, values: { mailbox: m.mailbox } }), body: "" };
  const subject = m.subject && m.subject !== "(no subject)" ? m.subject : i18n._(T.noSubject);
  return {
    title: clip(m.fromName || m.fromAddr, 80),
    body: clip(m.snippet ? `${subject}\n${m.snippet}` : subject, 240),
  };
}

export function testText(language: string | null) {
  const i18n = createI18n(isLocale(language) ? language : "en");
  return { title: i18n._(T.testTitle), body: i18n._(T.testBody) };
}

/** Inbox unread across the mailboxes this person can open. */
async function unreadFor(user: { id: string; role: string }) {
  const row =
    user.role === "admin"
      ? await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE folder = 'inbox' AND is_read = 0").first<{ n: number }>()
      : await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM messages x JOIN mailbox_members mm ON mm.mailbox_id = x.mailbox_id AND mm.user_id = ?
           WHERE x.folder = 'inbox' AND x.is_read = 0`,
        )
          .bind(user.id)
          .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Sends to each of these devices; forgets those the browser dropped, notes errors on the others. */
export async function pushToDevices(devices: DeviceRow[], payload: PushPayload, important = false) {
  const keys = await savedVapidKeys();
  if (!keys || !devices.length) return { sent: 0, failed: devices.length };
  let sent = 0;
  await Promise.all(
    devices.map(async (d) => {
      const r = await sendPush(d, payload, keys, { urgency: important ? "high" : "normal", topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) });
      if (r.ok) {
        sent++;
        await env.DB.prepare("UPDATE push_subscriptions SET last_sent_at = ?, last_error = NULL WHERE id = ?").bind(now(), d.id).run();
      } else if (r.gone) {
        console.warn("push subscription gone", r.status, r.error, "age ms", now() - d.created_at);
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(d.id).run();
      } else {
        console.error("push failed", r.status, r.error);
        await env.DB.prepare("UPDATE push_subscriptions SET last_error = ? WHERE id = ?").bind(r.error.slice(0, 300), d.id).run();
      }
    }),
  );
  return { sent, failed: devices.length - sent };
}

/** After a message reached an inbox: tell everyone who should be told. Never throws into mail delivery. */
export async function notifyNewMessage(messageId: string) {
  if (!(await savedVapidKeys())) return; // Nobody has turned notifications on yet.
  const msgRow = await env.DB.prepare("SELECT * FROM messages WHERE id = ?").bind(messageId).first<MessageRow>();
  if (!msgRow || msgRow.folder !== "inbox") return;
  const mailbox = await env.DB.prepare("SELECT address, display_name FROM mailboxes WHERE id = ?")
    .bind(msgRow.mailbox_id)
    .first<{ address: string; display_name: string }>();
  if (!mailbox) return;

  // Who can open this mailbox (its members, and every admin) and has a device turned on.
  const { results: people } = await env.DB.prepare(
    `SELECT DISTINCT u.id, u.role, u.language FROM users u
     JOIN push_subscriptions s ON s.user_id = u.id AND s.active = 1
     WHERE u.role = 'admin' OR EXISTS (SELECT 1 FROM mailbox_members mm WHERE mm.mailbox_id = ? AND mm.user_id = u.id)`,
  )
    .bind(msgRow.mailbox_id)
    .all<{ id: string; role: string; language: string | null }>();
  if (!people.length) return;

  // A reply in a conversation this mailbox wrote in.
  const isReply = !!(await env.DB.prepare("SELECT 1 FROM messages WHERE thread_id = ? AND mailbox_id = ? AND direction = 'out' LIMIT 1")
    .bind(msgRow.thread_id, msgRow.mailbox_id)
    .first());
  const at = now();

  await Promise.all(
    people.map(async (p) => {
      const [prefs, rule, muted] = await Promise.all([
        getPrefs(p.id),
        env.DB.prepare("SELECT * FROM notification_rules WHERE user_id = ? AND mailbox_id = ?").bind(p.id, msgRow.mailbox_id).first<RuleRow>(),
        isThreadMuted(p.id, msgRow.mailbox_id, msgRow.thread_id),
      ]);
      const verdict = decide(ruleFrom(rule), prefs, { from: msgRow.from_addr, subject: msgRow.subject, isReply, muted, at });
      if (!verdict.notify) return;
      const { results: devices } = await env.DB.prepare("SELECT * FROM push_subscriptions WHERE user_id = ? AND active = 1").bind(p.id).all<DeviceRow>();
      const text = notificationText(p.language, prefs.preview, {
        fromName: msgRow.from_name,
        fromAddr: msgRow.from_addr,
        subject: msgRow.subject,
        snippet: msgRow.snippet,
        mailbox: mailbox.address,
      });
      await pushToDevices(
        devices,
        {
          ...text,
          // A path, not a full address: the service worker opens it on the webmail's own origin,
          // whatever PUBLIC_URL says (a wrong one would make the tap do nothing).
          url: `/mb/${msgRow.mailbox_id}/thread/${msgRow.thread_id}`,
          tag: `thread-${msgRow.thread_id}`,
          badge: await unreadFor(p),
          important: verdict.important,
        },
        verdict.important,
      );
    }),
  );
}
