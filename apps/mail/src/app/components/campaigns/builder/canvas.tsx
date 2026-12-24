"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { t } from "@lingui/core/macro";
import { cn } from "@/lib/utils";
import type { Device } from "./shell";

/*
 * The email in the builder's middle column (PRD 36): the same HTML people get, drawn with the builder's marks
 * (data-block on each row and block), in a frame as wide as the device chosen. Over it, our own layer: the outline of
 * what's under the pointer, the selected block's outline, name and menu, and where a dragged block would land.
 * The width springs from one device to the other; the height follows the email, so the column scrolls, not the frame.
 */

const WIDTH: Record<Device, number> = { computer: 720, phone: 375 };

type Box = { top: number; left: number; width: number; height: number };

/** Where a dragged block would go: at an index of the email, or into an empty column of a row. */
export type Drop = { at: number } | { row: string; slot: string };

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
};

/** Links don't open while editing, and the pointer is the builder's. */
function cursor(d: Document) {
  const style = d.createElement("style");
  style.textContent = "*{cursor:default!important}";
  d.head.appendChild(style);
}

/** Rows and blocks straight in the email (not inside a column), in order. */
const topLevel = (doc: Document) => [...doc.querySelectorAll("[data-block]")].filter((el) => !el.parentElement?.closest("[data-block]"));

export function Canvas({
  html,
  device,
  selected,
  onSelect,
  nameOf,
  menu,
  dragging,
  onDrop,
}: {
  html: string;
  device: Device;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** The name shown on a block's outline. */
  nameOf: (id: string) => string;
  /** The selected block's menu (Move, Duplicate, Delete), drawn above it. */
  menu: ReactNode;
  /** A block being dragged from the Blocks panel, and whether it can go into a column (a row can't). */
  dragging: { intoColumns: boolean } | null;
  onDrop: (drop: Drop) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const reduced = useReducedMotion();
  const [height, setHeight] = useState(640);
  const [hover, setHover] = useState<{ id: string; box: Box } | null>(null);
  const [picked, setPicked] = useState<Box | null>(null);
  const [line, setLine] = useState<{ drop: Drop; box: Box } | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;

  const doc = () => frame.current?.contentDocument ?? null;
  const find = useCallback((id: string) => doc()?.querySelector(`[data-block="${CSS.escape(id)}"]`) ?? null, []);

  // The selected block's outline follows it: after a change, a new email, or the frame's width moving.
  const measure = useCallback(() => {
    const d = doc();
    if (!d?.body) return;
    setHeight(Math.max(320, d.body.scrollHeight));
    const el = selected ? find(selected) : null;
    setPicked(el ? boxOf(el) : null);
  }, [selected, find]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ready = () => {
      const d = el.contentDocument;
      // Once per load; about:blank (before the email is in) doesn't count.
      if (!d?.body || loaded.current || !d.querySelector("table")) return;
      loaded.current = true;
      cursor(d);
      d.addEventListener("click", (e) => {
        e.preventDefault();
        const hit = (e.target as Element).closest?.("[data-block]");
        select.current(hit ? hit.getAttribute("data-block") : null);
      });
      d.addEventListener("mousemove", (e) => {
        const hit = (e.target as Element).closest?.("[data-block]");
        setHover((h) => (hit ? (h?.id === hit.getAttribute("data-block") ? h : { id: hit.getAttribute("data-block")!, box: boxOf(hit) }) : null));
      });
      d.addEventListener("mouseleave", () => setHover(null));
      // Shortcuts work with the email focused too: its keys go to the builder's window.
      d.addEventListener("keydown", (e) => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey }));
        if ((e.metaKey || e.ctrlKey) && ["z", "d"].includes(e.key.toLowerCase())) e.preventDefault();
      });
      watch(d);
      setHover(null);
      measureRef.current();
      // Changed while the frame was loading: catch up.
      applyRef.current(latest.current);
    };
    el.addEventListener("load", ready);
    // Already loaded before this ran (a srcdoc can be): set up now.
    if (el.contentDocument?.readyState === "complete") ready();
    return () => {
      el.removeEventListener("load", ready);
      observer.current?.disconnect();
    };
  }, []);

  // The frame loads once; each new email replaces its head and body in place (no reload, no flash, listeners kept).
  const [first] = useState(html);
  const loaded = useRef(false);
  const observer = useRef<ResizeObserver | undefined>(undefined);
  const watch = (d: Document) => {
    observer.current?.disconnect();
    // A frame later: setting the height inside the observer's own call loops (ResizeObserver warns).
    observer.current = new ResizeObserver(() => requestAnimationFrame(() => measureRef.current()));
    observer.current.observe(d.body);
  };
  const shown = useRef(first);
  const latest = useRef(html);
  latest.current = html;
  const apply = (html: string) => {
    const d = doc();
    if (!loaded.current || !d || html === shown.current) return;
    shown.current = html;
    const next = new DOMParser().parseFromString(html, "text/html");
    d.head.replaceWith(d.importNode(next.head, true));
    d.body.replaceWith(d.importNode(next.body, true));
    cursor(d);
    watch(d);
    setHover(null);
    measureRef.current();
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => apply(html), [html]);
  const measureRef = useRef(measure);
  measureRef.current = measure;
  useEffect(measure, [measure]);

  // Picked in the layers: brought into view.
  useEffect(() => {
    if (selected) find(selected)?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [selected, find, reduced]);

  // Dragging over the email: an empty column under the pointer takes the block; otherwise the gap nearest to it.
  const dragOver = (e: React.DragEvent) => {
    const d = doc();
    if (!d || !dragging) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const r = frame.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const column = d.elementFromPoint(x, y)?.closest("[data-column]");
    if (column && column.getAttribute("data-column") === "email") return setLine({ drop: { at: 0 }, box: boxOf(column) });
    if (column && dragging.intoColumns) {
      const row = column.closest("[data-block]")!.getAttribute("data-block")!;
      return setLine({ drop: { row, slot: column.getAttribute("data-column")! }, box: boxOf(column) });
    }
    const items = topLevel(d).map(boxOf);
    let at = items.findIndex((b) => y < b.top + b.height / 2);
    if (at < 0) at = items.length;
    const edge = at < items.length ? items[at].top : items.length ? items[items.length - 1].top + items[items.length - 1].height : 0;
    const left = items[0]?.left ?? 0;
    setLine({ drop: { at }, box: { top: edge - 1, left, width: items[0]?.width ?? r.width, height: 2 } });
  };
  useEffect(() => {
    if (!dragging) setLine(null);
  }, [dragging]);

  const spring = { type: "spring", duration: 0.3, bounce: 0.1 } as const;
  const showHover = hover && hover.id !== selected && !dragging;

  return (
    <div className="flex min-h-full justify-center px-4 py-8 md:px-10">
      <motion.div
        initial={false}
        animate={{ width: WIDTH[device] }}
        transition={{ type: "spring", duration: 0.36, bounce: 0.08 }}
        onAnimationComplete={measure}
        className="relative max-w-full shrink-0"
      >
        <iframe
          ref={frame}
          title={t({ id: "builder.email", message: "The email" })}
          srcDoc={first}
          style={{ height }}
          className="block w-full rounded-2xl border-0 bg-white shadow-[0_1px_3px_#080b101a,0_12px_32px_-12px_#080b1033]"
        />

        {/* Our layer over the email. It only takes the pointer while a block is dragged. */}
        <div
          className={cn("absolute inset-0", dragging ? "pointer-events-auto" : "pointer-events-none")}
          onDragOver={dragOver}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setLine(null)}
          onDrop={(e) => {
            e.preventDefault();
            if (line) onDrop(line.drop);
            setLine(null);
          }}
        >
          {showHover && (
            <div className="absolute rounded-[3px] outline-[1.5px] outline-violet/70 outline-dashed" style={hover.box}>
              <span className="absolute -top-5 left-0 rounded-[4px] bg-violet/80 px-1.5 text-[11px] leading-[18px] font-medium text-white">{nameOf(hover.id)}</span>
            </div>
          )}

          <AnimatePresence>
            {picked && selected && !dragging && (
              <motion.div
                key="picked"
                initial={{ opacity: 0, ...picked }}
                animate={{ opacity: 1, ...picked }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                transition={{ ...spring, opacity: { duration: 0.15 } }}
                className="absolute rounded-[3px] outline-2 outline-violet"
              >
                <span className="absolute -top-6 left-0 rounded-[5px] bg-violet px-2 text-xs leading-6 font-medium whitespace-nowrap text-white">{nameOf(selected)}</span>
                {/* Above the block, at its right; under it when there's no room above. */}
                <div className={cn("pointer-events-auto absolute right-0", picked.top < 48 ? "top-[calc(100%+8px)]" : "-top-11")}>{menu}</div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {line && (
              <motion.div
                key="line"
                initial={{ opacity: 0, ...line.box }}
                animate={{ opacity: 1, ...line.box }}
                exit={{ opacity: 0, transition: { duration: 0.1 } }}
                transition={{ type: "spring", duration: 0.28, bounce: 0 }}
                className={cn("absolute", line.box.height > 4 ? "rounded-lg bg-violet/10 outline-2 outline-violet outline-dashed" : "rounded-full bg-violet shadow-[0_0_0_3px_#8155f640]")}
              />
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </div>
  );
}

/** The selected block's menu on the canvas: small icon buttons on a raised strip. */
export function CanvasMenu({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 4, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="flex items-center gap-0.5 rounded-full bg-popover p-1 text-popover-foreground shadow-[0_2px_10px_#080b1033,0_0_0_1px_light-dark(#080b1014,#ffffff14)]"
    >
      {children}
    </motion.div>
  );
}
