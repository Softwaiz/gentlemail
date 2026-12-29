import { type Pace, effectivePace, readPaceSettings } from "./pace.ts";
import { conditionsOf } from "./conditions.ts";
import { RECIPIENT_WHERE, recipientsWhere } from "./recipients.ts";
import { type Footer, type Person, type Rendered, fill, headerImageUrl, renderCampaign, versionFor } from "./render.ts";
import { type EmailDocument, blocksOf, parseDocument, parseWords, versionDocument } from "./document/index.ts";
import { renderDocumentEmail } from "./document/render.ts";
import { type TestValues, personOf } from "./test-values.ts";
import { eventIcs } from "./document/event.ts";
import type { OutgoingMail, Send, SendResult } from "../send";

/*
 * Sending a campaign over time (PRD 16, item 23). One Durable Object per campaign (sender.ts) calls
 * runBatch() from its alarm, and sets the next alarm to what it returns. Everything here takes its database, its
 * `send` and its clock, so the tests run it with Miniflare's database and a fake Send. Campaigns never go through
 * Cloudflare Email Service: there is no other way out of this file than `send`.
 *
 * Nobody gets the same campaign twice. SES has no idempotency key, so each person is claimed (sending) before their
 * call and marked sent, with SES's id, right after it. A batch that finds people left "sending" (a crash, a deploy or
 * a retried alarm between the claim and the record) marks them "unknown" and never sends to them again.
 */

export type CampaignFooterInfo = { listName: string; senderName: string; postalAddress: string; unsubscribeUrl: string };

export type EngineDeps = {
  db: D1Database;
  send: Send;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** The instance's public address, which header images are loaded from (/campaign-image/…). */
  base: string;
  /** The address one person's email loads its image from when the campaign records opens (lists/links.ts, /o/<token>). */
  openUrl: (c: { campaignId: string; subscriberId: string }) => Promise<string>;
  /** One person's web version, /v/<token> (lists/links.ts), for a design that shows it. */
  viewUrl: (c: { campaignId: string; subscriberId: string }) => Promise<string>;
  /** An Event block's calendar file, /e/<token>.ics (lists/links.ts). */
  eventUrl: (c: { campaignId: string; blockId: string; language: string }) => Promise<string>;
  /** The signed unsubscribe link for one person (lists/links.ts). */
  unsubscribeUrl: (c: { subscriberId: string; listId: string; campaignId: string }) => Promise<string>;
  /** The footer in the person's language (footer.ts). */
  footer: (language: string | null, info: CampaignFooterInfo) => Footer;
  /** What SES allows now: its per-second rate and what's left of its 24-hour quota. Null when SES isn't connected. */
  ses: () => Promise<{ maxPerSecond: number; remaining24h: number } | null>;
};

type Campaign = {
  id: string;
  number: number;
  name: string;
  status: string;
  sender_id: string | null;
  reply_mailbox_id: string | null;
  default_language: string;
  header_image: string;
  /** The builder's design (PRD 36), or NULL for a campaign written before it. */
  document: string | null;
  track_opens: number;
  batch_size: number | null;
  interval_minutes: number | null;
  scheduled_at: number | null;
};

type Version = { language: string; subject: string; preview: string; html: string; text: string; button_label: string; button_url: string; words: string | null };

/**
 * A campaign's design, checked: null for one written before the builder, "invalid" for one that can't be sent (a
 * document changed by hand into something the renderer refuses).
 */
function designOf(c: Pick<Campaign, "document">): EmailDocument | null | "invalid" {
  if (c.document === null || c.document === undefined) return null;
  const parsed = parseDocument(c.document);
  return parsed.ok ? parsed.value : "invalid";
}

/**
 * Where a designed email's open-counting address goes until it's signed: the renderer puts it on the first uploaded
 * image it draws for this person (or on the pixel), and says which image that was, so the address is signed for it.
 */
const OPEN_MARK = "https://open.gentlemail.invalid/mark";

/** A designed email's own links: this person's web version, and each Event block's calendar file by block id. */
type MailLinks = { view?: string; events?: Record<string, string> };

/** Each Event block's calendar link in one language, signed once for everyone who reads that version. */
async function eventLinks(deps: Pick<EngineDeps, "eventUrl">, id: string, design: EmailDocument | null, language: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (design) for (const b of blocksOf(design)) if (b.type === "Event") out[b.props.id] = await deps.eventUrl({ campaignId: id, blockId: b.props.id, language });
  return out;
}

/**
 * One person's email. A designed campaign goes through the document's renderer, in the version's words; one written
 * before the builder goes out exactly as it always has. `own`: this person's open-counting address, or ''.
 */
function mailOf(c: Campaign, design: EmailDocument | null, v: Version, base: string, own: string, who: Person, footer: Footer, links: MailLinks = {}): Rendered & { opensWith?: string } {
  // Liquid's dates and money, and {{ language }}, follow the version this person gets.
  const person: Person = { ...who, language: v.language };
  if (!design)
    return renderCampaign(
      {
        subject: v.subject,
        preview: v.preview,
        html: v.html,
        text: v.text,
        buttonLabel: v.button_label,
        buttonUrl: v.button_url,
        headerImage: c.header_image && own ? own : headerImageUrl(base, c.id, c.header_image),
        pixel: own,
      },
      person,
      footer,
    );
  return renderDocumentEmail(
    {
      subject: v.subject,
      preview: v.preview,
      document: versionDocument(design, v.words, v.language === c.default_language),
      imageUrl: (image) => headerImageUrl(base, c.id, image),
      assetUrl: (path) => base + path,
      language: v.language,
      ...(links.view ? { viewUrl: links.view } : {}),
      eventUrl: (blockId) => links.events?.[blockId] ?? "",
      ...(own ? { openImage: own, pixel: own } : {}),
    },
    person,
    footer,
  );
}

const MINUTE = 60_000;
/** After SES said "slow down", or nothing could be sent for its quota. */
const THROTTLED_WAIT = MINUTE;
const QUOTA_WAIT = 60 * MINUTE;
/** After SES or the network failed. */
const UNAVAILABLE_WAIT = 5 * MINUTE;

const setting = async (db: D1Database, key: string) => (await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>())?.value ?? null;

/** Where replies to this campaign go: hello@example.com becomes hello+c42@example.com, so a reply says which campaign it answers. */
export const taggedReplyTo = (mailbox: string, number: number) => {
  const at = mailbox.lastIndexOf("@");
  return `${mailbox.slice(0, at)}+c${number}${mailbox.slice(at)}`;
};

/** The pace a campaign goes at now: its own or the default, never faster than the admins' limits. */
export async function paceOf(db: D1Database, c: Pick<Campaign, "batch_size" | "interval_minutes">): Promise<Pace> {
  return effectivePace(
    { ...(c.batch_size ? { batchSize: c.batch_size } : {}), ...(c.interval_minutes ? { intervalMinutes: c.interval_minutes } : {}) },
    readPaceSettings(await setting(db, "campaign_pace")),
  );
}

/**
 * Starts a draft: writes one row per person it goes to (as they are now), each with its own Message-ID, then
 * marks it sending (or scheduled, for later). Returns how many people, or why it can't start.
 */
export async function startCampaign(db: D1Database, id: string, opts: { at: number; now: number }): Promise<{ ok: true; recipients: number; status: "sending" | "scheduled" } | { ok: false; reason: "not_draft" | "no_recipients" }> {
  const c = await db.prepare("SELECT c.*, s.domain FROM campaigns c LEFT JOIN senders s ON s.id = c.sender_id WHERE c.id = ?").bind(id).first<Campaign & { domain: string | null }>();
  if (!c || c.status !== "draft") return { ok: false, reason: "not_draft" };
  const listIds = (await db.prepare("SELECT list_id FROM campaign_lists WHERE campaign_id = ?").bind(id).all<{ list_id: string }>()).results.map((r) => r.list_id);
  const lists = JSON.stringify(listIds);
  // Who matches now (PRD 19): someone whose fields change later isn't added or removed.
  const where = await recipientsWhere(db, listIds, await conditionsOf(db, id));
  const domain = c.domain ?? "localhost";
  const later = opts.at > opts.now + MINUTE;
  const status = later ? "scheduled" : "sending";
  const [inserted, updated] = await db.batch([
    db
      .prepare(
        `INSERT INTO campaign_sends (campaign_id, subscriber_id, list_id, status, message_id, position)
         SELECT ?, s.id,
           (SELECT lm.list_id FROM list_members lm WHERE lm.subscriber_id = s.id AND lm.status = 'subscribed'
              AND lm.list_id IN (SELECT value FROM json_each(?)) ORDER BY lm.joined_at, lm.list_id LIMIT 1),
           'waiting', 'c' || CAST(? AS INTEGER) || '.' || s.id || '@' || ?, row_number() OVER (ORDER BY s.id)
         FROM subscribers s WHERE ${where.sql} AND (SELECT status FROM campaigns WHERE id = ?) = 'draft'
         ON CONFLICT (campaign_id, subscriber_id) DO NOTHING`,
      )
      .bind(id, lists, c.number, domain, ...where.binds, id),
    db
      .prepare("UPDATE campaigns SET status = ?, scheduled_at = ?, started_at = ?, next_batch_at = ?, stopped_reason = NULL, updated_at = ? WHERE id = ? AND status = 'draft'")
      .bind(status, later ? opts.at : null, opts.now, later ? opts.at : opts.now, opts.now, id),
  ]);
  if (!updated.meta.changes) return { ok: false, reason: "not_draft" };
  if (!inserted.meta.changes) {
    await db.prepare("UPDATE campaigns SET status = 'draft', started_at = NULL, next_batch_at = NULL, scheduled_at = NULL WHERE id = ?").bind(id).run();
    return { ok: false, reason: "no_recipients" };
  }
  return { ok: true, recipients: inserted.meta.changes, status };
}

/** Pause: the next batch doesn't start (a batch going now finishes its people). */
export const pauseCampaign = async (db: D1Database, id: string, now: number) =>
  (await db.prepare("UPDATE campaigns SET status = 'paused', next_batch_at = NULL, updated_at = ? WHERE id = ? AND status IN ('sending', 'scheduled')").bind(now, id).run()).meta.changes > 0;

/**
 * Resume a paused campaign. Paused before its scheduled time, it's scheduled again for that time; otherwise its next
 * batch is due now. Returns when its next batch is due, or null if it wasn't paused.
 */
export async function resumeCampaign(db: D1Database, id: string, now: number): Promise<number | null> {
  const r = await db
    .prepare(
      `UPDATE campaigns SET
         status = CASE WHEN scheduled_at > ? THEN 'scheduled' ELSE 'sending' END,
         next_batch_at = CASE WHEN scheduled_at > ? THEN scheduled_at ELSE ? END,
         stopped_reason = NULL, updated_at = ?
       WHERE id = ? AND status = 'paused' RETURNING next_batch_at`,
    )
    .bind(now, now, now, now, id)
    .first<{ next_batch_at: number }>();
  return r ? r.next_batch_at : null;
}

/** People put back in line: 'waiting', unless the campaign was cancelled meanwhile ('cancelled' then). */
const BACK_IN_LINE = "status = CASE WHEN (SELECT status FROM campaigns WHERE id = campaign_sends.campaign_id) = 'cancelled' THEN 'cancelled' ELSE 'waiting' END, claimed_at = NULL";

/** Cancel: nobody still waiting gets it. Those already sent stay sent. */
export async function cancelCampaign(db: D1Database, id: string, now: number) {
  const [r] = await db.batch([
    db.prepare("UPDATE campaigns SET status = 'cancelled', next_batch_at = NULL, finished_at = ?, updated_at = ? WHERE id = ? AND status IN ('sending', 'scheduled', 'paused')").bind(now, now, id),
    db.prepare("UPDATE campaign_sends SET status = 'cancelled' WHERE campaign_id = ? AND status = 'waiting' AND (SELECT status FROM campaigns WHERE id = ?) = 'cancelled'").bind(id, id),
  ]);
  return r.meta.changes > 0;
}

type Claimed = {
  subscriber_id: string;
  list_id: string;
  message_id: string;
  email: string;
  first_name: string;
  last_name: string;
  language: string | null;
  list_name: string;
};

/** At most this much of people's fields is read in one query while sending. */
export const FIELDS_GROUP_BYTES = 8_000_000;

/**
 * Each of these people's fields, read a group at a time in their order: their sizes are measured first (one query
 * per 90 people), then each group holds as many as fit in FIELDS_GROUP_BYTES. Only the current group is kept, so a
 * batch of people with big Data fields stays within a Worker's memory, in a few queries rather than one per person.
 */
export async function fieldsReader(db: D1Database, ids: string[]): Promise<(id: string) => Promise<string>> {
  const sizes = new Map<string, number>();
  for (let at = 0; at < ids.length; at += 90) {
    const part = ids.slice(at, at + 90);
    for (const r of (await db.prepare(`SELECT id, length(CAST(fields AS BLOB)) AS n FROM subscribers WHERE id IN (${part.map(() => "?").join(", ")})`).bind(...part).all<{ id: string; n: number }>()).results)
      sizes.set(r.id, r.n);
  }
  const groupOf = new Map<string, number>();
  const groups: string[][] = [];
  let total = Infinity;
  for (const id of ids) {
    const n = sizes.get(id) ?? 0;
    if (total + n > FIELDS_GROUP_BYTES || groups[groups.length - 1].length >= 90) {
      groups.push([]);
      total = 0;
    }
    groups[groups.length - 1].push(id);
    groupOf.set(id, groups.length - 1);
    total += n;
  }
  let shown = -1;
  let current = new Map<string, string>();
  return async (id) => {
    const g = groupOf.get(id);
    if (g === undefined) return "{}";
    if (g !== shown) {
      current = new Map();
      shown = g;
      const part = groups[g];
      for (const r of (await db.prepare(`SELECT id, fields FROM subscribers WHERE id IN (${part.map(() => "?").join(", ")})`).bind(...part).all<{ id: string; fields: string }>()).results)
        current.set(r.id, r.fields);
    }
    return current.get(id) ?? "{}";
  };
}

const parseFields = (json: string) => {
  try {
    const v = JSON.parse(json);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

export type BatchResult = {
  /** When the next batch is due; null when there's none (done, paused, cancelled, or stopped). */
  next: number | null;
  sent: number;
  failed: number;
  skipped: number;
  /** People found left "sending" by an earlier batch: never sent again. */
  unknown: number;
};

/** Stops the campaign by itself (SES not connected, no sender…): paused, with the reason shown on its page. */
const stop = (deps: EngineDeps, id: string, reason: string) =>
  deps.db.prepare("UPDATE campaigns SET status = 'paused', stopped_reason = ?, next_batch_at = NULL, updated_at = ? WHERE id = ? AND status = 'sending'").bind(reason, deps.now(), id).run();

/** One batch of a campaign. Safe to run again at any moment: it only ever takes people still waiting. */
export async function runBatch(deps: EngineDeps, id: string): Promise<BatchResult> {
  const { db } = deps;
  const result: BatchResult = { next: null, sent: 0, failed: 0, skipped: 0, unknown: 0 };
  let c = await db.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first<Campaign>();
  if (!c) return result;
  // A scheduled campaign starts once its time has come (an early alarm waits for it).
  if (c.status === "scheduled") {
    if ((c.scheduled_at ?? 0) > deps.now()) return { ...result, next: c.scheduled_at };
    await db.prepare("UPDATE campaigns SET status = 'sending', updated_at = ? WHERE id = ? AND status = 'scheduled'").bind(deps.now(), id).run();
    c = { ...c, status: "sending" };
  }
  // Paused, cancelled or done since the alarm was set: nothing to do.
  if (c.status !== "sending") return result;

  // Anyone an earlier batch claimed and never recorded: perhaps sent, perhaps not. Never sent again.
  result.unknown = (
    await db.prepare("UPDATE campaign_sends SET status = 'unknown', error = 'interrupted' WHERE campaign_id = ? AND status = 'sending'").bind(id).run()
  ).meta.changes;

  const pace = await paceOf(db, c);
  const ses = await deps.ses();
  if (!ses) {
    await stop(deps, id, "not_connected");
    return result;
  }
  const size = Math.min(pace.batchSize, Math.max(0, Math.floor(ses.remaining24h)));
  if (size <= 0) {
    // SES's 24-hour quota is used up: try again in an hour.
    const next = deps.now() + QUOTA_WAIT;
    await db.prepare("UPDATE campaigns SET next_batch_at = ? WHERE id = ?").bind(next, id).run();
    return { ...result, next };
  }

  const [sender, mailbox, versions, postal] = await Promise.all([
    c.sender_id ? db.prepare("SELECT email, name FROM senders WHERE id = ? AND status = 'verified'").bind(c.sender_id).first<{ email: string; name: string }>() : null,
    c.reply_mailbox_id ? db.prepare("SELECT address FROM mailboxes WHERE id = ?").bind(c.reply_mailbox_id).first<{ address: string }>() : null,
    db.prepare("SELECT * FROM campaign_versions WHERE campaign_id = ?").bind(id).all<Version>(),
    setting(db, "campaign_postal_address"),
  ]);
  if (!sender) return (await stop(deps, id, "no_sender"), result);
  if (!mailbox) return (await stop(deps, id, "no_reply"), result);
  if (!postal?.trim()) return (await stop(deps, id, "no_postal_address"), result);
  const byLanguage = new Map(versions.results.map((v) => [v.language, v]));
  if (!byLanguage.has(c.default_language)) return (await stop(deps, id, "no_content"), result);
  const design = designOf(c);
  if (design === "invalid") return (await stop(deps, id, "no_content"), result);
  // A translation whose words can't be read would go out in the default's words: stopped until it's saved again.
  if (design && versions.results.some((v) => v.language !== c.default_language && !parseWords(v.words).ok)) return (await stop(deps, id, "words_invalid"), result);

  // Unsubscribe links are signed with SETTINGS_KEY: without it, nothing can go out.
  try {
    await deps.unsubscribeUrl({ subscriberId: "check", listId: "check", campaignId: id });
  } catch {
    return (await stop(deps, id, "no_link_key"), result);
  }

  // Claim the next people still waiting, in order.
  const t = deps.now();
  await db
    .prepare(
      `UPDATE campaign_sends SET status = 'sending', claimed_at = ? WHERE campaign_id = ? AND status = 'waiting'
       AND position IN (SELECT position FROM campaign_sends WHERE campaign_id = ? AND status = 'waiting' ORDER BY position LIMIT ?)`,
    )
    .bind(t, id, id, size)
    .run();
  // Those who left every list, bounced or were put on the do-not-send list since it started are skipped. Not those
  // whose fields changed: who matched the conditions was decided when it started (PRD 19).
  const lists = JSON.stringify((await db.prepare("SELECT list_id FROM campaign_lists WHERE campaign_id = ?").bind(id).all<{ list_id: string }>()).results.map((r) => r.list_id));
  result.skipped = (
    await db
      .prepare(
        `UPDATE campaign_sends SET status = 'skipped', error = 'no longer subscribed' WHERE campaign_id = ? AND status = 'sending'
         AND NOT EXISTS (SELECT 1 FROM subscribers s WHERE s.id = campaign_sends.subscriber_id AND ${RECIPIENT_WHERE})`,
      )
      .bind(id, lists)
      .run()
  ).meta.changes;

  const { results: people } = await db
    .prepare(
      `SELECT cs.subscriber_id, cs.list_id, cs.message_id, s.email, s.first_name, s.last_name, s.language, COALESCE(l.name, '') AS list_name
       FROM campaign_sends cs JOIN subscribers s ON s.id = cs.subscriber_id LEFT JOIN lists l ON l.id = cs.list_id
       WHERE cs.campaign_id = ? AND cs.status = 'sending' ORDER BY cs.position`,
    )
    .bind(id)
    .all<Claimed>();

  const fieldsOf = await fieldsReader(db, people.map((p) => p.subscriber_id));
  const spacing = ses.maxPerSecond > 0 ? Math.ceil(1000 / ses.maxPerSecond) : 1000;
  const replyTo = taggedReplyTo(mailbox.address, c.number);
  const languages = [...byLanguage.keys()];
  let next: number | null = deps.now() + pace.intervalMinutes * MINUTE;
  let stoppedAt = people.length;
  const record = (p: Claimed, sql: string, ...binds: unknown[]) =>
    db.prepare(`UPDATE campaign_sends SET ${sql} WHERE campaign_id = ? AND subscriber_id = ? AND status = 'sending'`).bind(...binds, id, p.subscriber_id).run();

  const events = new Map<string, Record<string, string>>();
  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    if (i > 0) await deps.sleep(spacing);
    const language = versionFor(languages, p.language, c.default_language);
    const v = byLanguage.get(language)!;
    let unsubscribeUrl: string;
    let mail: ReturnType<typeof mailOf>;
    try {
      unsubscribeUrl = await deps.unsubscribeUrl({ subscriberId: p.subscriber_id, listId: p.list_id, campaignId: id });
      const footer = deps.footer(p.language, { listName: p.list_name, senderName: sender.name || sender.email, postalAddress: postal, unsubscribeUrl });
      // Opens recorded: the image (or an invisible one) loads from this person's own address. Otherwise the shared one.
      // A designed email first marks where it goes, then signs it for the image drawn for this person (below).
      const uploaded = c.header_image && !/^https?:\/\//i.test(c.header_image) ? c.header_image : undefined;
      const own = !c.track_opens ? "" : design ? OPEN_MARK : await deps.openUrl({ campaignId: id, subscriberId: p.subscriber_id, ...(uploaded ? { image: uploaded } : {}) });
      if (!events.has(language)) events.set(language, await eventLinks(deps, id, design, language));
      const view = design?.root.props.viewOnline ? await deps.viewUrl({ campaignId: id, subscriberId: p.subscriber_id }) : undefined;
      // Fields are read a group at a time: a batch of people with big Data fields wouldn't fit in a Worker's memory.
      const fields = await fieldsOf(p.subscriber_id);
      mail = mailOf(c, design, v, deps.base, own, { email: p.email, first_name: p.first_name, last_name: p.last_name, fields: parseFields(fields) }, footer, { view, events: events.get(language) });
      if (own === OPEN_MARK) {
        const image = mail.opensWith;
        const url = await deps.openUrl({ campaignId: id, subscriberId: p.subscriber_id, ...(image ? { image } : {}) });
        mail = { ...mail, html: mail.html.split(OPEN_MARK).join(url) };
      }
    } catch (e) {
      // This person's email couldn't be made; it was never sent. Counted as failed, and the others go on.
      await record(p, "status = 'failed', error = ?, language = ?", `could not build: ${String(e)}`.slice(0, 300), language);
      result.failed++;
      continue;
    }
    const out: OutgoingMail = {
      from: { address: sender.email, ...(sender.name ? { name: sender.name } : {}) },
      to: p.email,
      replyTo,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      headers: {
        // SES may put its own Message-ID in place of ours: replies are matched by the tagged Reply-To first.
        "Message-ID": `<${p.message_id}>`,
        "List-Unsubscribe": `<${unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        "X-GentleMail-Campaign": `c${c.number}`,
      },
    };
    let r;
    try {
      r = await deps.send(out);
    } catch (e) {
      // We can't know whether it left: never sent again.
      r = { ok: false as const, kind: "unavailable" as const, message: String(e).slice(0, 300) };
    }
    if (r.ok) {
      await record(p, "status = 'sent', provider_id = ?, language = ?, sent_at = ?", r.providerId, language, deps.now());
      result.sent++;
      continue;
    }
    if (r.kind === "rejected") {
      await record(p, "status = 'failed', error = ?, language = ?", r.message.slice(0, 300), language);
      result.failed++;
      continue;
    }
    if (r.kind === "unavailable") {
      // It may have gone out before the answer was lost.
      await record(p, "status = 'unknown', error = ?, language = ?", r.message.slice(0, 300), language);
      result.unknown++;
      next = deps.now() + UNAVAILABLE_WAIT;
    } else if (r.kind === "throttled") {
      // SES refused it before sending: this person waits again, first in line.
      await record(p, BACK_IN_LINE);
      next = deps.now() + THROTTLED_WAIT;
    } else {
      // not_connected: nothing left. This person waits again, and the campaign stops until SES is back.
      await record(p, BACK_IN_LINE);
      await stop(deps, id, "not_connected");
      next = null;
    }
    stoppedAt = i + 1;
    break;
  }
  // People claimed but never handed to SES (the batch stopped early) wait again.
  if (stoppedAt < people.length)
    await db.prepare(`UPDATE campaign_sends SET ${BACK_IN_LINE} WHERE campaign_id = ? AND status = 'sending'`).bind(id).run();

  // Done when nobody is waiting; otherwise the next batch, unless it was paused or cancelled meanwhile.
  const after = await db
    .prepare("SELECT c.status, (SELECT COUNT(*) FROM campaign_sends WHERE campaign_id = c.id AND status IN ('waiting', 'sending')) AS left_ FROM campaigns c WHERE c.id = ?")
    .bind(id)
    .first<{ status: string; left_: number }>();
  if (!after || after.status !== "sending") return { ...result, next: null };
  if (!after.left_) {
    await db.prepare("UPDATE campaigns SET status = 'done', finished_at = ?, next_batch_at = NULL, updated_at = ? WHERE id = ? AND status = 'sending'").bind(deps.now(), deps.now(), id).run();
    return { ...result, next: null };
  }
  if (next !== null) await db.prepare("UPDATE campaigns SET next_batch_at = ? WHERE id = ? AND status = 'sending'").bind(next, id).run();
  return { ...result, next };
}

/** A test send to a few addresses (item 21): the default version, with no one's details, marked as a test. */
export async function testSend(
  deps: Pick<EngineDeps, "db" | "send" | "footer" | "base"> & Partial<Pick<EngineDeps, "viewUrl" | "eventUrl">>,
  id: string,
  to: string[],
  unsubscribeUrl: string,
  /** Test values (PRD 37): the email is made with them, in their language's version when the campaign has it. Checked. */
  values?: TestValues,
): Promise<
  { ok: false; reason: "missing" | "no_sender" | "no_content" } | { ok: true; results: SendResult[] }
> {
  const { db } = deps;
  const c = await db.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first<Campaign>();
  if (!c) return { ok: false as const, reason: "missing" as const };
  const wanted = (values && typeof values.language === "string" && values.language) || c.default_language;
  const [sender, mailbox, v, postal, list] = await Promise.all([
    c.sender_id ? db.prepare("SELECT email, name FROM senders WHERE id = ? AND status = 'verified'").bind(c.sender_id).first<{ email: string; name: string }>() : null,
    c.reply_mailbox_id ? db.prepare("SELECT address FROM mailboxes WHERE id = ?").bind(c.reply_mailbox_id).first<{ address: string }>() : null,
    db
      .prepare("SELECT * FROM campaign_versions WHERE campaign_id = ? AND language IN (?, ?) ORDER BY language = ? DESC LIMIT 1")
      .bind(id, wanted, c.default_language, wanted)
      .first<Version>(),
    setting(db, "campaign_postal_address"),
    db.prepare("SELECT l.name FROM campaign_lists cl JOIN lists l ON l.id = cl.list_id WHERE cl.campaign_id = ? ORDER BY l.name LIMIT 1").bind(id).first<{ name: string }>(),
  ]);
  if (!sender) return { ok: false as const, reason: "no_sender" as const };
  if (!v) return { ok: false as const, reason: "no_content" as const };
  const design = designOf(c);
  if (design === "invalid") return { ok: false as const, reason: "no_content" as const };
  // A test's web version shows it with no one's details; its events work as everyone's will.
  const links: MailLinks = {
    // In the version it was sent in: "test" for the default language, "test:fr" for another.
    view: design?.root.props.viewOnline && deps.viewUrl ? await deps.viewUrl({ campaignId: id, subscriberId: testViewer(v.language, c.default_language) }) : undefined,
    events: deps.eventUrl ? await eventLinks({ eventUrl: deps.eventUrl }, id, design, v.language) : {},
  };
  const results: SendResult[] = [];
  for (const address of to) {
    try {
    const footer = deps.footer(v.language, { listName: list?.name ?? "", senderName: sender.name || sender.email, postalAddress: postal ?? "", unsubscribeUrl });
    const mail = mailOf(c, design, v, deps.base, "", values ? personOf(values, address) : { email: address }, footer, links);
    results.push(
      await deps.send({
        from: { address: sender.email, ...(sender.name ? { name: sender.name } : {}) },
        to: address,
        ...(mailbox ? { replyTo: taggedReplyTo(mailbox.address, c.number) } : {}),
        subject: `[Test] ${mail.subject}`,
        html: mail.html,
        text: mail.text,
        // No List-Unsubscribe: a test has nobody to unsubscribe, and mail apps would offer it.
        headers: { "X-GentleMail-Campaign": `c${c.number}` },
      }),
    );
    } catch (e) {
      results.push({ ok: false, kind: "unavailable", message: String(e instanceof Error ? e.message : e).slice(0, 300) });
    }
  }
  return { ok: true as const, results };
}

/** Who a test send's web version is "sent" to: its language rides along, unless it's the default (older links). */
const testViewer = (language: string, defaultLanguage: string) => (language === defaultLanguage ? "test" : `test:${language}`);

/** The language of a test send's web version, or null when `subscriberId` is a real person's. */
function testedLanguage(subscriberId: string, defaultLanguage: string): string | null {
  if (subscriberId === "test") return defaultLanguage;
  const m = /^test:([a-z]{2,8}(?:-[A-Za-z0-9]{1,8})*)$/.exec(subscriberId);
  return m ? m[1] : null;
}

/**
 * One person's email as a web page (View in browser, PRD 36): their version, their details, their footer, as it was
 * made for them, without counting an open. `subscriberId` "test" (or "test:fr"): a test send's, in that version, with no one's details. Null when the
 * campaign is gone, or it was never sent to that person (a signed link opens only its own email).
 */
export async function webVersion(
  deps: Pick<EngineDeps, "db" | "footer" | "base" | "eventUrl" | "unsubscribeUrl">,
  claim: { campaignId: string; subscriberId: string },
): Promise<Rendered | null> {
  const { db } = deps;
  const id = claim.campaignId;
  const c = await db.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first<Campaign>();
  if (!c) return null;
  const design = designOf(c);
  if (design === "invalid") return null;
  const [sender, postal, versions] = await Promise.all([
    c.sender_id ? db.prepare("SELECT email, name FROM senders WHERE id = ?").bind(c.sender_id).first<{ email: string; name: string }>() : null,
    setting(db, "campaign_postal_address"),
    db.prepare("SELECT * FROM campaign_versions WHERE campaign_id = ?").bind(id).all<Version>(),
  ]);
  const senderName = sender ? sender.name || sender.email : "";
  const byLanguage = new Map(versions.results.map((v) => [v.language, v]));
  const tested = testedLanguage(claim.subscriberId, c.default_language);
  if (tested) {
    const v = byLanguage.get(tested);
    if (!v) return null;
    const list = await db.prepare("SELECT l.name FROM campaign_lists cl JOIN lists l ON l.id = cl.list_id WHERE cl.campaign_id = ? ORDER BY l.name LIMIT 1").bind(id).first<{ name: string }>();
    const footer = deps.footer(tested, { listName: list?.name ?? "", senderName, postalAddress: postal ?? "", unsubscribeUrl: `${deps.base}/campaigns/${id}` });
    return mailOf(c, design, v, deps.base, "", { email: "" }, footer, { events: await eventLinks(deps, id, design, v.language) });
  }
  const p = await db
    .prepare(
      `SELECT cs.subscriber_id, cs.list_id, cs.language AS sent_language, s.email, s.first_name, s.last_name, s.language, s.fields, COALESCE(l.name, '') AS list_name
       FROM campaign_sends cs JOIN subscribers s ON s.id = cs.subscriber_id LEFT JOIN lists l ON l.id = cs.list_id
       WHERE cs.campaign_id = ? AND cs.subscriber_id = ? AND cs.status IN ('sent', 'unknown')`,
    )
    .bind(id, claim.subscriberId)
    .first<Claimed & { sent_language: string | null; fields: string }>();
  if (!p) return null;
  const language = p.sent_language && byLanguage.has(p.sent_language) ? p.sent_language : versionFor([...byLanguage.keys()], p.language, c.default_language);
  const v = byLanguage.get(language);
  if (!v) return null;
  const unsubscribeUrl = await deps.unsubscribeUrl({ subscriberId: p.subscriber_id, listId: p.list_id, campaignId: id });
  const footer = deps.footer(p.language, { listName: p.list_name, senderName, postalAddress: postal ?? "", unsubscribeUrl });
  return mailOf(c, design, v, deps.base, "", { email: p.email, first_name: p.first_name, last_name: p.last_name, fields: parseFields(p.fields) }, footer, {
    events: await eventLinks(deps, id, design, language),
  });
}

/** An Event block's calendar file: null when the campaign, the block or its language is gone, or it has no start. */
export async function eventFile(db: D1Database, claim: { campaignId: string; blockId: string; language: string }, now: number): Promise<string | null> {
  const c = await db.prepare("SELECT id, document, default_language FROM campaigns WHERE id = ?").bind(claim.campaignId).first<Pick<Campaign, "id" | "document" | "default_language">>();
  if (!c) return null;
  const design = designOf(c);
  if (!design || design === "invalid") return null;
  const v = await db.prepare("SELECT words FROM campaign_versions WHERE campaign_id = ? AND language = ?").bind(c.id, claim.language).first<{ words: string | null }>();
  const doc = v ? versionDocument(design, v.words, claim.language === c.default_language) : design;
  const block = blocksOf(doc).find((b) => b.type === "Event" && b.props.id === claim.blockId);
  if (!block || block.type !== "Event") return null;
  // One file for everyone: its words filled with no one's details, so a variable's default shows and Liquid never does.
  const nobody = { email: "" };
  const p = block.props;
  const filled = { ...p, heading: fill(p.heading, nobody, false), location: fill(p.location, nobody, false), details: fill(p.details, nobody, false) };
  return eventIcs(filled, `${c.id}-${claim.blockId}@gentlemail`, now);
}
