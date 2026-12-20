"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { Pane } from "./pane";

// On the server there's no layout to measure, and React warns about useLayoutEffect.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * A list, and what's open from it: an email, a contact. With nothing open, the list has the whole width. From xl up,
 * opening something narrows the list to a column and puts it beside; below, it takes the list's place.
 * The list is the same one all along (hidden, never removed), so it's as it was when it comes back.
 */
export function SideBySide({
  top,
  list,
  label,
  activeId,
  close,
  escape = true,
  children,
}: {
  top: React.ReactNode;
  list: React.ReactNode;
  /** Names the list for screen readers. */
  label: string;
  /** What's open or opening. Its row in the list has it as `data-row`, so it's kept in view. */
  activeId: string | null;
  close: () => void;
  /** Escape closes what's open; false while it has something else to do (a selection to clear). */
  escape?: boolean;
  /** What's open. */
  children: React.ReactNode;
}) {
  const open = activeId !== null;
  const body = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(activeId);
  const pageY = useRef(0);

  // Phones: the page scrolls. Remember where the list was while it still shows.
  useEffect(() => {
    if (open) return;
    const onScroll = () => (pageY.current = window.scrollY);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [open]);

  // Rows change height when the list narrows or widens: keep the one being read in view.
  useBrowserLayoutEffect(() => {
    const was = last.current;
    last.current = activeId;
    if (was === activeId) return;
    const id = activeId ?? was;
    const row = id && body.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
    const box = body.current;
    if (matchMedia("(max-width: 47.999rem)").matches) {
      if (!was || !activeId) window.scrollTo(0, activeId ? 0 : pageY.current);
    } else if (row && box?.offsetParent) {
      const r = row.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
    }
  }, [activeId]);

  // Escape closes it, unless it has something nearer to close or something is being typed.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !escape) return;
      if ((e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      if (document.querySelector("[data-radix-popper-content-wrapper], [role=dialog][data-state=open], .nav-panel.is-open")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-0 min-w-0 flex-1 gap-2">
        <Pane open fab top={top} bodyRef={body} label={label} className={cn(open && "max-xl:hidden xl:max-w-[400px] xl:shrink-0 xl:basis-[400px]")}>
          {list}
        </Pane>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              key="open"
              initial={{ opacity: 0, x: 40 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="flex min-w-0 flex-1"
            >
              {children}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
