/*
 * The Liquid of campaign emails (PRD 37, phase 2; amended: read and run by liquidjs). liquidjs reads and runs the
 * template; this file is what GentleMail promises around it. Pure (no database, no Worker APIs), so the tests run it
 * directly.
 *
 *   {{ value | filter: arg }}            prints, escaped where it goes (HTML, a link, plain text)
 *   {% if %} {% elsif %} {% else %} {% endif %}, {% unless %} … {% endunless %}
 *   {% for x in list limit: n offset: n reversed %} … {% else %} … {% endfor %}, forloop.*, {% break %} {% continue %}
 *   {% assign x = value | filter %}, {% capture x %} … {% endcapture %}, {% comment %}, {% raw %}
 *   ==  !=  <>  <  >  <=  >=  contains  and  or      (no parentheses; and/or read right to left, as in Liquid)
 *   default upcase downcase capitalize truncate date money round plus minus size first last join url_encode
 *
 * What's ours, on top of liquidjs:
 * - Only the tags and filters above: what loads other files (include, render, layout) means nothing in an email.
 * - Escaping by where a value goes, with one engine per place; a value is only ever printed, never read as Liquid.
 * - Empty is false: nil, false, "", only spaces, an empty list or group (liquidjs, like Shopify, only takes nil and
 *   false). A number written as text compares as a number; missing data is never more or less than anything.
 * - Text from the editor is read through: bold on half a variable, &quot; and curly quotes. Words in braces that were
 *   never an expression stay words, and the variables of before keep working: {{first_name | "there"}}.
 * - `check` gives each mistake a code the builder words in the person's language; `render` never shows template
 *   syntax, whatever was written. One person whose data would make more than an email can hold is stopped (TooBig).
 */
import {
  AssignTag,
  CaptureTag,
  Context,
  type Emitter,
  ForTag,
  IfTag,
  Liquid,
  Output,
  Tag,
  type TagToken,
  type Template as LiquidTemplate,
  Tokenizer,
  type TopLevelToken,
  TypeGuards,
  UnlessTag,
  Value,
  defaultOperators,
  filters as builtInFilters,
  tags as builtInTags,
  toValue,
  toValueSync,
} from "liquidjs";

export type Mode = "html" | "url" | "text";
export type Scope = Record<string, unknown>;
export type Options = { language?: string; now?: number };

/** A mistake in a template: a code the builder words in the person's language, and what it's about. */
export type Problem = { code: "unclosed" | "unexpected" | "unknown_tag" | "unknown_filter" | "bad_expression" | "unknown_field"; detail: string };

/**
 * One person's email can't use more than the platform gives a batch (a Worker's CPU time, what SES accepts): past
 * these, that person is skipped with the reason and the campaign goes on. Not a limit on the data itself.
 */
export const MAX_OUTPUT = 10_000_000;
export const MAX_STEPS = 5_000_000;
export class TooBig extends Error {
  constructor(what: "output" | "steps") {
    super(what === "output" ? "too_big: this person's email would be larger than an email can be" : "too_big: this person's email takes too long to make");
  }
}

export const FILTERS = ["default", "upcase", "downcase", "capitalize", "truncate", "date", "money", "round", "plus", "minus", "size", "first", "last", "join", "url_encode"] as const;
const TAGS = new Set(["if", "unless", "for", "assign", "capture", "comment", "raw", "break", "continue"]);
/** What closes or continues a tag: met where nothing is open, it's "unexpected", not unknown. */
const ENDS = new Set(["endif", "endunless", "endfor", "endcapture", "endcomment", "endraw", "else", "elsif"]);

// ── Values, as GentleMail reads them ────────────────────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const numeric = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v);
  return null;
};
/** Empty is false: nil, false, "", only spaces, an empty list or group. Everything else is true. */
const truthy = (v: unknown) => !(v === null || v === undefined || v === false || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length));

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** A value as text: a group prints nothing (never [object Object]), a list its items. */
export function show(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(show).join("");
  return "";
}

/** One step down a value: a key it has of its own (never one every object has), an item, or size/first/last. */
function step(v: unknown, key: unknown): unknown {
  if (Array.isArray(v)) {
    const n = numeric(key);
    if (n !== null && Number.isInteger(n)) return v[n < 0 ? v.length + n : n];
    if (key === "size") return v.length;
    if (key === "first") return v[0];
    if (key === "last") return v[v.length - 1];
    return undefined;
  }
  if (isObj(v)) {
    const k = String(key);
    if (Object.hasOwn(v, k)) return v[k];
    if (k === "size") return Object.keys(v).length;
    return undefined;
  }
  if (typeof v === "string") {
    if (key === "size") return v.length;
    if (key === "first") return v[0] ?? "";
    if (key === "last") return v[v.length - 1] ?? "";
  }
  return undefined;
}

// `empty` and `blank` reach the operators as liquidjs's own values, which know what equals them.
type Comparable = { equals: (v: unknown) => unknown };
const comparable = (v: unknown): v is Comparable => typeof (v as Comparable | null)?.equals === "function";

function equal(a: unknown, b: unknown): boolean {
  if (comparable(a)) return !!toValueSync(a.equals(b));
  if (comparable(b)) return !!toValueSync(b.equals(a));
  const x = numeric(a);
  const y = numeric(b);
  if (x !== null && y !== null) return x === y;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  return a === b;
}

/** Numbers by value, other text (ISO dates among them) in order; missing data is never more or less than anything. */
function order(a: unknown, b: unknown, op: "<" | ">" | "<=" | ">="): boolean {
  if (a === null || a === undefined || b === null || b === undefined || a === "" || b === "") return false;
  const x = numeric(a);
  const y = numeric(b);
  const [l, r] = x !== null && y !== null ? [x, y] : typeof a === "string" && typeof b === "string" ? [a, b] : [null, null];
  if (l === null || r === null) return false;
  return op === "<" ? l < r : op === ">" ? l > r : op === "<=" ? l <= r : l >= r;
}

const operators = {
  ...defaultOperators,
  "==": (l: unknown, r: unknown) => equal(l, r),
  "!=": (l: unknown, r: unknown) => !equal(l, r),
  "<>": (l: unknown, r: unknown) => !equal(l, r),
  "<": (l: unknown, r: unknown) => order(toValue(l), toValue(r), "<"),
  ">": (l: unknown, r: unknown) => order(toValue(l), toValue(r), ">"),
  "<=": (l: unknown, r: unknown) => order(toValue(l), toValue(r), "<="),
  ">=": (l: unknown, r: unknown) => order(toValue(l), toValue(r), ">="),
  contains: (l: unknown, r: unknown) => {
    const a = toValue(l);
    const b = toValue(r);
    if (b === null || b === undefined) return false;
    if (typeof a === "string") return a.includes(show(b));
    if (Array.isArray(a)) return a.some((x) => equal(x, b));
    if (isObj(a)) return Object.hasOwn(a, show(b));
    return false;
  },
  and: (l: unknown, r: unknown) => truthy(toValue(l)) && truthy(toValue(r)),
  or: (l: unknown, r: unknown) => truthy(toValue(l)) || truthy(toValue(r)),
  not: (v: unknown) => !truthy(toValue(v)),
};

// ── Dates and money, in the version's language ──────────────────────────────────────────────────────────────────

/** The options of the render running now: liquidjs renders synchronously, one template at a time. */
let current: Options = {};

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
function toDate(v: unknown, now: number): Date | null {
  if (v === "now" || v === "today") return new Date(now);
  if (typeof v === "number") return new Date(v * 1000);
  if (typeof v === "string" && v.trim()) {
    const s = v.trim();
    if (/^\d+$/.test(s)) return new Date(Number(s) * 1000);
    const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
    return Number.isNaN(t) ? null : new Date(t);
  }
  return null;
}
// Making a formatter costs far more than using one: each is made once per language and options, then kept.
const formats = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | null>();
function kept<T extends Intl.NumberFormat | Intl.DateTimeFormat>(key: string, make: () => T): T | null {
  if (formats.has(key)) return formats.get(key) as T | null;
  let f: T | null;
  try {
    f = make();
  } catch {
    f = null;
  }
  if (formats.size > 200) formats.delete(formats.keys().next().value!);
  formats.set(key, f);
  return f;
}
function strftime(d: Date, f: string, language: string): string {
  const name = (opts: Intl.DateTimeFormatOptions) => {
    const key = `d|${language}|${JSON.stringify(opts)}`;
    const format = kept(key, () => new Intl.DateTimeFormat(language, { ...opts, timeZone: "UTC" })) ?? kept(`d|en|${JSON.stringify(opts)}`, () => new Intl.DateTimeFormat("en", { ...opts, timeZone: "UTC" }))!;
    return format.format(d);
  };
  const h = d.getUTCHours();
  const parts: Record<string, () => string> = {
    a: () => name({ weekday: "short" }),
    A: () => name({ weekday: "long" }),
    b: () => name({ month: "short" }),
    B: () => name({ month: "long" }),
    d: () => pad(d.getUTCDate()),
    e: () => String(d.getUTCDate()),
    j: () => pad(Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1, 3),
    H: () => pad(h),
    I: () => pad(h % 12 || 12),
    m: () => pad(d.getUTCMonth() + 1),
    M: () => pad(d.getUTCMinutes()),
    p: () => (h < 12 ? "AM" : "PM"),
    S: () => pad(d.getUTCSeconds()),
    y: () => pad(d.getUTCFullYear() % 100),
    Y: () => String(d.getUTCFullYear()),
    Z: () => "UTC",
  };
  return f.replace(/%([aAbBdejHImMpSyYZ%])/g, (_, c: string) => parts[c]?.() ?? "%");
}

/** The filters whose reading is ours: empty is false, the version's language, links encoded as links are. */
const ownFilters: Record<string, (v: unknown, ...args: unknown[]) => unknown> = {
  default: (v, d) => (truthy(v) ? v : d),
  date: (v, f) => {
    const d = toDate(v, current.now ?? Date.now());
    if (!d || Number.isNaN(d.getTime())) return v;
    return strftime(d, f === undefined ? "%Y-%m-%d" : show(f), current.language || "en");
  },
  money: (v, c) => {
    const n = numeric(v);
    if (n === null) return v;
    const language = current.language || "en";
    const currency = c === undefined ? "" : show(c).toUpperCase();
    const format = kept(`n|${language}|${currency}`, () => new Intl.NumberFormat(language, currency ? { style: "currency", currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    return format ? format.format(n) : n.toFixed(2);
  },
  url_encode: (v) => encodeURIComponent(show(v)),
};

// ── The engines, one per place a value goes ─────────────────────────────────────────────────────────────────────

/** The context a capture renders in: what's captured is made as plain text, and escaped where it lands. */
const capturing = new WeakSet<Context>();

class GmIf extends IfTag {
  override *render(ctx: Context, emitter: Emitter): Generator<unknown, void, unknown> {
    const r = this.liquid.renderer;
    for (const { value, templates } of this.branches) {
      if (truthy(toValue(yield value.value(ctx, false)))) {
        yield r.renderTemplates(templates, ctx, emitter);
        return;
      }
    }
    yield r.renderTemplates(this.elseTemplates || [], ctx, emitter);
  }
}

class GmUnless extends UnlessTag {
  override *render(ctx: Context, emitter: Emitter): Generator<unknown, unknown, unknown> {
    const r = this.liquid.renderer;
    for (const [i, { value, templates }] of this.branches.entries()) {
      // The first branch holds when its condition doesn't; an elsif after it, when its own does.
      if (truthy(toValue(yield value.value(ctx, false))) === (i > 0)) {
        yield r.renderTemplates(templates, ctx, emitter);
        return;
      }
    }
    yield r.renderTemplates(this.elseTemplates, ctx, emitter);
  }
}

class GmCapture extends CaptureTag {
  override *render(ctx: Context): Generator<unknown, void, string> {
    const outer = capturing.has(ctx);
    capturing.add(ctx);
    try {
      yield* super.render(ctx);
    } finally {
      if (!outer) capturing.delete(ctx);
    }
  }
}

/** A tag that isn't part of email Liquid: refused when the template is read. */
class Refused extends Tag {
  constructor(token: TagToken, remain: TopLevelToken[], liquid: Liquid) {
    super(token, remain, liquid);
    throw new Error(`gm-unknown-tag:${token.name}`);
  }
  *render() {}
}

function makeEngine(mode: Mode): Liquid {
  const escape = (s: string) => (mode === "html" ? escapeHtml(s) : mode === "url" ? encodeURIComponent(s) : s);
  const engine = new Liquid({
    strictFilters: true,
    strictVariables: false,
    ownPropertyOnly: true,
    operators,
    outputEscape(this: { context: Context }, v: unknown) {
      return capturing.has(this.context) ? show(v) : escape(show(v));
    },
  });
  for (const name of Object.keys(builtInTags)) if (!TAGS.has(name)) engine.registerTag(name, Refused);
  engine.registerTag("if", GmIf);
  engine.registerTag("unless", GmUnless);
  engine.registerTag("capture", GmCapture);
  const keep = new Set<string>(FILTERS);
  for (const name of Object.keys(builtInFilters)) if (!keep.has(name)) engine.unregisterFilter(name);
  for (const [name, f] of Object.entries(ownFilters)) engine.registerFilter(name, f);
  return engine;
}

const engines = new Map<Mode, Liquid>();
const engineFor = (mode: Mode) => engines.get(mode) ?? engines.set(mode, makeEngine(mode)).get(mode)!;

// ── Text from the editor, made into Liquid ──────────────────────────────────────────────────────────────────────

type Piece = { kind: "text"; v: string } | { kind: "out" | "tag"; inner: string; tags: string; raw: string };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

/** Tags left once those opened and closed inside the same braces are taken out: what keeps the HTML balanced. */
function unpaired(tags: string): string {
  let prev;
  do {
    prev = tags;
    tags = tags.replace(/<([a-z][a-z0-9]*)\b[^>]*><\/\1>/gi, "");
  } while (tags !== prev);
  return tags;
}

/** Inside braces in HTML: the words without their tags and entities, curly quotes made straight; and the tags, kept. */
function clean(inner: string, html: boolean): { inner: string; tags: string } {
  const tags = html ? unpaired((inner.match(/<[^>]*>/g) ?? []).join("")) : "";
  let s = html ? decode(inner.replace(/<[^>]*>/g, "")) : inner;
  s = s.replace(/\u00a0/g, " ").replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  return { inner: s, tags };
}

/** Cuts a template into text, {{ outputs }} and {% tags %}, with whitespace control ({{- -}}) applied. */
function cut(src: string, html: boolean): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  let text = "";
  let stripNext = false;
  const flush = (stripEnd: boolean) => {
    let t = text;
    if (stripNext) t = t.replace(/^\s+/, "");
    if (stripEnd) t = t.replace(/\s+$/, "");
    if (t) out.push({ kind: "text", v: t });
    text = "";
    stripNext = false;
  };
  while (i < src.length) {
    const a = src.indexOf("{{", i);
    const b = src.indexOf("{%", i);
    const at = a < 0 ? b : b < 0 ? a : Math.min(a, b);
    if (at < 0) {
      text += src.slice(i);
      break;
    }
    const isOut = at === a;
    const close = isOut ? "}}" : "%}";
    const end = src.indexOf(close, at + 2);
    // An output can't hold another opening (a stray "{{" before a real one): the first is text.
    const next = src.indexOf(isOut ? "{{" : "{%", at + 2);
    const limit = isOut ? 400 : 1000;
    if (end < 0 || (next >= 0 && next < end) || end - at > limit) {
      text += src.slice(i, at + 2);
      i = at + 2;
      continue;
    }
    text += src.slice(i, at);
    let body = src.slice(at + 2, end);
    const stripBefore = body.startsWith("-");
    const stripAfter = body.endsWith("-");
    if (stripBefore) body = body.slice(1);
    if (stripAfter) body = body.slice(0, -1);
    flush(stripBefore);
    const c = clean(body, html);
    out.push({ kind: isOut ? "out" : "tag", inner: c.inner.trim(), tags: c.tags, raw: body });
    stripNext = stripAfter;
    i = end + 2;
    // {% raw %} … {% endraw %}: everything up to the end, as text.
    if (!isOut && /^raw$/.test(c.inner.trim())) {
      const m = /\{%-?\s*endraw\s*-?%\}/.exec(src.slice(i));
      const stop = m ? i + m.index : src.length;
      text += src.slice(i, stop);
      i = m ? stop + m[0].length : src.length;
      out.pop();
    }
  }
  flush(false);
  return out;
}

/** Text as liquidjs takes it: braces left over (never a tag) go, as they'd go from the email anyway. */
const plain = (s: string) => s.replace(/\{\{|\}\}|\{%|%\}/g, "");
/** Words kept exactly as written: liquidjs prints what's between raw and endraw as it is. */
const literal = (s: string) => (s ? `{% raw %}${plain(s)}{% endraw %}` : "");

/** The variables of before: {{first_name | "there"}} is a default. */
const withDefaults = (inner: string) => inner.replace(/\|\s*("[^"]*"|'[^']*')/g, "| default: $1");

/** Whether what's inside braces is one expression with its filters, nothing left over. */
function isExpression(inner: string): boolean {
  if (!inner) return false;
  try {
    const t = new Tokenizer(inner, operators);
    const v = t.readFilteredValue();
    t.skipBlank();
    return t.end() && v.initial.postfix.length > 0 && validShape(v.initial.postfix);
  } catch {
    return false;
  }
}

/** An expression liquidjs read is well formed: each operator has what it works on, and one value is left. */
function validShape(postfix: readonly unknown[]): boolean {
  let depth = 0;
  for (const t of postfix) {
    if (TypeGuards.isOperatorToken(t as never)) {
      const unary = (t as { operator: string }).operator === "not";
      if (depth < (unary ? 1 : 2)) return false;
      if (!unary) depth--;
    } else depth++;
  }
  return depth === 1;
}

/** A template as liquidjs reads it. `mistakes`: a template with a mistake, read again without its tags. */
function toLiquid(pieces: Piece[], mode: Mode, mistakes = false): string {
  let s = "";
  for (const p of pieces) {
    if (p.kind === "text") s += plain(p.v);
    else if (p.kind === "tag") s += mistakes ? literal(p.tags) : `${literal(p.tags)}{% ${p.inner} %}`;
    else {
      const inner = withDefaults(p.inner);
      // Not an expression: its words, without the braces (a typo never shows template syntax). In HTML, what was
      // written is the editor's own markup, kept as it was.
      s += isExpression(inner) && (!mistakes || readsAlone(inner, mode)) ? `{{ ${inner} }}${literal(p.tags)}` : mode === "url" ? "" : literal(p.raw);
    }
  }
  return s;
}

/** Whether one output, on its own, reads (its filters known): what's kept of a template with a mistake. */
function readsAlone(inner: string, mode: Mode): boolean {
  try {
    engineFor(mode).parse(`{{ ${inner} }}`);
    return true;
  } catch {
    return false;
  }
}

// ── Reading a template ──────────────────────────────────────────────────────────────────────────────────────────

type Parsed = { templates: LiquidTemplate[] } | { problem: Problem };

/** What a tag is about, for a mistake's detail: what follows its name, or its name alone. */
function aboutTag(inner: string): string {
  const name = /^[a-z]+/.exec(inner)?.[0] ?? "";
  return inner.slice(name.length).trim() || name || inner;
}

/** liquidjs's error, as one of our mistakes. `source`: what it read, to find the tag an error points at. */
function mistakeOf(e: unknown, source: string): Problem {
  const message = e instanceof Error ? e.message : String(e);
  let m: RegExpExecArray | null;
  if ((m = /gm-unknown-tag:([a-z_]+)/.exec(message))) return { code: "unknown_tag", detail: m[1] };
  if ((m = /^undefined filter: ([\w-]+)/.exec(message))) return { code: "unknown_filter", detail: m[1] };
  if ((m = /^tag \{%-?\s*([a-z]+)[^]*?%\} not closed/.exec(message))) return { code: "unclosed", detail: m[1] };
  if ((m = /^tag "([a-z_]+)" not found/.exec(message))) return ENDS.has(m[1]) ? { code: "unexpected", detail: m[1] } : { code: "unknown_tag", detail: m[1] };
  if (/^duplicated else/.test(message)) return { code: "unexpected", detail: "else" };
  if (/^unexpected elsif/.test(message)) return { code: "unexpected", detail: "elsif" };
  // A tag liquidjs couldn't read: what it's about, from where it points.
  const at = /line:(\d+), col:(\d+)/.exec(message);
  if (at) {
    const lines = source.split("\n");
    const offset = lines.slice(0, Number(at[1]) - 1).reduce((n, l) => n + l.length + 1, 0) + Number(at[2]) - 1;
    const open = source.lastIndexOf("{%", offset);
    const close = source.indexOf("%}", open);
    if (open >= 0 && close > open) return { code: "bad_expression", detail: aboutTag(source.slice(open + 2, close).trim()) };
  }
  return { code: "bad_expression", detail: message.split(",")[0] };
}

/** The values a template reads, each with the tag it's in. */
function* valuesIn(list: LiquidTemplate[]): Generator<{ tpl: LiquidTemplate; value: unknown }> {
  for (const tpl of list) {
    for (const value of tpl.arguments?.() ?? []) yield { tpl, value };
    if (tpl.children) yield* valuesIn(toValueSync(tpl.children(false, true)) as LiquidTemplate[]);
  }
}

/** liquidjs reads `{% if == %}` too; a condition, loop or assignment that isn't a well formed value is a mistake. */
function shapeMistake(list: LiquidTemplate[]): Problem | null {
  for (const { tpl, value } of valuesIn(list)) {
    if (value instanceof Value && !validShape(value.initial.postfix)) return { code: "bad_expression", detail: aboutTag(tpl.token.getText().replace(/^\{%-?|-?%\}$/g, "").trim()) };
  }
  return null;
}

function parseLiquid(src: string, mode: Mode): Parsed {
  const source = toLiquid(cut(src, mode === "html"), mode);
  try {
    const templates = engineFor(mode).parse(source);
    const problem = shapeMistake(templates);
    return problem ? { problem } : { templates };
  } catch (e) {
    return { problem: mistakeOf(e, source) };
  }
}

// Read once per text and mode: a campaign fills the same few texts for every person.
const caches: Record<Mode, Map<string, Parsed>> = { html: new Map(), url: new Map(), text: new Map() };
function cached(src: string, mode: Mode): Parsed {
  const cache = caches[mode];
  let t = cache.get(src);
  if (!t) {
    t = parseLiquid(src, mode);
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    cache.set(src, t);
  }
  return t;
}

// ── Running one ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Counts what's rendered: liquidjs asks before each part of a template (a text, an output, a tag, each turn of a loop),
 * so past MAX_STEPS this person is stopped, at the same point every time. (liquidjs's own render limit is a clock.)
 */
function stepCounter() {
  let steps = 0;
  return {
    check() {
      if (++steps > MAX_STEPS) throw new TooBig("steps");
    },
  };
}

/** What stopped a render, through liquidjs's wrapping of errors thrown inside a tag. */
function cause(e: unknown): unknown {
  let c = e;
  for (let i = 0; i < 50 && c instanceof Error && !(c instanceof TooBig) && (c as { originalError?: unknown }).originalError; i++) c = (c as { originalError?: unknown }).originalError;
  return c;
}

function run(templates: LiquidTemplate[], scope: Scope, mode: Mode, opts: Options): string {
  const engine = engineFor(mode);
  const before = current;
  current = opts;
  try {
    const ctx = new Context(scope, engine.options, { sync: true, memoryLimit: MAX_OUTPUT * 2 }, { liquid: engine, renderLimit: stepCounter() as unknown as Context["renderLimit"] });
    return engine.renderSync(templates, ctx) as string;
  } catch (e) {
    const c = cause(e);
    if (c instanceof TooBig) throw c;
    if (c instanceof Error && /memory alloc limit exceeded/.test(c.message)) throw new TooBig("output");
    throw e;
  } finally {
    current = before;
  }
}

/** Empty is false (nil, false, "", only spaces, an empty list or group): the truth `{% if %}` uses. */
export const isTruthy = truthy;
/** A number, if the value is one (a number, or a string that reads as one). */
export const asNumber = numeric;

/** The value at a path in the person's data (`plan`, `address.city`, `orders.0.total`, `orders.size`), as Liquid reads it. */
export function valueAt(scope: Scope, path: string): unknown {
  const [head, ...rest] = path.split(".");
  let v = Object.hasOwn(scope, head) ? scope[head] : undefined;
  for (const k of rest) v = step(v, k);
  return v;
}

/** Whether a condition written in Liquid (what goes after `if`) holds. One with a mistake never does. */
export function holds(expr: string, scope: Scope, opts: Options = {}): boolean {
  const t = cached(`{% if ${expr} %}1{% endif %}`, "text");
  if ("problem" in t) return false;
  return run(t.templates, scope, "text", opts) === "1";
}

/** Whether a text uses anything of Liquid beyond the variables of before. */
export const hasLogic = (src: string) => src.includes("{%");

/**
 * A template made for one person. A template with a mistake (which `check` reports, and which stops the send) still
 * gives something readable: its tags are dropped and its variables filled, so nobody ever sees template syntax.
 * Throws `TooBig` when one person's data would make more than an email can hold.
 */
export function render(src: string, scope: Scope, mode: Mode, opts: Options = {}): string {
  if (!/[{}]/.test(src)) return src;
  const t = cached(src, mode);
  let out: string;
  if ("templates" in t) {
    try {
      out = run(t.templates, scope, mode, opts);
    } catch (e) {
      if (e instanceof TooBig) throw e;
      out = withoutTags(src, scope, mode, opts);
    }
  } else out = withoutTags(src, scope, mode, opts);
  if (out.length > MAX_OUTPUT) throw new TooBig("output");
  // Whatever is left (a lone {{, }}, {% or %}) goes too.
  return plain(out);
}

/** A template with a mistake: its tags go, outputs that read are filled, others keep their words. */
function withoutTags(src: string, scope: Scope, mode: Mode, opts: Options): string {
  const source = toLiquid(cut(src, mode === "html"), mode, true);
  try {
    return run(engineFor(mode).parse(source), scope, mode, opts);
  } catch (e) {
    if (e instanceof TooBig) throw e;
    return "";
  }
}

// ── What a template reads ───────────────────────────────────────────────────────────────────────────────────────

type Segment = string | { path: Segment[] } | null;

/** A path a value reads, liquidjs's tokens made into names (`null`: a part that isn't a name, a literal). */
function pathOf(token: unknown): Segment[] | null {
  if (!TypeGuards.isPropertyAccessToken(token as never)) return null;
  const t = token as unknown as { variable?: unknown; props: unknown[] };
  if (t.variable) return null;
  const seg = (p: unknown): Segment => {
    if (TypeGuards.isQuotedToken(p as never) || TypeGuards.isNumberToken(p as never) || TypeGuards.isWordToken(p as never)) {
      const c = (p as { content: unknown }).content;
      return typeof c === "number" ? String(c) : (c as string);
    }
    const inner = pathOf(p);
    return inner ? { path: inner } : null;
  };
  return t.props.map(seg);
}

/** Every token of a value: its expression's, then its filters' arguments (key: value arguments by their value). */
function* tokensOf(value: unknown): Generator<unknown> {
  if (value instanceof Value) {
    for (const t of value.initial.postfix) yield* tokensOf(t);
    for (const f of value.filters) for (const a of f.args) yield* tokensOf(Array.isArray(a) ? a[1] : a);
  } else if (TypeGuards.isRangeToken(value as never)) {
    const r = value as unknown as { lhs: unknown; rhs: unknown };
    yield* tokensOf(r.lhs);
    yield* tokensOf(r.rhs);
  } else if (TypeGuards.isFilteredValueToken(value as never)) {
    const f = value as unknown as { initial: { postfix: unknown[] }; filters: { args: unknown[] }[] };
    for (const t of f.initial.postfix) yield* tokensOf(t);
    for (const x of f.filters) for (const a of x.args) yield* tokensOf(Array.isArray(a) ? a[1] : a);
  } else if (value) yield value;
}

/** The first path of a value that is one, read on its own (`orders` in `orders | size`): what an assign or loop binds. */
function basePath(value: unknown): Segment[] | null {
  const base = value instanceof Value ? value.initial.postfix : TypeGuards.isFilteredValueToken(value as never) ? (value as unknown as { initial: { postfix: unknown[] } }).initial.postfix : [value];
  return base.length === 1 ? pathOf(base[0]) : null;
}

const kids = (tpl: LiquidTemplate) => (tpl.children ? (toValueSync(tpl.children(false, true)) as LiquidTemplate[]) : []);
const ownNames = (tpl: LiquidTemplate) => [...(tpl.localScope?.() ?? [])].map((t) => (typeof t === "string" ? t : (t as { content: string }).content));

/** The names a template reads from the person's data in its conditions and loops (not its own assigns and loop items). */
function namesInConditions(list: LiquidTemplate[], own: Set<string>, out: Set<string>) {
  const fromPath = (path: Segment[] | null) => {
    const head = path?.[0];
    if (typeof head === "string" && !own.has(head) && head !== "forloop") out.add(head);
    // An index that is itself a path (a[b.c]) reads that path too.
    for (const s of path ?? []) if (s && typeof s === "object") fromPath(s.path);
  };
  const root = (value: unknown) => {
    for (const token of tokensOf(value)) fromPath(pathOf(token));
  };
  for (const tpl of list) {
    if (tpl instanceof AssignTag) ownNames(tpl).forEach((n) => own.add(n));
    else if (tpl instanceof GmCapture) {
      ownNames(tpl).forEach((n) => own.add(n));
      namesInConditions(kids(tpl), own, out);
    } else if (tpl instanceof GmIf || tpl instanceof GmUnless) {
      for (const v of tpl.arguments()) root(v);
      namesInConditions(kids(tpl), own, out);
    } else if (tpl instanceof ForTag) {
      root(tpl.collection);
      const inner = new Set(own).add(tpl.variable);
      namesInConditions(tpl.templates, inner, out);
      namesInConditions(tpl.elseTemplates, own, out);
    }
  }
}

/**
 * The mistakes in a template, for whoever writes it: the first error in its tags, or conditions and loops on data
 * nobody on these lists has (`known`: the names a person's data can hold). Empty when it's fine.
 */
export function check(src: string, mode: Mode, known?: Iterable<string>): Problem[] {
  if (!src.includes("{")) return [];
  // The same reading as render's, kept: the builder checks every text of a design after each save, most unchanged.
  const t = cached(src, mode);
  if ("problem" in t) return [t.problem];
  if (!known) return [];
  const names = new Set<string>();
  namesInConditions(t.templates, new Set(), names);
  const k = new Set(known);
  return [...names].filter((n) => !k.has(n)).map((n) => ({ code: "unknown_field" as const, detail: n }));
}

/**
 * Every path a template reads from the person's data, outputs included (PRD 37, test values): `["orders", "[]",
 * "item"]` for `{{ o.item }}` inside `{% for o in orders %}`, "[]" standing for any item of a list (`first`, `last`, a
 * number in brackets). Its own assigns are followed to what they read, `forloop` and ranges left out, a path cut where an
 * index is itself a variable. `loops`: names something around the template already binds (a Repeat's item), to their
 * path. Nothing for a template with a mistake.
 */
export function pathsIn(src: string, mode: Mode, loops: ReadonlyMap<string, string[]> = new Map()): string[][] {
  if (!src.includes("{")) return [];
  const t = cached(src, mode);
  if ("problem" in t) return [];
  const out: string[][] = [];
  type Names = Map<string, string[] | null>;
  /** One path, through the names around it; its nested paths (an index that is a variable) read too. */
  const follow = (segs: Segment[] | null, names: Names): string[] | null => {
    if (!segs || typeof segs[0] !== "string") return null;
    const head = segs[0];
    if (head === "forloop") return null;
    const bound = names.get(head);
    if (bound === null) return null;
    const path = [...(bound ?? [head])];
    for (const seg of segs.slice(1)) {
      if (typeof seg === "string") {
        if (seg === "size") break;
        path.push(seg === "first" || seg === "last" || /^-?\d+$/.test(seg) ? "[]" : seg);
      } else {
        if (seg) follow(seg.path, names);
        break;
      }
    }
    out.push(path);
    return path;
  };
  /** Every path of a value; the one it is, when it's one path alone. */
  const value = (v: unknown, names: Names): string[] | null => {
    const base = basePath(v);
    let result: string[] | null = null;
    // Filters' arguments first, then the value itself, as they're read.
    const all = [...tokensOf(v)];
    const baseToken = base ? all.find((tok) => pathOf(tok) && JSON.stringify(pathOf(tok)) === JSON.stringify(base)) : undefined;
    for (const tok of all) if (tok !== baseToken) follow(pathOf(tok), names);
    if (base) result = follow(base, names);
    return result;
  };
  const walk = (list: LiquidTemplate[], names: Names) => {
    for (const tpl of list) {
      if (tpl instanceof Output) value(tpl.value, names);
      else if (tpl instanceof AssignTag) {
        const [v] = [...tpl.arguments()];
        const bound = value(v, names);
        for (const n of ownNames(tpl)) names.set(n, bound);
      } else if (tpl instanceof GmCapture) {
        walk(kids(tpl), names);
        for (const n of ownNames(tpl)) names.set(n, null);
      } else if (tpl instanceof GmIf || tpl instanceof GmUnless) {
        for (const v of tpl.arguments()) value(v, names);
        walk(kids(tpl), names);
      } else if (tpl instanceof ForTag) {
        const [collection, ...rest] = [...tpl.arguments()];
        const list = value(collection, names);
        for (const v of rest) value(v, names);
        walk(tpl.templates, new Map(names).set(tpl.variable, list ? [...list, "[]"] : null));
        walk(tpl.elseTemplates, names);
      }
    }
  };
  walk(t.templates, new Map(loops));
  return out;
}
