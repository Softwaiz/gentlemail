"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "@lingui/core/macro";
import { BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd, BetweenVerticalStart, Columns3, Ellipsis, GripHorizontal, GripVertical, Rows3 } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { IconButton } from "@/app/components/ui/icon-button";
import { PopoverSheet, usePhone } from "@/app/components/ui/popover-sheet";
import { cn } from "@/lib/utils";
import { TABLE_COLS, TABLE_ROWS, type TableChange, canChange } from "./table";

/*
 * A table's tools on the canvas (PRD 36, amendment "editing a table on the canvas"), over the cell being typed into: a
 * bar above it that adds a row or a column on either side of it or removes its own, and grips at the start of its row
 * and the top of its column that move them by dragging (or with the arrow keys once focused). Only in the main
 * language: the table's shape is the same in every language. What they change goes through `onChange`, which the
 * canvas turns into one step of undo, then puts the caret in the cell given.
 */

export type Box = { top: number; left: number; width: number; height: number };
/** Where the table's parts are on the canvas: the active cell, each row, and each column (from its first cell to its last). */
export type TableGeometry = { cell: Box; rows: Box[]; cols: Box[] };
export type CellAt = { row: number; col: number };

type Props = {
  geo: TableGeometry;
  at: CellAt;
  rows: number;
  cols: number;
  /** The first row is a header: it stays first, so it has no grip and nothing goes above it. */
  header: boolean;
  onChange: (change: TableChange, next: CellAt) => void;
  /** The layer over the email the tools are drawn in: pointer positions are measured from it. */
  layer: RefObject<HTMLDivElement | null>;
};

type Action = { key: string; label: string; icon: React.ReactNode; change: TableChange; next: CellAt; danger?: boolean; why?: string };

/** What the bar offers for the cell at `at`, and why one can't be done now. */
function actionsFor(at: CellAt, rows: number, cols: number): Action[] {
  const fullRows = t({ id: "builder.table_rows_max", message: `${TABLE_ROWS} rows at most` });
  const fullCols = t({ id: "builder.table_cols_max", message: `${TABLE_COLS} columns at most` });
  const list: Omit<Action, "why">[] = [
    { key: "above", label: t({ id: "builder.row_above", message: "Row above" }), icon: <BetweenHorizontalStart />, change: { kind: "addRow", at: at.row }, next: at },
    { key: "below", label: t({ id: "builder.row_below", message: "Row below" }), icon: <BetweenHorizontalEnd />, change: { kind: "addRow", at: at.row + 1 }, next: { ...at, row: at.row + 1 } },
    { key: "before", label: t({ id: "builder.column_before", message: "Column before" }), icon: <BetweenVerticalStart />, change: { kind: "addColumn", at: at.col }, next: at },
    { key: "after", label: t({ id: "builder.column_after", message: "Column after" }), icon: <BetweenVerticalEnd />, change: { kind: "addColumn", at: at.col + 1 }, next: { ...at, col: at.col + 1 } },
    { key: "row", label: t({ id: "builder.remove_this_row", message: "Remove row" }), icon: <Rows3 />, change: { kind: "removeRow", at: at.row }, next: { ...at, row: Math.min(at.row, rows - 2) }, danger: true },
    { key: "col", label: t({ id: "builder.remove_this_column", message: "Remove column" }), icon: <Columns3 />, change: { kind: "removeColumn", at: at.col }, next: { ...at, col: Math.min(at.col, cols - 2) }, danger: true },
  ];
  return list.map((a) => {
    if (canChange(rows, cols, a.change)) return a;
    const why =
      a.change.kind === "addRow"
        ? fullRows
        : a.change.kind === "addColumn"
          ? fullCols
          : a.change.kind === "removeRow"
            ? t({ id: "builder.table_one_row", message: "A table keeps at least one row" })
            : t({ id: "builder.table_one_column", message: "A table keeps at least one column" });
    return { ...a, why };
  });
}

/** The gap nearest to `pos` along `boxes` (0 is before the first), or null where the one moved already is. */
function gapAt(boxes: Box[], pos: number, axis: "y" | "x", from: number, first: number): number | null {
  const start = (b: Box) => (axis === "y" ? b.top : b.left);
  const size = (b: Box) => (axis === "y" ? b.height : b.width);
  let gap = boxes.findIndex((b) => pos < start(b) + size(b) / 2);
  if (gap < 0) gap = boxes.length;
  gap = Math.max(gap, first);
  return gap === from || gap === from + 1 ? null : gap;
}

/** The line drawn at a gap: across the table between two rows, or down it between two columns. */
function lineAt(boxes: Box[], gap: number, axis: "y" | "x"): Box {
  const last = boxes[boxes.length - 1];
  if (axis === "y") {
    const y = gap < boxes.length ? boxes[gap].top : last.top + last.height;
    return { top: y - 1.5, left: boxes[0].left, width: boxes[0].width, height: 3 };
  }
  const x = gap < boxes.length ? boxes[gap].left : last.left + last.width;
  return { top: boxes[0].top, left: x - 1.5, width: 3, height: boxes[0].height };
}

type Drag = { kind: "row" | "col"; from: number; grab: number; pos: number; gap: number | null };

export function TableTools({ geo, at, rows, cols, header, onChange, layer }: Props) {
  const reduced = useReducedMotion();
  const phone = usePhone();
  const [menu, setMenu] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const live = useRef(drag);
  live.current = drag;
  const actions = actionsFor(at, rows, cols);
  const first = header ? 1 : 0;

  const pointer = (e: React.PointerEvent, axis: "y" | "x") => {
    const r = layer.current?.getBoundingClientRect();
    return axis === "y" ? e.clientY - (r?.top ?? 0) : e.clientX - (r?.left ?? 0);
  };
  const grip = (kind: "row" | "col") => {
    const axis = kind === "row" ? "y" : "x";
    const boxes = kind === "row" ? geo.rows : geo.cols;
    const from = kind === "row" ? at.row : at.col;
    return {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const pos = pointer(e, axis);
        const box = boxes[from];
        setDrag({ kind, from, grab: pos - (axis === "y" ? box.top : box.left), pos, gap: null });
      },
      onPointerMove: (e: React.PointerEvent) => {
        const d = live.current;
        if (!d || d.kind !== kind) return;
        const pos = pointer(e, axis);
        setDrag({ ...d, pos, gap: gapAt(boxes, pos, axis, d.from, kind === "row" ? first : 0) });
      },
      onPointerUp: () => {
        const d = live.current;
        setDrag(null);
        if (!d || d.gap === null) return;
        const to = d.gap > d.from ? d.gap - 1 : d.gap;
        onChange(kind === "row" ? { kind: "moveRow", from: d.from, to } : { kind: "moveColumn", from: d.from, to }, kind === "row" ? { ...at, row: to } : { ...at, col: to });
      },
      onPointerCancel: () => setDrag(null),
      // Focused, the arrow keys move it one place.
      onKeyDown: (e: React.KeyboardEvent) => {
        const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
        if (!by || (kind === "row") !== (e.key === "ArrowUp" || e.key === "ArrowDown")) return;
        e.preventDefault();
        const to = from + by;
        const count = kind === "row" ? rows : cols;
        if (to < (kind === "row" ? first : 0) || to >= count) return;
        onChange(kind === "row" ? { kind: "moveRow", from, to } : { kind: "moveColumn", from, to }, kind === "row" ? { ...at, row: to } : { ...at, col: to });
      },
    };
  };

  // While dragging, Escape puts it back (before the builder's own Escape, which would end the typing).
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      e.preventDefault();
      setDrag(null);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [dragging]);

  // The bar's width, to keep it off the column's grip.
  const bar = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => setWidth(bar.current?.offsetWidth ?? 0), [phone]);
  const row = geo.rows[at.row];
  const col = geo.cols[at.col];
  // Above the cell, or under it when the email's top is too near. Where it would cover the column's grip (a cell near
  // the top), it moves aside: just after the grip, or just before it when there's no room after.
  const top = geo.cell.top >= 48 ? geo.cell.top - 44 : geo.cell.top + geo.cell.height + 8;
  let left = Math.max(0, geo.cell.left);
  if (col && cols > 1 && width && top + 36 > col.top - 10 && top < col.top + 10) {
    const grip = { from: col.left + col.width / 2 - 16, to: col.left + col.width / 2 + 16 };
    const right = geo.rows[0] ? geo.rows[0].left + geo.rows[0].width : Infinity;
    if (left < grip.to && left + width > grip.from) left = grip.to + width <= right ? grip.to : Math.max(0, grip.from - width);
  }
  const follow = reduced ? { duration: 0 } : { type: "spring" as const, duration: 0.3, bounce: 0.1 };
  const moving = drag && (drag.kind === "row" ? geo.rows[drag.from] : geo.cols[drag.from]);
  const lifted = drag && moving ? (drag.kind === "row" ? { ...moving, top: drag.pos - drag.grab } : { ...moving, left: drag.pos - drag.grab }) : null;
  const line = drag && drag.gap !== null ? lineAt(drag.kind === "row" ? geo.rows : geo.cols, drag.gap, drag.kind === "row" ? "y" : "x") : null;
  const gripLook =
    "pointer-events-auto absolute z-10 grid touch-none place-items-center rounded-full bg-violet text-white shadow-sm outline-none transition-colors hover:bg-violet/85 focus-visible:ring-2 focus-visible:ring-violet/50 focus-visible:ring-offset-1 active:bg-violet/70 cursor-grab active:cursor-grabbing [&_svg]:size-3";

  return (
    <>
      {/* The bar, or on a phone one button that opens the same actions. */}
      <motion.div
        key="cell-bar"
        ref={bar}
        initial={{ opacity: 0, y: reduced ? 0 : 4, top, left }}
        animate={{ opacity: drag ? 0 : 1, y: 0, top, left }}
        exit={{ opacity: 0, transition: { duration: 0.12 } }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1], top: follow, left: follow }}
        className={cn("absolute z-20", drag ? "pointer-events-none" : "pointer-events-auto")}
      >
        {phone ? (
          <PopoverSheet
            open={menu}
            onOpenChange={setMenu}
            label={t({ id: "builder.cell_actions", message: "Rows and columns" })}
            align="start"
            anchor={
              <div className="rounded-full bg-popover p-1 shadow-[0_2px_10px_#080b1033,0_0_0_1px_light-dark(#080b1014,#ffffff14)]">
                <IconButton size="sm" label={t({ id: "builder.cell_actions", message: "Rows and columns" })} onClick={() => setMenu(true)}>
                  <Ellipsis />
                </IconButton>
              </div>
            }
          >
            <div className="grid gap-1 p-2">
              {actions.map((a) => (
                <Button
                  key={a.key}
                  type="button"
                  variant="ghost"
                  disabled={!!a.why}
                  onClick={() => {
                    setMenu(false);
                    onChange(a.change, a.next);
                  }}
                  className={cn("h-11 justify-start gap-3", a.danger && "hover:bg-destructive/10 hover:text-destructive")}
                >
                  {a.icon}
                  <span className="grid text-left">
                    {a.label}
                    {a.why && <span className="text-xs font-normal text-muted-foreground">{a.why}</span>}
                  </span>
                </Button>
              ))}
            </div>
          </PopoverSheet>
        ) : (
          <div role="toolbar" aria-label={t({ id: "builder.cell_actions", message: "Rows and columns" })} className="flex items-center gap-0.5 rounded-full bg-popover p-1 text-popover-foreground shadow-[0_2px_10px_#080b1033,0_0_0_1px_light-dark(#080b1014,#ffffff14)]">
            {actions.map((a, i) => (
              <span key={a.key} className="contents">
                {(i === 2 || i === 4) && <span aria-hidden className="mx-0.5 h-5 w-px bg-foreground/10" />}
                <IconButton
                  size="sm"
                  label={a.why ? `${a.label}: ${a.why}` : a.label}
                  danger={a.danger && !a.why}
                  aria-disabled={a.why ? true : undefined}
                  onClick={() => !a.why && onChange(a.change, a.next)}
                  // The typing stays where it is: a press here doesn't take the caret out of the cell first.
                  onMouseDown={(e: React.MouseEvent) => e.preventDefault()}
                  className={cn(a.why && "cursor-not-allowed opacity-40 hover:bg-transparent hover:text-muted-foreground")}
                >
                  {a.icon}
                </IconButton>
              </span>
            ))}
          </div>
        )}
      </motion.div>

      {/* Grips: the row's at its start, the column's at its top. A header row stays first, so it has none. */}
      {row && !(header && at.row === 0) && rows > 1 && (
        <motion.button
          key="row-grip"
          type="button"
          aria-label={t({ id: "builder.move_row", message: "Move row" })}
          title={t({ id: "builder.move_row_hint", message: "Drag to move the row, or use the arrow keys" })}
          initial={{ opacity: 0 }}
          animate={{ opacity: drag?.kind === "col" ? 0 : 1, top: row.top + row.height / 2 - 12, left: row.left - 8 }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1], top: follow, left: follow }}
          className={cn(gripLook, "h-6 w-4")}
          {...grip("row")}
        >
          <GripVertical aria-hidden />
        </motion.button>
      )}
      {col && cols > 1 && (
        <motion.button
          key="col-grip"
          type="button"
          aria-label={t({ id: "builder.move_column", message: "Move column" })}
          title={t({ id: "builder.move_column_hint", message: "Drag to move the column, or use the arrow keys" })}
          initial={{ opacity: 0 }}
          animate={{ opacity: drag?.kind === "row" ? 0 : 1, top: col.top - 8, left: col.left + col.width / 2 - 12 }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1], top: follow, left: follow }}
          className={cn(gripLook, "h-4 w-6")}
          {...grip("col")}
        >
          <GripHorizontal aria-hidden />
        </motion.button>
      )}

      {/* What's moved lifts and follows the pointer; Escape sends it back where it was. */}
      <AnimatePresence>
        {lifted && moving && (
          <motion.div
            key="lifted"
            initial={{ opacity: 0, ...moving }}
            animate={{ opacity: 1, ...lifted }}
            exit={{ opacity: 0, ...moving, transition: { duration: 0.15 } }}
            transition={reduced ? { duration: 0 } : { type: "spring", duration: 0.3, bounce: 0.15, opacity: { duration: 0.12 } }}
            className="pointer-events-none absolute z-10 rounded-md bg-violet/10 shadow-[0_8px_24px_-6px_#8155f666] outline-2 outline-violet/70"
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {line && (
          <motion.div
            key="table-line"
            initial={{ opacity: 0, ...line }}
            animate={{ opacity: 1, ...line }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={reduced ? { duration: 0 } : { type: "spring", duration: 0.28, bounce: 0 }}
            className="pointer-events-none absolute z-10 rounded-full bg-lime-300 shadow-[0_0_0_2px_#080b1033]"
          />
        )}
      </AnimatePresence>
    </>
  );
}
