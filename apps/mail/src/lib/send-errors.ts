/*
 * What an Amazon SES SendEmail error means for whoever is sending (lib/send.ts). Kept apart, without Worker
 * imports, so it's tested on its own.
 */

export type SendFailure = "throttled" | "rejected" | "unavailable" | "not_connected";

/** `kind` and `status` as SesError has them, `type` AWS's error type (TooManyRequestsException, MessageRejected…). */
export function sendErrorKind(e: { kind: string; status?: number; type: string }): SendFailure {
  if (e.kind === "unreachable" || (e.status ?? 0) >= 500) return "unavailable";
  if (/TooManyRequests|Throttl|LimitExceeded/.test(e.type) || e.status === 429) return "throttled";
  if (e.kind === "keys" || e.kind === "permission" || /AccountSuspended|SendingPaused|MailFromDomainNotVerified|NotFound/.test(e.type)) return "not_connected";
  return "rejected";
}

/*
 * Mail from a mailbox that sends through SES (PRD 29). When SES can't send for the account or right now, Cloudflare
 * sends it; when the message itself is the problem, nothing does: another route would only get it past a check.
 */

/** Why a message took Cloudflare although its mailbox sends through SES. Kept in messages.fallback_reason. */
export type FallbackReason = "not_connected" | "keys" | "reports" | "paused" | "pending" | "unverified" | "sandbox" | "quota" | "rate" | "unavailable" | "too_large";

/** `uncertain`: SES may have taken the message, so no other route may send it. */
export type RouteFailure = { retry: boolean; fallback: FallbackReason | null; uncertain?: boolean };

/** The configuration set that reports bounces isn't in this SES account: deleted there, or made in another one. */
export const noConfigurationSet = (e: { type: string; message: string }) => /NotFound|DoesNotExist/.test(e.type) && /configuration ?set/i.test(`${e.type} ${e.message}`);

/** What to do about SES's error: try again (`retry`), then Cloudflare (`fallback`), or neither (null: refused for good). */
export function routeFailure(e: { kind: string; status?: number; type: string; message: string }): RouteFailure {
  const to = (fallback: FallbackReason, retry = false) => ({ retry, fallback });
  // Only 503 says it wasn't taken. After any other server error (a gateway that lost the answer) it may have been sent.
  if ((e.status ?? 0) >= 500 && e.status !== 503) return { retry: false, fallback: null, uncertain: true };
  if (e.kind === "unreachable" || (e.status ?? 0) >= 500) return to("unavailable");
  if (e.kind === "keys" || e.kind === "permission") return to("keys");
  if (/AccountSuspended|SendingPaused/.test(e.type)) return to("paused");
  if (/MailFromDomainNotVerified/.test(e.type)) return to("unverified");
  // Over the 24-hour quota waiting doesn't help; over the rate it does.
  if (/TooManyRequests|Throttl|LimitExceeded/.test(e.type) || e.status === 429) return /daily|quota/i.test(e.message) ? to("quota") : to("rate", true);
  // SES says MessageRejected for an address or domain it hasn't verified too: in the sandbox, the recipient's.
  if (/not verified/i.test(e.message)) return to("sandbox");
  if (noConfigurationSet(e)) return to("reports");
  if (/NotFound/.test(e.type)) return to("unverified");
  return { retry: false, fallback: null };
}
