import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { pageItems } from "@/lib/pages";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/**
 * Numbered pages: ‹ 1 2 … 25 26 27 … 51 52 ›. Plain links, so every page has its address and works before scripts load.
 * The arrows stay in place on the first and last page (shown disabled), and the row keeps its width, so nothing
 * jumps under the pointer while paging. On a phone the numbers give way to "Page 3 of 52" between the arrows.
 */
export function Pager({ page, pages, href, className }: { page: number; pages: number; href: (page: number) => string; className?: string }) {
  if (pages <= 1) return null;
  const arrow = (to: number, label: string, icon: React.ReactNode) =>
    to < 1 || to > pages ? (
      <Button variant="ghost" size="icon-sm" disabled aria-label={label}>
        {icon}
      </Button>
    ) : (
      <Button asChild variant="ghost" size="icon-sm">
        <a href={href(to)} aria-label={label} rel={to < page ? "prev" : "next"}>
          {icon}
        </a>
      </Button>
    );
  return (
    <nav aria-label={t({ id: "pager.label", message: "Pages" })} className={cn("flex items-center gap-1", className)}>
      {arrow(page - 1, t({ id: "pager.previous", message: "Previous page" }), <ChevronLeft />)}
      <span className="px-2 text-sm text-muted-foreground tabular-nums sm:hidden">
        {t({ id: "pager.page_of", message: `Page ${page} of ${pages}` })}
      </span>
      <ol className="hidden items-center gap-1 sm:flex">
        {pageItems(page, pages).map((item, i) =>
          item === "gap" ? (
            <li key={`gap-${i}`} aria-hidden className="flex size-8 items-center justify-center text-sm text-muted-foreground select-none">
              …
            </li>
          ) : (
            <li key={item}>
              <Button asChild variant={item === page ? "default" : "ghost"} size="icon-sm" className="tabular-nums">
                <a
                  href={href(item)}
                  aria-current={item === page ? "page" : undefined}
                  aria-label={t({ id: "pager.page", message: `Page ${item}` })}
                >
                  {item}
                </a>
              </Button>
            </li>
          ),
        )}
      </ol>
      {arrow(page + 1, t({ id: "pager.next", message: "Next page" }), <ChevronRight />)}
    </nav>
  );
}
