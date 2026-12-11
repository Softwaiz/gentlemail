"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";
import { useMail } from "./mail-context";
import { Pane, threadTitle } from "./pane";

// On the server there's no layout to measure, and React warns about useLayoutEffect.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The list and the open email. With nothing open, the list has the whole width. From xl up, opening an
 * email narrows the list to a column and puts the email beside it; below, the email takes its place.
 * The list is the same one all along (hidden, never removed), so it's as it was when it comes back.
 */
export function MailPanes({ top, list, children }: { top: React.ReactNode; list: React.ReactNode; children: React.ReactNode }) {
  const { activeId, items, loading, close, selected } = useMail();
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
    const row = id && body.current?.querySelector<HTMLElement>(`[data-thread="${CSS.escape(id)}"]`);
    const box = body.current;
    if (matchMedia("(max-width: 47.999rem)").matches) {
      if (!was || !activeId) window.scrollTo(0, activeId ? 0 : pageY.current);
    } else if (row && box?.offsetParent) {
      const r = row.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
    }
  }, [activeId]);

  // Escape closes the email, unless it has something nearer to close or something is being typed.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || selected.size) return;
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
        <Pane open fab top={top} bodyRef={body} label={t({ id: "mail.list", message: "Conversations" })} className={cn(open && "max-xl:hidden xl:max-w-[400px] xl:shrink-0 xl:basis-[400px]")}>
          {list}
        </Pane>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              key="email"
              initial={{ opacity: 0, x: 40 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="flex min-w-0 flex-1"
            >
              {loading ? <Opening subject={items.find((i) => i.threadId === activeId)?.subject} /> : children}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

/** An email on its way: its subject, which the list already knows, and the shape of the rest. */
function Opening({ subject }: { subject?: string }) {
  return (
    <Pane open top={<div className="h-14" />} label={t({ id: "mail.email", message: "Email" })}>
      <div className="px-1 md:px-0.5" aria-busy="true">
        <h1 className={threadTitle}>{subject || t({ id: "common.no_subject", message: "(no subject)" })}</h1>
        <div className="mt-5 rounded-2xl bg-card p-4">
          <div aria-hidden="true" className="flex gap-3 motion-safe:animate-pulse">
            <div className="size-9 rounded-full bg-muted" />
            <div className="grid flex-1 content-start gap-3 pb-6">
              <div className="h-3.5 w-40 rounded bg-muted" />
              <div className="mt-4 h-3.5 w-full max-w-xl rounded bg-muted" />
              <div className="h-3.5 w-4/5 max-w-lg rounded bg-muted" />
              <div className="h-3.5 w-3/5 max-w-md rounded bg-muted" />
            </div>
          </div>
        </div>
      </div>
    </Pane>
  );
}
