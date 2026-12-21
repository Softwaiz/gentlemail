import { CircleAlert } from "lucide-react";
import { SendingSetup } from "@/app/components/mailboxes/sending";
import { Section } from "@/app/components/section";
import { Alert, AlertDescription, AlertTitle } from "@/app/components/ui/alert";
import type { MailboxSending } from "@/lib/route";
import type { FallbackReason } from "@/lib/send/errors";
import { formatDate } from "@/lib/util";
import { plural, t } from "@lingui/core/macro";

/** Why SES couldn't send, in words. Also in a sent message's details. */
export function fallbackText(reason: string) {
  const words: Record<FallbackReason, string> = {
    not_connected: t({ id: "route.why_not_connected", message: "Amazon SES isn't connected" }),
    keys: t({ id: "route.why_keys", message: "AWS refused the saved keys" }),
    reports: t({ id: "route.why_reports", message: "its bounce reports are gone from SES: set them up again in Campaigns → Settings → Amazon SES" }),
    paused: t({ id: "route.why_paused", message: "AWS paused sending on the account" }),
    pending: t({ id: "route.why_pending", message: "the domain's DNS records weren't verified yet" }),
    unverified: t({ id: "route.why_unverified", message: "the domain isn't verified in SES" }),
    sandbox: t({ id: "route.why_sandbox", message: "SES hasn't verified an address, as in its sandbox" }),
    quota: t({ id: "route.why_quota", message: "the SES daily quota is used up" }),
    rate: t({ id: "route.why_rate", message: "SES was over its sending rate for too long" }),
    unavailable: t({ id: "route.why_unavailable", message: "Amazon SES couldn't be reached" }),
    too_large: t({ id: "route.why_too_large", message: "messages over 10 MB go through Cloudflare" }),
  };
  if (reason === "other") return t({ id: "route.why_other", message: "SES couldn't send it, and an admin can see why" });
  return words[reason as FallbackReason] ?? reason;
}

export type Fallback = { reason: string; count: number; last: number };

/** For admins: mail that took Cloudflare because SES couldn't send it. Nothing when there's none. */
export function FallbackNotice({ fallbacks, className }: { fallbacks: Fallback[]; className?: string }) {
  if (!fallbacks.length) return null;
  const n = fallbacks.reduce((sum, f) => sum + f.count, 0);
  return (
    <Alert variant="destructive" className={className}>
      <CircleAlert />
      <AlertTitle className="line-clamp-none">
        {t({ id: "route.fallback_title", message: plural(n, { one: "# message went out through Cloudflare instead of Amazon SES", other: "# messages went out through Cloudflare instead of Amazon SES" }) })}
      </AlertTitle>
      <AlertDescription>
        <ul className="grid gap-0.5">
          {fallbacks.map((f) => {
            const why = fallbackText(f.reason);
            const when = formatDate(f.last, true);
            return <li key={f.reason}>{t({ id: "route.fallback_line", message: `${f.count} × ${why} (last: ${when})` })}</li>;
          })}
        </ul>
        <p>{t({ id: "route.fallback_until", message: "This goes away once SES sends for the same mailbox again." })}</p>
      </AlertDescription>
    </Alert>
  );
}

/** The Sending tab of a mailbox's page in Admin. Props only, for stories. */
export function MailboxRouteSection({ sending, fallbacks }: { sending: MailboxSending; fallbacks: Fallback[] }) {
  return (
    <Section
      raised
      id="route"
      title={t({ id: "route.title", message: "How its mail is sent" })}
      description={t({ id: "route.description", message: "For everything that leaves this mailbox: the webmail, the API and assistants. Mail always comes in through Cloudflare." })}
    >
      <div className="grid min-w-0 gap-4">
        {sending.send_via === "ses" && <FallbackNotice fallbacks={fallbacks} />}
        <SendingSetup key={sending.send_via} sending={sending} />
      </div>
    </Section>
  );
}
