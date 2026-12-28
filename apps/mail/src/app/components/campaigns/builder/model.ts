import type { Branch, ButtonBlock, CardBlock, CodeBlock, Condition, EventBlock, DividerBlock, EmailDocument, ImageBlock, Item, Layout, Logic, MenuBlock, Piece, QuoteBlock, RowBlock, SocialBlock, SpacerBlock, TableBlock, TextBlock, VideoBlock } from "@/lib/campaigns/document";
// Relative, with its extension: the model test runs this file in Node, which knows no "@/".
import { everyItem, isLogic, layoutSplit, withNewIds } from "../../../../lib/campaigns/document/index.ts";

/*
 * What each block's settings edit (PRD 36, phase 2): the document's own props, filled in by parseDocument and newItem,
 * so what the panel shows is what's saved and what the renderer draws. A heading is a text that is one heading alone;
 * its level is read from its HTML. Pure, no React.
 */

export type { Around, Shape } from "@/lib/campaigns/document";
export { layoutSplit };

export type TextSettings = TextBlock["props"];
export type HeadingSettings = TextSettings & { level: 1 | 2 | 3 };
export type ImageSettings = ImageBlock["props"];
export type ButtonSettings = ButtonBlock["props"];
export type DividerSettings = DividerBlock["props"];
export type SpacerSettings = SpacerBlock["props"];
export type RowSettings = Omit<RowBlock["props"], "one" | "two" | "three" | "four">;
export type VideoSettings = VideoBlock["props"];
export type SocialSettings = SocialBlock["props"];
export type MenuSettings = MenuBlock["props"];
export type CardSettings = CardBlock["props"];
export type QuoteSettings = QuoteBlock["props"];
export type TableSettings = TableBlock["props"];
export type CodeSettings = CodeBlock["props"];
export type EventSettings = EventBlock["props"];

export const columnCount = (layout: Layout) => layout.split("-").length;

/** The ready layout a split matches, if any (the thumbnails show it picked). */
export function readyLayout(split: number[]): Layout | null {
  const all: Layout[] = ["1", "1-1", "1-2", "2-1", "1-1-1", "1-1-1-1"];
  return all.find((l) => layoutSplit(l).join() === split.join()) ?? null;
}

const isHeading = (html: string) => /^\s*<h[1-3][\s>]/.test(html);
const headingLevel = (html: string) => Number(html.match(/^\s*<h([1-3])/)?.[1] ?? 2) as 1 | 2 | 3;

/** An item's settings, as the panel shows them: its props, and a heading's level. */
export function settingsOf(item: Item): Record<string, unknown> & { id: string } {
  const p = item.props as Record<string, unknown> & { id: string };
  if (item.type === "Text" && isHeading(item.props.text)) return { ...p, level: headingLevel(item.props.text) };
  return p;
}

/** Changes a heading's level in its HTML (the text keeps its words and marks). */
export const withLevel = (html: string, level: 1 | 2 | 3) => html.replace(/^(\s*)<h[1-3]/, `$1<h${level}`).replace(/<\/h[1-3]>/, `</h${level}>`);

/* ---------- Changing the document ---------- */

const SLOT_NAMES = ["one", "two", "three", "four"] as const;

/**
 * A list of the document: the email's (`{}`), a row's column, or a logic block's branch. `rows`: whether it can hold
 * rows (the email, and branches of logic blocks between rows; never a column, nor a branch inside one).
 */
type ListRef = { row?: string; slot?: string; branch?: string; rows: boolean };

/**
 * The content with `fn` applied to every list, from the email's down (each list before what's inside it). What doesn't
 * change stays the same object, so "nothing happened" can be told by identity.
 */
function eachList(content: Item[], fn: (list: Item[], ref: ListRef) => Item[]): Item[] {
  const walk = (list: Item[], ref: ListRef): Item[] => {
    const own = fn(list, ref);
    let changed = own !== list;
    const next = own.map((it) => {
      if (it.type === "Row") {
        let props = it.props;
        for (const slot of SLOT_NAMES) {
          const l = walk(it.props[slot], { row: it.props.id, slot, rows: false }) as Piece[];
          if (l !== it.props[slot]) props = { ...props, [slot]: l };
        }
        return props === it.props ? it : { ...it, props };
      }
      if (isLogic(it)) {
        let touched = false;
        const branches = it.props.branches.map((b) => {
          const l = walk(b.content, { branch: b.id, rows: ref.rows });
          if (l === b.content) return b;
          touched = true;
          return { ...b, content: l };
        });
        return touched ? ({ ...it, props: { ...it.props, branches } } as Logic) : it;
      }
      return it;
    });
    if (next.some((x, i) => x !== own[i])) changed = true;
    return changed ? next : list;
  };
  return walk(content, { rows: true });
}

/** Applies `fn` to the list holding `id`, wherever it is, returning a new document. */
function inList(content: Item[], id: string, fn: (list: Item[], at: number) => Item[]): Item[] {
  return eachList(content, (list) => {
    const at = list.findIndex((it) => it.props.id === id);
    return at >= 0 ? fn(list, at) : list;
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
    const it = list[at];
    let props = { ...it.props, ...patch } as Record<string, unknown>;
    if (it.type === "Text" && typeof patch.level === "number") props.text = withLevel(String(props.text), patch.level as 1 | 2 | 3);
    if (it.type === "Row" && patch.layout) props = setColumns(props as RowBlock["props"], patch.layout as Layout);
    // "Show if" emptied: gone, not kept as a condition that says nothing.
    if ("when" in patch && !patch.when) delete props.when;
    const next = [...list];
    next[at] = { ...it, props } as Item;
    return next;
  });
}

/** Fewer columns: the blocks of those that go join the last one kept, so nothing is lost. */
function setColumns(props: RowBlock["props"], layout: Layout): RowBlock["props"] {
  const keep = columnCount(layout);
  const out = { ...props, layout, split: props.split.length === keep ? props.split : layoutSplit(layout) };
  const dropped = SLOT_NAMES.slice(keep).flatMap((s) => props[s]);
  for (const s of SLOT_NAMES.slice(keep)) out[s] = [];
  out[SLOT_NAMES[keep - 1]] = [...props[SLOT_NAMES[keep - 1]], ...dropped];
  return out;
}

export const remove = (content: Item[], id: string) => inList(content, id, (list, at) => list.filter((_, i) => i !== at));

export const move = (content: Item[], id: string, by: -1 | 1) =>
  inList(content, id, (list, at) => {
    const to = at + by;
    if (to < 0 || to >= list.length) return list;
    const next = [...list];
    [next[at], next[to]] = [next[to], next[at]];
    return next;
  });

/** A copy under the original, with new ids throughout (what a row or logic block holds included). Returns the copy's id. */
export function duplicate(content: Item[], id: string, newId: () => string): { content: Item[]; id: string } {
  let copyId = id;
  const next = inList(content, id, (list, at) => {
    const copy = withNewIds(list[at], newId);
    copyId = copy.props.id;
    return [...list.slice(0, at + 1), copy, ...list.slice(at + 1)];
  });
  return { content: next, id: copyId };
}

/** Each id inside `original` (its own included) and the id its copy has: a copy has the same shape, item for item. */
export function copiedIds(original: Item, copy: Item): Map<string, string> {
  const from = everyItem([original]);
  const to = everyItem([copy]);
  return new Map(from.flatMap((it, i) => (to[i] ? [[it.props.id, to[i].props.id] as [string, string]] : [])));
}

/*
 * Every item of a design, and each by id, worked out once per design. The builder never changes a list in place (each
 * change makes new lists), so a list seen before still holds the same items. The parts look the selected block up on
 * every change, several times: without this, each lookup walked the whole email again.
 */
const lists = new WeakMap<Item[], Item[]>();
const indexes = new WeakMap<Item[], Map<string, Item>>();

/** Every row, block and logic block of `content`, in reading order (everyItem, kept). Don't change what it returns. */
export function itemsIn(content: Item[]): readonly Item[] {
  let all = lists.get(content);
  if (!all) lists.set(content, (all = everyItem(content)));
  return all;
}

/** Finds an item anywhere in the document. */
export function findItem(content: Item[], id: string): Item | null {
  let index = indexes.get(content);
  if (!index) {
    index = new Map();
    // The first with that id, as a walk would find it.
    for (const it of itemsIn(content)) if (!index.has(it.props.id)) index.set(it.props.id, it);
    indexes.set(content, index);
  }
  return index.get(id) ?? null;
}

/** The colours already used in the email, the whole email's first: offered first in every colour picker. */
export function coloursOf(doc: EmailDocument): string[] {
  const out = new Set<string>();
  const r = doc.root.props;
  [r.background, r.content, r.text, r.link].forEach((c) => out.add(c));
  for (const it of itemsIn(doc.content))
    for (const k of ["background", "color"] as const) {
      const v = (it.props as Record<string, unknown>)[k];
      if (typeof v === "string" && v) out.add(v);
    }
  return [...out];
}

/** Where a block goes: an index of the email, of a row's column, or of a logic block's branch (its end when `at` is left out). */
export type Drop = { at: number } | { row: string; slot: string; at?: number } | { branch: string; at?: number };

const sameList = (ref: ListRef, d: Drop) => ("branch" in d ? ref.branch === d.branch : "row" in d ? ref.row === d.row && ref.slot === d.slot : !ref.row && !ref.branch);

/** A new item where it was dropped. A row goes only where rows can (never into a column, nor a branch in one). */
export function insert(content: Item[], where: Drop, item: Item): Item[] {
  if ("row" in where && !(SLOT_NAMES as readonly string[]).includes(where.slot)) return content;
  return eachList(content, (list, ref) => {
    if (!sameList(ref, where) || (item.type === "Row" && !ref.rows)) return list;
    const at = where.at ?? list.length;
    return [...list.slice(0, at), item, ...list.slice(at)];
  });
}

/** Where an item is: its list and its index there. */
function placeOf(content: Item[], id: string): (ListRef & { at: number }) | null {
  let found: (ListRef & { at: number }) | null = null;
  eachList(content, (list, ref) => {
    const at = list.findIndex((it) => it.props.id === id);
    if (at >= 0) found = { ...ref, at };
    return list;
  });
  return found;
}

/**
 * Moves an item to where it was dropped, `at` counted in the document as it was before the move. Dropping it where it
 * already is, a row where rows can't go, or anything into itself (a row's own column, a logic block's own branches, or
 * those of what it holds) changes nothing.
 */
export function relocate(content: Item[], id: string, where: Drop): Item[] {
  const item = findItem(content, id);
  const from = placeOf(content, id);
  if (!item || !from) return content;
  const inside = everyItem([item]);
  if ("row" in where && inside.some((it) => it.props.id === where.row)) return content;
  if ("branch" in where && inside.some((it) => isLogic(it) && it.props.branches.some((b) => b.id === where.branch))) return content;
  let at = where.at;
  if (sameList(from, where) && at !== undefined) {
    if (at === from.at || at === from.at + 1) return content;
    if (at > from.at) at -= 1;
  }
  const next = insert(remove(content, id), { ...where, at } as Drop, item);
  // Not placed (a row where rows can't go): as it was.
  return findItem(next, id) ? next : content;
}

/* ---------- Branches of logic blocks ---------- */

export const emptyCondition = (): Condition => ({ match: "all", rules: [{ field: "", op: "is", value: "" }], liquid: "" });

/** Changes a logic block's branches with `fn`. */
function onBranches(content: Item[], id: string, fn: (branches: Branch[], l: Logic) => Branch[]): Item[] {
  return inList(content, id, (list, at) => {
    const l = list[at];
    if (!isLogic(l)) return list;
    const branches = fn(l.props.branches, l);
    if (branches === l.props.branches) return list;
    const next = [...list];
    next[at] = { ...l, props: { ...l.props, branches } } as Logic;
    return next;
  });
}

/** A new Else if (an If) or case (a Switch), before the Else or Default. Returns its id. */
export function addBranch(content: Item[], id: string, newId: () => string): { content: Item[]; branch: string } {
  const branch = newId();
  const next = onBranches(content, id, (bs, l) => {
    if (l.type === "Repeat") return bs;
    const fresh: Branch = l.type === "If" ? { id: branch, when: emptyCondition(), content: [] } : { id: branch, values: [], content: [] };
    const at = bs.findIndex((b) => b.else);
    return at < 0 ? [...bs, fresh] : [...bs.slice(0, at), fresh, ...bs.slice(at)];
  });
  return { content: next, branch };
}

/** The Else (an If) or Default (a Switch), last; none if it has one. Returns its id. */
export function addElse(content: Item[], id: string, newId: () => string): { content: Item[]; branch: string } {
  const branch = newId();
  const next = onBranches(content, id, (bs, l) => (l.type === "Repeat" || bs.some((b) => b.else) ? bs : [...bs, { id: branch, else: true, content: [] }]));
  return { content: next, branch };
}

/** Removes a branch and what it holds (undo brings it back). An If or Switch keeps at least one branch with a condition; a Repeat keeps both. */
export function removeBranch(content: Item[], id: string, branch: string): Item[] {
  return onBranches(content, id, (bs, l) => {
    const b = bs.find((x) => x.id === branch);
    if (!b || l.type === "Repeat" || (!b.else && bs.filter((x) => !x.else).length <= 1)) return bs;
    return bs.filter((x) => x !== b);
  });
}

/** Moves an Else if or case up or down among the others (the Else stays last). */
export function moveBranch(content: Item[], id: string, branch: string, by: -1 | 1): Item[] {
  return onBranches(content, id, (bs, l) => {
    const at = bs.findIndex((x) => x.id === branch);
    const to = at + by;
    if (l.type === "Repeat" || at < 0 || bs[at].else || to < 0 || to >= bs.length || bs[to].else) return bs;
    const next = [...bs];
    [next[at], next[to]] = [next[to], next[at]];
    return next;
  });
}

/** Changes a branch's condition (an If) or values (a Switch). */
export function updateBranch(content: Item[], id: string, branch: string, patch: { when?: Condition; values?: string[] }): Item[] {
  return onBranches(content, id, (bs) => (bs.some((b) => b.id === branch && !b.else) ? bs.map((b) => (b.id === branch ? { ...b, ...patch } : b)) : bs));
}

/** The logic block a branch belongs to, and the branch. */
export function branchOf(content: Item[], branch: string): { logic: Logic; branch: Branch } | null {
  for (const it of itemsIn(content)) if (isLogic(it)) for (const b of it.props.branches) if (b.id === branch) return { logic: it, branch: b };
  return null;
}
