import type { Align, Block, EmailDocument, Item, Layout, RowBlock } from "@/lib/campaigns/document";

/*
 * What each block's settings edit (PRD 36, phase 2): the phase 1 document's props, and the ones phase 2 adds to it
 * (sizes, outline, fit and crop, row widths and phone options, space around blocks). The panel edits them all; the
 * renderer draws the phase 1 ones today and learns the rest when the builder is wired (2b). Pure, no React.
 */

export type Around = { above: number; below: number };
export type Shape = "original" | "1:1" | "4:3" | "3:2" | "16:9" | "2:1";

export type HeadingSettings = Around & { id: string; text: string; align: Align; level: 1 | 2 | 3; size: number; color: string };
export type TextSettings = Around & { id: string; text: string; align: Align; size: number; color: string };
export type ImageSettings = Around & {
  id: string;
  src: string;
  alt: string;
  href: string;
  width: number;
  align: Align;
  radius: number;
  fit: "contain" | "cover";
  shape: Shape;
  /** Where the crop is centred, 0 to 100 across and down. */
  focus: { x: number; y: number };
  background: string;
  padding: number;
};
export type ButtonSettings = Around & {
  id: string;
  label: string;
  href: string;
  background: string;
  color: string;
  radius: number;
  full: boolean;
  align: Align;
  width: "fit" | "full" | "fixed";
  fixed: number;
  size: "sm" | "md" | "lg";
  style: "filled" | "outline";
  borderWidth: number;
};
export type DividerSettings = Around & { id: string; color: string; thickness: number };
export type SpacerSettings = { id: string; height: number };
export type RowSettings = Around & {
  id: string;
  layout: Layout;
  stack: boolean;
  background: string;
  padding: number;
  /** Each column's share, in percent, adding up to 100. */
  split: number[];
  bleed: boolean;
  gap: number;
  valign: "top" | "middle" | "bottom";
  reverse: boolean;
  hide: "none" | "phone" | "computer";
  radius: number;
};

export const columnCount = (layout: Layout) => layout.split("-").length;

/** A ready layout's shares: 1-2 is a third and two thirds. */
export function layoutSplit(layout: Layout): number[] {
  const parts = layout.split("-").map(Number);
  const total = parts.reduce((a, b) => a + b, 0);
  const shares = parts.map((p) => Math.round((p / total) * 100));
  shares[shares.length - 1] += 100 - shares.reduce((a, b) => a + b, 0);
  return shares;
}

/** The ready layout a split matches, if any (the thumbnails show it picked). */
export function readyLayout(split: number[]): Layout | null {
  const all: Layout[] = ["1", "1-1", "1-2", "2-1", "1-1-1", "1-1-1-1"];
  return all.find((l) => layoutSplit(l).join() === split.join()) ?? null;
}

const AROUND: Around = { above: 0, below: 0 };
const isHeading = (html: string) => /^\s*<h[1-3][\s>]/.test(html);
const headingLevel = (html: string) => Number(html.match(/^\s*<h([1-3])/)?.[1] ?? 2) as 1 | 2 | 3;

/** An item's props with every phase 2 setting filled in: what the panel shows. */
export function settingsOf(item: Item): Record<string, unknown> & { id: string } {
  const p = item.props as Record<string, unknown> & { id: string };
  switch (item.type) {
    case "Text":
      return isHeading(item.props.text)
        ? { ...AROUND, level: headingLevel(item.props.text), size: 0, color: "", ...p }
        : { ...AROUND, size: 0, color: "", ...p };
    case "Image":
      return { ...AROUND, fit: "contain", shape: "original", focus: { x: 50, y: 50 }, background: "", padding: 0, ...p };
    case "Button":
      return { ...AROUND, width: item.props.full ? "full" : "fit", fixed: 200, size: "md", style: "filled", borderWidth: 2, ...p };
    case "Divider":
      return { ...AROUND, ...p };
    case "Spacer":
      return { ...p };
    case "Row":
      return { ...AROUND, split: layoutSplit(item.props.layout), bleed: false, gap: 16, valign: "top", reverse: false, hide: "none", radius: 0, ...p };
  }
}

/** Changes a heading's level in its HTML (the text keeps its words and marks). */
export const withLevel = (html: string, level: 1 | 2 | 3) => html.replace(/^(\s*)<h[1-3]/, `$1<h${level}`).replace(/<\/h[1-3]>/, `</h${level}>`);

/* ---------- Changing the document ---------- */

const SLOT_NAMES = ["one", "two", "three", "four"] as const;
type List = Item[] | Block[];

/** Applies `fn` to the list holding `id` (the document's, or a column's), returning a new document. */
function inList(content: Item[], id: string, fn: (list: List, at: number) => List): Item[] {
  const at = content.findIndex((it) => it.props.id === id);
  if (at >= 0) return fn(content, at) as Item[];
  return content.map((it) => {
    if (it.type !== "Row") return it;
    for (const slot of SLOT_NAMES) {
      const i = it.props[slot].findIndex((b) => b.props.id === id);
      if (i >= 0) return { ...it, props: { ...it.props, [slot]: fn(it.props[slot], i) as Block[] } };
    }
    return it;
  });
}

/** Where an item is in its list: for Move up and Move down. */
export function position(content: Item[], id: string): { at: number; of: number } | null {
  let found: { at: number; of: number } | null = null;
  inList(content, id, (list, at) => ((found = { at, of: list.length }), list));
  return found;
}

/** Changes an item's settings. A heading's level changes its HTML too; a row's columns keep every block (see setColumns). */
export function update(content: Item[], id: string, patch: Record<string, unknown>): Item[] {
  return inList(content, id, (list, at) => {
    const it = list[at] as Item;
    let props = { ...it.props, ...patch } as Record<string, unknown>;
    if (it.type === "Text" && typeof patch.level === "number") props.text = withLevel(String(props.text), patch.level as 1 | 2 | 3);
    if (it.type === "Row" && patch.layout) props = setColumns(props as RowBlock["props"], patch.layout as Layout);
    const next = [...list];
    next[at] = { ...it, props } as Item;
    return next as List;
  });
}

/** Fewer columns: the blocks of those that go join the last one kept, so nothing is lost. */
function setColumns(props: RowBlock["props"], layout: Layout): RowBlock["props"] {
  const keep = columnCount(layout);
  const out = { ...props, layout };
  const dropped = SLOT_NAMES.slice(keep).flatMap((s) => props[s]);
  for (const s of SLOT_NAMES.slice(keep)) out[s] = [];
  out[SLOT_NAMES[keep - 1]] = [...props[SLOT_NAMES[keep - 1]], ...dropped];
  return out;
}

export const remove = (content: Item[], id: string) => inList(content, id, (list, at) => list.filter((_, i) => i !== at) as List);

export const move = (content: Item[], id: string, by: -1 | 1) =>
  inList(content, id, (list, at) => {
    const to = at + by;
    if (to < 0 || to >= list.length) return list;
    const next = [...list];
    [next[at], next[to]] = [next[to], next[at]];
    return next as List;
  });

/** A copy under the original, with new ids throughout (a row's blocks included). Returns the copy's id. */
export function duplicate(content: Item[], id: string, newId: () => string): { content: Item[]; id: string } {
  let copyId = id;
  const fresh = <T extends Item>(it: T): T => {
    const props = { ...it.props, id: newId() } as Record<string, unknown>;
    if (it.type === "Row") for (const s of SLOT_NAMES) props[s] = (it.props as RowBlock["props"])[s].map(fresh);
    return { ...it, props } as T;
  };
  const next = inList(content, id, (list, at) => {
    const copy = fresh(list[at] as Item);
    copyId = copy.props.id;
    return [...list.slice(0, at + 1), copy, ...list.slice(at + 1)] as List;
  });
  return { content: next, id: copyId };
}

/** Finds an item anywhere in the document. */
export function findItem(content: Item[], id: string): Item | null {
  for (const it of content) {
    if (it.props.id === id) return it;
    if (it.type === "Row") for (const s of SLOT_NAMES) for (const b of it.props[s]) if (b.props.id === id) return b;
  }
  return null;
}

/** The colours already used in the email, the whole email's first: offered first in every colour picker. */
export function coloursOf(doc: EmailDocument): string[] {
  const out = new Set<string>();
  const r = doc.root.props;
  [r.background, r.content, r.text, r.link].forEach((c) => out.add(c));
  const visit = (it: Item) => {
    for (const k of ["background", "color"] as const) {
      const v = (it.props as Record<string, unknown>)[k];
      if (typeof v === "string" && v) out.add(v);
    }
    if (it.type === "Row") SLOT_NAMES.forEach((s) => it.props[s].forEach(visit));
  };
  doc.content.forEach(visit);
  return [...out];
}

/** Where a block goes: at an index of the email, or at an index of a row's column (its end when `at` is left out). */
export type Drop = { at: number } | { row: string; slot: string; at?: number };

/** A new item where it was dropped. A row never goes into a column. */
export function insert(content: Item[], where: Drop, item: Item): Item[] {
  if (!("row" in where)) return [...content.slice(0, where.at), item, ...content.slice(where.at)];
  if (item.type === "Row" || !(SLOT_NAMES as readonly string[]).includes(where.slot)) return content;
  const slot = where.slot as (typeof SLOT_NAMES)[number];
  return content.map((it) => {
    if (it.type !== "Row" || it.props.id !== where.row) return it;
    const list = it.props[slot];
    const at = where.at ?? list.length;
    return { ...it, props: { ...it.props, [slot]: [...list.slice(0, at), item, ...list.slice(at)] } };
  });
}

/** Where an item is: its list (the email's, or a row's column) and its index there. */
function placeOf(content: Item[], id: string): { row?: string; slot?: string; at: number } | null {
  const at = content.findIndex((it) => it.props.id === id);
  if (at >= 0) return { at };
  for (const it of content)
    if (it.type === "Row")
      for (const slot of SLOT_NAMES) {
        const i = it.props[slot].findIndex((b) => b.props.id === id);
        if (i >= 0) return { row: it.props.id, slot, at: i };
      }
  return null;
}

/**
 * Moves an item to where it was dropped, `at` counted in the document as it was before the move. Dropping it where it
 * already is, a row into a column, or a row into itself changes nothing.
 */
export function relocate(content: Item[], id: string, where: Drop): Item[] {
  const item = findItem(content, id);
  const from = placeOf(content, id);
  if (!item || !from) return content;
  if ("row" in where && (item.type === "Row" || where.row === id)) return content;
  const sameList = "row" in where ? from.row === where.row && from.slot === where.slot : from.row === undefined;
  let at = where.at;
  if (sameList && at !== undefined) {
    if (at === from.at || at === from.at + 1) return content;
    if (at > from.at) at -= 1;
  }
  return insert(remove(content, id), { ...where, at } as Drop, item);
}
