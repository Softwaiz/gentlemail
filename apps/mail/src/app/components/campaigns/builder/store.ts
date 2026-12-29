import type { Condition, EmailDocument, Item, Words } from "@/lib/campaigns/document";
import type { TemplateProblem } from "@/lib/campaigns/problems";
import type { TestSet, TestValues } from "@/lib/campaigns/test-values";
import type { BlockKind } from "./new-block";
import type { SavedBlock } from "./types";
// Relative, with their extensions: the store's tests run this file in Node, which knows no "@/".
import { inLanguage, isLogic } from "../../../../lib/campaigns/document/index.ts";
import { type TableChange, changeCells, changeWords } from "./table.ts";
import { type Drop, itemsIn, addBranch, addElse, copiedIds, duplicate, findItem, insert, move, moveBranch, relocate, remove, removeBranch, update, updateBranch } from "./model.ts";

/*
 * What the builder's parts share (PRD 36): the design and its history, what's selected, the language being written, who
 * it's seen as, and what's going on (saving, uploading). One store per open builder, kept by BuilderProvider
 * (context.tsx). Parts read it with useBuilder and change it only through the actions here, so undo and saving never
 * miss a change. Each action starts from the latest state, never from what was last drawn. Pure, no React.
 */

export type Device = "computer" | "phone";
export type SaveState = "saved" | "saving" | "unsaved" | "failed";
/** The panel open in a sheet on a phone. */
export type PhonePanel = "add" | "layers" | "settings" | null;

/** A design and each other language's words: what's saved, and what undo goes back through. */
export type DesignState = { doc: EmailDocument; words: Record<string, Words> };

export type BuilderState = {
  /** The design now, and the steps before and after it. */
  past: DesignState[];
  now: DesignState;
  next: DesignState[];
  /** The language whose words are written, and the design in its words: what's on screen. */
  language: string;
  view: EmailDocument;
  /**
   * What the canvas draws: the view, except while words are typed into a text on the canvas. Those are on screen
   * already, in the editor, so each letter doesn't draw the whole email again; it catches up when the typing ends
   * (showTyped) or with any other change.
   */
  canvas: EmailDocument;
  selected: string | null;
  /** The branches opened by hand, by logic block; else each shows the one the person gets. */
  opened: Record<string, string>;
  /** Who it's seen as: one of the people it goes to (`who`), or test values (typed, or a kept set). */
  who: number;
  test: { set: string | null; values: TestValues } | null;
  sets: TestSet[];
  device: Device;
  left: "blocks" | "layers";
  phonePanel: PhonePanel;
  previewing: boolean;
  /** The kind of block being dragged from the Blocks panel. */
  dragging: BlockKind | null;
  saved: SaveState;
  /** Mistakes in what was last saved. */
  problems: TemplateProblem[];
  /** Saved blocks, and the one being fetched for this email. */
  kept: SavedBlock[];
  placing: string | null;
  /** What's being uploaded into (a block, or `block:property`), and the video whose picture is being fetched. */
  busy: string | null;
  fetching: string | null;
};

export type StoreSetup = {
  doc: EmailDocument;
  words: Record<string, Words>;
  defaultLanguage: string;
  selected?: string | null;
  device?: Device;
  sets?: TestSet[];
  kept?: SavedBlock[];
  problems?: TemplateProblem[];
};

/** What a language changes of a block: its words. Everything else is the layout, shared. */
const WORD_KEYS: Record<string, readonly string[]> = {
  Text: ["text"],
  Button: ["label", "href"],
  Image: ["alt"],
  Video: ["alt"],
  Card: ["alt", "heading", "text", "label", "href"],
  Quote: ["text", "name", "role"],
  Code: ["code", "caption"],
  Event: ["heading", "location", "details", "label"],
  Menu: ["items"],
  Table: ["cells"],
};

/** Changes to the same words less than this apart are one step of undo. */
export const MERGE_WITHIN = 1200;
const MAX_STEPS = 100;

// Random, so a block added after a reload never takes the id of one saved before it.
export const newId = () => crypto.randomUUID();

/** The branches around a block, by logic block: opening them puts it on the canvas. */
function branchesAround(content: Item[], id: string): Record<string, string> {
  const around: Record<string, string> = {};
  const visit = (list: Item[]): boolean =>
    list.some((it) => {
      if (it.props.id === id) return true;
      if (it.type === "Row") return [it.props.one, it.props.two, it.props.three, it.props.four].some(visit);
      if (isLogic(it))
        for (const b of it.props.branches)
          if (visit(b.content)) {
            around[it.props.id] = b.id;
            return true;
          }
      return false;
    });
  visit(content);
  return around;
}

export type BuilderStore = ReturnType<typeof createBuilderStore>;
export type BuilderActions = BuilderStore["actions"];

export function createBuilderStore(setup: StoreSetup) {
  const { defaultLanguage } = setup;
  const viewOf = (now: DesignState, language: string) => (language === defaultLanguage ? now.doc : inLanguage(now.doc, now.words[language] ?? {}));

  const now: DesignState = { doc: setup.doc, words: setup.words };
  let state: BuilderState = {
    past: [],
    now,
    next: [],
    language: defaultLanguage,
    view: now.doc,
    canvas: now.doc,
    selected: setup.selected ?? null,
    opened: setup.selected ? branchesAround(now.doc.content, setup.selected) : {},
    who: 0,
    test: null,
    sets: setup.sets ?? [],
    device: setup.device ?? "computer",
    left: "blocks",
    phonePanel: null,
    previewing: false,
    dragging: null,
    saved: "saved",
    problems: setup.problems ?? [],
    kept: setup.kept ?? [],
    placing: null,
    busy: null,
    fetching: null,
  };

  const listeners = new Set<() => void>();
  const get = () => state;
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  };
  /** Words being typed on the canvas: the change set() is making only touches those, which the canvas shows already. */
  let typing = false;
  /** Changes the state and tells whoever reads it. Nothing changed: nobody's told. */
  const set = (patch: Partial<BuilderState>) => {
    if (Object.entries(patch).every(([k, v]) => Object.is(state[k as keyof BuilderState], v))) return;
    const next = { ...state, ...patch };
    // What's on screen, made again only when the design or the language changes: a typed letter is one new view.
    if (next.now !== state.now || next.language !== state.language) {
      next.view = viewOf(next.now, next.language);
      if (!typing) next.canvas = next.view;
    }
    state = next;
    for (const fn of [...listeners]) fn();
  };

  /* ---------- The design and its history ---------- */

  let lastMerge: { key: string; at: number } | null = null;
  /**
   * The one way the design changes. `merge`: changes with the same key, close together, are one step (typing).
   * `quiet`: not a step of its own (a cropped file replacing its original), so undo never stops on it.
   */
  const change = (design: DesignState, { merge, quiet = false }: { merge?: string; quiet?: boolean } = {}, also: Partial<BuilderState> = {}) => {
    const at = Date.now();
    const join = quiet || (!!merge && lastMerge?.key === merge && at - lastMerge.at < MERGE_WITHIN);
    if (!quiet) lastMerge = merge ? { key: merge, at } : null;
    set({
      ...also,
      now: design,
      past: join ? state.past : [...state.past, state.now].slice(-MAX_STEPS),
      next: quiet ? state.next : [],
    });
  };
  const changeDoc = (doc: EmailDocument, how?: { merge?: string; quiet?: boolean }) => change({ ...state.now, doc }, how);
  const content = () => state.now.doc.content;
  const setContent = (next: Item[], how?: { merge?: string; quiet?: boolean }) => changeDoc({ ...state.now.doc, content: next }, how);
  const setWords = (id: string, patch: Words[string], merge?: string) => {
    const { language, now } = state;
    const mine = now.words[language] ?? {};
    change({ ...now, words: { ...now.words, [language]: { ...mine, [id]: { ...mine[id], ...patch } } } }, { merge });
  };
  const local = () => state.language !== defaultLanguage;

  /** Selects a block; one inside a branch opens the branches around it, so it's on the canvas. */
  const select = (id: string | null) => {
    if (id === state.selected) return;
    const around = id ? branchesAround(content(), id) : {};
    const opens = Object.entries(around).some(([logic, branch]) => state.opened[logic] !== branch);
    set({ selected: id, ...(opens && { opened: { ...state.opened, ...around } }) });
  };
  const openBranch = (logic: string, branch: string) => set({ opened: { ...state.opened, [logic]: branch } });
  /** Seen as someone else: their own branches show again. */
  const seeAs = (patch: Partial<Pick<BuilderState, "who" | "test" | "language">>) => set({ ...patch, opened: {} });

  const actions = {
    undo() {
      lastMerge = null;
      const { past, now, next } = state;
      if (past.length) set({ past: past.slice(0, -1), now: past[past.length - 1], next: [now, ...next] });
    },
    redo() {
      lastMerge = null;
      const { past, now, next } = state;
      if (next.length) set({ past: [...past, now], now: next[0], next: next.slice(1) });
    },

    /** The whole email's look, or a theme over all of it. */
    changeDoc: (fn: (doc: EmailDocument) => EmailDocument) => changeDoc(fn(state.now.doc)),

    /* Blocks */
    /** A new block at the end, selected. */
    add(item: Item) {
      setContent([...content(), item]);
      select(item.props.id);
      set({ phonePanel: null });
    },
    /** A new block where it was dropped, selected. */
    drop(item: Item, where: Drop) {
      setContent(insert(content(), where, item));
      select(item.props.id);
      set({ dragging: null });
    },
    /** A block already in the email, dragged somewhere else in it: it stays selected where it lands. */
    moveTo(id: string, where: Drop) {
      const next = relocate(content(), id, where);
      if (next !== content()) setContent(next);
      select(id);
    },
    moveBy: (id: string, by: -1 | 1) => setContent(move(content(), id, by)),
    /** A copy of a block or row, right after it, with every language's words copied to the copy's new ids. */
    duplicate(id: string) {
      const original = findItem(content(), id);
      const copy = duplicate(content(), id, newId);
      const made = findItem(copy.content, copy.id);
      const ids = original && made ? copiedIds(original, made) : new Map<string, string>();
      const words = Object.fromEntries(
        Object.entries(state.now.words).map(([language, all]) => {
          const added = Object.fromEntries([...ids].flatMap(([from, to]) => (all[from] ? [[to, all[from]]] : [])));
          return [language, Object.keys(added).length ? { ...all, ...added } : all];
        }),
      );
      lastMerge = null;
      change({ doc: { ...state.now.doc, content: copy.content }, words });
      select(copy.id);
    },
    remove(id: string) {
      setContent(remove(content(), id));
      select(null);
    },
    /** Changes a block's own properties, the same in every language. */
    changeBlock: (id: string, patch: Record<string, unknown>, how?: { merge?: string; quiet?: boolean }) => setContent(update(content(), id, patch), how),
    /** A block's settings changed: in another language, its words go to that language and the rest to the layout. */
    changeSettings(id: string, type: string, patch: Record<string, unknown>) {
      const keys = local() ? (WORD_KEYS[type] ?? []) : [];
      const mine = Object.fromEntries(Object.entries(patch).filter(([k]) => keys.includes(k)));
      const shared = Object.fromEntries(Object.entries(patch).filter(([k]) => !keys.includes(k)));
      // An image going back to whole shows its original, not the cropped file.
      if (type === "Image" && shared.fit === "contain") {
        const it = findItem(content(), id);
        if (it?.type === "Image") shared.src = it.props.original || it.props.src;
      }
      if (Object.keys(mine).length) setWords(id, mine as Words[string]);
      if (Object.keys(shared).length) setContent(update(content(), id, shared));
    },
    /**
     * A menu's links added, removed or moved in the default language: one step of undo. Each other language's words go
     * by position, so they move the same way: `order[i]` is where link i was, or -1 for a new one.
     */
    changeMenu(id: string, items: { label: string; href: string }[], order: number[]) {
      const it = findItem(content(), id);
      if (local() || it?.type !== "Menu") return;
      const words = Object.fromEntries(
        Object.entries(state.now.words).map(([language, all]) => {
          const theirs = all[id]?.items;
          return [language, theirs ? { ...all, [id]: { ...all[id], items: order.map((from) => (from >= 0 ? (theirs[from] ?? {}) : {})) } } : all];
        }),
      );
      lastMerge = null;
      change({ doc: { ...state.now.doc, content: update(content(), id, { items }) }, words });
    },
    /** The words of a text typed into on the canvas, in the language being written. The canvas isn't drawn again for them. */
    typeText(id: string, html: string) {
      typing = true;
      try {
        if (local()) setWords(id, { text: html }, `text:${state.language}:${id}`);
        else setContent(update(content(), id, { text: html }), { merge: `text:${id}` });
      } finally {
        typing = false;
      }
    },
    /** The words of one table cell typed into on the canvas, in the language being written; not drawn again either. */
    typeCell(id: string, row: number, col: number, text: string) {
      const it = findItem(content(), id);
      if (it?.type !== "Table" || !it.props.cells[row] || col >= it.props.cells[row].length) return;
      typing = true;
      try {
        const merge = `cell:${state.language}:${id}:${row}:${col}`;
        if (local()) {
          const mine = state.now.words[state.language]?.[id]?.cells ?? [];
          // The other cells keep what they had: one not translated still shows the default's words.
          const cells = it.props.cells.map((r, i) => r.map((_, j) => (i === row && j === col ? text : (mine[i]?.[j] ?? null))));
          setWords(id, { cells }, merge);
        } else {
          const cells = it.props.cells.map((r, i) => (i === row ? r.map((cell, j) => (j === col ? text : cell)) : r));
          setContent(update(content(), id, { cells }), { merge });
        }
      } finally {
        typing = false;
      }
    },
    /**
     * A table's rows or columns added, removed or moved, from the canvas: one step of undo. Only in the default
     * language, which the shape belongs to; each other language's words for it move the same way. False when it can't.
     */
    changeTable(id: string, shape: TableChange): boolean {
      const it = findItem(content(), id);
      if (local() || it?.type !== "Table") return false;
      const cells = changeCells(it.props.cells, shape);
      if (cells === it.props.cells) return false;
      const words = Object.fromEntries(
        Object.entries(state.now.words).map(([language, all]) => {
          const theirs = all[id]?.cells;
          return [language, theirs ? { ...all, [id]: { ...all[id], cells: changeWords(theirs, it.props.cells, shape) } } : all];
        }),
      );
      lastMerge = null;
      change({ doc: { ...state.now.doc, content: update(content(), id, { cells }) }, words });
      return true;
    },
    /** The typing on the canvas ended: it draws the email as it is now, the typed words filled in as they'll be sent. */
    showTyped: () => set({ canvas: state.view }),

    /* Branches of logic blocks: a new one opens, and the block stays selected. */
    addBranch(id: string) {
      const r = addBranch(content(), id, newId);
      setContent(r.content);
      openBranch(id, r.branch);
      select(id);
    },
    addElse(id: string) {
      const r = addElse(content(), id, newId);
      setContent(r.content);
      openBranch(id, r.branch);
      select(id);
    },
    changeBranch: (id: string, branch: string, patch: { when?: Condition; values?: string[] }) => setContent(updateBranch(content(), id, branch, patch), { merge: `branch:${branch}` }),
    removeBranch: (id: string, branch: string) => setContent(removeBranch(content(), id, branch)),
    moveBranch: (id: string, branch: string, by: -1 | 1) => setContent(moveBranch(content(), id, branch, by)),
    openBranch,

    /* What's shown */
    select,
    /** Picked in Layers: on a phone, its settings take the sheet's place. */
    selectLayer(id: string | null) {
      select(id);
      if (state.phonePanel === "layers") set({ phonePanel: id ? "settings" : null });
    },
    /** A branch's tab or line: it opens, and its block is selected. */
    selectBranch(logic: string, branch: string) {
      openBranch(logic, branch);
      select(logic);
    },
    setLanguage: (language: string) => set({ language }),
    seePerson: (who: number, language?: string) => seeAs({ who, test: null, ...(language && { language }) }),
    seeTest: (values: TestValues, kept: string | null, language?: string) => seeAs({ test: { set: kept, values }, ...(language && { language }) }),
    stopTest: () => seeAs({ test: null }),
    setDevice: (device: Device) => set({ device }),
    setLeft: (left: "blocks" | "layers") => set({ left }),
    setPhonePanel: (phonePanel: PhonePanel) => set({ phonePanel }),
    setPreviewing: (previewing: boolean) => set({ previewing }),
    setDragging: (dragging: BlockKind | null) => set({ dragging }),
  };

  return { get, set, subscribe, actions };
}

/** The selected block as it's on screen; null with nothing selected, or a block that's gone (undone). */
export const selectedItem = (s: BuilderState): Item | null => (s.selected ? findItem(s.view.content, s.selected) : null);

/** The logic blocks on screen. */
export const logicOf = (view: EmailDocument) => itemsIn(view.content).filter(isLogic);
