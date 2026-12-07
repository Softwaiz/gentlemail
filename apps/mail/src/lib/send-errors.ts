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
