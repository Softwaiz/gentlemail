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

/** Sends one email through Amazon SES. Built by the senders work (track A); until then it says SES isn't ready. */
export const sendWithSes: Send = async () => ({ ok: false, kind: "not_connected", message: "sending through SES isn't built yet" });
