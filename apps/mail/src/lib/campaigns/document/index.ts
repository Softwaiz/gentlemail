/*
 * A campaign's design (PRD 36): the document the builder saves, in Puck's shape. `root.props` holds the styles of
 * the whole email; `content` lists what's in it from top to bottom: rows, and blocks the full width of the email. A
 * row has one to four columns (Puck slots: `one`, `two`, `three`, `four`), each a list of blocks; rows don't go in
 * columns.
 *
 * Logic (PRD 37, amended): If, Switch and Repeat are blocks that hold blocks, in branches. They go anywhere a block
 * goes; a branch holds what the list around them can hold (rows too between rows, only blocks in a column), and other
 * logic blocks, nested up to MAX_DEPTH. Any block or row can also carry `when`, a condition of its own ("Show if").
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

/** Space above and below a block or a row, in px, on top of its own. */
export type Around = { above: number; below: number };
export type Shape = "original" | "1:1" | "4:3" | "3:2" | "16:9" | "2:1";
export const SHAPES: readonly Shape[] = ["original", "1:1", "4:3", "3:2", "16:9", "2:1"];

/**
 * Text from the editor: HTML, with the composer's formatting and {{variables}}. A text that is one heading alone is the
 * builder's Heading block. `size` 0 and `color` "" follow the whole email (a heading, its level's size).
 */
export type TextBlock = { type: "Text"; props: { id: string; text: string; align: Align; size: number; color: string } & Around };
/**
 * `src`: an uploaded image's id (served by the app), or an https address. `width`: percent of its column.
 * Email apps don't crop: `cover` is a file cropped in the browser to `shape` around `focus`, uploaded as `src`, and
 * `original` keeps the file it was cropped from, to crop again. `contain` shows `src` whole, on `background` with
 * `padding` around it.
 */
export type ImageBlock = {
  type: "Image";
  props: {
    id: string;
    src: string;
    alt: string;
    href: string;
    width: number;
    align: Align;
    radius: number;
    fit: "contain" | "cover";
    shape: Shape;
    focus: { x: number; y: number };
    original: string;
    background: string;
    padding: number;
  } & Around;
};
/** `full` is `width === "full"`, kept for documents written before widths. Outline: no fill, `background` is the border and the text is `color`. */
export type ButtonBlock = {
  type: "Button";
  props: {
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
  } & Around;
};
export type DividerBlock = { type: "Divider"; props: { id: string; color: string; thickness: number } & Around };
export type SpacerBlock = { type: "Spacer"; props: { id: string; height: number } };
/**
 * A video: its picture (`src`, the thumbnail with a play mark, made in the browser from `original`, the thumbnail
 * itself) linking to `url` (YouTube, Vimeo, any https page). Email apps don't play videos inside an email.
 */
export type VideoBlock = { type: "Video"; props: { id: string; url: string; src: string; original: string; alt: string; width: number; align: Align; radius: number } & Around };
export const NETWORKS = ["facebook", "instagram", "x", "linkedin", "youtube", "tiktok", "threads", "bluesky", "mastodon", "pinterest", "github", "website", "email"] as const;
export type Network = (typeof NETWORKS)[number];
/** Icons we ship (`/email/social/<network>-<style>.png`), each linking to a page; `email` takes a mailto: address. */
export type SocialBlock = { type: "Social"; props: { id: string; links: { network: Network; href: string }[]; size: number; gap: number; align: Align; style: "colour" | "dark" | "light" } & Around };
/** A row of text links: Shop · Blog · Contact. */
export type MenuBlock = { type: "Menu"; props: { id: string; items: { label: string; href: string }[]; align: Align; color: string; size: number; separator: "dot" | "bar" | "none"; bold: boolean } & Around };
/** An image, a heading, a text and a button as one piece: what product grids and article lists are made of. `text` is plain, its line breaks kept. */
export type CardBlock = {
  type: "Card";
  props: {
    id: string;
    src: string;
    alt: string;
    heading: string;
    text: string;
    label: string;
    href: string;
    align: Align;
    background: string;
    color: string;
    padding: number;
    radius: number;
    buttonBackground: string;
    buttonColor: string;
  } & Around;
};
/** A testimonial: its words, who said them, and an optional round photo. */
export type QuoteBlock = { type: "Quote"; props: { id: string; text: string; name: string; role: string; src: string; align: Align; color: string; accent: string; size: number } & Around };
/** Rows and columns of text, the first row a header when `header`. Every row has as many cells as the first. */
export type TableBlock = { type: "Table"; props: { id: string; cells: string[][]; header: boolean; stripes: boolean; border: string; size: number; align: Align } & Around };
/** A code or coupon, large in a dashed box, with a line above it. */
export type CodeBlock = { type: "Code"; props: { id: string; code: string; caption: string; color: string; background: string; border: string; size: number } & Around };
/**
 * An event (PRD 36, phase 5): what, when, where, and an "Add to calendar" button to an .ics file the app serves.
 * `start` and `end` are the wall time where it happens (`YYYY-MM-DDTHH:mm`) in `timezone` (an IANA name). `details`
 * is plain text, its line breaks kept.
 */
export type EventBlock = {
  type: "Event";
  props: {
    id: string;
    heading: string;
    start: string;
    end: string;
    timezone: string;
    location: string;
    details: string;
    label: string;
    align: Align;
    background: string;
    color: string;
    buttonBackground: string;
    buttonColor: string;
    radius: number;
  } & Around;
};
export type Block = TextBlock | ImageBlock | ButtonBlock | DividerBlock | SpacerBlock | VideoBlock | SocialBlock | MenuBlock | CardBlock | QuoteBlock | TableBlock | CodeBlock | EventBlock;

/* ---------- Logic (PRD 37) ---------- */

/** How a rule compares a field with its value. `empty` and `not_empty` take no value. */
export const OPS = ["is", "is_not", "contains", "empty", "not_empty", "gt", "lt", "gte", "lte"] as const;
export type Op = (typeof OPS)[number];
export const NO_VALUE: readonly Op[] = ["empty", "not_empty"];
/** `field` is a path in the person's data (`plan`, `address.city`, `item.price` inside a Repeat). */
export type Rule = { field: string; op: Op; value: string };
/** The rules, all or any of them true; or, when `liquid` isn't empty, that Liquid expression instead (written by hand). */
export type Condition = { match: "all" | "any"; rules: Rule[]; liquid: string };
/**
 * A branch of a logic block and what it holds. An If's branches have `when` (If, then Else if), a Switch's cases have
 * `values`; the branch with `else` is the If's Else, the Switch's Default or the Repeat's "If the list is empty", and
 * is always last.
 */
export type Branch = { id: string; else?: true; when?: Condition; values?: string[]; content: Item[] };
/** Each person gets the first branch whose condition holds, else the Else, else nothing. */
export type IfBlock = { type: "If"; props: { id: string; branches: Branch[] } & Around };
/** Each person gets the case whose values hold `field`'s value, else the Default, else nothing. */
export type SwitchBlock = { type: "Switch"; props: { id: string; field: string; branches: Branch[] } & Around };
/**
 * The first branch drawn once for each item of the list at `list` (at most `limit`, 0 for all), the item named `as`
 * inside it, with `forloop`; the second (else) when the list is empty.
 */
export type RepeatBlock = { type: "Repeat"; props: { id: string; list: string; as: string; limit: number; branches: Branch[] } & Around };
export type Logic = IfBlock | SwitchBlock | RepeatBlock;
export const LOGIC_TYPES = ["If", "Switch", "Repeat"] as const;
export const isLogic = (it: { type: string }): it is Logic => (LOGIC_TYPES as readonly string[]).includes(it.type);
/** What a column holds: blocks, and logic blocks. */
export type Piece = Block | Logic;

/**
 * `stack`: on a phone, its columns go one under the other (the default); off keeps them side by side. `split`: each
 * column's share in percent (adding up to 100, one per column of `layout`). `bleed`: the background runs the window's
 * width, the content stays centred. `reverse`: stacked bottom column first. `hide`: on phones or on computers (best
 * effort: some Gmail apps ignore it).
 */
export type RowBlock = {
  type: "Row";
  props: {
    id: string;
    layout: Layout;
    stack: boolean;
    background: string;
    /** A background picture (an uploaded image's id), over `background`, which shows where it doesn't (Outlook). */
    image: string;
    padding: number;
    split: number[];
    gap: number;
    valign: "top" | "middle" | "bottom";
    bleed: boolean;
    reverse: boolean;
    hide: "none" | "phone" | "computer";
    radius: number;
  } & Around &
    Record<Slot, Piece[]>;
};
export type Item = RowBlock | Piece;

export type Font = "sans" | "serif";
/** `viewOnline`: a "View it in your browser" link above the email, to each person's own web version. */
export type DocumentStyle = { background: string; content: string; text: string; link: string; font: Font; width: number; viewOnline: boolean };
export type EmailDocument = { root: { props: DocumentStyle }; content: Item[] };

/** The words one language puts in place of the default's, by block id. Everything else is shared. */
export type Words = Record<
  string,
  {
    text?: string;
    label?: string;
    href?: string;
    alt?: string;
    heading?: string;
    name?: string;
    role?: string;
    caption?: string;
    code?: string;
    /** An event's place and details. */
    location?: string;
    details?: string;
    /** A menu's links, in order. */
    items?: { label?: string; href?: string }[];
    /** A cell that's null (or missing) isn't translated: it shows the default's words. */
    cells?: (string | null)[][];
  }
>;

export const DEFAULT_STYLE: DocumentStyle = { background: "#ffffff", content: "#ffffff", text: "#1a1a1a", link: "#1a56db", font: "sans", width: 600, viewOnline: false };

/** Limits: what one email can hold before it's too big for inboxes anyway (Gmail clips above 102 KB). */
export const MAX_BLOCKS = 300;
const MAX_TEXT = 200_000;
const MAX_SHORT = 2_000;
const MAX_ID = 64;
const MAX_LINKS = 12;
const MAX_ROWS = 30;
const MAX_COLS = 6;
/** Logic blocks inside logic blocks: as deep as anyone can still follow. */
export const MAX_DEPTH = 6;
const MAX_BRANCHES = 20;
const MAX_RULES = 10;
const MAX_VALUES = 20;
/** A path in a person's data: names joined by dots, a number for a list's item. */
const PATH = /^[A-Za-z_][\w]*(\.[\w]+)*$/;
const NAME = /^[A-Za-z_]\w*$/;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = MAX_SHORT) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown, min: number, max: number, fallback: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const align = (v: unknown, fallback: Align): Align => (v === "left" || v === "center" || v === "right" ? v : fallback);
const oneOf = <T extends string>(v: unknown, all: readonly T[], fallback: T): T => ((all as readonly unknown[]).includes(v) ? (v as T) : fallback);
const around = (p: Record<string, unknown>): Around => ({ above: num(p.above, 0, 96, 0), below: num(p.below, 0, 96, 0) });

/** A layout's ready shares: 1-2 is a third and two thirds, adding up to 100. */
export function layoutSplit(layout: Layout): number[] {
  const parts = layout.split("-").map(Number);
  const total = parts.reduce((a, b) => a + b, 0);
  const shares = parts.map((n) => Math.round((n / total) * 100));
  shares[shares.length - 1] += 100 - shares.reduce((a, b) => a + b, 0);
  return shares;
}

/** A row's split: one share per column, each at least 10, adding up to 100; otherwise the layout's own. */
function split(v: unknown, layout: Layout): number[] {
  const count = layout.split("-").length;
  if (!Array.isArray(v) || v.length !== count || !v.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 10 && n <= 100)) return layoutSplit(layout);
  return v.reduce((a: number, b: number) => a + b, 0) === 100 ? (v as number[]) : layoutSplit(layout);
}
/** A colour as #rgb or #rrggbb, or the fallback. */
export const colour = (v: unknown, fallback: string) => (typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim()) ? v.trim().toLowerCase() : fallback);

/** A wall time, `YYYY-MM-DDTHH:mm` (seconds dropped), or '' when it isn't one. */
const wallTime = (v: unknown) => {
  const m = typeof v === "string" ? /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(v.trim()) : null;
  return m && !Number.isNaN(Date.parse(`${m[1]}T${m[2]}:00Z`)) ? `${m[1]}T${m[2]}` : "";
};
/** An IANA time zone the runtime knows, or UTC. */
const timeZone = (v: unknown) => {
  if (typeof v !== "string" || !v || v.length > 64) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return v;
  } catch {
    return "UTC";
  }
};

class Invalid extends Error {}
const fail = (message: string): never => {
  throw new Invalid(message);
};

/** A condition as written, its rules kept even unfinished (the builder shows what's missing). */
function condition(v: unknown): Condition {
  const c = isObject(v) ? v : {};
  const rules = (Array.isArray(c.rules) ? c.rules : [])
    .filter(isObject)
    .slice(0, MAX_RULES)
    .map((r) => ({ field: str(r.field, MAX_ID).trim(), op: oneOf(r.op, OPS, "is"), value: str(r.value, 200) }));
  return { match: c.match === "any" ? "any" : "all", rules, liquid: str(c.liquid, 1_000).trim() };
}
/** A block's or row's own "Show if": kept only when it says something. */
function showIf(p: Record<string, unknown>): { when?: Condition } {
  if (!isObject(p.when)) return {};
  const when = condition(p.when);
  return when.rules.length || when.liquid ? { when } : {};
}

function leaf(raw: unknown, ids: Set<string>, where: string): Block {
  const b = leafBody(raw, ids, where);
  const given = (raw as { props?: unknown }).props;
  const when = showIf(isObject(given) ? given : {});
  return when.when ? ({ ...b, props: { ...b.props, ...when } } as Block) : b;
}

function leafBody(raw: unknown, ids: Set<string>, where: string): Block {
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
      return { type: "Text", props: { id, text: str(p.text, MAX_TEXT), align: align(p.align, "left"), size: p.size ? num(p.size, 10, 64, 0) : 0, color: colour(p.color, ""), ...around(p) } };
    case "Image": {
      const f = isObject(p.focus) ? p.focus : {};
      const src = str(p.src).trim();
      return {
        type: "Image",
        props: {
          id,
          src,
          alt: str(p.alt),
          href: str(p.href).trim(),
          width: num(p.width, 10, 100, 100),
          align: align(p.align, "center"),
          radius: num(p.radius, 0, 48, 0),
          fit: p.fit === "cover" ? "cover" : "contain",
          shape: oneOf(p.shape, SHAPES, "original"),
          focus: { x: num(f.x, 0, 100, 50), y: num(f.y, 0, 100, 50) },
          original: str(p.original).trim() || src,
          background: colour(p.background, ""),
          padding: num(p.padding, 0, 48, 0),
          ...around(p),
        },
      };
    }
    case "Button": {
      const width = oneOf(p.width, ["fit", "full", "fixed"] as const, p.full === true ? "full" : "fit");
      return {
        type: "Button",
        props: {
          id,
          label: str(p.label),
          href: str(p.href).trim(),
          background: colour(p.background, "#1a1a1a"),
          color: colour(p.color, "#ffffff"),
          radius: num(p.radius, 0, 48, 6),
          full: width === "full",
          align: align(p.align, "left"),
          width,
          fixed: num(p.fixed, 40, 600, 200),
          size: oneOf(p.size, ["sm", "md", "lg"] as const, "md"),
          style: p.style === "outline" ? "outline" : "filled",
          borderWidth: num(p.borderWidth, 1, 4, 2),
          ...around(p),
        },
      };
    }
    case "Divider":
      return { type: "Divider", props: { id, color: colour(p.color, "#e5e5e5"), thickness: num(p.thickness, 1, 8, 1), ...around(p) } };
    case "Spacer":
      return { type: "Spacer", props: { id, height: num(p.height, 4, 160, 24) } };
    case "Video": {
      const src = str(p.src).trim();
      return {
        type: "Video",
        props: { id, url: str(p.url).trim(), src, original: str(p.original).trim() || src, alt: str(p.alt), width: num(p.width, 10, 100, 100), align: align(p.align, "center"), radius: num(p.radius, 0, 48, 0), ...around(p) },
      };
    }
    case "Social": {
      const links = (Array.isArray(p.links) ? p.links : [])
        .filter(isObject)
        .slice(0, MAX_LINKS)
        .map((l) => ({ network: oneOf(l.network, NETWORKS, "website"), href: str(l.href).trim() }));
      return {
        type: "Social",
        props: { id, links, size: num(p.size, 20, 48, 32), gap: num(p.gap, 0, 32, 12), align: align(p.align, "center"), style: oneOf(p.style, ["colour", "dark", "light"] as const, "colour"), ...around(p) },
      };
    }
    case "Menu": {
      const items = (Array.isArray(p.items) ? p.items : [])
        .filter(isObject)
        .slice(0, MAX_LINKS)
        .map((l) => ({ label: str(l.label, 200), href: str(l.href).trim() }));
      return {
        type: "Menu",
        props: { id, items, align: align(p.align, "center"), color: colour(p.color, ""), size: num(p.size, 11, 22, 14), separator: oneOf(p.separator, ["dot", "bar", "none"] as const, "dot"), bold: p.bold === true, ...around(p) },
      };
    }
    case "Card":
      return {
        type: "Card",
        props: {
          id,
          src: str(p.src).trim(),
          alt: str(p.alt),
          heading: str(p.heading, 500),
          text: str(p.text, 5_000),
          label: str(p.label, 200),
          href: str(p.href).trim(),
          align: align(p.align, "left"),
          background: colour(p.background, ""),
          color: colour(p.color, ""),
          padding: num(p.padding, 0, 48, 0),
          radius: num(p.radius, 0, 32, 0),
          buttonBackground: colour(p.buttonBackground, "#1a1a1a"),
          buttonColor: colour(p.buttonColor, "#ffffff"),
          ...around(p),
        },
      };
    case "Quote":
      return {
        type: "Quote",
        props: {
          id,
          text: str(p.text, 5_000),
          name: str(p.name, 200),
          role: str(p.role, 200),
          src: str(p.src).trim(),
          align: align(p.align, "left"),
          color: colour(p.color, ""),
          accent: colour(p.accent, "#e5e5e5"),
          size: num(p.size, 14, 28, 18),
          ...around(p),
        },
      };
    case "Table": {
      const raw = (Array.isArray(p.cells) ? p.cells : []).filter(Array.isArray).slice(0, MAX_ROWS) as unknown[][];
      const cols = Math.min(MAX_COLS, Math.max(1, ...raw.map((r) => r.length)));
      const cells = raw.map((r) => Array.from({ length: cols }, (_, i) => str(r[i], 500)));
      return {
        type: "Table",
        props: { id, cells, header: p.header !== false, stripes: p.stripes === true, border: colour(p.border, "#e5e5e5"), size: num(p.size, 12, 18, 14), align: align(p.align, "left"), ...around(p) },
      };
    }
    case "Code":
      return {
        type: "Code",
        props: {
          id,
          code: str(p.code, 100),
          caption: str(p.caption, 300),
          color: colour(p.color, ""),
          background: colour(p.background, "#f6f6f4"),
          border: colour(p.border, "#b4b9b1"),
          size: num(p.size, 16, 40, 24),
          ...around(p),
        },
      };
    case "Event":
      return {
        type: "Event",
        props: {
          id,
          heading: str(p.heading, 300),
          start: wallTime(p.start),
          end: wallTime(p.end),
          timezone: timeZone(p.timezone),
          location: str(p.location, 500),
          details: str(p.details, 2000),
          label: str(p.label, 80),
          align: align(p.align, "left"),
          background: colour(p.background, "#f6f6f4"),
          color: colour(p.color, ""),
          buttonBackground: colour(p.buttonBackground, "#1a1a1a"),
          buttonColor: colour(p.buttonColor, "#ffffff"),
          radius: num(p.radius, 0, 32, 8),
          ...around(p),
        },
      };
    case "Row":
      return fail(`${where}: a row can't go inside a column`);
    default:
      return fail(`${where}: unknown block "${String(raw.type).slice(0, 40)}"`);
  }
}

/** A new id for a branch written without one (the API's), never one already taken. */
function branchId(owner: string, i: number, ids: Set<string>): string {
  let id = `${owner}-${i + 1}`.slice(0, MAX_ID);
  for (let n = 2; ids.has(id); n++) id = `${owner}-${i + 1}-${n}`.slice(-MAX_ID);
  return id;
}

/**
 * A logic block. `rows`: whether its branches can hold rows (it's between rows, not in a column). `depth`: how many
 * logic blocks it's inside.
 */
function logic(raw: Record<string, unknown>, ids: Set<string>, where: string, rows: boolean, depth: number): Logic {
  if (depth >= MAX_DEPTH) return fail(`${where}: logic blocks go at most ${MAX_DEPTH} inside each other`);
  const p = isObject(raw.props) ? raw.props : {};
  const id = typeof p.id === "string" ? p.id.trim() : "";
  if (!id || id.length > MAX_ID) return fail(`${where}: every block needs an id (at most ${MAX_ID} characters)`);
  if (ids.has(id)) return fail(`${where}: the id "${id}" is used twice`);
  ids.add(id);
  // Logic blocks and their branches count as blocks, as rows do: empty ones can't be added without end.
  if (ids.size > MAX_BLOCKS) return fail(`at most ${MAX_BLOCKS} blocks`);
  const given = (Array.isArray(p.branches) ? p.branches : []).filter(isObject).slice(0, MAX_BRANCHES);
  const branch = (b: Record<string, unknown> | undefined, i: number, extra: Omit<Branch, "id" | "content">): Branch => {
    const own = b && typeof b.id === "string" ? b.id.trim() : "";
    if (own.length > MAX_ID) return fail(`${where}, branch ${i + 1}: a branch's id is at most ${MAX_ID} characters`);
    if (own && ids.has(own)) return fail(`${where}, branch ${i + 1}: the id "${own}" is used twice`);
    const bid = own || branchId(id, i, ids);
    ids.add(bid);
    if (ids.size > MAX_BLOCKS) return fail(`at most ${MAX_BLOCKS} blocks`);
    const list = b && Array.isArray(b.content) ? b.content : [];
    const content = list.map((x, j) => {
      const w = `${where}, branch ${i + 1}, block ${j + 1}`;
      return rows ? item(x, ids, w, depth + 1) : piece(x, ids, w, depth + 1);
    });
    return { id: bid, ...extra, content };
  };
  const rest = given.filter((b) => b.else !== true);
  const otherwise = given.find((b) => b.else === true);
  const type = raw.type as Logic["type"];
  if (type === "If") {
    const branches = (rest.length ? rest : [undefined]).map((b, i) => branch(b, i, { when: condition(b?.when) }));
    if (otherwise) branches.push(branch(otherwise, branches.length, { else: true }));
    return { type, props: { id, branches, ...around(p) } };
  }
  if (type === "Switch") {
    const values = (b: Record<string, unknown> | undefined) =>
      (b && Array.isArray(b.values) ? b.values : [])
        .map((v) => (typeof v === "number" ? String(v) : str(v, 200).trim()))
        .filter(Boolean)
        .slice(0, MAX_VALUES);
    const branches = (rest.length ? rest : [undefined]).map((b, i) => branch(b, i, { values: values(b) }));
    if (otherwise) branches.push(branch(otherwise, branches.length, { else: true }));
    return { type, props: { id, field: str(p.field, MAX_ID).trim(), branches, ...around(p) } };
  }
  const name = typeof p.as === "string" && NAME.test(p.as.trim()) && !RESERVED.includes(p.as.trim()) ? p.as.trim().slice(0, 32) : "item";
  const branches = [branch(rest[0], 0, {}), branch(otherwise, 1, { else: true })];
  return { type: "Repeat", props: { id, list: str(p.list, MAX_ID).trim(), as: name, limit: num(p.limit, 0, 1_000, 0), branches, ...around(p) } };
}
/** Names a Repeat's item can't take: they're each person's own. */
const RESERVED = ["email", "first_name", "last_name", "language", "forloop"];

/** What a column holds: a block, or a logic block holding blocks. */
function piece(raw: unknown, ids: Set<string>, where: string, depth: number): Piece {
  if (isObject(raw) && isLogic(raw as { type: string })) return logic(raw, ids, where, false, depth);
  return leaf(raw, ids, where);
}

function item(raw: unknown, ids: Set<string>, where: string, depth = 0): Item {
  if (isObject(raw) && isLogic(raw as { type: string })) return logic(raw, ids, where, true, depth);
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
  const slot = (name: Slot, i: number): Piece[] => {
    const list = p[name];
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) return fail(`${where}: column ${name} must be a list`);
    // Columns past the layout's (left by switching ½ ½ to one column) keep their blocks out of the email.
    if (i >= count && list.length) return fail(`${where}: a ${layout} row has no column ${name}`);
    return list.map((b, j) => piece(b, ids, `${where}, column ${i + 1}, block ${j + 1}`, depth));
  };
  return {
    type: "Row",
    props: {
      id,
      layout,
      stack: p.stack !== false,
      background: colour(p.background, ""),
      image: str(p.image, 200).trim(),
      padding: num(p.padding, 0, 64, 0),
      split: split(p.split, layout),
      gap: num(p.gap, 0, 48, 16),
      valign: oneOf(p.valign, ["top", "middle", "bottom"] as const, "top"),
      bleed: p.bleed === true,
      reverse: p.reverse === true,
      hide: oneOf(p.hide, ["none", "phone", "computer"] as const, "none"),
      radius: num(p.radius, 0, 32, 0),
      ...around(p),
      ...showIf(p),
      one: slot("one", 0),
      two: slot("two", 1),
      three: slot("three", 2),
      four: slot("four", 3),
    },
  };
}

/** One new item, its settings filled in: for the builder's new blocks. Throws on a block it doesn't know. */
export function newItem(raw: { type: string; props: Record<string, unknown> & { id: string } }): Item {
  return item(raw, new Set(), "new block");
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
      viewOnline: r.viewOnline === true,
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
    for (const k of ["label", "href", "alt", "heading", "name", "role", "caption", "code", "location", "details"] as const) if (typeof w[k] === "string") entry[k] = (w[k] as string).slice(0, MAX_SHORT);
    if (Array.isArray(w.items))
      entry.items = w.items.slice(0, MAX_LINKS).map((l) => (isObject(l) ? { ...(typeof l.label === "string" && { label: l.label.slice(0, 200) }), ...(typeof l.href === "string" && { href: l.href.slice(0, MAX_SHORT) }) } : {}));
    if (Array.isArray(w.cells)) entry.cells = w.cells.slice(0, MAX_ROWS).map((r) => (Array.isArray(r) ? r.slice(0, MAX_COLS).map((c) => (typeof c === "string" ? c.slice(0, 500) : null)) : []));
    out[id] = entry;
  }
  return { ok: true, value: out };
}

/** A row's columns that its layout shows (switching to fewer columns empties the others). */
export const columnsOf = (row: RowBlock): Piece[][] => SLOTS.slice(0, row.props.layout.split("-").length).map((s) => row.props[s]);

/** Every row, block and logic block, in reading order: inside rows' columns and every branch. */
export function everyItem(content: Item[]): Item[] {
  return content.flatMap((it): Item[] => [
    it,
    ...(it.type === "Row" ? columnsOf(it).flatMap((c) => everyItem(c)) : isLogic(it) ? it.props.branches.flatMap((b) => everyItem(b.content)) : []),
  ]);
}

/** Every block (not rows or logic blocks), rows' columns and every branch included, in reading order. */
export function blocksOf(doc: EmailDocument): Block[] {
  return everyItem(doc.content).filter((it): it is Block => it.type !== "Row" && !isLogic(it));
}

/**
 * The content with `fn` applied to every item, deepest first: a row or logic block reaches `fn` with what it holds
 * already changed. What `fn` gives back for a row or logic block replaces it whole.
 */
export function mapItems(content: Item[], fn: (it: Item) => Item): Item[] {
  return content.map((it) => {
    if (it.type === "Row") {
      const q = it.props;
      return fn({ ...it, props: { ...q, one: mapItems(q.one, fn) as Piece[], two: mapItems(q.two, fn) as Piece[], three: mapItems(q.three, fn) as Piece[], four: mapItems(q.four, fn) as Piece[] } });
    }
    if (isLogic(it)) return fn({ ...it, props: { ...it.props, branches: it.props.branches.map((b) => ({ ...b, content: mapItems(b.content, fn) })) } } as Logic);
    return fn(it);
  });
}

/** A copy of an item with new ids throughout: its own, its columns' and branches' blocks, and its branches'. */
export function withNewIds<T extends Item>(it: T, newId: () => string): T {
  const props = { ...it.props, id: newId() } as Record<string, unknown>;
  if (it.type === "Row") for (const s of SLOTS) props[s] = (it.props as RowBlock["props"])[s].map((x) => withNewIds(x, newId));
  if (isLogic(it)) props.branches = it.props.branches.map((b) => ({ ...b, id: newId(), content: b.content.map((x) => withNewIds(x, newId)) }));
  return { ...it, props } as T;
}

/** The document in one language: its words in place of the default's, where it has them. */
export function inLanguage(doc: EmailDocument, words: Words): EmailDocument {
  const swap = (b: Block): Block => {
    const w = Object.hasOwn(words, b.props.id) ? words[b.props.id] : undefined;
    if (!w) return b;
    if (b.type === "Text" && w.text !== undefined) return { ...b, props: { ...b.props, text: w.text } };
    if (b.type === "Button") return { ...b, props: { ...b.props, label: w.label ?? b.props.label, href: w.href ?? b.props.href } };
    if ((b.type === "Image" || b.type === "Video") && w.alt !== undefined) return { ...b, props: { ...b.props, alt: w.alt } } as Block;
    if (b.type === "Card") {
      const q = b.props;
      return { ...b, props: { ...q, alt: w.alt ?? q.alt, heading: w.heading ?? q.heading, text: w.text ?? q.text, label: w.label ?? q.label, href: w.href ?? q.href } };
    }
    if (b.type === "Quote") return { ...b, props: { ...b.props, text: w.text ?? b.props.text, name: w.name ?? b.props.name, role: w.role ?? b.props.role } };
    if (b.type === "Event") {
      const q = b.props;
      return { ...b, props: { ...q, heading: w.heading ?? q.heading, location: w.location ?? q.location, details: w.details ?? q.details, label: w.label ?? q.label } };
    }
    if (b.type === "Code") return { ...b, props: { ...b.props, code: w.code ?? b.props.code, caption: w.caption ?? b.props.caption } };
    // A menu's and a table's words go by position; one the language doesn't have keeps the default's.
    if (b.type === "Menu" && w.items)
      return { ...b, props: { ...b.props, items: b.props.items.map((it, i) => ({ label: w.items?.[i]?.label ?? it.label, href: w.items?.[i]?.href ?? it.href })) } };
    if (b.type === "Table" && w.cells) return { ...b, props: { ...b.props, cells: b.props.cells.map((r, i) => r.map((c, j) => w.cells?.[i]?.[j] ?? c)) } };
    return b;
  };
  return { root: doc.root, content: mapItems(doc.content, (it) => (it.type === "Row" || isLogic(it) ? it : swap(it))) };
}

/**
 * The words the builder saves: every language the campaign is written in other than its default, those with no words
 * now included (empty), so a translation typed and then undone is saved empty rather than left as it was. Not one in
 * `unreadable`, whose words on the server can't be read, unless it was written in the builder since.
 */
export function wordsToSave(words: Record<string, Words>, languages: string[], defaultLanguage: string, unreadable: string[] = []): Record<string, Words> {
  // A language whose saved words couldn't be read isn't saved empty: it stays as it is (and stops sending) until it's written again.
  return { ...Object.fromEntries(languages.filter((l) => l !== defaultLanguage && !unreadable.includes(l)).map((l) => [l, {}])), ...words };
}

/** The words a document holds, as another language would keep them: what inLanguage puts back, block by block. */
export function wordsOfDocument(doc: EmailDocument): Words {
  const out: Words = {};
  for (const b of blocksOf(doc)) {
    const p = b.props;
    const w =
      b.type === "Text" ? { text: b.props.text }
      : b.type === "Button" ? { label: b.props.label, href: b.props.href }
      : b.type === "Image" || b.type === "Video" ? { alt: b.props.alt }
      : b.type === "Card" ? { alt: b.props.alt, heading: b.props.heading, text: b.props.text, label: b.props.label, href: b.props.href }
      : b.type === "Quote" ? { text: b.props.text, name: b.props.name, role: b.props.role }
      : b.type === "Event" ? { heading: b.props.heading, location: b.props.location, details: b.props.details, label: b.props.label }
      : b.type === "Code" ? { code: b.props.code, caption: b.props.caption }
      : b.type === "Menu" ? { items: b.props.items.map((it) => ({ label: it.label, href: it.href })) }
      : b.type === "Table" ? { cells: b.props.cells.map((r) => [...r]) }
      : null;
    if (w) out[p.id] = w;
  }
  return out;
}

/**
 * Another language becomes the default: the document takes its words (where it has them), and the language that
 * was the default keeps its own as words, so neither loses a translation and switching back gives the same email.
 */
export function withDefault(doc: EmailDocument, words: Record<string, Words>, from: string, to: string): { document: EmailDocument; words: Record<string, Words> } {
  if (from === to) return { document: doc, words };
  const rest = Object.fromEntries(Object.entries(words).filter(([l]) => l !== to && l !== from));
  return { document: inLanguage(doc, words[to] ?? {}), words: { ...rest, [from]: wordsOfDocument(doc) } };
}

/** A version's document: the default language's as it is, another's in its saved words (JSON, or null for none yet). */
export function versionDocument(doc: EmailDocument, words: string | null, isDefault: boolean): EmailDocument {
  if (isDefault) return doc;
  const w = parseWords(words);
  return w.ok ? inLanguage(doc, w.value) : doc;
}
