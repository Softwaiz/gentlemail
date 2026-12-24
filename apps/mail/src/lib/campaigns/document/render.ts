import { composerText } from "../../compose/html.ts";
import { type Footer, type Person, type Rendered, escapeHtml, fill } from "../render.ts";
import { type Block, type EmailDocument, type Item, SLOTS } from "./index.ts";
import { styleText } from "./text.ts";

/*
 * A campaign's document as the email people get (PRD 36): tables and inline styles, the only layout every inbox keeps,
 * Outlook on Windows included (it gets a fixed-width table of its own). One media query stacks a row's columns on
 * phones; an inbox that ignores it shows them side by side, still readable. The footer is always added after the
 * document, and the plain-text version is written from the same blocks.
 *
 * Variables are filled per block: in text as HTML (escaped), in links encoded, elsewhere as text. Pure, like
 * ../render.ts: the tests run it directly, and the builder's preview uses the same code.
 */

const FONTS = {
  sans: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
  serif: "Georgia,'Times New Roman',Times,serif",
} as const;
/** Space around the content, and between columns. */
const PADDING = 24;
const GUTTER = 16;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DocumentEmail = {
  subject: string;
  preview: string;
  /** The document, already in the person's language (inLanguage). */
  document: EmailDocument;
  /** Where an uploaded image (by its id) is loaded from: the app's public address for it. */
  imageUrl: (id: string) => string;
  /** For a campaign that records opens: the person's own address for the first uploaded image, which then counts the open. */
  openImage?: string;
  /** Otherwise (no uploaded image), an invisible 1×1 image loaded from here. */
  pixel?: string;
  /**
   * Only for the builder's canvas, never for mail that goes out: each row and block carries `data-block="its id"`, so
   * the builder knows what's under the pointer, and a block with nothing to send yet (an image without a picture, a
   * button without a label or link) is drawn as a placeholder that can be selected.
   */
  marks?: { placeholders: Record<Block["type"] | "column" | "email", string> };
};

const web = (url: string) => (/^https?:\/\/[^\s"<>]+$/i.test(url.trim()) ? url.trim() : "");

type Ctx = { person: Person; e: DocumentEmail; font: string; text: string; link: string; firstUpload: { used: boolean } };

/** Where an image's src points, for this person: '' for nothing we'd send. */
function imageSrc(src: string, c: Ctx): string {
  if (UUID.test(src)) {
    if (c.e.openImage && !c.firstUpload.used) {
      c.firstUpload.used = true;
      return web(c.e.openImage);
    }
    return web(c.e.imageUrl(src));
  }
  return web(src);
}

const cell = (inner: string, style = "", alignTo = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td${alignTo ? ` align="${alignTo}"` : ""} style="${style}">${inner}</td></tr></table>`;

/** One block at a given width (px), as HTML. '' when there's nothing to show (a button without a label or link). */
function drawBlock(b: Block, width: number, c: Ctx): string {
  switch (b.type) {
    case "Text": {
      const html = styleText(fill(b.props.text, c.person, true), { color: c.text, link: c.link, font: c.font });
      return cell(html, `padding:8px 0;font-family:${c.font};font-size:16px;line-height:1.6;color:${c.text};text-align:${b.props.align}`);
    }
    case "Image": {
      const src = imageSrc(b.props.src, c);
      if (!src) return "";
      const w = Math.max(1, Math.floor((width * b.props.width) / 100));
      const alt = escapeHtml(fill(b.props.alt, c.person, false));
      const img = `<img src="${escapeHtml(src)}" alt="${alt}" width="${w}" style="display:block;width:100%;max-width:${w}px;height:auto;border:0;outline:none;text-decoration:none${b.props.radius ? `;border-radius:${b.props.radius}px` : ""}">`;
      const href = web(fill(b.props.href, c.person, "url"));
      const inner = href ? `<a href="${escapeHtml(href)}" style="display:block">${img}</a>` : img;
      // A table the image's width, placed by its cell: what centres an image in Outlook.
      return cell(
        `<table role="presentation" width="${w}" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:${w}px"><tr><td>${inner}</td></tr></table>`,
        "padding:8px 0",
        b.props.align,
      );
    }
    case "Button": {
      const label = fill(b.props.label, c.person, false).trim();
      const href = web(fill(b.props.href, c.person, "url"));
      if (!label || !href) return "";
      const p = b.props;
      // A coloured cell with the link inside: Outlook draws the colour even where it ignores the link's own.
      const button =
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${p.full ? ' width="100%"' : ""} style="border-collapse:separate${p.full ? ";width:100%" : ""}"><tr>` +
        `<td align="center" bgcolor="${p.background}" style="background:${p.background};border-radius:${p.radius}px">` +
        `<a href="${escapeHtml(href)}" style="display:${p.full ? "block" : "inline-block"};padding:12px 24px;font-family:${c.font};font-size:16px;line-height:1.25;font-weight:600;color:${p.color};text-decoration:none;border-radius:${p.radius}px">${escapeHtml(label)}</a>` +
        `</td></tr></table>`;
      return cell(button, "padding:12px 0", p.align);
    }
    case "Divider":
      return cell(
        `<div style="border-top:${b.props.thickness}px solid ${b.props.color};font-size:0;line-height:0;height:0">&nbsp;</div>`,
        "padding:12px 0",
      );
    case "Spacer":
      return cell("&nbsp;", `height:${b.props.height}px;font-size:0;line-height:0`);
  }
}

/** Puts `data-block` on the outer table of a row's or block's HTML, for the builder's canvas. */
const marked = (html: string, id: string) => html.replace(/^<table/, `<table data-block="${escapeHtml(id)}"`);

/** The builder's placeholder: a dashed box with its (translated) name, where there's nothing to show yet. */
const placeholder = (label: string, c: Ctx) =>
  `<div style="border:1.5px dashed #b4b9b1;border-radius:8px;padding:20px 12px;text-align:center;font-family:${c.font};font-size:13px;line-height:1.4;color:#7b827c">${escapeHtml(label)}</div>`;

/** One block as HTML; with marks, marked, and a placeholder where there's nothing to send yet. */
function blockHtml(b: Block, width: number, c: Ctx): string {
  const html = drawBlock(b, width, c);
  if (!c.e.marks) return html;
  if (html) return marked(html, b.props.id);
  return marked(cell(placeholder(c.e.marks.placeholders[b.type], c), "padding:8px 0"), b.props.id);
}

/** How wide each of a row's columns is, in px, for a content width. */
export function columnWidths(layout: string, width: number): number[] {
  const parts = layout.split("-").map(Number);
  const total = parts.reduce((a, b) => a + b, 0);
  const free = width - GUTTER * (parts.length - 1);
  return parts.map((n) => Math.floor((free * n) / total));
}

function itemHtml(it: Item, width: number, c: Ctx): string {
  if (it.type !== "Row") return blockHtml(it, width, c);
  const p = it.props;
  const inner = width - 2 * p.padding;
  const widths = columnWidths(p.layout, inner);
  const cells = widths.map((w, i) => {
    let blocks = p[SLOTS[i]].map((b) => blockHtml(b, w, c)).join("");
    if (!blocks && c.e.marks) blocks = `<div data-column="${SLOTS[i]}" style="padding:8px 0">${placeholder(c.e.marks.placeholders.column, c)}</div>`;
    const pad = `padding:0 ${i < widths.length - 1 ? GUTTER / 2 : 0}px 0 ${i > 0 ? GUTTER / 2 : 0}px`;
    // With marks, each column says which it is, so the canvas can drop a block between the ones it holds.
    return `<td${c.e.marks ? ` data-slot="${SLOTS[i]}"` : ""}${p.stack && widths.length > 1 ? ' class="gm-col"' : ""} width="${w + (i > 0 ? GUTTER / 2 : 0) + (i < widths.length - 1 ? GUTTER / 2 : 0)}" valign="top" style="vertical-align:top;${pad}">${blocks}</td>`;
  });
  const bg = p.background ? `;background:${p.background}` : "";
  return `<table${c.e.marks ? ` data-block="${escapeHtml(p.id)}"` : ""} role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse${bg}"${p.background ? ` bgcolor="${p.background}"` : ""}><tr><td style="padding:${p.padding}px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr>${cells.join("")}</tr></table></td></tr></table>`;
}

function footerHtml(f: Footer, c: Ctx): string {
  const h = escapeHtml;
  return cell(
    `<div style="border-top:1px solid #e5e5e5;font-size:0;line-height:0;height:0;margin:0 0 16px">&nbsp;</div>` +
      `<p style="margin:0 0 6px">${h(f.reason)}</p>` +
      `<p style="margin:0 0 6px">${h(f.sender)}${f.address ? `<br>${h(f.address).replace(/\r?\n/g, "<br>")}` : ""}</p>` +
      `<p style="margin:0"><a href="${h(f.unsubscribeUrl)}" style="color:#6b6b6b;text-decoration:underline">${h(f.unsubscribeLabel)}</a></p>`,
    `padding:32px 0 0;font-family:${c.font};font-size:12px;line-height:1.5;color:#6b6b6b`,
  );
}

/** The plain-text version: each block in reading order, columns one after the other. */
function plainText(doc: EmailDocument, person: Person): string[] {
  const out: string[] = [];
  const add = (b: Block) => {
    if (b.type === "Text") out.push(fill(composerText(b.props.text), person, false).trim());
    else if (b.type === "Button") {
      const label = fill(b.props.label, person, false).trim();
      const href = web(fill(b.props.href, person, "url"));
      if (label && href) out.push(`${label}: ${href}`);
    } else if (b.type === "Image") {
      const href = web(fill(b.props.href, person, "url"));
      const alt = fill(b.props.alt, person, false).trim();
      if (href) out.push(alt ? `${alt}: ${href}` : href);
    }
  };
  for (const it of doc.content) {
    if (it.type === "Row") for (const s of SLOTS.slice(0, it.props.layout.split("-").length)) it.props[s].forEach(add);
    else add(it);
  }
  return out.filter(Boolean);
}

/** The whole email for one person, from a campaign's document. Without a footer (a preview of the design alone), none is drawn. */
export function renderDocumentEmail(e: DocumentEmail, person: Person, footer?: Footer): Rendered {
  const s = e.document.root.props;
  const c: Ctx = { person, e, font: FONTS[s.font], text: s.text, link: s.link, firstUpload: { used: false } };
  const subject = fill(e.subject, person, false).replace(/[\r\n]+/g, " ").trim();
  const preview = fill(e.preview, person, false).trim();
  const inner = s.width - 2 * PADDING;

  const parts: string[] = [];
  // The preview text: shown by inboxes after the subject, hidden in the email itself.
  if (preview)
    parts.push(`<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preview)}${"&#847;&zwnj;&nbsp;".repeat(30)}</div>`);
  parts.push(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${s.background}" style="background:${s.background}"><tr><td align="center" style="padding:24px 12px">` +
      `<!--[if mso]><table role="presentation" width="${s.width}" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${s.content}" style="max-width:${s.width}px;background:${s.content};border-collapse:collapse"><tr><td style="padding:${PADDING}px;font-family:${c.font};font-size:16px;line-height:1.6;color:${s.text}">`,
  );
  for (const it of e.document.content) parts.push(itemHtml(it, inner, c));
  if (!e.document.content.length && e.marks) parts.push(`<div data-column="email" style="padding:8px 0">${placeholder(e.marks.placeholders.email, c)}</div>`);
  if (footer) parts.push(footerHtml(footer, c));
  // An invisible 1×1 image, for a campaign that records opens and has no uploaded image to count them with.
  const pixel = web(e.pixel ?? "");
  if (pixel && !c.firstUpload.used) parts.push(`<img src="${escapeHtml(pixel)}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;margin:0">`);
  parts.push(`</td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table>`);

  const head =
    `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">` +
    // A space between the closing braces: "}}" never appears in an email, as no variable is left behind.
    `<style>@media only screen and (max-width:${s.width}px){.gm-col{display:block!important;width:100%!important;max-width:100%!important;padding:0!important}.gm-col+.gm-col{padding-top:8px!important} }</style>`;
  const html = `<!DOCTYPE html><html><head>${head}</head><body style="margin:0;padding:0;background:${s.background}">${parts.join("")}</body></html>`;

  const text = plainText(e.document, person);
  if (footer)
    text.push(["--", footer.reason, footer.sender, footer.address.trim(), `${footer.unsubscribeLabel}: ${footer.unsubscribeUrl}`].filter(Boolean).join("\n"));
  return { subject, html, text: text.join("\n\n") };
}
