"use client";

import { Hint } from "@/app/components/ui/tooltip";
import { ChevronDown, Maximize2, Minimize2, PenLine, X } from "lucide-react";
import { AnimatePresence, MotionConfig, animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { navigate } from "rwsdk/client";
import { toast } from "sonner";
import { openComposer } from "@/app/actions/composer";
import type { ComposerApi, SaveState } from "@/app/components/compose-form";
import { SaveStatus } from "@/app/components/compose-form";
import { Composer } from "@/app/components/composer";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/app/components/ui/alert-dialog";
import { Button } from "@/app/components/ui/button";
import type { ComposerData, ComposerOpen } from "@/lib/composer";
import { cn } from "@/lib/utils";
import { plural, t } from "@lingui/core/macro";

/*
 * Messages being written in panels at the bottom right, over whatever page is open, as in Gmail.
 * The panels live in the app's frame, so they stay while you move between folders and
 * conversations; the list is also kept for the tab, so a reload opens them again from their drafts.
 * On a phone a panel is a sheet over the whole screen, one at a time.
 */

export type DockPanel = {
  key: string;
  mailboxId: string;
  open: ComposerOpen;
  draftId: string | null;
  minimized: boolean;
};

type State = { userId: string | null; panels: DockPanel[]; replacing: { mailboxId: string; open: ComposerOpen } | null };

/** At most this many panels open side by side (fewer when the screen is too narrow); the oldest minimises. */
const MAX_OPEN = 2;
/** Minimised ones count too: past this, the oldest closes (it's in Drafts). */
const MAX_PANELS = 4;
const STORE_KEY = "gentlemail:dock";

const phone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;

/** Widths as drawn (md:w-[540px], collapsed too; gap-3, md:right-6), and the sidebar the panels stay clear of. */
const OPEN_W = 540;
const MIN_W = OPEN_W;
const GAP = 12;
const SIDEBAR = 256;
const EDGE = 24;
const width = (panels: DockPanel[]) => panels.reduce((w, p) => w + (p.minimized ? MIN_W : OPEN_W), 0) + GAP * Math.max(0, panels.length - 1);
const room = () => (typeof window === "undefined" ? Infinity : window.innerWidth - SIDEBAR - 2 * EDGE);

let state: State = { userId: null, panels: [], replacing: null };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  try {
    if (state.userId) sessionStorage.setItem(STORE_KEY, JSON.stringify({ userId: state.userId, panels: state.panels }));
  } catch {
    // Private browsing: the panels just won't come back after a reload.
  }
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * Makes the panels fit beside the sidebar, keeping `keep` open: the oldest open ones minimise
 * (never more than MAX_OPEN open), then the oldest minimised ones close (they're in Drafts).
 */
function fitKeeping(panels: DockPanel[], keep?: string) {
  let out = [...panels];
  if (phone()) return out.slice(-1);
  const others = () => out.filter((p) => p.key !== keep);
  while (out.filter((p) => !p.minimized).length > MAX_OPEN || width(out) > room()) {
    const open = others().find((p) => !p.minimized);
    if (open) {
      out = out.map((p) => (p === open ? { ...p, minimized: true } : p));
      continue;
    }
    const min = others()[0];
    if (!min) break;
    out = out.filter((p) => p !== min);
  }
  return out;
}
const fit = (panels: DockPanel[]) => fitKeeping(panels, panels.findLast((p) => !p.minimized)?.key);

/** Where New message was last tapped, so the phone sheet can grow out of it. */
let origin: { rect: DOMRect; at: number } | null = null;
// Read, not taken: React may run a state initializer twice. It's only fresh for a moment anyway.
const recentOrigin = () => (origin && Date.now() - origin.at < 500 ? origin.rect : null);

export const dock = {
  /** Opens a message in a panel: a draft already open comes forward instead of opening twice. */
  open(mailboxId: string, open: ComposerOpen = {}) {
    const same = open.draftId ? state.panels.find((p) => p.draftId === open.draftId) : null;
    if (same) return dock.restore(same.key);
    if (phone() && state.panels.length) return set({ replacing: { mailboxId, open } });
    const panel: DockPanel = { key: crypto.randomUUID(), mailboxId, open, draftId: open.draftId ?? null, minimized: false };
    // Newest last; the oldest beyond the limit closes (it's kept in Drafts). Room for the new
    // one comes from the others, oldest first.
    const before = state.panels.length + 1;
    const panels = fitKeeping([...state.panels, panel].slice(-MAX_PANELS), panel.key);
    set({ panels });
    // Closed to make room: say so, they're safe in Drafts.
    const closed = before - panels.length;
    if (closed > 0)
      toast(t({ id: "dock.made_room", message: plural(closed, { one: "An older message closed to make room. It's kept in Drafts.", other: "# older messages closed to make room. They're kept in Drafts." }) }));
  },
  restore(key: string) {
    set({ panels: fitKeeping(state.panels.map((p) => (p.key === key ? { ...p, minimized: false } : p)), key) });
  },
  minimize(key: string, minimized = true) {
    if (!minimized) return dock.restore(key);
    set({ panels: state.panels.map((p) => (p.key === key ? { ...p, minimized } : p)) });
  },
  remove(key: string) {
    set({ panels: state.panels.filter((p) => p.key !== key) });
  },
  draftId(key: string, draftId: string | null) {
    set({ panels: state.panels.map((p) => (p.key === key ? { ...p, draftId, open: { draftId } } : p)) });
  },
};

/** For the dock's stories: start from these panels. */
export function setDockForStory(userId: string, panels: DockPanel[]) {
  state = { userId, panels, replacing: null };
  for (const l of listeners) l();
}

/** The panels, drawn in the app's frame. `userId` keys the drafts kept in the browser. */
export function ComposeDock({ userId }: { userId: string }) {
  const s = useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
  // The panels of this tab, after a reload: only the same person's.
  useEffect(() => {
    if (state.userId === userId) return;
    let panels: DockPanel[] = [];
    try {
      const kept = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "null") as { userId: string; panels: DockPanel[] } | null;
      if (kept?.userId === userId) panels = kept.panels;
    } catch {
      // Nothing kept.
    }
    set({ userId, panels: fit(panels), replacing: null });
  }, [userId]);
  // A narrower window: the oldest panels step aside.
  useEffect(() => {
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = fit(state.panels);
        if (next.length !== state.panels.length || next.some((p, i) => p.minimized !== state.panels[i].minimized)) set({ panels: next });
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return (
    <>
      <div
        aria-label={t({ id: "dock.label", message: "Messages being written" })}
        role="region"
        data-dock
        className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-row-reverse items-end gap-3 md:right-6 md:left-auto"
      >
        {/* Panels leave with their own motion before they're gone; reduced motion keeps only the fades. */}
        <MotionConfig reducedMotion="user">
          <AnimatePresence>
            {s.panels.map((p) => (
              <Panel key={p.key} panel={p} userId={userId} />
            ))}
          </AnimatePresence>
        </MotionConfig>
      </div>
      <AlertDialog open={!!s.replacing} onOpenChange={(o) => !o && set({ replacing: null })}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t({ id: "dock.replace_title", message: "Start another message?" })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t({ id: "dock.replace_body", message: "The one you're writing closes. It's kept in Drafts, so you can go on with it later." })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t({ id: "common.cancel", message: "Cancel" })}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const next = state.replacing;
                if (!next) return;
                set({ panels: [], replacing: null });
                dock.open(next.mailboxId, next.open);
              }}
            >
              {t({ id: "dock.replace", message: "Start a new one" })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The window's size, kept up to date: the panel's open height follows it (a phone's keyboard, a rotated screen). */
const onResize = (fn: () => void) => {
  addEventListener("resize", fn);
  return () => removeEventListener("resize", fn);
};
const useViewport = () => ({
  height: useSyncExternalStore(onResize, () => innerHeight, () => 800),
  phone: useSyncExternalStore(onResize, phone, () => false),
});

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function Panel({ panel, userId }: { panel: DockPanel; userId: string }) {
  const [data, setData] = useState<ComposerData | null>(null);
  const [subject, setSubject] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  /** Sending: stepped aside while it goes, still there to come back if it fails. */
  const [sending, setSending] = useState(false);
  /** On a phone, opened from New message: the sheet grows out of the button (clipped from its shape). */
  const [from] = useState(() => (phone() && !reducedMotion() ? recentOrigin() : null));
  const api = useRef<ComposerApi | null>(null);
  const titleId = `dock-${panel.key}`;

  useEffect(() => {
    let live = true;
    openComposer({ mailboxId: panel.mailboxId, ...panel.open })
      .then((r) => {
        if (!live) return;
        if (r.ok) {
          setData(r.data);
          setSubject(r.data.subject);
          if (r.data.draft.id && r.data.draft.id !== panel.draftId) dock.draftId(panel.key, r.data.draft.id);
        } else {
          dock.remove(panel.key);
          toast.error(t({ id: "drafts.gone", message: "This draft was sent or discarded in another window." }));
        }
      })
      .catch(() => {
        if (!live) return;
        dock.remove(panel.key);
        toast.error(t({ id: "common.failed_connection", message: "That didn't work. Check your connection and try again." }));
      });
    return () => {
      live = false;
    };
    // Loaded once: later changes come from the composer itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Gone: AnimatePresence plays its exit first. */
  const leave = () => dock.remove(panel.key);

  const close = async () => {
    const id = await api.current?.flush();
    leave();
    // Nothing is lost: it's saved, and one click brings it back.
    if (id)
      toast(t({ id: "dock.kept", message: "Kept in Drafts" }), {
        action: { label: t({ id: "dock.restore", message: "Open" }), onClick: () => dock.open(panel.mailboxId, { draftId: id }) },
      });
  };

  const expand = async () => {
    const id = (await api.current?.flush()) ?? panel.draftId;
    const o = panel.open;
    const q = id ? `draft=${id}` : o.reply ? `reply=${o.reply}${o.all ? "&all=1" : ""}` : o.forward ? `forward=${o.forward}` : o.to ? `to=${encodeURIComponent(o.to)}` : "";
    dock.remove(panel.key);
    await navigate(`/mb/${panel.mailboxId}/compose${q ? `?${q}` : ""}`);
  };

  const title =
    subject.trim() ||
    (data?.mode === "reply"
      ? t({ id: "composer.title_reply", message: "Reply" })
      : data?.mode === "forward"
        ? t({ id: "composer.title_forward", message: "Forward" })
        : t({ id: "composer.title_new", message: "New message" }));
  const min = panel.minimized;

  // The header's height, measured as it's drawn (font, zoom): collapsed, the panel is exactly that tall.
  const header = useRef<HTMLElement>(null);
  const [headerHeight, setHeaderHeight] = useState(44);
  useEffect(() => {
    const el = header.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setHeaderHeight(Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ease = [0.2, 0, 0, 1] as const;
  // Open: as tall as fits (the whole screen on a phone). Collapsed: only the header. Motion runs the
  // change both ways, so the panel slides up out of its bar and back down into it.
  const view = useViewport();
  const still = useReducedMotion();
  const height = min ? headerHeight : view.phone ? view.height : Math.min(644, view.height - 64);
  const slide = { height: still ? { duration: 0 } : { duration: 0.3, ease } };
  // Growing out of the button: the clip goes from the button's shape to the whole screen. Once
  // grown there's no clip at all, which would cut the shadow.
  const grow = useMotionValue(from ? 0 : 1);
  const clipPath = useTransform(grow, (g) => {
    if (!from || g >= 1) return "none";
    const k = 1 - g;
    return `inset(${from.top * k}px ${(innerWidth - from.right) * k}px ${(innerHeight - from.bottom) * k}px ${from.left * k}px round ${(from.height / 2) * k}px)`;
  });
  useEffect(() => {
    if (!from) return;
    const run = animate(grow, 1, { duration: 0.34, ease });
    return () => run.stop();
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <motion.section
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-minimized={min || undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented && !(e.target as Element).closest('[role="alertdialog"]')) {
          e.preventDefault();
          dock.minimize(panel.key);
        }
      }}
      style={{ clipPath }}
      initial={from ? false : { opacity: 0, y: 24, height }}
      animate={
        sending
          ? { opacity: 0, y: 32, height, transition: { duration: 0.2, ease, ...slide }, transitionEnd: { visibility: "hidden" } }
          : { opacity: 1, y: 0, height, visibility: "visible", transition: { duration: 0.2, ease, ...slide } }
      }
      exit={{ opacity: 0, y: 32, transition: { duration: 0.18, ease: "easeIn" } }}
      className={cn(
        "pointer-events-auto flex flex-col overflow-hidden border bg-card shadow-2xl shadow-black/40",
        "md:w-[540px] md:rounded-t-xl md:border-b-0",
        // A phone: the sheet covers the screen; collapsed, its header is a bar along the bottom.
        "max-md:w-full",
        min ? "max-md:rounded-t-xl" : "max-md:border-0",
        sending && "pointer-events-none",
      )}
    >
      <header
        ref={header}
        className={cn(
          "flex h-11 shrink-0 cursor-pointer items-center gap-1 pr-1.5 pl-4 transition-colors select-none",
          min ? "bg-sidebar hover:bg-sidebar-accent" : "border-b bg-muted/60 hover:bg-muted",
        )}
        onClick={(e) => {
          if ((e.target as Element).closest("button")) return;
          dock.minimize(panel.key, !min);
        }}
      >
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold">
          {title}
        </h2>
        {min && saveState !== "idle" && (
          <span className="mr-1 shrink-0">
            <SaveStatus state={saveState} />
          </span>
        )}
        <HeaderButton
          label={min ? t({ id: "dock.restore", message: "Open" }) : t({ id: "dock.collapse", message: "Collapse" })}
          onClick={() => dock.minimize(panel.key, !min)}
        >
          {/* One chevron that turns: down collapses, up opens. */}
          <motion.span className="grid place-items-center" initial={false} animate={{ rotate: min ? 180 : 0 }} transition={{ duration: 0.3, ease }}>
            <ChevronDown />
          </motion.span>
        </HeaderButton>
        <HeaderButton label={t({ id: "dock.expand", message: "Full screen" })} onClick={expand} className="max-md:hidden">
          <Maximize2 />
        </HeaderButton>
        <HeaderButton label={t({ id: "dock.close", message: "Close (kept in Drafts)" })} onClick={close}>
          <X />
        </HeaderButton>
      </header>

      {/* Collapsing hides the body without removing it: what's written stays as it is. */}
      <div className="flex min-h-0 flex-1 flex-col" inert={min || undefined}>
            {data ? (
              <Composer
                data={data}
                userId={userId}
                variant="panel"
                slot={panel.key}
                api={api}
                onSubject={setSubject}
                events={{
                  onState: setSaveState,
                  onDraftId: (id) => dock.draftId(panel.key, id),
                  onSending: () => {
                    setSending(true);
                    toast.loading(t({ id: "composer.sending", message: "Sending…" }), { id: panel.key });
                  },
                  onSent: (r) => {
                    dock.remove(panel.key);
                    toast.success(r.message ?? t({ id: "done.sent", message: "Message sent." }), {
                      id: panel.key,
                      action: r.redirect ? { label: t({ id: "dock.view", message: "View message" }), onClick: () => navigate(r.redirect!) } : undefined,
                    });
                  },
                  onSendFailed: () => {
                    setSending(false);
                    toast.dismiss(panel.key);
                    dock.restore(panel.key);
                  },
                  onDiscarded: leave,
                }}
              />
            ) : (
              <ComposerLoading />
            )}
      </div>
    </motion.section>
  );
}

function HeaderButton({ label, onClick, className, children }: { label: string; onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <Hint label={label}>
      <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-violet active:scale-95 [&_svg]:size-4",
        className,
      )}
    >
      {children}
      </button>
    </Hint>
  );
}

/** While the panel's message loads: the shape of the fields, gently pulsing. */
function ComposerLoading() {
  return (
    <div className="grid gap-3 p-4" aria-busy="true" aria-label={t({ id: "dock.loading", message: "Opening…" })}>
      {[40, 70, 55].map((w) => (
        <div key={w} className="h-4 rounded bg-muted motion-safe:animate-pulse" style={{ width: `${w}%` }} />
      ))}
      <div className="mt-2 h-40 rounded bg-muted/60 motion-safe:animate-pulse" />
    </div>
  );
}

/**
 * "New message" in the sidebar: opens a panel. A link underneath, so a new tab (Ctrl/⌘-click)
 * or a page without scripts opens the full page.
 */
export function NewMessageLink({ mailboxId, className, style, children, ...rest }: React.ComponentProps<"a"> & { mailboxId: string }) {
  return (
    <a
      href={`/mb/${mailboxId}/compose`}
      // rwsdk's navigation, which catches link clicks first, leaves this one to the handler below.
      data-reload
      className={className}
      style={style}
      onClick={(e) => openNew(e, mailboxId)}
      {...rest}
    >
      {children}
    </a>
  );
}

/** A plain click on a New message link opens a panel; the others (new tab, window) go to the page. */
function openNew(e: React.MouseEvent<HTMLAnchorElement>, mailboxId: string) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  origin = { rect: e.currentTarget.getBoundingClientRect(), at: Date.now() };
  dock.open(mailboxId);
}

const NO_PANELS: DockPanel[] = [];

/**
 * Phones: New message floats at the bottom right, in reach of a thumb. A pill with its words; while
 * the list scrolls down, only the pencil, and the words come back on scrolling up or stopping. It
 * sits above a collapsed message's bar, and steps aside while a message is open over the screen.
 */
export function ComposeFab({ mailboxId }: { mailboxId: string }) {
  const panels = useSyncExternalStore(subscribe, () => state.panels, () => NO_PANELS);
  const [compact, setCompact] = useState(false);
  const [lift, setLift] = useState(0);
  const writing = panels.some((p) => !p.minimized);

  useEffect(() => {
    // Where each scrolling box was last: the page, or the list's own box.
    const last = new WeakMap<Element, number>();
    let rest: ReturnType<typeof setTimeout> | undefined;
    const onScroll = (e: Event) => {
      const el = e.target instanceof Element ? e.target : document.scrollingElement;
      if (!el) return;
      const top = el.scrollTop;
      const before = last.get(el) ?? 0;
      if (Math.abs(top - before) > 4) {
        setCompact(top > before && top > 24);
        last.set(el, top);
      }
      clearTimeout(rest);
      rest = setTimeout(() => setCompact(false), 1200);
    };
    // Captured: the list may scroll in its own box rather than the page.
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      clearTimeout(rest);
    };
  }, []);

  // Above the collapsed message's bar, however tall it is.
  useEffect(() => {
    const region = document.querySelector<HTMLElement>("[data-dock]");
    if (!region) return;
    const ro = new ResizeObserver(() => setLift(region.offsetHeight));
    ro.observe(region);
    return () => ro.disconnect();
  }, [panels.length]);

  const label = t({ id: "shell.new_message", message: "New message" });
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {/* Steps aside while a message covers the screen; it grows back out when that one collapses or closes. */}
        {!writing && (
          <motion.a
            href={`/mb/${mailboxId}/compose`}
            data-reload
            onClick={(e) => openNew(e, mailboxId)}
            aria-label={label}
            // Its width follows the words coming and going; the corners stay round while it does.
            layout
            style={{ bottom: `calc(${panels.length ? lift : 0}px + 1rem + env(safe-area-inset-bottom))`, borderRadius: 24 }}
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.12 } }}
            transition={{ type: "spring", bounce: 0.15, duration: 0.35 }}
            className={cn(
              "fixed right-4 z-30 inline-flex h-12 items-center bg-lime px-3.5 font-semibold text-lime-ink shadow-lg shadow-black/40 md:hidden",
              "transition-colors hover:bg-[#f0ff5b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet active:scale-95",
            )}
          >
            <motion.span layout="position" className="grid shrink-0 place-items-center">
              <PenLine className="size-5" />
            </motion.span>
            <AnimatePresence initial={false} mode="popLayout">
              {!compact && (
                <motion.span
                  key="label"
                  layout="position"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { delay: 0.08, duration: 0.15 } }}
                  exit={{ opacity: 0, transition: { duration: 0.08 } }}
                  className="mr-1 ml-2 whitespace-nowrap"
                >
                  {label}
                </motion.span>
              )}
            </AnimatePresence>
          </motion.a>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}

/** On the full page: back to a panel, with the inbox behind it. */
export function ToPanelButton({ mailboxId }: { mailboxId: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        // What isn't saved yet comes back in the panel from the copy kept in the browser.
        const q = new URL(location.href).searchParams;
        const draftId = q.get("draft");
        dock.open(mailboxId, draftId ? { draftId } : { reply: q.get("reply"), all: q.get("all") === "1", forward: q.get("forward"), to: q.get("to") });
        await navigate(`/mb/${mailboxId}/inbox`);
      }}
    >
      <Minimize2 /> {t({ id: "dock.to_panel", message: "Open in a panel" })}
    </Button>
  );
}
