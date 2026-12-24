import { env, waitUntil } from "cloudflare:workers";
import { msg } from "@lingui/core/macro";
import { DoNotSendQuery } from "@/data/do-not-send/query";
import { ListMutation } from "@/data/lists/mutation";
import { ListQuery } from "@/data/lists/query";
import { SenderQuery } from "@/data/senders/query";
import { type Locale, createI18n, isLocale } from "../i18n";
import { confirmUrl } from "./links";
import { type ListRow, type MemberStatus, cleanName, emitMemberEvents, erasedHash, normalizeEmail } from ".";
import { hit } from "../rate-limit";
import { type Send, sendWithSes } from "../send";
import { sesEvents } from "../senders";
import { sesAccount } from "../ses";
import { escapeHtml, isEmail, newId, now } from "../util";

/*
 * What the public list pages do (PRD 16): subscribe on /l/<list>, confirm on /l/confirm/<token>, leave on
 * /u/<token>. Nobody is signed in: a subscription acts only through the list id and what was typed, confirming and
 * leaving only through a signed link tied to one person and one list. Nothing here tells a visitor whether an address
 * is already on a list.
 *
 * The rules:
 * - A list without confirmation subscribes a new address at once, with no email.
 * - Otherwise (the list asks for confirmation; or the address left the list, bounced, or was erased) the person is
 *   sent a confirmation email from the list's sender through Amazon SES. Until they confirm, only the request is
 *   kept (subscribe_requests): no subscriber or member is created or changed. The link opens a page with a Confirm
 *   button, and only pressing it subscribes them, so mail scanners that open every link confirm nothing. Only that
 *   can bring back someone who left. It also clears an erasure: they asked to come back.
 * - An address on the do-not-send list gets nothing, and can't be confirmed later.
 * - The email never repeats what was typed (only the list's name), so the form can't carry a stranger's text.
 */

/** How long a confirmation link works after it was sent. */
export const CONFIRM_TTL = 7 * 86_400_000;
/** Posts an IP address may send per hour (counted before anything else, Turnstile included), and valid subscriptions a list may receive per hour. */
export const IP_LIMIT = 10;
export const LIST_LIMIT = 300;
/** Confirmation emails one address may be sent per list per day, so the page can't be used to flood someone. */
const ADDRESS_LIMIT = 3;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Why a list can't send confirmation emails yet, or null when it can. */
export type SendingProblem = "no_sender" | "sender_unverified" | "ses_not_connected" | "ses_paused" | "no_reports";

export const senderOf = (list: Pick<ListRow, "sender_id">) =>
  list.sender_id ? SenderQuery.get(list.sender_id) : Promise.resolve(null);

export async function sendingProblem(list: Pick<ListRow, "sender_id">): Promise<SendingProblem | null> {
  const sender = await senderOf(list);
  if (!sender) return "no_sender";
  if (sender.status !== "verified") return "sender_unverified";
  const account = await sesAccount();
  if (!account) return "ses_not_connected";
  if (!account.sendingEnabled) return "ses_paused";
  if ((await sesEvents())?.lost) return "no_reports";
  return null;
}

/**
 * How confirmation emails leave: Amazon SES. Tests run the Worker with a TEST_SEND service binding, a fake that
 * records what would be sent; it exists nowhere else.
 */
export function pageSend(): Send {
  const fake = (env as unknown as { TEST_SEND?: Fetcher }).TEST_SEND;
  if (!fake) return sendWithSes;
  return async (mail) => (await fake.fetch("https://send.test/", { method: "POST", body: JSON.stringify(mail) })).json();
}

/* ---------- The confirmation email, in the subscriber's language ---------- */

export function confirmationMail(locale: Locale, opts: { list: string; url: string }) {
  const i18n = createI18n(locale);
  const { list, url } = opts;
  const subject = i18n._(msg({ id: "list_mail.confirm_subject", message: `Confirm your subscription to ${list}` }));
  // Never the name typed on the form: anyone can type anything there, and this goes to the address they typed.
  const hello = i18n._(msg({ id: "list_mail.hello", message: "Hello," }));
  const asked = i18n._(msg({ id: "list_mail.asked", message: `You asked to receive ${list}. Confirm it's you with this link:` }));
  const button = i18n._(msg({ id: "list_mail.button", message: "Confirm my subscription" }));
  const ignore = i18n._(msg({ id: "list_mail.ignore", message: "If you didn't ask for this, ignore this email: you won't be added." }));
  const text = `${hello}\n\n${asked}\n${url}\n\n${ignore}\n`;
  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;padding:24px;background:#f5f5f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
<p style="margin:0 0 16px">${escapeHtml(hello)}</p>
<p style="margin:0 0 24px;line-height:1.5">${escapeHtml(asked)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#080b10;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">${escapeHtml(button)}</a></p>
<p style="margin:0;font-size:13px;color:#666;line-height:1.5">${escapeHtml(ignore)}</p>
</div></body></html>`;
  return { subject, text, html };
}

/* ---------- Subscribing ---------- */

export type PageInput = { email: string; firstName?: string; lastName?: string; language?: string | null };

export type SubscribeOutcome =
  /** Done, whatever it did: the page says the same thing in every case. */
  | "done"
  | "invalid_email"
  /** The list asks for confirmation and can't send it yet. */
  | "closed"
  | "rate_limited";

/** Counts a post from this IP address; false once it sent too many this hour. Before Turnstile, so failed checks count. */
export async function pageIpAllowed(ip: string) {
  return hit(`subscribe:ip:${await hashed(`ip:${ip}`)}`, IP_LIMIT, HOUR);
}

/** The same in every case where an address was given: what changed is never told. The IP was counted (pageIpAllowed). */
export async function subscribeFromPage(list: ListRow, input: PageInput, opts: { base: string; send?: Send }): Promise<SubscribeOutcome> {
  const email = normalizeEmail(input.email).slice(0, 254);
  if (!isEmail(email)) return "invalid_email";
  // Only valid subscriptions count against the list.
  if (!(await hit(`subscribe:list:${list.id}`, LIST_LIMIT, HOUR))) return "rate_limited";
  const problem = await sendingProblem(list);
  if (list.confirm && problem) return "closed";
  if ((await DoNotSendQuery.among([email])).size) return "done";

  const details = {
    first_name: cleanName(input.firstName ?? "").slice(0, 200),
    last_name: cleanName(input.lastName ?? "").slice(0, 200),
    language: isLocale(input.language) ? input.language : null,
  };
  const hash = await erasedHash(email);
  const [existing, erased] = await Promise.all([ListQuery.person(list.id, email), ListQuery.erased([hash]).then((found) => found.size > 0)]);
  if (existing?.status === "subscribed") return "done";

  const t = now();
  // Straight in: a list without confirmation, someone new to it (or only waiting, added by an import or the API)
  // who never left it nor asked to be erased.
  if (!list.confirm && (!existing?.status || existing.status === "pending") && !erased) {
    const id = await ListMutation.ensureSubscriber(email, details, t);
    // Details only fill what's empty: a stranger typing an address mustn't rewrite what's known about its owner.
    await ListMutation.joinFromPage(list.id, id, details, t);
    waitUntil(emitMemberEvents("subscriber.subscribed", list.id, [id]).catch((e) => console.error("list webhook failed", e)));
    return "done";
  }

  // Everyone else confirms by email first. A list without confirmation and without a way to send it: nothing to do.
  if (problem) return "done";
  if (!(await hit(`confirm:${list.id}:${hash}`, ADDRESS_LIMIT, DAY))) return "done";
  // The request keeps its id (a link sent earlier keeps working); it's saved only once the email has gone out.
  const requestId = (await ListQuery.requestId(list.id, email)) ?? newId();
  const locale: Locale = details.language ?? (isLocale(existing?.language) ? existing.language : "en");
  const sender = (await senderOf(list))!;
  const mail = confirmationMail(locale, { list: list.name, url: await confirmUrl(opts.base, { subscriberId: requestId, listId: list.id }) });
  const result = await (opts.send ?? pageSend())({ from: { address: sender.email, name: sender.name || list.name }, to: email, ...mail });
  if (!result.ok) {
    console.error("confirmation email not sent", result.kind, result.message);
    return "done";
  }
  await ListMutation.saveRequest(requestId, list.id, email, details, t);
  return "done";
}

const hashed = async (s: string) => {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`rate:${s}`)));
  return [...d.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

/* ---------- Confirming ---------- */

/** "ask": the link works and a button confirms it. Opening the link changes nothing. */
export type ConfirmState = "ask" | "confirmed" | "already" | "expired";
export type ConfirmOutcome = { state: ConfirmState; list: { id: string; name: string }; language: string | null };

/**
 * The confirmation link (already checked: requestId and listId come from it). Opened, it only says what pressing
 * Confirm would do; with `confirm` (the button's POST), it subscribes them. A request older than a week, withdrawn
 * (they left or were erased since), or for an address that bounced or is on the do-not-send list has expired.
 */
export async function confirmSubscription(requestId: string, listId: string, confirm: boolean): Promise<ConfirmOutcome | null> {
  const [list, request] = await Promise.all([ListQuery.get(listId), ListQuery.request(requestId, listId)]);
  if (!list) return null;
  const about = (state: ConfirmState) => ({ state, list: { id: list.id, name: list.name }, language: request?.language ?? null });
  if (!request || request.created_at < now() - CONFIRM_TTL) return about("expired");
  if (request.confirmed_at) return about("already");
  // What happened to the address since the email: on the do-not-send list, or bounced on this list.
  const member = await ListQuery.person(listId, request.email);
  if ((await DoNotSendQuery.among([request.email])).size || member?.status === "bounced") return about("expired");
  if (member?.status === "subscribed") return about("already");
  if (!confirm) return about("ask");

  const t = now();
  const id = await ListMutation.ensureSubscriber(request.email, request, t);
  // They proved the address is theirs and asked to come back: an erasure they asked for before no longer holds.
  await ListMutation.confirm(listId, id, request, await erasedHash(request.email), t);
  waitUntil(emitMemberEvents("subscriber.subscribed", listId, [id]).catch((e) => console.error("list webhook failed", e)));
  return about("confirmed");
}

/* ---------- Leaving ---------- */

export type LeavePage = {
  list: { id: string; name: string };
  email: string;
  language: string | null;
  /** Their status on this list now. */
  status: MemberStatus;
  /** Other lists from the same sender they're still on (pending or subscribed). */
  others: { id: string; name: string }[];
};

/** What the unsubscribe page shows for this person and list, or null if either is gone. */
export async function leavePage(subscriberId: string, listId: string): Promise<LeavePage | null> {
  const row = await ListQuery.leaving(listId, subscriberId);
  if (!row) return null;
  const others = row.sender_id ? await ListQuery.sameSender(subscriberId, row.sender_id, listId) : [];
  return { list: { id: listId, name: row.name }, email: row.email, language: row.language, status: row.status, others };
}

/**
 * Takes the person off this list, or off every list from its sender. At once, no email. Returns the lists they left
 * (empty if they had already left them all).
 */
export async function leave(subscriberId: string, listId: string, scope: "list" | "sender", via: "link" | "header"): Promise<string[]> {
  const list = await ListQuery.get(listId);
  if (!list) return [];
  const ids = [listId];
  if (scope === "sender" && list.sender_id) ids.push(...(await ListQuery.sameSender(subscriberId, list.sender_id, listId)).map((l) => l.id));
  const left: string[] = [];
  for (const id of ids) if (await ListMutation.unsubscribe(id, subscriberId, via)) left.push(id);
  for (const id of left) waitUntil(emitMemberEvents("subscriber.unsubscribed", id, [subscriberId]).catch((e) => console.error("list webhook failed", e)));
  return left;
}

/** The language their emails come in, chosen on the unsubscribe page. */
export const setLanguage = (subscriberId: string, language: string | null) => ListMutation.setLanguage(subscriberId, isLocale(language) ? language : null);

/** Confirmation requests nobody clicked within the week. Hourly, from the cron. */
export const purgeOldRequests = () => ListMutation.purgeRequests(now() - CONFIRM_TTL);
