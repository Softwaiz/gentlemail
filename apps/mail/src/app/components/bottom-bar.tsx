import { cn } from "@/lib/utils";

/**
 * Experiment (API & webhooks): on phones, a tab's main action in a bar fixed to the bottom of the screen (the page's
 * bottom padding leaves room for it). From md up the bar is hidden: the same action sits right of the tab's headline
 * (TabHeading's `action`). Put it straight in the Shell, after the page's content.
 */
export function BottomBar({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      data-slot="bottom-bar"
      className={cn(
        "fixed inset-x-0 bottom-0 z-20 flex items-center gap-3 border-t bg-background/85 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] backdrop-blur-md md:hidden",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * A tab's headline and what it's for, on the page itself (no card around it). `action` (the tab's main button) sits
 * right of them from md up; on phones it's hidden here, and the tab puts the same button in a BottomBar.
 */
export function TabHeading({ title, description, action }: { title: string; description?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-5 flex items-start justify-between gap-6">
      <div className="min-w-0">
        {/* The headline: before reading anything else, you know which section you're on. */}
        <h2 className="text-xl font-semibold tracking-[-0.015em] sm:text-2xl">{title}</h2>
        {description && <p className="mt-1.5 max-w-prose text-sm text-muted-foreground">{description}</p>}
      </div>
      {action && <div className="shrink-0 max-md:hidden">{action}</div>}
    </div>
  );
}

/** One item of a tab's list, as its own card. */
export const itemCard =
  "rounded-lg border bg-card px-4 py-3 transition-colors hover:border-input hover:bg-[color-mix(in_oklab,var(--color-muted)_50%,var(--color-card))]";

/** A tab's table as a card: rounded, bordered, its first and last columns clear of the edge. */
export const tableCard =
  "overflow-hidden rounded-lg border bg-card [&_td:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:first-child]:pl-4 [&_th:last-child]:pr-4";
