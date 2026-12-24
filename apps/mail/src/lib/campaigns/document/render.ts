import { composerText } from "../../compose/html.ts";
import { type Footer, type Person, type Rendered, escapeHtml, fill } from "../render.ts";
import { type Block, type EmailDocument, type Item, type RowBlock, SLOTS, layoutSplit } from "./index.ts";
import { onlyHeading, styleText } from "./text.ts";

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

/** A block's cell padding: its own above and below, plus the space it asked for. */
const vpad = (base: number, b: { above?: number; below?: number }, sides = "0") => `padding:${base + (b.above ?? 0)}px ${sides} ${base + (b.below ?? 0)}px`;

const BUTTON_SIZES = { sm: { pad: "8px 16px", font: 14 }, md: { pad: "12px 24px", font: 16 }, lg: { pad: "16px 32px", font: 18 } } as const;

const cell = (inner: string, style = "", alignTo = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td${alignTo ? ` align="${alignTo}"` : ""} style="${style}">${inner}</td></tr></table>`;

/** One block at a given width (px), as HTML. '' when there's nothing to show (a button without a label or link). */
function drawBlock(b: Block, width: number, c: Ctx): string {
  switch (b.type) {
    case "Text": {
      const p = b.props;
      const color = p.color || c.text;
      const heading = onlyHeading(p.text);
      const html = styleText(fill(p.text, c.person, true), { color, link: c.link, font: c.font, headingSize: heading && p.size ? p.size : undefined });
      // A heading's size is its tag's; a text's is its cell's.
      const size = !heading && p.size ? p.size : 16;
      return cell(html, `${vpad(8, p)};font-family:${c.font};font-size:${size}px;line-height:1.6;color:${color};text-align:${p.align}`);
    }
    case "Image": {
      const src = imageSrc(b.props.src, c);
      if (!src) return "";
      const w = Math.max(1, Math.floor((width * b.props.width) / 100));
      const alt = escapeHtml(fill(b.props.alt, c.person, false));
      const img = `<img src="${escapeHtml(src)}" alt="${alt}" width="${w}" style="display:block;width:100%;max-width:${w}px;height:auto;border:0;outline:none;text-decoration:none${b.props.radius ? `;border-radius:${b.props.radius}px` : ""}">`;
      const href = web(fill(b.props.href, c.person, "url"));
      const inner = href ? `<a href="${escapeHtml(href)}" style="display:block">${img}</a>` : img;
      // A table the image's width, placed by its cell: what centres an image in Outlook. Whole (contain), it can sit on
      // a background with padding around it.
      const p = b.props;
      const frame = p.fit === "contain" && (p.background || p.padding);
      const td = frame ? `<td${p.background ? ` bgcolor="${p.background}"` : ""} style="padding:${p.padding}px${p.background ? `;background:${p.background}` : ""}${p.radius ? `;border-radius:${p.radius}px` : ""}">` : "<td>";
      return cell(
        `<table role="presentation" width="${w}" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:${w}px"><tr>${td}${inner}</td></tr></table>`,
        vpad(8, p),
        p.align,
      );
    }
    case "Button": {
      const label = fill(b.props.label, c.person, false).trim();
      const href = web(fill(b.props.href, c.person, "url"));
      if (!label || !href) return "";
      const p = b.props;
      const size = BUTTON_SIZES[p.size];
      const outline = p.style === "outline";
      const fixed = p.width === "fixed" ? Math.min(p.fixed, width) : 0;
      const wide = p.width === "full" || fixed > 0;
      const tableWidth = p.width === "full" ? ' width="100%"' : fixed ? ` width="${fixed}"` : "";
      const tableStyle = p.width === "full" ? ";width:100%" : fixed ? `;width:${fixed}px` : "";
      // A coloured cell with the link inside: Outlook draws the colour even where it ignores the link's own. Outline: no
      // colour, a border in it instead.
      const button =
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${tableWidth} style="border-collapse:separate${tableStyle}"><tr>` +
        `<td align="center"${outline ? "" : ` bgcolor="${p.background}"`} style="${outline ? `border:${p.borderWidth}px solid ${p.background};` : `background:${p.background};`}border-radius:${p.radius}px">` +
        `<a href="${escapeHtml(href)}" style="display:${wide ? "block" : "inline-block"};padding:${size.pad};font-family:${c.font};font-size:${size.font}px;line-height:1.25;font-weight:600;color:${p.color};text-decoration:none;border-radius:${p.radius}px">${escapeHtml(label)}</a>` +
        `</td></tr></table>`;
      return cell(button, vpad(12, p), p.align);
    }
    case "Divider":
      return cell(
        `<div style="border-top:${b.props.thickness}px solid ${b.props.color};font-size:0;line-height:0;height:0">&nbsp;</div>`,
        vpad(12, b.props),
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

/** How wide each of a row's columns is, in px, for a content width: by its shares, less the gaps between them. */
export function columnWidths(layout: string, width: number, split?: number[], gap = GUTTER): number[] {
  // The layout's own split is its exact fractions (a third is a third, not 33%): emails written before splits keep their widths.
  const own = !split || split.join() === layoutSplit(layout as RowBlock["props"]["layout"]).join();
  const shares = own ? layout.split("-").map(Number) : split;
  const total = shares.reduce((a, b) => a + b, 0);
  const free = width - gap * (shares.length - 1);
  return shares.map((n) => Math.floor((free * n) / total));
}

/** A row hidden on phones or computers: a class the email's media query uses. */
const hideClass = (hide: RowBlock["props"]["hide"]) => (hide === "phone" ? "gm-hide-phone" : hide === "computer" ? "gm-hide-computer" : "");

/**
 * A row. `bleed`: drawn without its background, which the email puts across the whole window around it (and the
 * builder's mark goes there too).
 */
function rowHtml(it: RowBlock, width: number, c: Ctx, bleed = false): string {
  const p = it.props;
  const inner = width - 2 * p.padding;
  const gap = p.gap;
  const widths = columnWidths(p.layout, inner, p.split, gap);
  const many = widths.length > 1;
  // Stacked in reverse on phones: the columns are written last first, and shown first to last on computers (rtl).
  const reverse = p.reverse && p.stack && many;
  const cells = widths.map((w, i) => {
    let blocks = p[SLOTS[i]].map((b) => blockHtml(b, w, c)).join("");
    if (!blocks && c.e.marks) blocks = `<div data-column="${SLOTS[i]}" style="padding:8px 0">${placeholder(c.e.marks.placeholders.column, c)}</div>`;
    const pad = `padding:0 ${i < widths.length - 1 ? gap / 2 : 0}px 0 ${i > 0 ? gap / 2 : 0}px`;
    // With marks, each column says which it is, so the canvas can drop a block between the ones it holds.
    return `<td${c.e.marks ? ` data-slot="${SLOTS[i]}"` : ""}${p.stack && many ? ' class="gm-col"' : ""}${reverse ? ' dir="ltr"' : ""} width="${w + (i > 0 ? gap / 2 : 0) + (i < widths.length - 1 ? gap / 2 : 0)}" valign="${p.valign}" style="vertical-align:${p.valign};${pad}">${blocks}</td>`;
  });
  if (reverse) cells.reverse();
  const bgColour = bleed ? "" : p.background;
  const bg = bgColour ? `;background:${bgColour}` : "";
  const corners = p.radius && !bleed ? `;border-collapse:separate;border-radius:${p.radius}px;overflow:hidden` : ";border-collapse:collapse";
  const hide = bleed ? "" : hideClass(p.hide);
  const table = `<table${c.e.marks && !bleed ? ` data-block="${escapeHtml(p.id)}"` : ""}${hide ? ` class="${hide}"` : ""} role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${corners.slice(1)}${bg}${hide === "gm-hide-computer" && !c.e.marks ? ";display:none;mso-hide:all" : ""}"${bgColour ? ` bgcolor="${bgColour}"` : ""}><tr><td style="padding:${p.padding}px"><table role="presentation"${reverse ? ' dir="rtl"' : ""} width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr>${cells.join("")}</tr></table></td></tr></table>`;
  // Space above and below: around the row, outside its background.
  if (!p.above && !p.below) return table;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td style="padding:${p.above}px 0 ${p.below}px">${table}</td></tr></table>`;
}

function itemHtml(it: Item, width: number, c: Ctx): string {
  return it.type === "Row" ? rowHtml(it, width, c) : blockHtml(it, width, c);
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

/**
 * Rows hidden on a size, inside the phone media query: gone on phones, shown again for computers' hidden ones. In the
 * builder, dimmed on the size they're hidden on rather than gone, so they can still be picked.
 */
function hideCss(marks: boolean): string {
  return marks
    ? ".gm-hide-phone{opacity:.35!important}.gm-hide-computer{opacity:1!important}"
    : ".gm-hide-phone{display:none!important;mso-hide:all!important}.gm-hide-computer{display:table!important;mso-hide:none!important}";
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
  const bleeds = e.document.content.some((it) => it.type === "Row" && it.props.bleed);
  // The content's card: the email's width, centred, on the page's colour. `top`/`bottom`: whether it starts or ends the
  // email (a full-bleed row between two cards splits the padding).
  const openCard = (top: boolean, bottom: boolean) =>
    `<!--[if mso]><table role="presentation" width="${s.width}" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${s.content}" style="max-width:${s.width}px;background:${s.content};border-collapse:collapse"><tr><td style="padding:${bleeds ? `${top ? PADDING : 0}px ${PADDING}px ${bottom ? PADDING : 0}px` : `${PADDING}px`};font-family:${c.font};font-size:16px;line-height:1.6;color:${s.text}">`;
  const closeCard = `</td></tr></table><!--[if mso]></td></tr></table><![endif]-->`;
  const tail = () => {
    const out: string[] = [];
    if (!e.document.content.length && e.marks) out.push(`<div data-column="email" style="padding:8px 0">${placeholder(e.marks.placeholders.email, c)}</div>`);
    if (footer) out.push(footerHtml(footer, c));
    // An invisible 1×1 image, for a campaign that records opens and has no uploaded image to count them with.
    const pixel = web(e.pixel ?? "");
    if (pixel && !c.firstUpload.used) out.push(`<img src="${escapeHtml(pixel)}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;margin:0">`);
    return out.join("");
  };

  if (!bleeds) {
    // Without full-bleed rows: one card, as phase 1 wrote it.
    parts.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${s.background}" style="background:${s.background}"><tr><td align="center" style="padding:24px 12px">` + openCard(true, true),
    );
    for (const it of e.document.content) parts.push(itemHtml(it, inner, c));
    parts.push(tail());
    parts.push(`${closeCard}</td></tr></table>`);
  } else {
    // Full-bleed rows run the window's width between the cards; their content stays at the email's width.
    parts.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${s.background}" style="background:${s.background}"><tr><td align="center" style="padding:24px 0">`);
    const items = e.document.content;
    let open = false;
    items.forEach((it, i) => {
      if (it.type === "Row" && it.props.bleed) {
        if (open) parts.push(`${closeCard}</td></tr></table>`);
        open = false;
        const p = it.props;
        const hide = hideClass(p.hide);
        parts.push(
          `<table${c.e.marks ? ` data-block="${escapeHtml(p.id)}"` : ""}${hide ? ` class="${hide}"` : ""} role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${p.background ? ` bgcolor="${p.background}"` : ""} style="border-collapse:collapse${p.background ? `;background:${p.background}` : ""}${hide === "gm-hide-computer" && !c.e.marks ? ";display:none;mso-hide:all" : ""}"><tr><td align="center" style="padding:0 12px">` +
            `<!--[if mso]><table role="presentation" width="${s.width}" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->` +
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:${s.width}px;border-collapse:collapse"><tr><td style="padding:0 ${PADDING}px;font-family:${c.font};font-size:16px;line-height:1.6;color:${s.text}">${rowHtml(it, inner, c, true)}</td></tr></table>` +
            `<!--[if mso]></td></tr></table><![endif]--></td></tr></table>`,
        );
        return;
      }
      if (!open) {
        const first = !items.slice(0, i).some((x) => !(x.type === "Row" && x.props.bleed));
        parts.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td align="center" style="padding:0 12px">` + openCard(first, false));
        open = true;
      }
      parts.push(itemHtml(it, inner, c));
    });
    // The footer (and the opens image) end the email in a card of their own, or the last one.
    if (!open) parts.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td align="center" style="padding:0 12px">` + openCard(false, true));
    parts.push(tail());
    parts.push(`${closeCard}</td></tr></table></td></tr></table>`);
  }

  const head =
    `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">` +
    // A space between the closing braces: "}}" never appears in an email, as no variable is left behind.
    `<style>@media only screen and (max-width:${s.width}px){.gm-col{display:block!important;width:100%!important;max-width:100%!important;padding:0!important}.gm-col+.gm-col{padding-top:8px!important}${hideCss(!!e.marks)} }${e.marks ? ".gm-hide-computer{opacity:.35}" : ""}</style>`;
  const html = `<!DOCTYPE html><html><head>${head}</head><body style="margin:0;padding:0;background:${s.background}">${parts.join("")}</body></html>`;

  const text = plainText(e.document, person);
  if (footer)
    text.push(["--", footer.reason, footer.sender, footer.address.trim(), `${footer.unsubscribeLabel}: ${footer.unsubscribeUrl}`].filter(Boolean).join("\n"));
  return { subject, html, text: text.join("\n\n") };
}
