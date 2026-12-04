import { ChevronLeft, ChevronRight } from "lucide-react";
import { SectionLink } from "@/app/components/section-link";
import { Button } from "@/app/components/ui/button";
import { Hint } from "@/app/components/ui/tooltip";
import { pageItems } from "@/lib/pages";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/**
 * Numbered pages: ‹ 1 … 25 26 27 … 53 ›. Outlined buttons (a border and a light fill), so they read as buttons; the current page
 * is filled with the primary colour. Plain links, so every page has its address and works before scripts load.
 * The arrows stay in place on the first and last page (shown disabled), and the row keeps its width, so nothing
 * jumps under the pointer while paging. Seven numbers at most, narrow gaps, and 28px buttons on phones, so the widest
 * row (‹ 1 2 3 4 5 6 7 ›) is 284px and fits a 360px phone.
 */
/** 28px instead of 32px below sm. */
const phone = "max-sm:size-7";

export function Pager({ page, pages, href, section, className }: {
  page: number; pages: number; href: (page: number) => string;
  /** The id of the section it pages: you stay there instead of going back to the top of the page. */
  section: string;
  className?: string;
}) {
  if (pages <= 1) return null;
  const arrow = (to: number, label: string, icon: React.ReactNode) =>
    to < 1 || to > pages ? (
      <Button variant="outline" size="icon-sm" disabled aria-label={label} className={phone}>
        {icon}
      </Button>
    ) : (
      <Hint label={label}>
        <Button asChild variant="outline" size="icon-sm" className={phone}>
          <SectionLink section={section} href={href(to)} aria-label={label} rel={to < page ? "prev" : "next"}>
            {icon}
          </SectionLink>
        </Button>
      </Hint>
    );
  return (
    <nav aria-label={t({ id: "pager.label", message: "Pages" })} className={cn("flex items-center gap-1", className)}>
      {arrow(page - 1, t({ id: "pager.previous", message: "Previous page" }), <ChevronLeft />)}
      <ol className="flex items-center gap-1">
        {pageItems(page, pages).map((item, i) =>
          item === "gap" ? (
            <li key={`gap-${i}`} aria-hidden className="flex h-7 w-4 items-center sm:h-8 justify-center text-sm text-muted-foreground select-none">
              …
            </li>
          ) : (
            <li key={item}>
              <Button asChild variant={item === page ? "default" : "outline"} size="icon-sm" className={cn(phone, "tabular-nums")}>
                <SectionLink
                  section={section}
                  href={href(item)}
                  aria-current={item === page ? "page" : undefined}
                  aria-label={t({ id: "pager.page", message: `Page ${item}` })}
                >
                  {item}
                </SectionLink>
              </Button>
            </li>
          ),
        )}
      </ol>
      {arrow(page + 1, t({ id: "pager.next", message: "Next page" }), <ChevronRight />)}
    </nav>
  );
}
