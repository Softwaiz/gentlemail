import { plural, t } from "@lingui/core/macro"
import { cn } from "@/lib/utils"

/** How many, next to a folder or a mailbox. Lime (`strong`) is for unread mail in an inbox; other counts are quiet. Nothing at zero. */
export function CountBadge({ count, strong, label }: { count?: number; strong?: boolean; /** What it counts, for screen readers (default: unread messages). */ label?: string }) {
  if (!count) return null
  return (
    <span
      role="img"
      aria-label={label ?? t({ id: "shell.unread_count", message: plural(count, { one: "# unread", other: "# unread" }) })}
      className={cn("shrink-0 rounded-md px-1.5 text-[11px] leading-[18px] font-bold tabular-nums", strong ? "bg-lime text-lime-ink" : "text-muted-foreground")}
    >
      {count}
    </span>
  )
}
