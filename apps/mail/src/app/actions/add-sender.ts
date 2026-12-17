import { env } from "cloudflare:workers";
import { requestInfo } from "rwsdk/worker";
import { sesMessage } from "@/app/actions/ses-errors";
import { createIdentity, deleteIdentity, fetchIdentity, insertSender, NoPublicHttps, readIdentity, readySesEvents, recheckDomain, senderDomain, type SenderRow, type SenderStatus, setMailFrom, setUpEvents } from "@/lib/senders";
import { sesCredentials, SesError } from "@/lib/ses";
import { publicUrl } from "@/lib/webhooks";
import { t } from "@lingui/core/macro";

/*
 * Adding a sender to Amazon SES and taking it away, for Campaigns → Settings → Senders and for a mailbox set to send through SES. Not a
 * server function: the actions that call it check that it's an admin.
 */

export const notConnected = () => t({ id: "senders.ses_not_connected", message: "Connect Amazon SES first, on the Amazon SES tab." });

/** This instance's address, as SNS will post to it. */
export const baseUrl = () => publicUrl() || new URL(requestInfo.request.url).origin;

export const eventsProblem = (e: unknown) =>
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

/** Whoever calls this has checked the address, and that it isn't a sender yet. `problem`: why bounce reports couldn't be set up. */
export async function addSender(email: string, name: string, forMailbox = false): Promise<{ ok: true; status: SenderStatus; problem: string | null } | { ok: false; error: string }> {
  const exists = () => ({ ok: false as const, error: t({ id: "senders.exists", message: "This address is already a sender." }) });
  try {
    const creds = await sesCredentials();
    if (!creds) return { ok: false, error: notConnected() };
    const domain = senderDomain(email);
    const { events, problem } = await ensureEvents(creds);
    // Another sender on this domain: its identity is already there, only the address is new.
    const sibling = await env.DB.prepare("SELECT identity_created FROM senders WHERE domain = ? LIMIT 1").bind(domain).first<{ identity_created: number }>();
    const created = sibling ? { created: !!sibling.identity_created } : await createIdentity(creds, domain, events?.configurationSet);
    // A domain this call just created in SES is deleted again if a later step fails, so none is left there unknown.
    const justCreated = !sibling && created.created;
    let status, records;
    try {
      // One that was in SES before GentleMail may have a MAIL FROM of its own, which other apps count on: it stays.
      let identity = justCreated ? null : await fetchIdentity(creds, domain).catch(async (e) => {
        // The other senders' domain is gone from SES, or SES is another account now: added there again.
        if (!(sibling && e instanceof SesError && e.type === "NotFoundException")) throw e;
        await recheckDomain(creds, domain);
        created.created = !!(await env.DB.prepare("SELECT identity_created FROM senders WHERE domain = ? LIMIT 1").bind(domain).first<{ identity_created: number }>())?.identity_created;
        return fetchIdentity(creds, domain);
      });
      if (!sibling && !identity?.MailFromAttributes?.MailFromDomain) {
        await setMailFrom(creds, domain);
        identity = null;
      }
      identity ??= await fetchIdentity(creds, domain);
      ({ status, records } = readIdentity(domain, creds.region, identity));
      await insertSender({ email, name, domain, status, records, identityCreated: created.created, forMailbox });
    } catch (e) {
      // The same address added twice at once: the other call saved it. If this one made the identity, that
      // sender is the one to remember it.
      if (/UNIQUE/i.test(String(e))) {
        if (justCreated) await env.DB.prepare("UPDATE senders SET identity_created = 1 WHERE domain = ?").bind(domain).run();
        return exists();
      }
      if (justCreated) await deleteIdentity(creds, domain).catch((d) => console.error("couldn't delete the SES identity again", d));
      throw e;
    }
    return { ok: true, status, problem };
  } catch (e) {
    return { ok: false, error: sesMessage(e) };
  }
}

/**
 * Before a sender's row is deleted: takes its domain out of SES, when it's the last sender there and GentleMail added the
 * domain. Returns why it can't go, or null once its row can be deleted. Safe to do again if deleting the row then fails.
 * `leaving`: the mailbox being deleted with it, which doesn't need the domain any more.
 */
export async function releaseSender(sender: SenderRow, leaving = ""): Promise<string | null> {
  const others = await env.DB.prepare("SELECT COUNT(*) AS n FROM senders WHERE domain = ? AND id != ?").bind(sender.domain, sender.id).first<{ n: number }>();
  if (others?.n) return null;
  // Mailboxes that send through SES need the domain there: without it, their mail would quietly take Cloudflare.
  const user = await env.DB.prepare("SELECT address FROM mailboxes WHERE send_via = 'ses' AND id != ? AND substr(address, instr(address, '@') + 1) = ? COLLATE NOCASE LIMIT 1")
    .bind(leaving, sender.domain)
    .first<{ address: string }>();
  if (user) return t({ id: "senders.in_use", message: `${user.address} sends through Amazon SES with this domain. Set it to Cloudflare first, in Admin → Mailboxes.` });
  if (!sender.identity_created) return null;
  try {
    const creds = await sesCredentials();
    // Without SES, its domain would stay in SES with nothing left here that knows GentleMail made it.
    if (!creds) return t({ id: "senders.remove_needs_ses", message: "Connect Amazon SES first: GentleMail added this sender's domain to SES, and removes it from there with its last sender." });
    await deleteIdentity(creds, sender.domain);
    return null;
  } catch (e) {
    return sesMessage(e);
  }
}
