/*
 * Mistakes in a campaign's Liquid (PRD 37, phase 2): every place words go, in every language, read by `check`. The
 * builder shows them on their blocks once saved; a campaign with one can't be sent. Pure, so the builder runs it too.
 */
import { BUILT_IN_VARIABLES } from "./render.ts";
import { type Block, type EmailDocument, blocksOf, versionDocument } from "./document/index.ts";
import { type Mode, type Problem, check } from "./liquid.ts";

/** Where a mistake is: a block (by id) or the subject, preview text or message of a language version. */
export type TemplateProblem = { language: string; block: string | null; field: string; problem: Problem };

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
  const add = (language: string, block: string | null, field: string, src: string, mode: Mode) => {
    for (const problem of check(src, mode, known)) {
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
      for (const b of blocksOf(doc)) for (const [field, src, mode] of wordsOfBlock(b)) add(v.language, b.props.id, field, src, mode);
    } else {
      add(v.language, null, "message", v.html ?? "", "html");
      add(v.language, null, "button_label", v.button_label ?? "", "text");
      add(v.language, null, "button_url", v.button_url ?? "", "url");
    }
  }
  return out;
}
