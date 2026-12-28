/*
 * A campaign's design (PRD 36): the document the builder saves, in Puck's shape. `root.props` holds the styles of
 * the whole email; `content` lists what's in it from top to bottom: rows, and blocks the full width of the email. A
 * row has one to four columns (Puck slots: `one`, `two`, `three`, `four`), each a list of blocks; rows don't go in
 * columns.
 *
 * The layout is shared by every language. The document holds the words of the campaign's default language; each other
 * version holds only its own words (`Words`), by block, and a block without them shows the default's.
 *
 * Whatever arrives (from the builder, the API or the database) goes through parseDocument() first: it refuses a block
 * it doesn't know, and keeps only the properties each block has, within their limits. Pure (no database, no Worker
 * APIs), so the tests run it directly.
 */

export const LAYOUTS = ["1", "1-1", "1-2", "2-1", "1-1-1", "1-1-1-1"] as const;
export type Layout = (typeof LAYOUTS)[number];
export const SLOTS = ["one", "two", "three", "four"] as const;
export type Slot = (typeof SLOTS)[number];
export type Align = "left" | "center" | "right";

/** Text from the editor: HTML, with the composer's formatting and {{variables}}. */
export type TextBlock = { type: "Text"; props: { id: string; text: string; align: Align } };
/** `src`: an uploaded image's id (served by the app), or an https address. `width`: percent of its column. */
export type ImageBlock = { type: "Image"; props: { id: string; src: string; alt: string; href: string; width: number; align: Align; radius: number } };
export type ButtonBlock = {
  type: "Button";
  props: { id: string; label: string; href: string; background: string; color: string; radius: number; full: boolean; align: Align };
};
export type DividerBlock = { type: "Divider"; props: { id: string; color: string; thickness: number } };
export type SpacerBlock = { type: "Spacer"; props: { id: string; height: number } };
export type Block = TextBlock | ImageBlock | ButtonBlock | DividerBlock | SpacerBlock;

/** `stack`: on a phone, its columns go one under the other (the default); off keeps them side by side. */
export type RowBlock = {
  type: "Row";
  props: { id: string; layout: Layout; stack: boolean; background: string; padding: number } & Record<Slot, Block[]>;
};
export type Item = RowBlock | Block;

export type Font = "sans" | "serif";
export type DocumentStyle = { background: string; content: string; text: string; link: string; font: Font; width: number };
export type EmailDocument = { root: { props: DocumentStyle }; content: Item[] };

/** The words one language puts in place of the default's, by block id. Everything else is shared. */
export type Words = Record<string, { text?: string; label?: string; href?: string; alt?: string }>;

export const DEFAULT_STYLE: DocumentStyle = { background: "#ffffff", content: "#ffffff", text: "#1a1a1a", link: "#1a56db", font: "sans", width: 600 };

/** Limits: what one email can hold before it's too big for inboxes anyway (Gmail clips above 102 KB). */
export const MAX_BLOCKS = 300;
const MAX_TEXT = 200_000;
const MAX_SHORT = 2_000;
const MAX_ID = 64;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = MAX_SHORT) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown, min: number, max: number, fallback: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const align = (v: unknown, fallback: Align): Align => (v === "left" || v === "center" || v === "right" ? v : fallback);
/** A colour as #rgb or #rrggbb, or the fallback. */
export const colour = (v: unknown, fallback: string) => (typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim()) ? v.trim().toLowerCase() : fallback);

class Invalid extends Error {}
const fail = (message: string): never => {
  throw new Invalid(message);
};

function leaf(raw: unknown, ids: Set<string>, where: string): Block {
  if (!isObject(raw)) return fail(`${where}: a block must be an object`);
  const p = isObject(raw.props) ? raw.props : {};
  const id = typeof p.id === "string" ? p.id.trim() : "";
  if (!id || id.length > MAX_ID) return fail(`${where}: every block needs an id (at most ${MAX_ID} characters)`);
  if (ids.has(id)) return fail(`${where}: the id "${id}" is used twice`);
  ids.add(id);
  if (ids.size > MAX_BLOCKS) return fail(`at most ${MAX_BLOCKS} blocks`);
  switch (raw.type) {
    case "Text":
      if (typeof p.text === "string" && p.text.length > MAX_TEXT) return fail(`${where}: text too long`);
      return { type: "Text", props: { id, text: str(p.text, MAX_TEXT), align: align(p.align, "left") } };
    case "Image":
      return {
        type: "Image",
        props: { id, src: str(p.src).trim(), alt: str(p.alt), href: str(p.href).trim(), width: num(p.width, 10, 100, 100), align: align(p.align, "center"), radius: num(p.radius, 0, 48, 0) },
      };
    case "Button":
      return {
        type: "Button",
        props: {
          id,
          label: str(p.label),
          href: str(p.href).trim(),
          background: colour(p.background, "#1a1a1a"),
          color: colour(p.color, "#ffffff"),
          radius: num(p.radius, 0, 48, 6),
          full: p.full === true,
          align: align(p.align, "left"),
        },
      };
    case "Divider":
      return { type: "Divider", props: { id, color: colour(p.color, "#e5e5e5"), thickness: num(p.thickness, 1, 8, 1) } };
    case "Spacer":
      return { type: "Spacer", props: { id, height: num(p.height, 4, 160, 24) } };
    case "Row":
      return fail(`${where}: a row can't go inside a column`);
    default:
      return fail(`${where}: unknown block "${String(raw.type).slice(0, 40)}"`);
  }
}

function item(raw: unknown, ids: Set<string>, where: string): Item {
  if (!isObject(raw) || raw.type !== "Row") return leaf(raw, ids, where);
  const p = isObject(raw.props) ? raw.props : {};
  const id = typeof p.id === "string" ? p.id.trim() : "";
  if (!id || id.length > MAX_ID) return fail(`${where}: every row needs an id (at most ${MAX_ID} characters)`);
  if (ids.has(id)) return fail(`${where}: the id "${id}" is used twice`);
  ids.add(id);
  // Rows count as blocks: an empty one still draws tables in every email.
  if (ids.size > MAX_BLOCKS) return fail(`at most ${MAX_BLOCKS} blocks`);
  const layout = (LAYOUTS as readonly unknown[]).includes(p.layout) ? (p.layout as Layout) : "1";
  const count = layout.split("-").length;
  const slot = (name: Slot, i: number): Block[] => {
    const list = p[name];
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) return fail(`${where}: column ${name} must be a list`);
    // Columns past the layout's (left by switching ½ ½ to one column) keep their blocks out of the email.
    if (i >= count && list.length) return fail(`${where}: a ${layout} row has no column ${name}`);
    return list.map((b, j) => leaf(b, ids, `${where}, column ${i + 1}, block ${j + 1}`));
  };
  return {
    type: "Row",
    props: {
      id,
      layout,
      stack: p.stack !== false,
      background: colour(p.background, ""),
      padding: num(p.padding, 0, 64, 0),
      one: slot("one", 0),
      two: slot("two", 1),
      three: slot("three", 2),
      four: slot("four", 3),
    },
  };
}

/** Checks and normalises a document: the one way into the renderer and the database. */
export function parseDocument(raw: unknown): Parsed<EmailDocument> {
  try {
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        return { ok: false, error: "not JSON" };
      }
    }
    if (!isObject(raw)) return { ok: false, error: "a document must be an object" };
    if (!Array.isArray(raw.content)) return { ok: false, error: "content must be a list" };
    if (raw.content.length > MAX_BLOCKS) return { ok: false, error: `at most ${MAX_BLOCKS} blocks` };
    const r = isObject(raw.root) && isObject(raw.root.props) ? raw.root.props : {};
    const root: DocumentStyle = {
      background: colour(r.background, DEFAULT_STYLE.background),
      content: colour(r.content, DEFAULT_STYLE.content),
      text: colour(r.text, DEFAULT_STYLE.text),
      link: colour(r.link, DEFAULT_STYLE.link),
      font: r.font === "serif" ? "serif" : "sans",
      width: num(r.width, 480, 720, DEFAULT_STYLE.width),
    };
    const ids = new Set<string>();
    const content = raw.content.map((b, i) => item(b, ids, `block ${i + 1}`));
    return { ok: true, value: { root: { props: root }, content } };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}

/** Checks one language's words: only the fields that change per language, as strings. */
export function parseWords(raw: unknown): Parsed<Words> {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: {} };
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ok: false, error: "not JSON" };
    }
  }
  if (!isObject(raw)) return { ok: false, error: "words must be an object" };
  const out: Words = {};
  for (const [id, w] of Object.entries(raw).slice(0, MAX_BLOCKS)) {
    if (!isObject(w) || id.length > MAX_ID) continue;
    const entry: Words[string] = {};
    if (typeof w.text === "string") entry.text = w.text.slice(0, MAX_TEXT);
    for (const k of ["label", "href", "alt"] as const) if (typeof w[k] === "string") entry[k] = (w[k] as string).slice(0, MAX_SHORT);
    out[id] = entry;
  }
  return { ok: true, value: out };
}

/** Every block, rows' columns included, in reading order. */
export function blocksOf(doc: EmailDocument): Block[] {
  return doc.content.flatMap((it) => (it.type === "Row" ? SLOTS.slice(0, it.props.layout.split("-").length).flatMap((s) => it.props[s]) : [it]));
}

/** The document in one language: its words in place of the default's, where it has them. */
export function inLanguage(doc: EmailDocument, words: Words): EmailDocument {
  const swap = (b: Block): Block => {
    const w = Object.hasOwn(words, b.props.id) ? words[b.props.id] : undefined;
    if (!w) return b;
    if (b.type === "Text" && w.text !== undefined) return { ...b, props: { ...b.props, text: w.text } };
    if (b.type === "Button") return { ...b, props: { ...b.props, label: w.label ?? b.props.label, href: w.href ?? b.props.href } };
    if (b.type === "Image" && w.alt !== undefined) return { ...b, props: { ...b.props, alt: w.alt } };
    return b;
  };
  return {
    root: doc.root,
    content: doc.content.map((it) =>
      it.type === "Row" ? { ...it, props: { ...it.props, one: it.props.one.map(swap), two: it.props.two.map(swap), three: it.props.three.map(swap), four: it.props.four.map(swap) } } : swap(it),
    ),
  };
}
