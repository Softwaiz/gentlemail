"use client";

import { navigate } from "rwsdk/client";

/**
 * A link to another state of the same section (its next page, another filter) that keeps you at that section.
 * rwsdk's client navigation scrolls to the top of the page and ignores `#anchors`, so paging from the bottom of a
 * long table used to land at the top of the page. This one loads the new page in place, then brings the section's
 * top into view if it's above the screen. With a modifier key, or before scripts load, it's a plain link to
 * `href#section`, which the browser scrolls to itself.
 */
export function SectionLink({ section, href, onClick, ...props }: React.ComponentProps<"a"> & { section: string; href: string }) {
  return (
    <a
      {...props}
      href={`${href}#${section}`}
      data-reload // rwsdk leaves this link to us
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        void navigate(href, { history: "push", info: { scrollToTop: false } }).then(() => {
          const el = document.getElementById(section);
          if (!el || el.getBoundingClientRect().top >= 0) return;
          const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          el.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
        });
      }}
    />
  );
}
