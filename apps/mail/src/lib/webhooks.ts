import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { env } from "cloudflare:workers";
import { type AttachmentRow, type MessageRow, parseAddrs } from "./db";
import { MessageQuery } from "@/data/messages/query";
import { chunks, newId, now } from "./util";

export type WebhookEvent = "message.received" | "message.sent" | "subscriber.subscribed" | "subscriber.unsubscribed" | "campaign.replied";
/** The events a webhook can be sent. `label` is shown in the app: read it with i18n._(). */
export const EVENTS: { id: WebhookEvent; label: MessageDescriptor }[] = [
  { id: "message.received", label: msg({ id: "webhooks.event_received", message: "Message received" }) },
  { id: "message.sent", label: msg({ id: "webhooks.event_sent", message: "Message sent" }) },
  { id: "subscriber.subscribed", label: msg({ id: "webhooks.event_subscribed", message: "Someone joined a list" }) },
  { id: "subscriber.unsubscribed", label: msg({ id: "webhooks.event_unsubscribed", message: "Someone left a list" }) },
  { id: "campaign.replied", label: msg({ id: "webhooks.event_campaign_replied", message: "Someone replied to a campaign" }) },
];

export type WebhookRow = {
  id: string;
  name: string;
  url: string;
  secret: string;
  mailbox_id: string | null;
  events: string;
  active: number;
  created_at: number;
};

export type DeliveryRow = {
  id: string;
  webhook_id: string;
  event: string;
  message_id: string | null;
  payload: string;
  status: "pending" | "success" | "failed";
  attempts: number;
  last_status: number | null;
  last_error: string | null;
  next_attempt_at: number | null;
  created_at: number;
  delivered_at: number | null;
};

// Retry schedule after a failed attempt: 1 min, 5 min, 30 min, 2 h, 6 h, 12 h; then give up.
const BACKOFF = [60e3, 5 * 60e3, 30 * 60e3, 2 * 3600e3, 6 * 3600e3, 12 * 3600e3];
const TEXT_LIMIT = 200_000;

export const publicUrl = () => (env.PUBLIC_URL || "").replace(/\/$/, "");

export const newSecret = () =>
  `whsec_${[...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;

/** The JSON shape of a message, shared by webhooks and the API. */
export function messageJson(msg: MessageRow, mailboxAddress: string, atts: AttachmentRow[]) {
  const base = publicUrl();
  const text = msg.text_body ?? "";
  return {
    id: msg.id,
    thread_id: msg.thread_id,
    mailbox: { id: msg.mailbox_id, address: mailboxAddress },
    folder: msg.folder,
    direction: msg.direction === "in" ? "inbound" : "outbound",
    from: { name: msg.from_name || null, address: msg.from_addr },
    to: parseAddrs(msg.to_json),
    cc: parseAddrs(msg.cc_json),
    reply_to: msg.reply_to,
    subject: msg.subject,
    date: new Date(msg.date).toISOString(),
    message_id: msg.message_id,
    in_reply_to: msg.in_reply_to,
    is_read: !!msg.is_read,
    is_starred: !!msg.is_starred,
    snippet: msg.snippet,
    text: text.length > TEXT_LIMIT ? text.slice(0, TEXT_LIMIT) : text,
    text_truncated: text.length > TEXT_LIMIT,
    has_html: !!(msg.html_body || msg.html_key),
    attachments: atts.map((a) => ({
      id: a.id,
      filename: a.filename,
      content_type: a.content_type,
      size: a.size,
      inline: a.disposition === "inline" && !!a.content_id,
      url: `${base}/api/v1/attachments/${a.id}`,
    })),
    url: `${base}/api/v1/messages/${msg.id}`,
  };
}

async function sign(secret: string, timestamp: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One HTTP attempt. Updates the delivery row with the outcome. */
export async function attemptDelivery(d: DeliveryRow, hook: WebhookRow) {
  // A delivery about a subscriber is sent only while they exist. Erased (or removed with their last list) since it
  // was recorded, it's dropped unsent, with what it held about them.
  if (d.event.startsWith("subscriber.")) {
    const still = await env.DB.prepare(
      "SELECT 1 FROM webhook_deliveries d WHERE d.id = ? AND EXISTS (SELECT 1 FROM subscribers s WHERE s.id = json_extract(d.payload, '$.data.id'))",
    )
      .bind(d.id)
      .first();
    if (!still) {
      await env.DB.prepare("DELETE FROM webhook_deliveries WHERE id = ?").bind(d.id).run();
      return false;
    }
  }
  const timestamp = String(Math.floor(Date.now() / 1000));
  let status: number | null = null;
  let error: string | null = null;
  try {
    const res = await fetch(hook.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "GentleMail-Webhooks/1",
        "X-GentleMail-Event": d.event,
        "X-GentleMail-Delivery": d.id,
        "X-GentleMail-Timestamp": timestamp,
        "X-GentleMail-Signature": `v1=${await sign(hook.secret, timestamp, d.payload)}`,
      },
      body: d.payload,
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    status = res.status;
    if (!res.ok) error = (await res.text().catch(() => "")).slice(0, 300) || `HTTP ${res.status}`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  const attempts = d.attempts + 1;
  const ok = status !== null && status >= 200 && status < 300;
  const giveUp = !ok && attempts > BACKOFF.length;
  await env.DB.prepare(
    `UPDATE webhook_deliveries SET status = ?, attempts = ?, last_status = ?, last_error = ?, next_attempt_at = ?, delivered_at = ?
     WHERE id = ?`,
  )
    .bind(
      ok ? "success" : giveUp ? "failed" : "pending",
      attempts,
      status,
      ok ? null : error,
      ok || giveUp ? null : now() + BACKOFF[attempts - 1],
      ok ? now() : null,
      d.id,
    )
    .run();
  return ok;
}

/** Records one delivery per matching webhook, then tries each right away. */
export async function emitMessageEvent(event: WebhookEvent, messageId: string) {
  const msg = await env.DB.prepare("SELECT * FROM messages WHERE id = ?").bind(messageId).first<MessageRow>();
  if (!msg) return;
  const { results: hooks } = await env.DB.prepare(
    `SELECT * FROM webhooks WHERE active = 1 AND (mailbox_id IS NULL OR mailbox_id = ?)
       AND (',' || events || ',') LIKE ?`,
  )
    .bind(msg.mailbox_id, `%,${event},%`)
    .all<WebhookRow>();
  if (!hooks.length) return;

  const mailbox = await env.DB.prepare("SELECT address FROM mailboxes WHERE id = ?").bind(msg.mailbox_id).first<{ address: string }>();
  const atts = await MessageQuery.attachments([msg.id]);
  const data = messageJson(msg, mailbox?.address ?? "", atts);

  await Promise.all(
    hooks.map(async (hook) => {
      const d: DeliveryRow = {
        id: newId(),
        webhook_id: hook.id,
        event,
        message_id: msg.id,
        payload: JSON.stringify({ id: "", event, created_at: new Date().toISOString(), data }),
        status: "pending",
        attempts: 0,
        last_status: null,
        last_error: null,
        next_attempt_at: now(),
        created_at: now(),
        delivered_at: null,
      };
      // The delivery id doubles as the idempotency key for receivers.
      d.payload = JSON.stringify({ id: d.id, event, created_at: new Date(d.created_at).toISOString(), data });
      await env.DB.prepare(
        `INSERT INTO webhook_deliveries (id, webhook_id, event, message_id, payload, status, attempts, next_attempt_at, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
      )
        .bind(d.id, hook.id, event, msg.id, d.payload, d.next_attempt_at, d.created_at)
        .run();
      await attemptDelivery(d, hook);
    }),
  );
}

/** Deliveries tried as soon as they're recorded; the rest go out with the next cron run, within a minute. */
const TRY_AT_ONCE = 5;

/**
 * Records events that aren't about a message (a subscriber joined or left a list) for every active webhook that
 * asked for them, whatever its mailbox. A few are tried at once; the rest, and any that fail, by the cron.
 */
export async function emitEvents(events: { event: WebhookEvent; data: unknown; /** About this subscriber: recorded only while they exist. */ subscriberId?: string }[]) {
  if (!events.length) return;
  const { results: hooks } = await env.DB.prepare("SELECT * FROM webhooks WHERE active = 1").all<WebhookRow>();
  const deliveries: [DeliveryRow, WebhookRow, string | null][] = [];
  for (const hook of hooks) {
    const wanted = new Set(hook.events.split(","));
    for (const { event, data, subscriberId } of events) {
      if (!wanted.has(event)) continue;
      const id = newId();
      const created = now();
      // The delivery id doubles as the idempotency key for receivers.
      const payload = JSON.stringify({ id, event, created_at: new Date(created).toISOString(), data });
      deliveries.push([
        { id, webhook_id: hook.id, event, message_id: null, payload, status: "pending", attempts: 0, last_status: null, last_error: null, next_attempt_at: created, created_at: created, delivered_at: null },
        hook,
        subscriberId ?? null,
      ]);
    }
  }
  // The first few are tried right away: they're due a little later, so the cron, if it runs meanwhile, doesn't send
  // them too. A failed try sets its own next attempt.
  for (const [d] of deliveries.slice(0, TRY_AT_ONCE)) d.next_attempt_at = d.created_at + 5 * 60_000;
  // A delivery about a subscriber is recorded only if they still exist (an erase in between leaves nothing to send).
  const recorded = new Set<string>();
  for (const part of chunks(deliveries, 50)) {
    const results = await env.DB.batch<{ id: string }>(
      part.map(([d, , subscriberId]) =>
        env.DB.prepare(
          `INSERT INTO webhook_deliveries (id, webhook_id, event, message_id, payload, status, attempts, next_attempt_at, created_at)
           SELECT ?, ?, ?, NULL, ?, 'pending', 0, ?, ?
           WHERE ? IS NULL OR EXISTS (SELECT 1 FROM subscribers WHERE id = ?)
           RETURNING id`,
        ).bind(d.id, d.webhook_id, d.event, d.payload, d.next_attempt_at, d.created_at, subscriberId, subscriberId),
      ),
    );
    for (const r of results) for (const row of r.results ?? []) recorded.add(row.id);
  }
  await Promise.all(deliveries.slice(0, TRY_AT_ONCE).filter(([d]) => recorded.has(d.id)).map(([d, hook]) => attemptDelivery(d, hook)));
}

/** Tells webhooks that someone replied to a campaign (not an automatic reply). Call it in waitUntil(). */
export async function emitCampaignReply(
  match: { campaignId: string; campaignName: string; subscriberId: string; email: string; firstName: string; lastName: string },
  messageId: string,
  mailboxId: string,
) {
  const mailbox = await env.DB.prepare("SELECT address FROM mailboxes WHERE id = ?").bind(mailboxId).first<{ address: string }>();
  await emitEvents([
    {
      event: "campaign.replied",
      data: {
        campaign: { id: match.campaignId, name: match.campaignName },
        subscriber: { id: match.subscriberId, email: match.email, first_name: match.firstName || null, last_name: match.lastName || null },
        message: { id: messageId, mailbox: { id: mailboxId, address: mailbox?.address ?? null } },
      },
    },
  ]);
}

/** Sends a sample event so the receiver can be checked from the admin page. */
export async function sendTestEvent(hook: WebhookRow) {
  const d: DeliveryRow = {
    id: newId(),
    webhook_id: hook.id,
    event: "ping",
    message_id: null,
    payload: "",
    status: "pending",
    attempts: 0,
    last_status: null,
    last_error: null,
    next_attempt_at: null,
    created_at: now(),
    delivered_at: null,
  };
  d.payload = JSON.stringify({ id: d.id, event: "ping", created_at: new Date(d.created_at).toISOString(), data: { webhook: hook.name } });
  await env.DB.prepare(
    `INSERT INTO webhook_deliveries (id, webhook_id, event, payload, status, attempts, created_at)
     VALUES (?, ?, 'ping', ?, 'pending', 0, ?)`,
  )
    .bind(d.id, hook.id, d.payload, d.created_at)
    .run();
  // A test is tried once; it isn't retried.
  d.attempts = BACKOFF.length;
  return attemptDelivery(d, hook);
}

/** Cron: retries deliveries whose next attempt is due. */
export async function retryDueDeliveries() {
  const { results } = await env.DB.prepare(
    `SELECT d.*, w.url, w.secret, w.name, w.mailbox_id, w.events, w.active, w.created_at AS w_created
     FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
     WHERE d.status = 'pending' AND d.next_attempt_at <= ? AND w.active = 1
     ORDER BY d.next_attempt_at LIMIT 50`,
  )
    .bind(now())
    .all<DeliveryRow & { url: string; secret: string; name: string; mailbox_id: string | null; events: string; active: number; w_created: number }>();
  await Promise.all(
    results.map((r) =>
      attemptDelivery(r, {
        id: r.webhook_id,
        name: r.name,
        url: r.url,
        secret: r.secret,
        mailbox_id: r.mailbox_id,
        events: r.events,
        active: r.active,
        created_at: r.w_created,
      }),
    ),
  );
  return results.length;
}
