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
  raised,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  tone?: "danger";
  /** To link to the section (`#id`); it stops a little below the top of the screen. */
  id?: string;
  /** On the frame itself (Shell `open`), not on a sheet: the new look, which pages take one by one. */
  raised?: boolean;
}) {
  return (
    <section id={id} className={cn("min-w-0 scroll-mt-4 bg-card", raised ? "rounded-2xl shadow-[0_1px_2px_light-dark(#080b1012,#00000000)]" : "rounded-lg border", tone === "danger" && "border-destructive/35", className)}>
      {/* Title and description on the left, the button on the right; on a phone the button goes under them, full width. */}
      <div className="flex flex-col gap-3 px-4 pt-5 sm:flex-row sm:items-start sm:justify-between sm:gap-6 sm:px-6">
        <div className="min-w-0 sm:flex-1">
          <h2 className={cn("text-base font-semibold tracking-[-0.01em]", raised && "text-lg font-bold tracking-[-0.02em]", tone === "danger" && "text-destructive")}>{title}</h2>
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

/**
 * A label over what it names. `group`: what's inside isn't one input (a read-only value with its own buttons), so
 * it's a named group rather than a <label>, which would pass its clicks on to the first button. `wide`: across both
 * columns of a two-column form.
 */
export function Field({ label, hint, children, group, wide }: { label: string; hint?: React.ReactNode; children: React.ReactNode; group?: boolean; wide?: boolean }) {
  // content-start: beside a taller field (one with a hint), the label stays right above its input instead of the
  // two spreading apart to fill the row.
  const className = cn("grid content-start gap-1.5 text-sm font-medium", wide && "sm:col-span-2");
  const body = (
    <>
      {group ? <span aria-hidden>{label}</span> : label}
      {children}
      {hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}
    </>
  );
  return group ? (
    <div role="group" aria-label={label} className={className}>
      {body}
    </div>
  ) : (
    <label className={className}>{body}</label>
  );
}
