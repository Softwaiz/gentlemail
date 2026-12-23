import { DoNotSendQuery } from "@/data/do-not-send/query";
import { SenderQuery } from "@/data/senders/query";
import { base64, buildMime } from "@/lib/mime";
import { sesEvents } from "@/lib/senders";
import { sendErrorKind } from "@/lib/send/errors";
import { sesCall, sesCredentials, SesError } from "@/lib/ses";

/*
 * How campaign and confirmation emails leave (PRD 16): one function, so the campaign engine and the public pages
 * don't care how. In production it's Amazon SES (`sendWithSes`, built with senders); tests pass a fake. Never
 * Cloudflare Email Service: campaigns don't go through it.
 */

export type OutgoingMail = {
  from: { address: string; name?: string };
  to: string;
  /** Where replies go: for a campaign, its Reply-To mailbox (tagged, hello+c42@…). */
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  /** Our own headers: List-Unsubscribe, List-Unsubscribe-Post, Message-ID… */
  headers?: Record<string, string>;
  /** The SES configuration set that reports bounces and complaints back. */
  configurationSet?: string;
};

export type SendResult =
  | { ok: true; providerId: string }
  /** throttled: try later; rejected: this address or message won't go; unavailable: SES or the network failed; not_connected: no SES or no verified sender. */
  | { ok: false; kind: "throttled" | "rejected" | "unavailable" | "not_connected"; message: string };

export type Send = (mail: OutgoingMail) => Promise<SendResult>;

/**
 * Sends one email through Amazon SES (SES v2 SendEmail, Content.Raw: the MIME built in lib/mime.ts, so our headers
 * go out as written). Never throws; it answers:
 * - not_connected: SES isn't connected (or its keys can't be opened), the From address isn't a verified sender,
 *   AWS paused or suspended the account, the MAIL FROM domain isn't verified, or the bounce reports are gone;
 * - rejected: the address is on the do-not-send list, or SES refused this message (MessageRejected, a bad request);
 * - throttled: over SES's rate or quota for now, try later;
 * - unavailable: SES couldn't be reached or failed (5xx).
 * Sent with `mail.configurationSet`, or else the instance's (Campaigns → Settings), so bounces and complaints come
 * back. `providerId` is SES's MessageId; SES replaces our Message-ID header with <MessageId@…amazonses.com>.
 */
export const sendWithSes: Send = async (mail) => {
  const fail = (kind: Exclude<SendResult, { ok: true }>["kind"], message: string): SendResult => ({ ok: false, kind, message });
  let creds;
  try {
    creds = await sesCredentials();
  } catch {
    return fail("not_connected", "the SES keys can't be opened with this SETTINGS_KEY");
  }
  if (!creds) return fail("not_connected", "Amazon SES isn't connected");
  const sender = await SenderQuery.byEmail(mail.from.address);
  if (!sender) return fail("not_connected", `${mail.from.address} isn't a sender`);
  if (sender.status !== "verified") return fail("not_connected", `${mail.from.address} isn't verified in SES yet`);
  if (await DoNotSendQuery.has(mail.to)) return fail("rejected", "the address is on the do-not-send list");

  const events = await sesEvents();
  // Never a campaign whose bounces and complaints would be lost: it stops until they're set up again.
  if (events?.lost) return fail("not_connected", "bounce reports are gone from SES: set them up again");
  const configurationSet = mail.configurationSet ?? (events && events.complete !== false ? events.configurationSet : undefined);
  try {
    const r = await sesCall<{ MessageId?: string }>(creds, "POST", "/v2/email/outbound-emails", {
      FromEmailAddress: mail.from.address,
      Destination: { ToAddresses: [mail.to] },
      Content: { Raw: { Data: base64(buildMime(mail)) } },
      ...(configurationSet && { ConfigurationSetName: configurationSet }),
    });
    return { ok: true, providerId: r.MessageId ?? "" };
  } catch (e) {
    if (!(e instanceof SesError)) return fail("unavailable", e instanceof Error ? e.message : String(e));
    return fail(sendErrorKind(e), e.message);
  }
};
