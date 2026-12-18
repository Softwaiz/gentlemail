import { Send } from "lucide-react";
import { t } from "@lingui/core/macro";
import { cn } from "@/lib/utils";

/**
 * The way a sent message left: "Amazon SES", or "Cloudflare", with a dashed edge when that's because SES couldn't send
 * it. Mail Cloudflare sends as usual has one only with `always` (the open email; a list would repeat it on every row).
 * Nothing for received mail, or when it isn't known.
 */
export function RouteBadge({ via, fellBack, always, className }: { via?: "cloudflare" | "ses" | null; fellBack?: boolean; always?: boolean; className?: string }) {
  if (!via || (via === "cloudflare" && !fellBack && !always)) return null;
  const name = via === "ses" ? "Amazon SES" : "Cloudflare";
  const title =
    via === "ses"
      ? t({ id: "route.badge_ses", message: "Sent through Amazon SES" })
      : !fellBack
        ? t({ id: "route.badge_cloudflare", message: "Sent through Cloudflare" })
        : t({ id: "route.badge_fallback", message: "Sent through Cloudflare: Amazon SES couldn't" });
  return (
    <span
      title={title}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] leading-none font-medium whitespace-nowrap",
        via === "ses" || !fellBack ? "bg-secondary text-foreground" : "text-muted-foreground outline-1 -outline-offset-1 outline-muted-foreground/50 outline-dashed",
        className,
      )}
    >
      <Send className="size-3" aria-hidden="true" />
      <span aria-hidden="true">{name}</span>
      <span className="sr-only">{title}</span>
    </span>
  );
}
