/*
 * Campaign variables (PRD 16, item 20): {{email}}, {{first_name}}, {{last_name}} and a list's own fields, each with an
 * optional default for people without it: {{first_name | "there"}}. Pure (no database, no Worker APIs), so the tests
 * run it directly.
 *
 * Two promises: nobody ever sees a {{…}} (an unknown variable, a typo or a stray brace is dropped), and a value
 * someone typed into their own name can never become markup (values and defaults are escaped in HTML).
 */

import { render as liquid } from "./liquid.ts";

/** What a person's variables are filled from. `fields` holds their list fields, by key. `language`: the version they get. */
export type Person = {
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  language?: string | null;
  /** A Data field's value (PRD 37) can be any JSON: as a variable, a list or an object prints nothing. */
  fields?: Record<string, unknown>;
};

export type Rendered = { subject: string; html: string; text: string };

/** The variables every subscriber has, in the order the menu shows them. */
export const BUILT_IN_VARIABLES = ["first_name", "last_name", "email"] as const;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ldquo: "“", rdquo: "”" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The inside of {{…}}: a name, then maybe | "default" (straight, curly or single quotes). */
const INNER = /^\s*([a-z][a-z0-9_]{0,31})\s*(?:\|\s*(?:"([^"]*)"|“([^”]*)”|'([^']*)')\s*)?$/;
/** {{ … }}, with nothing that could be another pair inside. In HTML, a tag inside one (bold on half a name) is allowed and dropped. */
const TOKEN = /\{\{((?:(?!\{\{|\}\})[\s\S]){0,200})\}\}/g;

/** The value of one variable for a person: '' when they have none. Never a property every object has. */
export function valueOf(person: Person, name: string): string {
  if (name === "email") return person.email ?? "";
  if (name === "first_name") return person.first_name ?? "";
  if (name === "last_name") return person.last_name ?? "";
  const fields = person.fields ?? {};
  if (!Object.hasOwn(fields, name)) return "";
  const v = fields[name];
  return typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";
}

/** Parses the inside of a {{…}}: null when it isn't a variable. */
export function parseVariable(inner: string): { name: string; fallback: string } | null {
  const m = INNER.exec(inner);
  if (!m) return null;
  return { name: m[1], fallback: m[2] ?? m[3] ?? m[4] ?? "" };
}

/** What a person's Liquid reads: their address, names and language, and their list fields (Data fields as lists and groups). */
export function scopeOf(person: Person): Record<string, unknown> {
  const scope: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(person.fields ?? {})) scope[k] = typeof v === "string" ? v.trim() : v;
  scope.email = (person.email ?? "").trim();
  scope.first_name = (person.first_name ?? "").trim();
  scope.last_name = (person.last_name ?? "").trim();
  if (person.language) scope.language = person.language;
  return scope;
}

/**
 * Fills a template for a person, with the Liquid subset (`liquid.ts`): variables, conditions, loops. `html`: the
 * template is HTML (the editor's), so what's inside {{…}} and {%…%} is read without its tags and entities, what's put
 * in is escaped, and the tags that were inside stay (bold that began inside a variable still ends). `"url"`: a link,
 * values encoded so they stay part of it. Otherwise (a subject, the plain text) values go in as they are. Something
 * between {{ and }} that isn't an expression keeps its words, without the braces.
 */
export function fill(template: string, person: Person, html: boolean | "url"): string {
  return liquid(template, scopeOf(person), html === "url" ? "url" : html ? "html" : "text", { language: person.language ?? undefined });
}

/** The variables a template uses, each once, in order. */
export function variablesIn(template: string): string[] {
  const seen = new Set<string>();
  for (const [, inner] of template.matchAll(TOKEN)) {
    const v = parseVariable(decode(inner.replace(/<[^>]*>/g, "")).replace(/ /g, " "));
    if (v) seen.add(v.name);
  }
  return [...seen];
}

/** One version of a campaign, as written. */
export type VersionContent = {
  subject: string;
  preview: string;
  html: string;
  text: string;
  buttonLabel: string;
  buttonUrl: string;
};

/** The footer under every campaign email, already in the person's language. */
export type Footer = {
  /** "You're receiving this because you subscribed to Product updates." */
  reason: string;
  /** The sender's name and postal address. */
  sender: string;
  address: string;
  /** "Unsubscribe" */
  unsubscribeLabel: string;
  unsubscribeUrl: string;
  /** "View it in your browser", above a designed email that shows its web version. */
  viewLabel?: string;
};

/**
 * Where a campaign's header image is loaded from: an uploaded image at the app's public address
 * (`<base>/campaign-image/<campaign>/<file>`), or the https address a campaign written before uploads holds. '' for none.
 */
export const headerImageUrl = (base: string, campaignId: string, value: string | null | undefined) =>
  !value ? "" : /^https?:\/\//i.test(value) ? value : `${base}/campaign-image/${encodeURIComponent(campaignId)}/${encodeURIComponent(value)}`;

const safeUrl = (url: string) => /^https:\/\//i.test(url.trim()) || /^http:\/\//i.test(url.trim()) ? url.trim() : "";

/**
 * The whole email for one person: subject, HTML and plain text, variables filled. The layout is a single column of
 * inline styles, the only styling mail clients keep. Without a footer (the editor's preview of the content alone) none
 * is drawn. `pixel`: where an invisible 1×1 image loads from, for a campaign that records opens and has no header image.
 */
export function renderCampaign(c: VersionContent & { headerImage?: string; pixel?: string }, person: Person, footer?: Footer): Rendered {
  const subject = fill(c.subject, person, false).replace(/[\r\n]+/g, " ").trim();
  const preview = fill(c.preview, person, false).trim();
  const body = fill(c.html, person, true);
  const label = fill(c.buttonLabel, person, false).trim();
  const url = safeUrl(fill(c.buttonUrl, person, "url"));
  const image = safeUrl(c.headerImage ?? "");

  const parts: string[] = [];
  // The preview text: shown by inboxes after the subject, hidden in the email itself.
  if (preview)
    parts.push(`<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preview)}${"&#847;&zwnj;&nbsp;".repeat(30)}</div>`);
  parts.push('<div style="max-width:600px;margin:0 auto;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6;color:#1a1a1a">');
  if (image) parts.push(`<img src="${escapeHtml(image)}" alt="" width="568" style="display:block;width:100%;max-width:568px;height:auto;border:0;border-radius:8px;margin:0 0 24px">`);
  // Paragraphs as in the editor: Enter is a new line, an empty line is a gap. No space added between them.
  parts.push(`<div>${body}</div>`);
  if (label && url)
    parts.push(
      `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#1a1a1a;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:6px">${escapeHtml(label)}</a></p>`,
    );
  if (footer) {
    const f = (s: string) => escapeHtml(s);
    parts.push(
      `<hr style="border:0;border-top:1px solid #e5e5e5;margin:32px 0 16px">` +
        `<div style="font-size:12px;line-height:1.5;color:#6b6b6b">` +
        `<p style="margin:0 0 6px">${f(footer.reason)}</p>` +
        `<p style="margin:0 0 6px">${f(footer.sender)}${footer.address ? `<br>${f(footer.address).replace(/\r?\n/g, "<br>")}` : ""}</p>` +
        `<p style="margin:0"><a href="${f(footer.unsubscribeUrl)}" style="color:#6b6b6b">${f(footer.unsubscribeLabel)}</a></p>` +
        `</div>`,
    );
  }
  // An invisible 1×1 image, for a campaign that records opens and has no header image to load.
  const pixel = safeUrl(c.pixel ?? "");
  if (pixel && !image) parts.push(`<img src="${escapeHtml(pixel)}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;margin:0">`);
  parts.push("</div>");

  const textParts = [fill(c.text, person, false).trim()];
  if (label && url) textParts.push(`${label}: ${url}`);
  if (footer)
    textParts.push(
      ["--", footer.reason, footer.sender, footer.address.trim(), `${footer.unsubscribeLabel}: ${footer.unsubscribeUrl}`].filter(Boolean).join("\n"),
    );
  return { subject, html: `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#ffffff">${parts.join("")}</body></html>`, text: textParts.filter(Boolean).join("\n\n") };
}

/** Which version a person gets: theirs if the campaign has it, otherwise the campaign's default. */
export function versionFor(languages: string[], personLanguage: string | null | undefined, defaultLanguage: string): string {
  return personLanguage && languages.includes(personLanguage) ? personLanguage : defaultLanguage;
}
