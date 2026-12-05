"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export type PageTab = { href: string; label: string; count?: number; active: boolean };

/**
 * Tabs that are links: each one is its own address, so Back, bookmarks and sharing a link land on that tab, and the
 * page only loads what the open tab shows. On a narrow screen the row scrolls sideways, with a fade on both edges (a
 * hint that there are more tabs), and the open tab is brought into view when the page loads.
 *
 * The other tabs are fetched ahead (`<link rel="x-prefetch">`, rwsdk's navigation cache), so clicking one draws it
 * without waiting for the server. rwsdk drops that cache after every navigation or change and fetches it again, so
 * a tab is never older than the page you're looking at.
 */
export function PageTabs({ tabs, label, className }: { tabs: PageTab[]; label: string; className?: string }) {
  const row = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = row.current;
    const active = el?.querySelector<HTMLElement>("[aria-current=page]");
    if (!el || !active) return;
    // Scroll the row only (never the page): the open tab ends up fully visible, with a little room on each side.
    const left = active.offsetLeft - 16;
    const right = active.offsetLeft + active.offsetWidth + 16 - el.clientWidth;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (right > el.scrollLeft) el.scrollLeft = right;
  }, [tabs]);

  return (
    <nav aria-label={label} className={cn("relative -mx-4 sm:mx-0", className)}>
      {tabs.map((tab) => !tab.active && <link key={tab.href} rel="x-prefetch" href={tab.href} />)}
      <div
        ref={row}
        className="scrollbar-none flex gap-1 overflow-x-auto border-b px-4 [mask-image:linear-gradient(to_right,transparent,black_16px,black_calc(100%-24px),transparent)] sm:px-0 sm:[mask-image:none]"
      >
        {tabs.map((tab) => (
          <a
            key={tab.href}
            href={tab.href}
            aria-current={tab.active ? "page" : undefined}
            className={cn(
              "relative -mb-px flex shrink-0 items-center gap-2 border-b-2 border-transparent px-3 py-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors",
              "hover:text-foreground focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring motion-reduce:transition-none",
              tab.active && "border-primary text-foreground",
            )}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span
                className={cn(
                  "rounded-full bg-muted px-1.5 py-px text-xs tabular-nums text-muted-foreground",
                  tab.active && "bg-primary/15 text-foreground",
                )}
              >
                {tab.count}
              </span>
            )}
          </a>
        ))}
      </div>
    </nav>
  );
}
