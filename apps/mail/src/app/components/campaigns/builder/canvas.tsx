"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "@lingui/core/macro";
import type { Editor } from "@tiptap/core";
import { Eye, GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Condition } from "@/lib/campaigns/document";
import { type TextStyle, onlyHeading } from "@/lib/campaigns/document/text";
import { useBuilder, useBuilderActions, useBuilderProps, useBuilderStore } from "./context";
import { useBlockActions } from "./hooks/block-actions";
import { useCanvasDoc, useCanvasHtml } from "./hooks/email";
import { EDITING, createInlineEditor, editorCss } from "./inline-text";
import { conditionText } from "./logic";
import { type Drop, findItem, itemsIn } from "./model";
import { newItem } from "./new-block";
import { blockName, describeItem } from "./panels";
import { ActionButtons } from "./settings/blocks";
import type { TableChange } from "./table";
import { type CellAt, type TableGeometry, TableTools } from "./table-tools";
import { TextMenu } from "./text-menu";
import { type Device, selectedItem } from "./store";

/*
 * The email in the builder's middle column (PRD 36): the same HTML people get, drawn with the builder's marks
 * (data-block on each row and block), in a frame as wide as the device chosen. Over it, our own layer: the outline of
 * what's under the pointer, the selected block's outline, name and menu, and where a dragged block would land.
 * The width springs from one device to the other; the height follows the email, so the column scrolls, not the frame.
 *
 * A block in the email moves by dragging it (with a mouse), or by its name chip once selected (any pointer, touch
 * included): it fades where it was, its name follows the pointer, and a line shows where it would land, between blocks
 * of the email or of a column. Dropping it where it already is shows no line. Escape puts it back.
 *
 * A text or a heading is typed into where it is: a click on it once selected, or Enter, mounts the editor in its place
 * (inline-text.ts) and the text menu replaces the block's. Escape, or selecting something else, ends the typing. While
 * typing, a change that only touches those words leaves the frame as it is (no flicker, the caret stays); any other
 * change redraws the email around the editor, which moves into the new one.
 *
 * A table's cell is typed into the same way, once the table is selected: a click on the cell (or Enter, for the first),
 * then Tab and Shift+Tab, Enter for the one below. Its tools (table-tools.tsx) add, remove and move rows and columns;
 * after each, the caret goes into the cell it gives, and the cells that arrived are tinted for a moment.
 */

const WIDTH: Record<Device, number> = { computer: 720, phone: 375 };

type Box = { top: number; left: number; width: number; height: number };

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
};

const sameBox = (a: Box | null, b: Box | null) => a === b || (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

/** Typing in a table's cell: its outline, its placeholder, and the tint of cells that just arrived. */
const CELL_CSS = [
  "[data-cell-edit]{outline:2px solid #8155f6;outline-offset:5px;border-radius:2px;min-height:1.5em;caret-color:#8155f6;white-space:pre-wrap}",
  "[data-cell-edit],[data-cell-edit] *{cursor:text!important}",
  "[data-cell-edit]:empty::before{content:attr(data-placeholder);opacity:.4}",
  "[data-cell]{cursor:text!important}",
  "@keyframes gm-arrived{from{background-color:#ecfc7e}to{background-color:transparent}}",
  "[data-arrived]{animation:gm-arrived .6s ease-out}",
].join("\n");

/** Links don't open while editing, the pointer is the builder's, and a text typed into keeps the email's look. */
function prepare(d: Document, css: string) {
  const style = d.createElement("style");
  style.textContent = "*{cursor:default!important}\n" + css + "\n" + CELL_CSS;
  d.head.appendChild(style);
}

/** Where a block's words are, and where the editor goes: a text block's cell, or one cell of a table. */
const cellOf = (d: Document, id: string, at?: CellAt) =>
  at ? d.querySelector(`[data-block="${CSS.escape(id)}"] [data-cell="${at.row}:${at.col}"]`) : d.querySelector(`[data-block="${CSS.escape(id)}"] td`);

/** A cell's place, from its mark ("row:column"). */
const cellAt = (el: Element): CellAt | null => {
  const [row, col] = (el.getAttribute("data-cell") ?? "").split(":").map(Number);
  return Number.isInteger(row) && Number.isInteger(col) ? { row, col } : null;
};

/** The email as drawn, less the words being typed into: equal means only those words changed. */
function withoutWords(d: Document, id: string, at?: CellAt): string {
  const cell = cellOf(d, id, at);
  const kept = cell ? [...cell.childNodes] : [];
  cell?.replaceChildren();
  const out = d.head.innerHTML + d.body.innerHTML;
  cell?.replaceChildren(...kept);
  return out;
}

/** Where a table's parts are drawn: the cell at `at`, each row, and each column from its first cell to its last. */
function geometryOf(table: Element, at: CellAt): TableGeometry | null {
  const cell = table.querySelector(`[data-cell="${at.row}:${at.col}"]`);
  if (!cell) return null;
  const rows: Box[] = [];
  for (let r = 0; ; r++) {
    const first = table.querySelector(`[data-cell="${r}:0"]`);
    if (!first) break;
    rows.push(boxOf(first.closest("tr") ?? first));
  }
  const cols: Box[] = [];
  for (let c = 0; ; c++) {
    const top = table.querySelector(`[data-cell="0:${c}"]`);
    const bottom = table.querySelector(`[data-cell="${rows.length - 1}:${c}"]`);
    if (!top || !bottom) break;
    const a = boxOf(top);
    const b = boxOf(bottom);
    cols.push({ top: a.top, left: a.left, width: a.width, height: b.top + b.height - a.top });
  }
  return { cell: boxOf(cell), rows, cols };
}

/** Rows and blocks straight in the email (not inside a column or a branch), in order. */
const topLevel = (doc: Document) => [...doc.querySelectorAll("[data-block]")].filter((el) => !el.parentElement?.closest("[data-block]"));

/** What holds blocks: a row's column, or a logic block's open branch. */
const HOLDER = "[data-slot],[data-branch]";
/** The rows and blocks straight in a column or branch, in order (not those inside them). */
const childrenOf = (holder: Element) => [...holder.querySelectorAll("[data-block]")].filter((el) => el.parentElement?.closest(`[data-block],${HOLDER}`) === holder);

/** How far the pointer goes before a press on a block becomes a drag (a shorter one is a click). */
const SLOP = 5;

/**
 * The gap nearest to `y` among `els`, drawn as a line as wide as them. Null where the block being moved already is:
 * just before or just after itself.
 */
function gap(els: Element[], y: number, moving: string | undefined, make: (at: number) => Drop, area: Box): { drop: Drop; box: Box } | null {
  const boxes = els.map(boxOf);
  let at = boxes.findIndex((b) => y < b.top + b.height / 2);
  if (at < 0) at = boxes.length;
  const from = moving ? els.findIndex((el) => el.getAttribute("data-block") === moving) : -1;
  if (from >= 0 && (at === from || at === from + 1)) return null;
  const last = boxes[boxes.length - 1];
  const edge = at < boxes.length ? boxes[at].top : last ? last.top + last.height : area.top;
  const ref = boxes[0] ?? area;
  return { drop: make(at), box: { top: edge - 1, left: ref.left, width: ref.width, height: 2 } };
}

/** The nearest ancestor that scrolls up and down: the builder's middle column. */
function scrollerOf(el: Element | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}

export function Canvas() {
  const store = useBuilderStore();
  const { fields, defaultLanguage } = useBuilderProps();
  // In another language, a table's cells are typed into but its shape stays the main language's.
  const local = useBuilder((s) => s.language !== defaultLanguage);
  const { select: onSelect, drop, moveTo: onMove, typeText: onText, typeCell: onCell, selectBranch: onTab, addBranch: onAddBranch, addElse: onAddElse } = useBuilderActions();
  const html = useCanvasHtml();
  // The design as drawn: what the frame holds, so names and marks match it, and a key typed elsewhere doesn't draw this.
  const view = useCanvasDoc();
  const device = useBuilder((s) => s.device);
  const selected = useBuilder((s) => selectedItem(s)?.props.id ?? null);
  const actions = useBlockActions(selected);
  // A block being dragged from the Blocks panel. A row goes only where rows can.
  const dragging = useBuilder((s) => s.dragging);
  /** The name shown on a block's outline. */
  const nameOf = (id: string) => {
    const it = findItem(view.content, id);
    return it ? blockName(describeItem(it).kind) : "";
  };
  /** Whether an item is a row (it never goes into a column, nor a branch inside one). */
  const isRow = (id: string) => findItem(store.get().view.content, id)?.type === "Row";
  /** A text's words as written (variables unfilled), and whether it's a heading; null for a block that isn't typed into. */
  const editable = (id: string) => {
    const it = findItem(store.get().view.content, id);
    return it?.type === "Text" ? { html: it.props.text, heading: onlyHeading(it.props.text) } : null;
  };
  // The whole email's text colours, for the words while they're typed.
  const root = view.root.props;
  const textStyle: TextStyle = { color: root.text, link: root.link, font: "inherit" };
  // Blocks with a "Show if" of their own: a small mark on them saying so.
  const conditional = useMemo(
    () =>
      itemsIn(view.content).flatMap((it) => {
        const when = (it.props as { when?: Condition }).when;
        return when ? [{ id: it.props.id, label: conditionText(when) }] : [];
      }),
    [view],
  );

  const frame = useRef<HTMLIFrameElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [height, setHeight] = useState(640);
  const [hover, setHover] = useState<{ id: string; box: Box } | null>(null);
  const [picked, setPicked] = useState<Box | null>(null);
  const [line, setLine] = useState<{ drop: Drop; box: Box } | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  // A block of the email being moved, and where the pointer is (in the builder's window).
  const [moving, setMoving] = useState<{ id: string; x: number; y: number } | null>(null);
  /** A table's cells, as on screen (in the language written); null for a block that isn't a table. */
  const tableOf = (id: string) => {
    const it = findItem(store.get().view.content, id);
    return it?.type === "Table" ? it.props : null;
  };
  const live = useRef({ selected, moving, onMove, isRow, line, editable, onText, onCell, textStyle, onTab, onAddBranch, onAddElse, local });
  live.current = { selected, moving, onMove, isRow, line, editable, onText, onCell, textStyle, onTab, onAddBranch, onAddElse, local };
  const css = () => editorCss(live.current.textStyle);

  const doc = () => frame.current?.contentDocument ?? null;
  const find = useCallback((id: string) => doc()?.querySelector(`[data-block="${CSS.escape(id)}"]`) ?? null, []);

  // A block selected from elsewhere (Layers, a mistake) is brought into view; one already in view doesn't move.
  const reducedScroll = useReducedMotion();
  useEffect(() => {
    if (!selected) return;
    const el = find(selected);
    el?.scrollIntoView({ block: "nearest", behavior: reducedScroll ? "auto" : "smooth" });
  }, [selected, find, reducedScroll]);

  // The selected block's outline follows it: after a change, a new email, or the frame's width moving.
  const [marks, setMarks] = useState<{ id: string; label: string; box: Box }[]>([]);
  const conditionalRef = useRef(conditional);
  conditionalRef.current = conditional;
  const measure = useCallback(() => {
    const d = doc();
    if (!d?.body) return;
    setHeight(Math.max(320, d.body.scrollHeight));
    // Kept as they were when nothing moved: measuring after each new email doesn't draw the canvas again for nothing.
    const el = selected ? find(selected) : null;
    const box = el ? boxOf(el) : null;
    setPicked((was) => (sameBox(was, box) ? was : box));
    // Show if marks: where their blocks are drawn now (one in a branch that isn't open has none).
    const next = conditionalRef.current.flatMap((c) => {
      const at = find(c.id);
      return at ? [{ ...c, box: boxOf(at) }] : [];
    });
    setMarks((was) => (was.length === next.length && was.every((m, i) => m.id === next[i].id && m.label === next[i].label && sameBox(m.box, next[i].box)) ? was : next));
    // The table being typed into: where its cell, rows and columns are, for its tools.
    const c = activeRef.current;
    const table = c ? find(c.id) : null;
    const geo = table && c ? geometryOf(table, c) : null;
    setGeo((was) => (JSON.stringify(was) === JSON.stringify(geo) ? was : geo));
  }, [selected, find]);
  // The cell being typed into, and where its table's parts are.
  const [active, setActive] = useState<({ id: string } & CellAt) | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [geo, setGeo] = useState<TableGeometry | null>(null);
  const conditionalKey = conditional.map((c) => c.id + c.label).join("|");
  useEffect(() => measureRef.current(), [conditionalKey]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ready = () => {
      const d = el.contentDocument;
      // Once per load; about:blank (before the email is in) doesn't count.
      if (!d?.body || loaded.current || !d.querySelector("table")) return;
      loaded.current = true;
      prepare(d, css());
      d.addEventListener("click", (e) => {
        e.preventDefault();
        // The click that ends a drag doesn't select what's under it: the moved block stays selected.
        if (justMoved.current) return void (justMoved.current = false);
        // Inside the text being typed into, a click only moves the caret.
        if (typing.current?.mount.contains(e.target as Node)) return;
        // A logic block's tab opens its branch; its "+" adds one. Both select the logic block.
        const tab = (e.target as Element).closest?.("[data-tab]");
        if (tab) return live.current.onTab(tab.getAttribute("data-of")!, tab.getAttribute("data-tab")!);
        const add = (e.target as Element).closest?.("[data-add],[data-add-else]");
        if (add) return add.hasAttribute("data-add") ? live.current.onAddBranch(add.getAttribute("data-add")!) : live.current.onAddElse(add.getAttribute("data-add-else")!);
        const hit = (e.target as Element).closest?.("[data-block]");
        const id = hit ? hit.getAttribute("data-block") : null;
        // A text already selected: the click starts typing, the caret where it was.
        if (id && id === live.current.selected && live.current.editable(id)) return startTypingRef.current(id, { x: e.clientX, y: e.clientY });
        // A table already selected: the click types into the cell it was on.
        const spot = (e.target as Element).closest?.("[data-cell]");
        const at = spot ? cellAt(spot) : null;
        if (id && at && id === live.current.selected && tableOf(id)) return startCellRef.current(id, at, { x: e.clientX, y: e.clientY });
        select.current(id);
      });
      d.addEventListener("mousemove", (e) => {
        const hit = (e.target as Element).closest?.("[data-block]");
        setHover((h) => (hit ? (h?.id === hit.getAttribute("data-block") ? h : { id: hit.getAttribute("data-block")!, box: boxOf(hit) }) : null));
      });
      d.addEventListener("mouseleave", () => setHover(null));
      // The browser's own drag (an image, a link) would take the pointer away from ours.
      d.addEventListener("dragstart", (e) => e.preventDefault());
      // Pressing a block and moving past SLOP drags it. Inside the selected block (a row), the selected one moves.
      d.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || e.pointerType === "touch") return;
        if (typing.current?.mount.contains(e.target as Node)) return;
        const hit = (e.target as Element).closest?.("[data-block]");
        if (!hit) return;
        const sel = live.current.selected;
        const id = sel && hit.closest(`[data-block="${CSS.escape(sel)}"]`) ? sel : hit.getAttribute("data-block")!;
        press.current = { id, x: e.clientX, y: e.clientY };
      });
      d.addEventListener("pointermove", (e) => {
        const p = press.current;
        if (!p) return;
        const at = toWindow(e.clientX, e.clientY);
        if (!live.current.moving) {
          if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < SLOP) return;
          startRef.current(p.id, at.x, at.y);
        } else followRef.current(at.x, at.y);
      });
      d.addEventListener("pointerup", () => {
        press.current = null;
        if (live.current.moving) {
          justMoved.current = true;
          endRef.current(true);
        }
      });
      // Shortcuts work with the email focused too: its keys go to the builder's window.
      d.addEventListener("keydown", (e) => {
        // While typing, keys are the text's: Escape ends the typing, undo and redo stay the builder's, nothing else leaves.
        if (typing.current) {
          if (e.key === "Escape") {
            e.preventDefault();
            return stopTypingRef.current();
          }
          const mod = e.metaKey || e.ctrlKey;
          if (!(mod && ["z", "y"].includes(e.key.toLowerCase()))) return;
        }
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
    const cur = typing.current;
    if (cur) {
      // Only the words being typed changed: they're already on screen.
      const key = withoutWords(next, cur.id, cur.cell);
      if (key === cur.rest) return;
      cur.rest = key;
    }
    const focused = !!cur && cur.mount.contains(d.activeElement);
    d.head.replaceWith(d.importNode(next.head, true));
    d.body.replaceWith(d.importNode(next.body, true));
    prepare(d, css());
    watch(d);
    setHover(null);
    // The editor moves into the new email, in its block's new cell; gone with its block, the typing ends.
    if (cur) {
      const cell = cellOf(d, cur.id, cur.cell);
      if (cell) {
        cell.replaceChildren(cur.mount);
        if (focused) (cur.editor ? cur.editor.view.focus() : cur.mount.focus());
      } else queueMicrotask(() => stopTypingRef.current());
    }
    // After a table's rows or columns changed: the cells that arrived are tinted, and the caret goes where it was sent.
    const arrived = flash.current;
    flash.current = null;
    if (arrived && !reducedRef.current) {
      const els = [...d.querySelectorAll(`[data-block="${CSS.escape(arrived.id)}"] [data-cell]`)].filter((el) => {
        const at = cellAt(el);
        return at && (arrived.row === at.row || arrived.col === at.col);
      });
      for (const el of els) el.setAttribute("data-arrived", "");
      setTimeout(() => els.forEach((el) => el.removeAttribute("data-arrived")), 700);
    }
    const sent = pending.current;
    pending.current = null;
    if (sent) startCellRef.current(sent.id, sent);
    measureRef.current();
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;
  // Just after the next paint, the newest email only. After the paint: what was typed or clicked is on screen first,
  // never held back by a long email going in. The newest only: several changes before then put the email in once.
  useEffect(() => {
    let later: ReturnType<typeof setTimeout> | undefined;
    const next = requestAnimationFrame(() => (later = setTimeout(() => applyRef.current(latest.current), 0)));
    return () => {
      cancelAnimationFrame(next);
      clearTimeout(later);
    };
  }, [html]);
  const measureRef = useRef(measure);
  measureRef.current = measure;
  useEffect(measure, [measure]);

  // Typing into a text: the editor in its cell, the text menu over it.
  // A table's cell has no editor of its own: its mount is the cell's words, typed into as plain text.
  const typing = useRef<{ id: string; cell?: CellAt; editor?: Editor; mount: HTMLElement; last: string; rest: string } | null>(null);
  const [typed, setTyped] = useState<{ id: string; heading: boolean; editor: Editor } | null>(null);
  const [braces, setBraces] = useState<{ at: number; rect: DOMRect } | null>(null);
  const startTyping = (id: string, at?: { x: number; y: number }) => {
    const info = live.current.editable(id);
    const d = doc();
    if (!info || !d || typing.current?.id === id) return;
    stopTyping();
    const cell = cellOf(d, id);
    if (!cell) return;
    const mount = d.createElement("div");
    mount.className = EDITING;
    cell.replaceChildren(mount);
    const editor = createInlineEditor({
      mount,
      html: info.html,
      heading: info.heading,
      onChange: (html) => {
        if (typing.current?.editor !== editor) return;
        typing.current.last = html;
        live.current.onText(id, html);
      },
      onBraces: (pos) => {
        const c = editor.view.coordsAtPos(pos);
        const w = toWindow(c.left, c.top);
        setBraces({ at: pos, rect: new DOMRect(w.x, w.y, 1, c.bottom - c.top) });
      },
      onSelection: () => {},
    });
    typing.current = { id, editor, mount, last: info.html, rest: withoutWords(new DOMParser().parseFromString(shown.current, "text/html"), id) };
    setTyped({ id, heading: !editor.schema.nodes.bulletList, editor });
    setHover(null);
    // The caret where the click was, or at the end.
    const pos = at ? editor.view.posAtCoords({ left: at.x, top: at.y }) : null;
    if (pos) editor.chain().setTextSelection(pos.pos).focus().run();
    else editor.commands.focus("end");
  };
  const stopTyping = () => {
    const cur = typing.current;
    if (!cur) return;
    typing.current = null;
    cur.editor?.destroy();
    setTyped(null);
    setBraces(null);
    setActive(null);
    // The words drawn again as they'll be sent (variables filled). Words were typed: the canvas catches up with them,
    // and the email goes in once it's drawn. None: the email as it is goes in again, in place of the editor.
    shown.current = "";
    const s = store.get();
    if (s.canvas !== s.view) store.actions.showTyped();
    else applyRef.current(latest.current);
  };
  const startTypingRef = useRef(startTyping);
  startTypingRef.current = startTyping;

  /** Types into a table's cell, the caret where the click was or at the end of its words. */
  const startCell = (id: string, at: CellAt, point?: { x: number; y: number }) => {
    const d = doc();
    const text = tableOf(id)?.cells[at.row]?.[at.col];
    const cur = typing.current;
    if (!d || text === undefined || (cur?.id === id && cur.cell?.row === at.row && cur.cell?.col === at.col)) return;
    stopTyping();
    const spot = cellOf(d, id, at);
    if (!spot) return;
    const mount = d.createElement("div");
    mount.setAttribute("data-cell-edit", "");
    mount.setAttribute("data-placeholder", t({ id: "builder.empty_cell", message: "Type here" }));
    mount.setAttribute("role", "textbox");
    mount.setAttribute("aria-label", t({ id: "builder.cell", message: `Row ${at.row + 1}, column ${at.col + 1}` }));
    mount.contentEditable = "plaintext-only";
    if (mount.contentEditable !== "plaintext-only") mount.contentEditable = "true";
    mount.textContent = text;
    spot.replaceChildren(mount);
    mount.addEventListener("input", () => {
      const now = typing.current;
      if (now?.mount !== mount) return;
      // One line: a cell's words never break (Enter goes to the cell below).
      const words = (mount.textContent ?? "").replace(/\s*\n\s*/g, " ");
      now.last = words;
      live.current.onCell(id, at.row, at.col, words);
      requestAnimationFrame(() => measureRef.current());
    });
    mount.addEventListener("paste", (e) => {
      e.preventDefault();
      d.execCommand("insertText", false, (e.clipboardData?.getData("text/plain") ?? "").replace(/\s*\n\s*/g, " "));
    });
    mount.addEventListener("keydown", (e) => cellKeyRef.current(e, id, at));
    typing.current = { id, cell: at, mount, last: text, rest: withoutWords(new DOMParser().parseFromString(shown.current, "text/html"), id, at) };
    setActive({ id, ...at });
    setHover(null);
    mount.focus();
    // The caret where the click was, or at the end.
    const sel = d.getSelection();
    const range = (point && d.caretRangeFromPoint?.(point.x, point.y)) || null;
    if (range && mount.contains(range.startContainer)) {
      sel?.removeAllRanges();
      sel?.addRange(range);
    } else {
      sel?.selectAllChildren(mount);
      sel?.collapseToEnd();
    }
  };
  const startCellRef = useRef(startCell);
  startCellRef.current = startCell;

  // A table's rows or columns changed from its tools or the keyboard: the typing ends, the change is made (one step of
  // undo), and once the email is drawn again the caret goes into `next`, and what arrived is tinted.
  const pending = useRef<({ id: string } & CellAt) | null>(null);
  const flash = useRef<{ id: string; row?: number; col?: number } | null>(null);
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const changeTable = (id: string, change: TableChange, next: CellAt) => {
    stopTyping();
    if (!store.actions.changeTable(id, change)) return;
    pending.current = { id, ...next };
    flash.current =
      change.kind === "addRow"
        ? { id, row: change.at }
        : change.kind === "moveRow"
          ? { id, row: change.to }
          : change.kind === "addColumn"
            ? { id, col: change.at }
            : change.kind === "moveColumn"
              ? { id, col: change.to }
              : null;
  };

  // Keys in a cell: Tab and Shift+Tab go to the next and the one before (Tab in the last adds a row), Enter to the one
  // below, Alt and the arrows move its row or its column. Escape is the frame's: it ends the typing.
  const cellKey = (e: KeyboardEvent, id: string, at: CellAt) => {
    const table = tableOf(id);
    if (!table) return;
    const rows = table.cells.length;
    const cols = table.cells[0]?.length ?? 1;
    const go = (next: CellAt | null) => next && startCell(id, next);
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) return go(at.col > 0 ? { row: at.row, col: at.col - 1 } : at.row > 0 ? { row: at.row - 1, col: cols - 1 } : null);
      if (at.col < cols - 1) return go({ row: at.row, col: at.col + 1 });
      if (at.row < rows - 1) return go({ row: at.row + 1, col: 0 });
      if (!live.current.local) changeTable(id, { kind: "addRow", at: rows }, { row: rows, col: 0 });
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      return go(at.row < rows - 1 ? { row: at.row + 1, col: at.col } : null);
    }
    const by = arrows[e.key];
    if (e.altKey && by) {
      e.preventDefault();
      e.stopPropagation();
      if (live.current.local) return;
      const [dr, dc] = by;
      if (dr) {
        const to = at.row + dr;
        if (to < (table.header ? 1 : 0) || to >= rows || (table.header && at.row === 0)) return;
        return changeTable(id, { kind: "moveRow", from: at.row, to }, { row: to, col: at.col });
      }
      const to = at.col + dc;
      if (to < 0 || to >= cols) return;
      return changeTable(id, { kind: "moveColumn", from: at.col, to }, { row: at.row, col: to });
    }
  };
  const cellKeyRef = useRef(cellKey);
  cellKeyRef.current = cellKey;

  // The cell's words changed from outside while typed into (undo, redo): the cell shows them.
  const outsideCell = useBuilder((s) => {
    if (!active) return undefined;
    const it = findItem(s.view.content, active.id);
    return it?.type === "Table" ? it.props.cells[active.row]?.[active.col] : undefined;
  });
  useEffect(() => {
    const cur = typing.current;
    if (!cur?.cell || outsideCell === undefined || outsideCell === cur.last) return;
    cur.last = outsideCell;
    cur.mount.textContent = outsideCell;
  }, [outsideCell]);
  useEffect(() => measureRef.current(), [active]);
  const stopTypingRef = useRef(stopTyping);
  stopTypingRef.current = stopTyping;

  // Typing ends when something else is selected, or a block is dragged.
  useEffect(() => {
    if (typing.current && (typing.current.id !== selected || dragging || moving)) stopTyping();
  }, [selected, dragging, moving]);
  useEffect(() => () => typing.current?.editor?.destroy(), []);

  // Words changed from outside while typing (undo, redo): the editor shows them.
  const outside = typed ? editable(typed.id)?.html : undefined;
  useEffect(() => {
    const cur = typing.current;
    if (!cur?.editor || outside === undefined || outside === cur.last) return;
    cur.last = outside;
    cur.editor.commands.setContent(outside, { emitUpdate: false });
  }, [outside]);

  // Enter on a selected text starts typing (not from a field, a button or a menu).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || typing.current || !selected) return;
      const text = !!live.current.editable(selected);
      if (!text && !tableOf(selected)) return;
      const el = e.target as HTMLElement | null;
      if (el && el !== (window as unknown) && el.closest?.("input, textarea, select, button, a, [contenteditable], [role=dialog], [role=menu]")) return;
      e.preventDefault();
      if (text) startTypingRef.current(selected);
      else startCellRef.current(selected, { row: 0, col: 0 });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selected]);

  // Picked in the layers: brought into view.
  useEffect(() => {
    if (selected) find(selected)?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [selected, find, reduced]);

  // Where a block would land with the pointer at (x, y) in the email: the email's placeholder when it's empty; in the
  // column or branch under the pointer (filled or not) when it can go there, else the one around it; otherwise the gap
  // between the email's rows and blocks. A row goes only where rows can; nothing goes inside the block being moved.
  const target = (x: number, y: number, row: boolean, moving?: string): { drop: Drop; box: Box } | null => {
    const d = doc();
    if (!d) return null;
    const el = d.elementFromPoint(x, y);
    const email = el?.closest('[data-column="email"]');
    if (email) return { drop: { at: 0 }, box: boxOf(email) };
    const self = moving ? find(moving) : null;
    let holder = el?.closest(HOLDER) ?? null;
    while (holder && ((row && !holder.hasAttribute("data-rows")) || self?.contains(holder))) holder = holder.parentElement?.closest(HOLDER) ?? null;
    if (holder) {
      const h = holder;
      const make = h.hasAttribute("data-slot")
        ? (at: number): Drop => ({ row: h.closest("[data-block]")!.getAttribute("data-block")!, slot: h.getAttribute("data-slot")!, at })
        : (at: number): Drop => ({ branch: h.getAttribute("data-branch")!, at });
      const empty = h.querySelector(":scope > [data-column]");
      if (empty) return { drop: make(0), box: boxOf(empty) };
      return gap(childrenOf(h), y, moving, make, boxOf(h));
    }
    const all = topLevel(d);
    return gap(all, y, moving, (at) => ({ at }), { top: 0, left: 0, width: frame.current!.clientWidth, height: 0 });
  };

  // From a point in the frame to one in the builder's window, and back.
  const toWindow = (x: number, y: number) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: x + r.left, y: y + r.top };
  };
  const toFrame = (x: number, y: number) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: x - r.left, y: y - r.top };
  };

  // A block from the Blocks panel over the email.
  const dragOver = (e: React.DragEvent) => {
    if (!doc() || !dragging) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const p = toFrame(e.clientX, e.clientY);
    setLine(target(p.x, p.y, dragging === "Row"));
  };

  // A block of the email being moved.
  const press = useRef<{ id: string; x: number; y: number } | null>(null);
  const justMoved = useRef(false);
  const faded = useRef<HTMLElement | null>(null);
  const follow = (x: number, y: number) => {
    const m = live.current.moving;
    if (!m) return;
    setMoving({ ...m, x, y });
    const p = toFrame(x, y);
    setLine(target(p.x, p.y, live.current.isRow(m.id), m.id));
  };
  const start = (id: string, x: number, y: number) => {
    const el = find(id) as HTMLElement | null;
    if (el) {
      el.style.transition = "opacity .15s";
      el.style.opacity = "0.35";
      faded.current = el;
    }
    doc()?.getSelection()?.removeAllRanges();
    live.current.moving = { id, x, y };
    setMoving({ id, x, y });
    setHover(null);
    follow(x, y);
  };
  const end = (dropIt: boolean) => {
    const m = live.current.moving;
    const l = live.current.line;
    press.current = null;
    live.current.moving = null;
    if (faded.current) faded.current.style.opacity = "";
    faded.current = null;
    setMoving(null);
    setLine(null);
    if (m && dropIt && l) live.current.onMove(m.id, l.drop);
  };
  const startRef = useRef(start);
  startRef.current = start;
  const followRef = useRef(follow);
  followRef.current = follow;
  const endRef = useRef(end);
  endRef.current = end;

  // While moving: Escape puts the block back (before the builder's Escape, which would unselect it), and the column
  // scrolls when the pointer nears its top or bottom.
  const isMoving = moving !== null;
  useEffect(() => {
    if (!isMoving) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      endRef.current(false);
    };
    window.addEventListener("keydown", key, true);
    // Past the frame's edge, the builder's window has the pointer.
    const over = (e: PointerEvent) => followRef.current(e.clientX, e.clientY);
    const up = () => endRef.current(true);
    window.addEventListener("pointermove", over);
    window.addEventListener("pointerup", up);
    const scroller = scrollerOf(frame.current);
    let raf = 0;
    const tick = () => {
      const m = live.current.moving;
      if (m && scroller) {
        const r = scroller.getBoundingClientRect();
        const edge = 56;
        const speed = m.y < r.top + edge ? -(r.top + edge - m.y) : m.y > r.bottom - edge ? m.y - (r.bottom - edge) : 0;
        if (speed) {
          scroller.scrollTop += Math.max(-24, Math.min(24, speed / 2));
          followRef.current(m.x, m.y);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointermove", over);
      window.removeEventListener("pointerup", up);
      cancelAnimationFrame(raf);
    };
  }, [isMoving]);

  // The selected block's name chip is its handle: any pointer, touch included, can drag it from there.
  const grip = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || !selected) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      press.current = { id: selected, x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const p = press.current;
      if (!p) return;
      if (!live.current.moving) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) >= SLOP) start(p.id, e.clientX, e.clientY);
      } else follow(e.clientX, e.clientY);
    },
    onPointerUp: () => {
      press.current = null;
      if (live.current.moving) end(true);
    },
    onPointerCancel: () => end(false),
  };

  useEffect(() => {
    if (!dragging) setLine(null);
  }, [dragging]);

  // The top of what's in view, in the email's coordinates: the selected block's menu never goes above it (under the top
  // bar, or scrolled away), it stays in view over the block instead.
  const [viewTop, setViewTop] = useState(-Infinity);
  useEffect(() => {
    const scroller = scrollerOf(frame.current);
    if (!scroller) return;
    const update = () => setViewTop(scroller.getBoundingClientRect().top - frame.current!.getBoundingClientRect().top);
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      scroller.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  const menuTop = picked ? Math.min(Math.max(-44, viewTop + 8 - picked.top), picked.height + 8) : -44;

  const spring = { type: "spring", duration: 0.3, bounce: 0.1 } as const;
  const showHover = hover && hover.id !== selected && !dragging && !moving && !typed;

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
          ref={layer}
          className={cn("absolute inset-0", dragging ? "pointer-events-auto" : "pointer-events-none")}
          onDragOver={dragOver}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setLine(null)}
          onDrop={(e) => {
            e.preventDefault();
            if (line && dragging) drop(newItem(dragging, fields[0]?.key), line.drop);
            setLine(null);
          }}
        >
          {/* Blocks with a Show if of their own wear a small mark saying so. */}
          <AnimatePresence initial={false}>
            {!moving &&
              marks.map((m) => (
                <motion.span
                  key={m.id}
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1, top: m.box.top + 4, left: m.box.left + m.box.width - 4 }}
                  exit={{ opacity: 0, scale: 0.85, transition: { duration: 0.1 } }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  title={m.label}
                  className="absolute flex h-5 max-w-[60%] -translate-x-full items-center gap-1 rounded-full bg-violet/90 px-1.5 text-[11px] font-medium text-white shadow-sm"
                >
                  <Eye className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">{m.label}</span>
                </motion.span>
              ))}
          </AnimatePresence>

          {showHover && (
            <div className="absolute rounded-[3px] outline-[1.5px] outline-violet/70 outline-dashed" style={hover.box}>
              <span className="absolute -top-5 left-0 rounded-[4px] bg-violet/80 px-1.5 text-[11px] leading-[18px] font-medium text-white">{nameOf(hover.id)}</span>
            </div>
          )}

          <AnimatePresence>
            {picked && selected && !dragging && !moving && (
              <motion.div
                key="picked"
                initial={{ opacity: 0, ...picked }}
                animate={{ opacity: 1, ...picked }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                transition={{ ...spring, opacity: { duration: 0.15 } }}
                className="absolute rounded-[3px] outline-2 outline-violet"
              >
                <span
                  {...grip}
                  title={t({ id: "builder.drag_to_move", message: "Drag to move" })}
                  className="pointer-events-auto absolute -top-6 left-0 flex cursor-grab touch-none items-center gap-0.5 rounded-[5px] bg-violet pr-2 pl-1 text-xs leading-6 font-medium whitespace-nowrap text-white select-none active:cursor-grabbing"
                >
                  <GripVertical className="size-3.5 opacity-80" aria-hidden />
                  {nameOf(selected)}
                </span>
                {/* Above the block, at its right; under it when there's no room above. */}
                <div className="pointer-events-auto absolute right-0" style={{ top: menuTop }}>
                  {active?.id === selected ? null : typed?.id === selected ? (
                    <CanvasMenu key="text">
                      <TextMenu editor={typed.editor} heading={typed.heading} fields={fields} braces={braces} onBracesClose={() => setBraces(null)} />
                    </CanvasMenu>
                  ) : (
                    actions && (
                      <CanvasMenu>
                        <ActionButtons a={actions} compact />
                      </CanvasMenu>
                    )
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* The table being typed into: its bar and grips, in the main language. */}
          <AnimatePresence>
            {active && geo && active.id === selected && !local && !dragging && !moving && (
              <TableTools
                key="table-tools"
                geo={geo}
                at={active}
                rows={tableOf(active.id)?.cells.length ?? 1}
                cols={tableOf(active.id)?.cells[0]?.length ?? 1}
                header={!!tableOf(active.id)?.header}
                onChange={(change, next) => changeTable(active.id, change, next)}
                layer={layer}
              />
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

      {/* The moved block's name follows the pointer. */}
      {typeof document !== "undefined" && createPortal(<AnimatePresence>
        {moving && (
          <motion.div
            key="moving"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.1 } }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            style={{ left: moving.x + 14, top: moving.y + 10 }}
            className="pointer-events-none fixed z-50 flex items-center gap-1 rounded-[6px] bg-violet py-0.5 pr-2.5 pl-1.5 text-xs leading-5 font-medium text-white shadow-[0_6px_20px_-4px_#8155f680]"
          >
            <GripVertical className="size-3.5 opacity-80" aria-hidden />
            {nameOf(moving.id)}
          </motion.div>
        )}
      </AnimatePresence>, document.body)}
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
