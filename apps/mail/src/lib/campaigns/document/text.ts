import { isSendableUrl } from "../../links.ts";
import { escapeHtml } from "../render.ts";

/*
 * A text block's HTML as it goes out. The builder and the API clean text when it's saved (cleanComposerHtml, with
 * headings); this runs again when the email is made, without a parser, so a document changed by other means still
 * can't put markup in an email: a tag that isn't one of the composer's, written as the cleaner writes it, is shown as
 * text. Each kept tag gets its own inline style (mail apps drop style sheets and apply their own sizes otherwise).
 */

const INLINE = new Set(["strong", "em", "u", "s", "sub", "sup", "code", "a"]);
const BLOCKS = new Set(["p", "ul", "ol", "li", "blockquote", "h1", "h2", "h3"]);
const KEPT = new Set([...INLINE, ...BLOCKS, "br"]);

/** `headingSize`: for a text that is one heading alone (the builder's Heading), the size it was given. */
export type TextStyle = { color: string; link: string; font: string; headingSize?: number };

/** A text that is one heading and nothing else: the builder's Heading block. A heading followed by more is a text. */
export const onlyHeading = (html: string) => /^\s*<h([1-3])[^>]*>(?:(?!<\/?(?:h[1-3]|p|ul|ol|li|blockquote)\b)[\s\S])*<\/h\1>\s*$/.test(html);

function styleOf(tag: string, s: TextStyle): string {
  switch (tag) {
    case "p":
      return "margin:0";
    case "h1":
      return "margin:0 0 8px;font-size:28px;line-height:1.25;font-weight:700";
    case "h2":
      return "margin:0 0 6px;font-size:22px;line-height:1.3;font-weight:700";
    case "h3":
      return "margin:0 0 4px;font-size:18px;line-height:1.35;font-weight:700";
    case "ul":
    case "ol":
      return "margin:0;padding:0 0 0 24px";
    case "li":
      return "margin:0";
    case "blockquote":
      return "margin:0 0 0 0.8ex;border-left:2px solid #cccccc;padding-left:1ex;color:#555555";
    case "code":
      return "font-family:Menlo,Consolas,monospace;font-size:90%;background:#f2f2f2;padding:0 3px;border-radius:3px";
    case "a":
      return `color:${s.link};text-decoration:underline`;
    default:
      return "";
  }
}

/** One tag, if it's one the cleaner writes: its name, whether it closes, and the attributes kept. Null otherwise. */
function readTag(tag: string): { name: string; closing: boolean; attrs: Record<string, string> } | null {
  const m = /^<(\/?)([a-z][a-z0-9]*)((?:\s+[a-z-]+="[^"<>]*")*)\s*\/?>$/i.exec(tag);
  if (!m) return null;
  const name = m[2].toLowerCase();
  if (!KEPT.has(name)) return null;
  const attrs: Record<string, string> = {};
  for (const [, k, v] of m[3].matchAll(/([a-z-]+)="([^"]*)"/gi)) attrs[k.toLowerCase()] = v;
  return { name, closing: m[1] === "/", attrs };
}

const decodeAttr = (v: string) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** The text block's HTML with only the composer's tags, each styled, and every tag closed inside the block. */
export function styleText(html: string, s: TextStyle): string {
  const open: string[] = [];
  const out = html.replace(/<[^>]*>?|[^<]+/g, (token) => {
    if (token[0] !== "<") return token.replace(/>/g, "&gt;");
    // Comments and anything that isn't one of the kept tags, written as the cleaner writes them, show as text.
    const t = readTag(token);
    if (!t) return /^<!--/.test(token) ? "" : escapeHtml(token);
    if (t.name === "br") return "<br>";
    if (t.closing) {
      const at = open.lastIndexOf(t.name);
      if (at < 0) return "";
      return open.splice(at).reverse().map((n) => `</${n}>`).join("");
    }
    let attrs = "";
    if (t.name === "a") {
      const href = decodeAttr(t.attrs.href ?? "").trim();
      // A link the composer wouldn't send stays as its text: an <a> with no address, which mail apps show as text.
      if (isSendableUrl(href)) attrs += ` href="${escapeHtml(href)}"`;
    }
    if ((t.name === "ol" && /^\d{1,6}$/.test(t.attrs.start ?? "")) || (t.name === "li" && /^\d{1,6}$/.test(t.attrs.value ?? "")))
      attrs += t.name === "ol" ? ` start="${t.attrs.start}"` : ` value="${t.attrs.value}"`;
    // A nested list's item, which the editor shows without a marker.
    const extra = t.name === "li" && /list-style:\s*none/.test(t.attrs.style ?? "") ? ";list-style:none" : "";
    let style = styleOf(t.name, s) + extra;
    if (s.headingSize && /^h[1-3]$/.test(t.name)) style = style.replace(/font-size:\d+px/, `font-size:${s.headingSize}px`);
    open.push(t.name);
    return `<${t.name}${attrs}${style ? ` style="${style}"` : ""}>`;
  });
  return out + open.reverse().map((n) => `</${n}>`).join("");
}

/**
 * The same looks as a style sheet under `scope`, for the builder's canvas while a text is typed into: the words keep
 * the look they'll have in the email. Never in mail that goes out (mail apps drop style sheets).
 */
export function textCss(scope: string, s: TextStyle): string {
  return [...BLOCKS, ...INLINE]
    .map((tag) => [tag, styleOf(tag, s)] as const)
    .filter(([, style]) => style)
    .map(([tag, style]) => `${scope} ${tag}{${style}}`)
    .join("\n");
}
