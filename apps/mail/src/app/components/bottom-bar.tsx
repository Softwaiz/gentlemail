import { cn } from "@/lib/utils";

/**
 * Experiment (API & webhooks): a tab's main action in a bar pinned to the bottom of the screen. On phones it's fixed
 * to the bottom edge (the page's bottom padding leaves room for it); from md up it's the last thing in <main>, pushed to
 * the foot of the screen and sticky there. Put it straight in the Shell, after the page's content.
 */
export function BottomBar({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      data-slot="bottom-bar"
      className={cn(
        "z-20 flex items-center gap-3 border-t bg-background/85 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] backdrop-blur-md max-md:fixed max-md:inset-x-0 max-md:bottom-0 md:sticky md:bottom-0 md:-mx-8 md:mt-auto md:-mb-20 md:px-8",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A tab's headline and what it's for, on the page itself (no card around it). */
export function TabHeading({ title, description }: { title: string; description?: React.ReactNode }) {
  return (
    <>
      {/* The headline: before reading anything else, you know which section you're on. */}
      <h2 className={cn("text-xl font-semibold tracking-[-0.015em] sm:text-2xl", !description && "mb-5")}>{title}</h2>
      {description && <p className="mt-1.5 mb-5 max-w-prose text-sm text-muted-foreground">{description}</p>}
    </>
  );
}

/** One item of a tab's list, as its own card. */
export const itemCard =
  "rounded-lg border bg-card px-4 py-3 transition-colors hover:border-input hover:bg-[color-mix(in_oklab,var(--color-muted)_50%,var(--color-card))]";

/** A tab's table as a card: rounded, bordered, its first and last columns clear of the edge. */
export const tableCard =
  "overflow-hidden rounded-lg border bg-card [&_td:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:first-child]:pl-4 [&_th:last-child]:pr-4";
