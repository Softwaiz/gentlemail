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
export type FallbackReason = "not_connected" | "keys" | "paused" | "pending" | "unverified" | "sandbox" | "quota" | "rate" | "unavailable" | "too_large";

export type RouteFailure = { retry: boolean; fallback: FallbackReason | null };

/** What to do about SES's error: try again (`retry`), then Cloudflare (`fallback`), or neither (null: refused for good). */
export function routeFailure(e: { kind: string; status?: number; type: string; message: string }): RouteFailure {
  const to = (fallback: FallbackReason, retry = false) => ({ retry, fallback });
  if (e.kind === "unreachable" || (e.status ?? 0) >= 500) return to("unavailable");
  if (e.kind === "keys" || e.kind === "permission") return to("keys");
  if (/AccountSuspended|SendingPaused/.test(e.type)) return to("paused");
  if (/MailFromDomainNotVerified/.test(e.type)) return to("unverified");
  // Over the 24-hour quota waiting doesn't help; over the rate it does.
  if (/TooManyRequests|Throttl|LimitExceeded/.test(e.type) || e.status === 429) return /daily|quota/i.test(e.message) ? to("quota") : to("rate", true);
  // SES says MessageRejected for an address or domain it hasn't verified too: in the sandbox, the recipient's.
  if (/not verified/i.test(e.message)) return to("sandbox");
  if (/NotFound/.test(e.type)) return to("unverified");
  return { retry: false, fallback: null };
}
