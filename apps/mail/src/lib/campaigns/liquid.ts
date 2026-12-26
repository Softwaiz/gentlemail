/*
 * The Liquid subset of campaign emails (PRD 37, phase 2): our own interpreter, no eval, no library that runs code.
 * Pure (no database, no Worker APIs), so the tests run it directly.
 *
 *   {{ value | filter: arg }}            prints, escaped where it goes (HTML, a link, plain text)
 *   {% if %} {% elsif %} {% else %} {% endif %}, {% unless %} … {% endunless %}
 *   {% for x in list limit: n offset: n reversed %} … {% else %} … {% endfor %}, forloop.*, {% break %} {% continue %}
 *   {% assign x = value | filter %}, {% capture x %} … {% endcapture %}, {% comment %}, {% raw %}
 *   ==  !=  <>  <  >  <=  >=  contains  and  or      (no parentheses; and/or read right to left, as in Liquid)
 *   default upcase downcase capitalize truncate date money round plus minus size first last join url_encode
 *
 * The template is parsed, never the data: a value holding "{{" or "<script>" is only ever printed, escaped. Missing
 * data is quiet: it prints nothing, a condition on it is false, a loop over it has nothing. What reads a template
 * someone wrote (`check`) reports its mistakes; what makes an email (`render`) never shows template syntax, whatever
 * was written. The variables of before keep working: {{first_name | "there"}}.
 */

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
const FILTER_SET = new Set<string>(FILTERS);

// ── The template, cut into text and tags ────────────────────────────────────────────────────────────────────────

type Operand = { lit: unknown } | { path: (string | Operand)[] } | { range: [Operand, Operand] };
type Filter = { name: string; args: Operand[] };
type Expr = { base: Operand; filters: Filter[] };
type Cmp = { left: Operand; op?: string; right?: Operand };
type Cond = { and?: [Cmp, Cond]; or?: [Cmp, Cond]; cmp?: Cmp };
type Node =
  | { t: "text"; v: string }
  /** `expr` null: not an expression at all; what was written prints without its braces, as variables always did. */
  | { t: "out"; expr: Expr | null; raw: string; tags: string; written: string }
  | { t: "if"; branches: { cond: Cond | null; body: Node[] }[]; negate: boolean; tags: string }
  | { t: "for"; name: string; list: Operand; limit?: Operand; offset?: Operand; reversed: boolean; body: Node[]; empty: Node[]; tags: string }
  | { t: "assign"; name: string; expr: Expr; tags: string }
  | { t: "capture"; name: string; body: Node[]; tags: string }
  | { t: "break" }
  | { t: "continue" }
  | { t: "tags"; v: string };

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

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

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

// ── Expressions ─────────────────────────────────────────────────────────────────────────────────────────────────

class Bad extends Error {
  problem: Problem;
  constructor(problem: Problem) {
    super(problem.code);
    this.problem = problem;
  }
}

type Tok = { k: "str" | "num" | "id" | "op" | "punct"; v: string };
function lex(s: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const j = s.indexOf(ch, i + 1);
      if (j < 0) throw new Bad({ code: "bad_expression", detail: s });
      toks.push({ k: "str", v: s.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(s.slice(i));
    if (num && !(ch === "-" && toks.length && toks[toks.length - 1].k !== "op" && toks[toks.length - 1].k !== "punct")) {
      // "1..5" is a range: the number stops before its dots.
      const v = s.slice(i, i + num[0].length);
      const rangeAhead = /^-?\d+\.\./.test(s.slice(i));
      const n = rangeAhead ? /^-?\d+/.exec(s.slice(i))![0] : v;
      toks.push({ k: "num", v: n });
      i += n.length;
      continue;
    }
    const id = /^[A-Za-z_][\w-]*\??/.exec(s.slice(i));
    if (id) {
      toks.push({ k: "id", v: id[0] });
      i += id[0].length;
      continue;
    }
    const op = /^(==|!=|<>|<=|>=|<|>|\.\.)/.exec(s.slice(i));
    if (op) {
      toks.push({ k: op[0] === ".." ? "punct" : "op", v: op[0] });
      i += op[0].length;
      continue;
    }
    if ("|:,.[]()=".includes(ch)) {
      toks.push({ k: "punct", v: ch });
      i++;
      continue;
    }
    throw new Bad({ code: "bad_expression", detail: s });
  }
  return toks;
}

class Reader {
  i = 0;
  toks: Tok[];
  src: string;
  constructor(toks: Tok[], src: string) {
    this.toks = toks;
    this.src = src;
  }
  peek(v?: string): Tok | undefined {
    const t = this.toks[this.i];
    return v === undefined || t?.v === v ? t : undefined;
  }
  take(v?: string): Tok {
    const t = this.toks[this.i];
    if (!t || (v !== undefined && t.v !== v)) throw new Bad({ code: "bad_expression", detail: this.src });
    this.i++;
    return t;
  }
  done() {
    return this.i >= this.toks.length;
  }
  operand(): Operand {
    const t = this.take();
    if (t.k === "str") return { lit: t.v };
    if (t.k === "num") return { lit: Number(t.v) };
    if (t.v === "(") {
      const from = this.operand();
      this.take("..");
      const to = this.operand();
      this.take(")");
      return { range: [from, to] };
    }
    if (t.k !== "id") throw new Bad({ code: "bad_expression", detail: this.src });
    if (t.v === "true") return { lit: true };
    if (t.v === "false") return { lit: false };
    if (t.v === "nil" || t.v === "null") return { lit: null };
    if (t.v === "empty") return { lit: EMPTY };
    if (t.v === "blank") return { lit: BLANK };
    const path: (string | Operand)[] = [t.v];
    for (;;) {
      if (this.peek(".")) {
        this.take(".");
        const k = this.take();
        if (k.k !== "id" && k.k !== "num") throw new Bad({ code: "bad_expression", detail: this.src });
        path.push(k.v);
      } else if (this.peek("[")) {
        this.take("[");
        path.push(this.operand());
        this.take("]");
      } else break;
    }
    return { path };
  }
  filters(): Filter[] {
    const out: Filter[] = [];
    while (this.peek("|")) {
      this.take("|");
      // The variables of before: {{first_name | "there"}} is a default.
      if (this.peek()?.k === "str") {
        out.push({ name: "default", args: [{ lit: this.take().v }] });
        continue;
      }
      const name = this.take();
      if (name.k !== "id") throw new Bad({ code: "bad_expression", detail: this.src });
      if (!FILTER_SET.has(name.v)) throw new Bad({ code: "unknown_filter", detail: name.v });
      const args: Operand[] = [];
      if (this.peek(":")) {
        this.take(":");
        args.push(this.operand());
        while (this.peek(",")) {
          this.take(",");
          args.push(this.operand());
        }
      }
      out.push({ name: name.v, args });
    }
    return out;
  }
  expr(): Expr {
    const base = this.operand();
    return { base, filters: this.filters() };
  }
  cmp(): Cmp {
    const left = this.operand();
    const t = this.peek();
    if (t && (t.k === "op" || t.v === "contains")) {
      this.take();
      return { left, op: t.v === "<>" ? "!=" : t.v, right: this.operand() };
    }
    return { left };
  }
  cond(): Cond {
    const c = this.cmp();
    if (this.peek("and")) {
      this.take();
      return { and: [c, this.cond()] };
    }
    if (this.peek("or")) {
      this.take();
      return { or: [c, this.cond()] };
    }
    return { cmp: c };
  }
}

const EMPTY = Symbol("empty");
const BLANK = Symbol("blank");

function parseExpr(s: string): Expr {
  const r = new Reader(lex(s), s);
  const e = r.expr();
  if (!r.done()) throw new Bad({ code: "bad_expression", detail: s });
  return e;
}
function parseCond(s: string, tag: string): Cond {
  const r = new Reader(lex(s), s);
  if (r.done()) throw new Bad({ code: "bad_expression", detail: tag });
  const c = r.cond();
  if (!r.done()) throw new Bad({ code: "bad_expression", detail: s });
  return c;
}

// ── Tags into a tree ────────────────────────────────────────────────────────────────────────────────────────────

const BLOCK_END: Record<string, string> = { if: "endif", unless: "endunless", for: "endfor", capture: "endcapture", comment: "endcomment" };
const KNOWN_TAGS = new Set(["if", "elsif", "else", "endif", "unless", "endunless", "for", "endfor", "assign", "capture", "endcapture", "comment", "endcomment", "break", "continue", "raw", "endraw"]);

function build(pieces: Piece[]): Node[] {
  let i = 0;
  // Reads nodes until one of `stops` (a tag name), returning which stopped it.
  const read = (stops: string[]): { nodes: Node[]; stop: string | null; piece?: Piece & { kind: "tag" } } => {
    const nodes: Node[] = [];
    while (i < pieces.length) {
      const p = pieces[i++];
      if (p.kind === "text") {
        nodes.push({ t: "text", v: p.v });
        continue;
      }
      if (p.kind === "out") {
        let expr: Expr | null = null;
        try {
          expr = p.inner ? parseExpr(p.inner) : null;
        } catch (e) {
          // An unknown filter is a mistake; words that were never an expression are text, as they always were.
          if (e instanceof Bad && e.problem.code === "unknown_filter") throw e;
          expr = null;
        }
        nodes.push({ t: "out", expr, raw: p.inner, tags: p.tags, written: p.raw });
        continue;
      }
      const name = /^[a-z]+/.exec(p.inner)?.[0] ?? "";
      const rest = p.inner.slice(name.length).trim();
      if (stops.includes(name)) return { nodes, stop: name, piece: p as Piece & { kind: "tag" } };
      if (!KNOWN_TAGS.has(name)) throw new Bad({ code: "unknown_tag", detail: name || p.inner });
      switch (name) {
        case "if":
        case "unless": {
          const branches: { cond: Cond | null; body: Node[] }[] = [];
          let cond: Cond | null = parseCond(rest, p.inner);
          let tags = p.tags;
          for (;;) {
            const r = read(["elsif", "else", BLOCK_END[name]]);
            branches.push({ cond, body: r.nodes });
            if (!r.stop) throw new Bad({ code: "unclosed", detail: name });
            tags += r.piece!.tags;
            if (r.stop === BLOCK_END[name]) break;
            if (r.stop === "elsif") {
              if (name === "unless") throw new Bad({ code: "unexpected", detail: "elsif" });
              cond = parseCond(r.piece!.inner.slice(5).trim(), r.piece!.inner);
            } else {
              const e = read([BLOCK_END[name], "elsif", "else"]);
              if (e.stop !== BLOCK_END[name]) throw new Bad({ code: e.stop ? "unexpected" : "unclosed", detail: e.stop ?? name });
              branches.push({ cond: null, body: e.nodes });
              tags += e.piece!.tags;
              break;
            }
          }
          nodes.push({ t: "if", branches, negate: name === "unless", tags });
          break;
        }
        case "for": {
          const m = /^([A-Za-z_][\w-]*)\s+in\s+(.+)$/.exec(rest);
          if (!m) throw new Bad({ code: "bad_expression", detail: p.inner });
          // The list, then its options in any order: limit: n, offset: n, reversed.
          let spec = m[2];
          let reversed = false;
          let limit: Operand | undefined;
          let offset: Operand | undefined;
          spec = spec.replace(/\breversed\b/, () => ((reversed = true), "")).trim();
          const lim = /\blimit\s*:\s*([^\s,]+)/.exec(spec);
          if (lim) {
            limit = new Reader(lex(lim[1]), lim[1]).operand();
            spec = spec.replace(lim[0], "").trim();
          }
          const off = /\boffset\s*:\s*([^\s,]+)/.exec(spec);
          if (off) {
            offset = new Reader(lex(off[1]), off[1]).operand();
            spec = spec.replace(off[0], "").trim();
          }
          const r0 = new Reader(lex(spec.replace(/,\s*$/, "")), spec);
          const list = r0.operand();
          if (!r0.done()) throw new Bad({ code: "bad_expression", detail: p.inner });
          const r = read(["else", "endfor"]);
          if (!r.stop) throw new Bad({ code: "unclosed", detail: "for" });
          let empty: Node[] = [];
          let tags = p.tags + r.piece!.tags;
          if (r.stop === "else") {
            const e = read(["endfor", "else"]);
            if (e.stop !== "endfor") throw new Bad({ code: e.stop ? "unexpected" : "unclosed", detail: e.stop ?? "for" });
            empty = e.nodes;
            tags += e.piece!.tags;
          }
          nodes.push({ t: "for", name: m[1], list, limit, offset, reversed, body: r.nodes, empty, tags });
          break;
        }
        case "assign": {
          const m = /^([A-Za-z_][\w-]*)\s*=\s*(.+)$/.exec(rest);
          if (!m) throw new Bad({ code: "bad_expression", detail: p.inner });
          nodes.push({ t: "assign", name: m[1], expr: parseExpr(m[2]), tags: p.tags });
          break;
        }
        case "capture": {
          const m = /^([A-Za-z_][\w-]*)$/.exec(rest);
          if (!m) throw new Bad({ code: "bad_expression", detail: p.inner });
          const r = read(["endcapture"]);
          if (!r.stop) throw new Bad({ code: "unclosed", detail: "capture" });
          nodes.push({ t: "capture", name: m[1], body: r.nodes, tags: p.tags + r.piece!.tags });
          break;
        }
        case "comment": {
          // Everything up to endcomment is dropped, tags and all.
          let depth = 1;
          let tags = p.tags;
          while (i < pieces.length) {
            const q = pieces[i++];
            if (q.kind === "tag" && /^comment\b/.test(q.inner)) depth++;
            if (q.kind === "tag" && /^endcomment\b/.test(q.inner) && --depth === 0) {
              tags += q.tags;
              break;
            }
          }
          if (depth) throw new Bad({ code: "unclosed", detail: "comment" });
          if (tags) nodes.push({ t: "tags", v: tags });
          break;
        }
        case "break":
        case "continue":
          nodes.push({ t: name });
          if (p.tags) nodes.push({ t: "tags", v: p.tags });
          break;
        default:
          // An end, else or elsif where nothing is open.
          throw new Bad({ code: "unexpected", detail: name });
      }
    }
    return { nodes, stop: null };
  };
  const r = read([]);
  return r.nodes;
}

// ── Values ──────────────────────────────────────────────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const numeric = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v);
  return null;
};
/** Empty is false: nil, false, "", only spaces, an empty list or group. Everything else is true. */
const truthy = (v: unknown) => !(v === null || v === undefined || v === false || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length));
const isEmpty = (v: unknown) => (typeof v === "string" && v === "") || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length);
const isBlank = (v: unknown) => !truthy(v);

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

// ── Running a template ──────────────────────────────────────────────────────────────────────────────────────────

type Ctx = { scope: Scope; locals: Map<string, unknown>[]; opts: Options; steps: number; size: number };
const BREAK = Symbol("break");
const CONTINUE = Symbol("continue");

function lookup(ctx: Ctx, name: string): unknown {
  for (let i = ctx.locals.length - 1; i >= 0; i--) if (ctx.locals[i].has(name)) return ctx.locals[i].get(name);
  return Object.hasOwn(ctx.scope, name) ? ctx.scope[name] : undefined;
}

function value(ctx: Ctx, o: Operand): unknown {
  if ("lit" in o) return o.lit;
  if ("range" in o) {
    const a = Math.trunc(numeric(value(ctx, o.range[0])) ?? 0);
    const b = Math.trunc(numeric(value(ctx, o.range[1])) ?? 0);
    const out: number[] = [];
    for (let n = a; n <= b; n++) {
      if (++ctx.steps > MAX_STEPS) throw new TooBig("steps");
      out.push(n);
    }
    return out;
  }
  let v = lookup(ctx, o.path[0] as string);
  for (let i = 1; i < o.path.length; i++) {
    const k = o.path[i];
    v = step(v, typeof k === "string" ? k : value(ctx, k));
  }
  return v;
}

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
  return f.replace(/%([aAbBdejHImMpSyYZ%])/g, (_, c: string) => {
    switch (c) {
      case "a":
        return name({ weekday: "short" });
      case "A":
        return name({ weekday: "long" });
      case "b":
        return name({ month: "short" });
      case "B":
        return name({ month: "long" });
      case "d":
        return pad(d.getUTCDate());
      case "e":
        return String(d.getUTCDate());
      case "j":
        return pad(Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1, 3);
      case "H":
        return pad(h);
      case "I":
        return pad(h % 12 || 12);
      case "m":
        return pad(d.getUTCMonth() + 1);
      case "M":
        return pad(d.getUTCMinutes());
      case "p":
        return h < 12 ? "AM" : "PM";
      case "S":
        return pad(d.getUTCSeconds());
      case "y":
        return pad(d.getUTCFullYear() % 100);
      case "Y":
        return String(d.getUTCFullYear());
      case "Z":
        return "UTC";
      default:
        return "%";
    }
  });
}

function applyFilter(ctx: Ctx, v: unknown, f: Filter): unknown {
  const args = f.args.map((a) => value(ctx, a));
  const s = () => show(v);
  const language = ctx.opts.language || "en";
  switch (f.name) {
    case "default":
      return truthy(v) ? v : args[0];
    case "upcase":
      return s().toUpperCase();
    case "downcase":
      return s().toLowerCase();
    case "capitalize": {
      const t = s();
      return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
    }
    case "truncate": {
      const t = s();
      const n = Math.max(0, Math.trunc(numeric(args[0]) ?? 50));
      const end = args[1] === undefined ? "..." : show(args[1]);
      const chars = [...t];
      if (chars.length <= n) return t;
      return chars.slice(0, Math.max(0, n - [...end].length)).join("") + end;
    }
    case "date": {
      const d = toDate(v, ctx.opts.now ?? Date.now());
      if (!d || Number.isNaN(d.getTime())) return v;
      return strftime(d, args[0] === undefined ? "%Y-%m-%d" : show(args[0]), language);
    }
    case "money": {
      const n = numeric(v);
      if (n === null) return v;
      const currency = args[0] === undefined ? "" : show(args[0]).toUpperCase();
      const format = kept(`n|${language}|${currency}`, () => new Intl.NumberFormat(language, currency ? { style: "currency", currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      return format ? format.format(n) : n.toFixed(2);
    }
    case "round": {
      const n = numeric(v);
      if (n === null) return v;
      const p = Math.min(10, Math.max(0, Math.trunc(numeric(args[0]) ?? 0)));
      return Number(n.toFixed(p));
    }
    case "plus":
    case "minus": {
      const a = numeric(v) ?? 0;
      const b = numeric(args[0]) ?? 0;
      return f.name === "plus" ? a + b : a - b;
    }
    case "size":
      return Array.isArray(v) ? v.length : isObj(v) ? Object.keys(v).length : s().length;
    case "first":
      return Array.isArray(v) ? v[0] : typeof v === "string" ? (v[0] ?? "") : undefined;
    case "last":
      return Array.isArray(v) ? v[v.length - 1] : typeof v === "string" ? (v[v.length - 1] ?? "") : undefined;
    case "join":
      return Array.isArray(v) ? v.map(show).join(args[0] === undefined ? " " : show(args[0])) : s();
    case "url_encode":
      return encodeURIComponent(s());
    default:
      return v;
  }
}

function evalExpr(ctx: Ctx, e: Expr): unknown {
  let v = value(ctx, e.base);
  for (const f of e.filters) v = applyFilter(ctx, v, f);
  return v;
}

function equal(a: unknown, b: unknown): boolean {
  if (a === EMPTY || b === EMPTY) return isEmpty(a === EMPTY ? b : a);
  if (a === BLANK || b === BLANK) return isBlank(a === BLANK ? b : a);
  const x = numeric(a);
  const y = numeric(b);
  if (x !== null && y !== null) return x === y;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (typeof a === "string" && typeof b === "string") return a === b;
  return a === b;
}

function compare(ctx: Ctx, c: Cmp): boolean {
  const a = value(ctx, c.left);
  if (!c.op) return a !== EMPTY && a !== BLANK && truthy(a);
  const b = value(ctx, c.right!);
  switch (c.op) {
    case "==":
      return equal(a, b);
    case "!=":
      return !equal(a, b);
    case "contains":
      if (b === null || b === undefined) return false;
      if (typeof a === "string") return a.includes(show(b));
      if (Array.isArray(a)) return a.some((x) => equal(x, b));
      if (isObj(a)) return Object.hasOwn(a, show(b));
      return false;
    default: {
      // Numbers by value, other text (ISO dates among them) in order; missing data is never more or less than anything.
      if (a === null || a === undefined || b === null || b === undefined || a === "" || b === "") return false;
      const x = numeric(a);
      const y = numeric(b);
      const [l, r] = x !== null && y !== null ? [x, y] : typeof a === "string" && typeof b === "string" ? [a, b] : [null, null];
      if (l === null || r === null) return false;
      return c.op === "<" ? l < r : c.op === ">" ? l > r : c.op === "<=" ? l <= r : l >= r;
    }
  }
}

function test(ctx: Ctx, c: Cond): boolean {
  if (c.and) return compare(ctx, c.and[0]) && test(ctx, c.and[1]);
  if (c.or) return compare(ctx, c.or[0]) || test(ctx, c.or[1]);
  return compare(ctx, c.cmp!);
}

function emit(ctx: Ctx, out: string[], s: string) {
  if (!s) return;
  ctx.size += s.length;
  if (ctx.size > MAX_OUTPUT) throw new TooBig("output");
  out.push(s);
}

function print(v: unknown, mode: Mode): string {
  const s = show(v);
  return mode === "html" ? escapeHtml(s) : mode === "url" ? encodeURIComponent(s) : s;
}

function run(ctx: Ctx, nodes: Node[], mode: Mode, out: string[]): typeof BREAK | typeof CONTINUE | undefined {
  for (const n of nodes) {
    if (++ctx.steps > MAX_STEPS) throw new TooBig("steps");
    switch (n.t) {
      case "text":
        emit(ctx, out, n.v);
        break;
      case "tags":
        emit(ctx, out, n.v);
        break;
      case "out": {
        // Not an expression: its words, without the braces (a typo never shows template syntax).
        // In HTML, what was written is the editor's own markup, kept as it was.
        emit(ctx, out, n.expr ? print(evalExpr(ctx, n.expr), mode) + n.tags : mode === "url" ? "" : n.written);
        break;
      }
      case "if": {
        emit(ctx, out, n.tags);
        for (const b of n.branches) {
          if (b.cond === null || test(ctx, b.cond) !== (n.negate && b === n.branches[0])) {
            const r = run(ctx, b.body, mode, out);
            if (r) return r;
            break;
          }
        }
        break;
      }
      case "for": {
        emit(ctx, out, n.tags);
        let list = value(ctx, n.list);
        let items: unknown[] = Array.isArray(list) ? list : isObj(list) ? Object.entries(list).map(([k, v]) => [k, v]) : truthy(list) && typeof list !== "boolean" ? [list] : [];
        const offset = n.offset ? Math.max(0, Math.trunc(numeric(value(ctx, n.offset)) ?? 0)) : 0;
        items = items.slice(offset);
        if (n.limit) items = items.slice(0, Math.max(0, Math.trunc(numeric(value(ctx, n.limit)) ?? 0)));
        if (n.reversed) items = [...items].reverse();
        if (!items.length) {
          const r = run(ctx, n.empty, mode, out);
          if (r) return r;
          break;
        }
        const locals = new Map<string, unknown>();
        ctx.locals.push(locals);
        try {
          for (let i = 0; i < items.length; i++) {
            locals.set(n.name, items[i]);
            locals.set("forloop", { index: i + 1, index0: i, rindex: items.length - i, rindex0: items.length - i - 1, first: i === 0, last: i === items.length - 1, length: items.length });
            const r = run(ctx, n.body, mode, out);
            if (r === BREAK) break;
          }
        } finally {
          ctx.locals.pop();
        }
        list = undefined;
        break;
      }
      case "assign":
        emit(ctx, out, n.tags);
        ctx.locals[0].set(n.name, evalExpr(ctx, n.expr));
        break;
      case "capture": {
        emit(ctx, out, n.tags);
        // What's captured is printed later as text: made in plain text, escaped where it lands.
        const inner: string[] = [];
        const r = run(ctx, n.body, "text", inner);
        ctx.locals[0].set(n.name, inner.join(""));
        if (r) return r;
        break;
      }
      case "break":
        return BREAK;
      case "continue":
        return CONTINUE;
    }
  }
  return undefined;
}

// ── What the rest of the app uses ───────────────────────────────────────────────────────────────────────────────

export type Template = { nodes: Node[] } | { problem: Problem };

/** Parses a template: its tree, or the first mistake in it. */
export function parse(src: string, mode: Mode): Template {
  try {
    return { nodes: build(cut(src, mode === "html")) };
  } catch (e) {
    if (e instanceof Bad) return { problem: e.problem };
    throw e;
  }
}

// Parsed once per text and mode: a campaign fills the same few texts for every person. Keyed by the text itself, whose
// hash the engine keeps, so a lookup costs nothing however long the text.
const caches: Record<Mode, Map<string, Template>> = { html: new Map(), url: new Map(), text: new Map() };
function cached(src: string, mode: Mode): Template {
  const cache = caches[mode];
  let t = cache.get(src);
  if (!t) {
    t = parse(src, mode);
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    cache.set(src, t);
  }
  return t;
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
  const ctx: Ctx = { scope, locals: [new Map()], opts, steps: 0, size: 0 };
  const out: string[] = [];
  run(ctx, t.nodes, "text", out);
  return out.join("") === "1";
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
  const ctx: Ctx = { scope, locals: [new Map()], opts, steps: 0, size: 0 };
  const out: string[] = [];
  if ("nodes" in t) run(ctx, t.nodes, mode, out);
  else {
    // The mistake's tags go; outputs that read are filled, others keep their words.
    const html = mode === "html";
    for (const p of cut(src, html)) {
      if (p.kind === "text") emit(ctx, out, p.v);
      else if (p.kind === "tag") emit(ctx, out, p.tags);
      else {
        let s: string;
        try {
          s = print(evalExpr(ctx, parseExpr(p.inner)), mode) + p.tags;
        } catch (e) {
          if (e instanceof TooBig) throw e;
          s = mode === "url" ? "" : p.raw;
        }
        emit(ctx, out, s);
      }
    }
  }
  // Whatever is left (a lone {{, }}, {% or %}) goes too.
  return out.join("").replace(/\{\{|\}\}|\{%|%\}/g, "");
}

/** The names a template reads from the person's data in its conditions and loops (not its own assigns and loop items). */
function namesInConditions(nodes: Node[], own: Set<string>, out: Set<string>) {
  const fromOperand = (o: Operand | undefined) => {
    if (!o) return;
    if ("path" in o) {
      const root = o.path[0] as string;
      if (!own.has(root) && root !== "forloop") out.add(root);
      for (const k of o.path) if (typeof k !== "string") fromOperand(k);
    } else if ("range" in o) o.range.forEach(fromOperand);
  };
  const fromCond = (c: Cond) => {
    const cmp = c.cmp ?? c.and?.[0] ?? c.or?.[0];
    if (cmp) {
      fromOperand(cmp.left);
      fromOperand(cmp.right);
    }
    if (c.and) fromCond(c.and[1]);
    if (c.or) fromCond(c.or[1]);
  };
  for (const n of nodes) {
    if (n.t === "assign") own.add(n.name);
    if (n.t === "capture") {
      own.add(n.name);
      namesInConditions(n.body, own, out);
    }
    if (n.t === "if")
      for (const b of n.branches) {
        if (b.cond) fromCond(b.cond);
        namesInConditions(b.body, own, out);
      }
    if (n.t === "for") {
      fromOperand(n.list);
      const inner = new Set(own).add(n.name);
      namesInConditions(n.body, inner, out);
      namesInConditions(n.empty, own, out);
    }
  }
}

/**
 * The mistakes in a template, for whoever writes it: the first error in its tags, or conditions and loops on data
 * nobody on these lists has (`known`: the names a person's data can hold). Empty when it's fine.
 */
export function check(src: string, mode: Mode, known?: Iterable<string>): Problem[] {
  if (!src.includes("{")) return [];
  const t = parse(src, mode);
  if ("problem" in t) return [t.problem];
  if (!known) return [];
  const names = new Set<string>();
  namesInConditions(t.nodes, new Set(), names);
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
  const operand = (o: Operand | undefined, names: Map<string, string[] | null>): string[] | null => {
    if (!o) return null;
    if ("range" in o) {
      o.range.forEach((r) => operand(r, names));
      return null;
    }
    if (!("path" in o)) return null;
    const head = o.path[0] as string;
    if (head === "forloop") return null;
    const bound = names.get(head);
    if (bound === null) return null;
    const path = [...(bound ?? [head])];
    for (const seg of o.path.slice(1)) {
      if (typeof seg === "string") {
        if (seg === "size") break;
        path.push(seg === "first" || seg === "last" ? "[]" : seg);
      } else if ("lit" in seg && typeof seg.lit === "number") path.push("[]");
      else {
        operand(seg, names);
        break;
      }
    }
    out.push(path);
    return path;
  };
  const expr = (e: Expr | null, names: Map<string, string[] | null>) => {
    if (!e) return null;
    for (const f of e.filters) f.args.forEach((a) => operand(a, names));
    return operand(e.base, names);
  };
  const cond = (c: Cond, names: Map<string, string[] | null>) => {
    const cmp = c.cmp ?? c.and?.[0] ?? c.or?.[0];
    if (cmp) {
      operand(cmp.left, names);
      operand(cmp.right, names);
    }
    if (c.and) cond(c.and[1], names);
    if (c.or) cond(c.or[1], names);
  };
  const nodes = (list: Node[], names: Map<string, string[] | null>) => {
    for (const n of list) {
      if (n.t === "out") expr(n.expr, names);
      else if (n.t === "assign") names.set(n.name, expr(n.expr, names));
      else if (n.t === "capture") {
        nodes(n.body, names);
        names.set(n.name, null);
      } else if (n.t === "if")
        for (const b of n.branches) {
          if (b.cond) cond(b.cond, names);
          nodes(b.body, names);
        }
      else if (n.t === "for") {
        const list = operand(n.list, names);
        operand(n.limit, names);
        operand(n.offset, names);
        nodes(n.body, new Map(names).set(n.name, list ? [...list, "[]"] : null));
        nodes(n.empty, names);
      }
    }
  };
  nodes(t.nodes, new Map(loops));
  return out;
}
