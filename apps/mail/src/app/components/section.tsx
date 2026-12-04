import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/** A titled card block used across the admin pages. */
export function Section({
  title,
  description,
  action,
  children,
  className,
  tone,
  id,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  tone?: "danger";
  /** To link to the section (`#id`); it stops a little below the top of the screen. */
  id?: string;
}) {
  return (
    <section id={id} className={cn("min-w-0 scroll-mt-4 rounded-lg border bg-card", tone === "danger" && "border-destructive/35", className)}>
      {/* Title and description on the left, the button on the right; on a phone the button goes under them, full width. */}
      <div className="flex flex-col gap-3 px-4 pt-5 sm:flex-row sm:items-start sm:justify-between sm:gap-6 sm:px-6">
        <div className="min-w-0 sm:flex-1">
          <h2 className={cn("text-base font-semibold tracking-[-0.01em]", tone === "danger" && "text-destructive")}>{title}</h2>
          {description && <p className="mt-1 max-w-prose text-sm text-muted-foreground">{description}</p>}
        </div>
        {action && <div className="shrink-0 max-sm:*:w-full">{action}</div>}
      </div>
      <div className="px-4 pt-4 pb-5 sm:px-6 sm:pb-6">{children}</div>
    </section>
  );
}

export function StatusBadge({
  on,
  onLabel,
  offLabel,
}: {
  on: boolean;
  onLabel?: string;
  offLabel?: string;
}) {
  const badge = (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-medium",
        on ? "bg-lime/25 text-foreground dark:bg-lime/15 dark:text-lime" : "bg-muted text-muted-foreground",
      )}
    >
      <span className={cn("size-1.5 rounded-full", on ? "bg-unread" : "bg-muted-foreground/50")} />
      {on ? (onLabel ?? t({ id: "common.active", message: "Active" })) : (offLabel ?? t({ id: "common.disabled", message: "Disabled" }))}
    </span>
  );
  return badge;
}

export function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      {children}
      {hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

/*
 * Tables stay tables on every screen: on a phone they scroll sideways (Table's container does that), and the first
 * column stays pinned to the left so you always see whose row you're reading. Put `pinned` on that column's head and
 * cells. Its background is the card's, tinted like the row on hover, so the columns scrolling under it don't show.
 */
export const pinned =
  "sticky left-0 z-10 bg-card [tr:hover>&]:bg-[color-mix(in_oklab,var(--color-muted)_50%,var(--color-card))] max-lg:shadow-[inset_-1px_0_0_var(--color-border)]";
