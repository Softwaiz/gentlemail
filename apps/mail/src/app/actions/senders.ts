"use server";

import { env } from "cloudflare:workers";
import { requestInfo, serverAction } from "rwsdk/worker";
import { type ActionResult, adminOnly, fail, ok, text } from "@/app/actions/guards";
import { sesMessage } from "@/app/actions/ses-errors";
import { block, isBlocked, unblock } from "@/lib/do-not-send";
import { normalizeEmail } from "@/lib/lists";
import {
  checkDomain,
  createIdentity,
  deleteIdentity,
  fetchIdentity,
  getSender,
  insertSender,
  isSenderAddress,
  NoPublicHttps,
  readIdentity,
  senderByEmail,
  readySesEvents,
  senderDomain,
  setMailFrom,
  setUpEvents,
} from "@/lib/senders";
import { sendWithSes } from "@/lib/send";
import { sesCredentials } from "@/lib/ses";
import { escapeHtml, isEmail } from "@/lib/util";
import { publicUrl } from "@/lib/webhooks";
import { t } from "@lingui/core/macro";

/*
 * Senders, SES events and the do-not-send list, on Campaigns → Settings. Admins only, every one of them.
 */

const notConnected = () => t({ id: "senders.ses_not_connected", message: "Connect Amazon SES first, on the Amazon SES tab." });

/** This instance's address, as SNS will post to it. */
const baseUrl = () => publicUrl() || new URL(requestInfo.request.url).origin;

const eventsProblem = (e: unknown) =>
  e instanceof NoPublicHttps
    ? t({ id: "senders.events_no_https", message: "SES can only report bounces to an https address. Set PUBLIC_URL to this GentleMail's https address, then set up reports again." })
    : sesMessage(e);

/** The configuration set that reports bounces, set up first if it isn't yet. Null (and why) when it can't be. */
async function ensureEvents(creds: NonNullable<Awaited<ReturnType<typeof sesCredentials>>>) {
  // A set-up that stopped half way is done again: its configuration set may not exist.
  const existing = await readySesEvents();
  if (existing) return { events: existing, problem: null };
  try {
    return { events: await setUpEvents(creds, baseUrl()), problem: null };
  } catch (e) {
    return { events: null, problem: eventsProblem(e) };
  }
}

/** Adds a sender: creates its domain's SES identity and MAIL FROM (or uses the one already there), and keeps the DNS records. */
export const createSenderAction = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const email = normalizeEmail(text(form, "email"));
    const name = text(form, "name").replace(/\s+/g, " ").slice(0, 100);
    if (!isSenderAddress(email)) return fail(t({ id: "senders.bad_email", message: "Enter the From address, such as news@news.example.com." }));
    if (await senderByEmail(email)) return fail(t({ id: "senders.exists", message: "This address is already a sender." }));
    try {
      const creds = await sesCredentials();
      if (!creds) return fail(notConnected());
      const domain = senderDomain(email);
      const { events, problem } = await ensureEvents(creds);
      // Another sender on this domain: its identity is already there, only the address is new.
      const sibling = await env.DB.prepare("SELECT identity_created FROM senders WHERE domain = ? LIMIT 1").bind(domain).first<{ identity_created: number }>();
      const created = sibling ? { created: !!sibling.identity_created } : await createIdentity(creds, domain, events?.configurationSet);
      // A domain this call just created in SES is deleted again if a later step fails, so none is left there unknown.
      const justCreated = !sibling && created.created;
      let status, records;
      try {
        if (!sibling) await setMailFrom(creds, domain);
        ({ status, records } = readIdentity(domain, creds.region, await fetchIdentity(creds, domain)));
        await insertSender({ email, name, domain, status, records, identityCreated: created.created });
      } catch (e) {
        // The same address added twice at once: the other call saved it. If this one made the identity, that
        // sender is the one to remember it.
        if (/UNIQUE/i.test(String(e))) {
          if (justCreated) await env.DB.prepare("UPDATE senders SET identity_created = 1 WHERE domain = ?").bind(domain).run();
          return fail(t({ id: "senders.exists", message: "This address is already a sender." }));
        }
        if (justCreated) await deleteIdentity(creds, domain).catch((d) => console.error("couldn't delete the SES identity again", d));
        throw e;
      }
      if (problem) return ok(t({ id: "senders.created_no_events", message: `Sender added. Bounce reports aren't set up: ${problem}` }));
      return ok(
        status === "verified"
          ? t({ id: "senders.created_verified", message: "Sender added. Its domain is already verified in SES." })
          : t({ id: "senders.created", message: "Sender added. Add its DNS records, then check again." }),
      );
    } catch (e) {
      return fail(sesMessage(e));
    }
  },
]);

/** Asks SES about the sender's domain again and saves what it says. */
export const checkSenderAction = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult> => {
    const sender = await getSender(String(id));
    if (!sender) return fail(t({ id: "senders.missing", message: "This sender doesn't exist any more." }));
    try {
      const creds = await sesCredentials();
      if (!creds) return fail(notConnected());
      const { status } = await checkDomain(creds, sender.domain);
      return ok(
        status === "verified"
          ? t({ id: "senders.checked_verified", message: "Verified: this sender can send." })
          : status === "failed"
            ? t({ id: "senders.checked_failed", message: "SES couldn't find the DKIM records. Check them at your DNS provider." })
            : t({ id: "senders.checked_pending", message: "Not verified yet. DNS changes can take a while; check again later." }),
      );
    } catch (e) {
      return fail(sesMessage(e));
    }
  },
]);

/** Removes a sender. The last sender of a domain whose identity GentleMail created also deletes that identity at SES. */
export const removeSenderAction = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult> => {
    const sender = await getSender(String(id));
    if (!sender) return fail(t({ id: "senders.missing", message: "This sender doesn't exist any more." }));
    const others = await env.DB.prepare("SELECT COUNT(*) AS n FROM senders WHERE domain = ? AND id != ?").bind(sender.domain, sender.id).first<{ n: number }>();
    if (!others?.n && sender.identity_created) {
      try {
        const creds = await sesCredentials();
        // Without SES, its domain would stay in SES with nothing left here that knows GentleMail made it.
        if (!creds)
          return fail(
            t({ id: "senders.remove_needs_ses", message: "Connect Amazon SES first: GentleMail added this sender's domain to SES, and removes it from there with its last sender." }),
          );
        await deleteIdentity(creds, sender.domain);
      } catch (e) {
        return fail(sesMessage(e));
      }
    }
    await env.DB.prepare("DELETE FROM senders WHERE id = ?").bind(sender.id).run();
    return ok(t({ id: "senders.removed", message: "Sender removed." }));
  },
]);

/** Sends a test email from a verified sender to the admin's own address, through SES as campaigns go. */
export const sendTestAction = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult> => {
    const sender = await getSender(String(id));
    if (!sender) return fail(t({ id: "senders.missing", message: "This sender doesn't exist any more." }));
    const to = requestInfo.ctx.user!.email;
    // Outgoing mail stays English.
    const line = `This is a test from ${sender.email}, sent through Amazon SES by GentleMail. If you can read it, this sender works.`;
    const r = await sendWithSes({
      from: { address: sender.email, name: sender.name },
      to,
      subject: `Test from ${sender.name || sender.email}`,
      text: line,
      html: `<p>${escapeHtml(line)}</p>`,
    });
    if (r.ok) return ok(t({ id: "senders.test_sent", message: `Test email sent to ${to}.` }));
    console.error("SES test send", r.kind, r.message);
    if (r.kind === "throttled") return fail(t({ id: "senders.test_throttled", message: "SES is over its sending rate or daily quota. Try again later." }));
    if (r.kind === "unavailable") return fail(t({ id: "senders.test_unavailable", message: "Amazon SES couldn't be reached. Try again in a moment." }));
    if (r.kind === "not_connected")
      return fail(t({ id: "senders.test_not_ready", message: "SES can't send from this sender yet: check that it's verified and that sending isn't paused for the account." }));
    return fail(t({ id: "senders.test_rejected", message: `SES refused the email: ${r.message}` }));
  },
]);

/** Sets up (again) the configuration set, SNS topic and subscription that bring bounces and complaints back. */
export const setUpEventsAction = serverAction([
  adminOnly,
  async (): Promise<ActionResult> => {
    try {
      const creds = await sesCredentials();
      if (!creds) return fail(notConnected());
      const events = await setUpEvents(creds, baseUrl());
      return ok(
        events.confirmed
          ? t({ id: "senders.events_on", message: "Bounce and complaint reports are on." })
          : t({ id: "senders.events_waiting", message: "Set up. Reports start once Amazon SNS confirms the subscription, usually within a minute." }),
      );
    } catch (e) {
      return fail(eventsProblem(e));
    }
  },
]);

/** Puts an address on the do-not-send list by hand. */
export const blockAddressAction = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const email = normalizeEmail(text(form, "email"));
    if (!isEmail(email)) return fail(t({ id: "do_not_send.bad_email", message: "Enter an email address." }));
    if (await isBlocked(email)) return fail(t({ id: "do_not_send.already", message: "This address is already on the list." }));
    await block(email, "manual", text(form, "detail"));
    return ok(t({ id: "do_not_send.added", message: "Nothing will be sent to this address." }));
  },
]);

/** Takes an address off the do-not-send list. It stays bounced on the lists it was on. */
export const unblockAddressAction = serverAction([
  adminOnly,
  async (email: string): Promise<ActionResult> => {
    await unblock(String(email));
    return ok(t({ id: "do_not_send.removed", message: "Removed from the do-not-send list." }));
  },
]);
