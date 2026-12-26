/*
 * Mistakes in a campaign's Liquid (PRD 37, phase 2): every place words go, in every language, read by `check`. The
 * builder shows them on their blocks once saved; a campaign with one can't be sent. Pure, so the builder runs it too.
 */
import { BUILT_IN_VARIABLES } from "./render.ts";
import { type Block, type Condition, type EmailDocument, type Item, NO_VALUE, columnsOf, isLogic, versionDocument } from "./document/index.ts";
import { type Mode, type Problem, check } from "./liquid.ts";

/**
 * What can be wrong in a design: a mistake in its Liquid, or in its logic blocks and "Show if" conditions (a rule left
 * unfinished, a Switch value in two cases).
 */
export type AnyProblem = Problem | { code: "incomplete_condition" | "duplicate_case"; detail: string };
/** Where a mistake is: a block (by id) or the subject, preview text or message of a language version. */
export type TemplateProblem = { language: string; block: string | null; field: string; problem: AnyProblem };

/** Every item of a list, with the names a Repeat around it adds (its item, and forloop). */
function walk(list: Item[], extra: string[], fn: (it: Item, extra: string[]) => void) {
  for (const it of list) {
    fn(it, extra);
    if (it.type === "Row") columnsOf(it).forEach((c) => walk(c, extra, fn));
    else if (isLogic(it))
      it.props.branches.forEach((b, i) => walk(b.content, it.type === "Repeat" && i === 0 ? [...extra, it.props.as, "forloop"] : extra, fn));
  }
}

const root = (path: string) => path.split(".")[0];

/** What's wrong with one condition: unfinished rules, fields nobody has, Liquid that can't be read. */
function conditionProblems(c: Condition | undefined, known: Set<string> | undefined): AnyProblem[] {
  if (!c || (!c.rules.length && !c.liquid)) return [{ code: "incomplete_condition", detail: "" }];
  if (c.liquid) {
    if (/\{%|%\}|\{\{|\}\}/.test(c.liquid)) return [{ code: "bad_expression", detail: c.liquid }];
    return check(`{% if ${c.liquid} %}{% endif %}`, "text", known);
  }
  const out: AnyProblem[] = [];
  for (const r of c.rules) {
    if (!r.field || !/^[A-Za-z_]\w*(\.\w+)*$/.test(r.field) || (!NO_VALUE.includes(r.op) && !r.value.trim())) out.push({ code: "incomplete_condition", detail: r.field });
    else if (known && !known.has(root(r.field))) out.push({ code: "unknown_field", detail: root(r.field) });
  }
  return out;
}

/** The mistakes of a design's logic (shared by every language): its If, Switch and Repeat blocks and "Show if" conditions. */
export function logicProblems(doc: EmailDocument, fields?: string[]): { block: string; field: string; problem: AnyProblem }[] {
  const base = fields ? [...BUILT_IN_VARIABLES, "language", ...fields] : undefined;
  const out: { block: string; field: string; problem: AnyProblem }[] = [];
  walk(doc.content, [], (it, extra) => {
    const known = base ? new Set([...base, ...extra]) : undefined;
    const add = (field: string, list: AnyProblem[]) => list.forEach((problem) => out.push({ block: it.props.id, field, problem }));
    const when = (it.props as { when?: Condition }).when;
    if (when) add("when", conditionProblems(when, known));
    if (!isLogic(it)) return;
    if (it.type === "If") it.props.branches.forEach((b, i) => !b.else && add(`branches.${i}`, conditionProblems(b.when, known)));
    else if (it.type === "Switch") {
      const f = it.props.field;
      if (!f || !/^[A-Za-z_]\w*(\.\w+)*$/.test(f)) add("field", [{ code: "incomplete_condition", detail: f }]);
      else if (known && !known.has(root(f))) add("field", [{ code: "unknown_field", detail: root(f) }]);
      const seen = new Set<string>();
      it.props.branches.forEach((b, i) => {
        if (b.else) return;
        if (!b.values?.length) add(`branches.${i}`, [{ code: "incomplete_condition", detail: "" }]);
        for (const v of b.values ?? []) {
          if (seen.has(v)) add(`branches.${i}`, [{ code: "duplicate_case", detail: v }]);
          seen.add(v);
        }
      });
    } else {
      const l = it.props.list;
      if (!l || !/^[A-Za-z_]\w*(\.\w+)*$/.test(l)) add("list", [{ code: "incomplete_condition", detail: l }]);
      else if (known && !known.has(root(l))) add("list", [{ code: "unknown_field", detail: root(l) }]);
    }
  });
  return out;
}

/** The words of a block, with how each is filled: the texts and labels as text, links as links, a Text's HTML as HTML. */
export function wordsOfBlock(b: Block): [string, string, Mode][] {
  const p = b.props as Record<string, unknown>;
  const str = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : "");
  switch (b.type) {
    case "Text":
      return [["text", str("text"), "html"]];
    case "Button":
      return [
        ["label", str("label"), "text"],
        ["href", str("href"), "url"],
      ];
    case "Image":
      return [
        ["alt", str("alt"), "text"],
        ["href", str("href"), "url"],
      ];
    case "Video":
      return [
        ["alt", str("alt"), "text"],
        ["url", str("url"), "url"],
      ];
    case "Card":
      return [
        ["alt", str("alt"), "text"],
        ["heading", str("heading"), "text"],
        ["text", str("text"), "text"],
        ["label", str("label"), "text"],
        ["href", str("href"), "url"],
      ];
    case "Quote":
      return [
        ["text", str("text"), "text"],
        ["name", str("name"), "text"],
        ["role", str("role"), "text"],
      ];
    case "Code":
      return [
        ["code", str("code"), "text"],
        ["caption", str("caption"), "text"],
      ];
    case "Event":
      return [
        ["heading", str("heading"), "text"],
        ["location", str("location"), "text"],
        ["details", str("details"), "text"],
        ["label", str("label"), "text"],
      ];
    case "Menu":
      return b.props.items.flatMap((it, i): [string, string, Mode][] => [
        [`items.${i}.label`, it.label, "text"],
        [`items.${i}.href`, it.href, "url"],
      ]);
    case "Social":
      return b.props.links.map((l, i): [string, string, Mode] => [`links.${i}`, l.href, "url"]);
    case "Table":
      return b.props.cells.flatMap((row, i) => row.map((cell, j): [string, string, Mode] => [`cells.${i}.${j}`, cell, "text"]));
    default:
      return [];
  }
}

export type VersionWords = { language: string; subject: string; preview: string; html?: string; button_label?: string; button_url?: string; words?: string | null };

/**
 * Every mistake in a campaign, each once: its subject and preview text in every language, then its design (each
 * language in its own words) or, written before the builder, its message and button. `fields`: the keys of the
 * lists' fields, so a condition or loop on something nobody has is reported (without them, it isn't).
 */
export function templateProblems(input: { document: EmailDocument | null; versions: VersionWords[]; defaultLanguage: string; fields?: string[] }): TemplateProblem[] {
  const known = input.fields ? [...BUILT_IN_VARIABLES, "language", ...input.fields] : undefined;
  const out: TemplateProblem[] = [];
  const seen = new Set<string>();
  const add = (language: string, block: string | null, field: string, src: string, mode: Mode, extra: string[] = []) => {
    for (const problem of check(src, mode, known && extra.length ? [...known, ...extra] : known)) {
      const key = JSON.stringify([block, field, problem]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ language, block, field, problem });
    }
  };
  // The default language first: a mistake its words share with another language is shown once, on it.
  const versions = [...input.versions].sort((a, b) => Number(b.language === input.defaultLanguage) - Number(a.language === input.defaultLanguage));
  for (const v of versions) {
    add(v.language, null, "subject", v.subject, "text");
    add(v.language, null, "preview", v.preview, "text");
    if (input.document) {
      const doc = versionDocument(input.document, v.words ?? null, v.language === input.defaultLanguage);
      walk(doc.content, [], (it, extra) => {
        if (it.type !== "Row" && !isLogic(it)) for (const [field, src, mode] of wordsOfBlock(it)) add(v.language, it.props.id, field, src, mode, extra);
      });
      // The logic is the layout, the same in every language: its mistakes are told once, in the default's.
      if (v.language === input.defaultLanguage) for (const x of logicProblems(input.document, input.fields)) out.push({ language: v.language, ...x });
    } else {
      add(v.language, null, "message", v.html ?? "", "html");
      add(v.language, null, "button_label", v.button_label ?? "", "text");
      add(v.language, null, "button_url", v.button_url ?? "", "url");
    }
  }
  return out;
}
