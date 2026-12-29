import { composerText } from "../../compose/html.ts";
import { type Footer, type Person, type Rendered, escapeHtml, fill } from "../render.ts";
import { type Block, type Branch, type Condition, type EmailDocument, type Item, type Logic, type Network, type Piece, type RowBlock, SLOTS, isLogic, layoutSplit } from "./index.ts";
import { conditionHolds, openFor, repeatItems, resolve, withItem } from "./logic.ts";
import { eventWhen } from "./event.ts";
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
  /** Where a file the app ships is loaded from (`/email/social/x-colour.png`): the app's public address. Relative when left out. */
  assetUrl?: (path: string) => string;
  /** For a campaign that records opens: the person's own address for the first uploaded image, which then counts the open. */
  openImage?: string;
  /** Otherwise (no uploaded image drawn for this person), an invisible 1×1 image loaded from here. */
  pixel?: string;
  /** This person's web version (/v/<token>), shown above the email when the document asks for it. */
  viewUrl?: string;
  /** An Event block's calendar file (/e/<token>.ics), by block id. Without it, events have no button. */
  eventUrl?: (blockId: string) => string;
  /** The version's language (`en`, `fr`): how an event's date is written. */
  language?: string;
  /**
   * Only for the builder's canvas, never for mail that goes out: each row and block carries `data-block="its id"`, so
   * the builder knows what's under the pointer, and a block with nothing to send yet (an image without a picture, a
   * button without a label or link) is drawn as a placeholder that can be selected.
   */
  /** `errors`: blocks with a mistake in their Liquid, outlined in red. */
  marks?: {
    /** `cell`: what an empty table cell shows, so it can be clicked and typed into. */
    placeholders: Record<Block["type"] | "column" | "email" | "branch", string> & { cell?: string };
    errors?: string[];
    /**
     * Logic blocks, drawn as a frame with a tab per branch and the open branch's blocks: each branch's tab (by branch
     * id), which branch is open (by block id, else the one the person gets), and the buttons that add a branch.
     */
    logic?: { tabs: Record<string, string>; open: Record<string, string>; add: { If: string; Switch: string }; addElse: { If: string; Switch: string }; gets?: string };
  };
};

const web = (url: string) => (/^https?:\/\/[^\s"<>]+$/i.test(url.trim()) ? url.trim() : "");

/** `people`: who each block copy is filled for, once Repeats are drawn (resolve). */
type Ctx = { person: Person; e: DocumentEmail; font: string; text: string; link: string; firstUpload: { used: boolean; src?: string }; people?: WeakMap<object, Person> };

/** The context for one block: filled for the person its copy was drawn for (a Repeat's item), else the email's. */
const forBlock = (b: object, c: Ctx): Ctx => {
  const who = c.people?.get(b);
  return who && who !== c.person ? { ...c, person: who } : c;
};

/**
 * Where an image's src points, for this person: '' for nothing we'd send. `opens`: an Image block, the only kind whose
 * first uploaded file can count the open (the engine serves that file at the person's own address).
 */
function imageSrc(src: string, c: Ctx, opens = false): string {
  if (UUID.test(src)) {
    if (opens && c.e.openImage && !c.firstUpload.used) {
      c.firstUpload.used = true;
      c.firstUpload.src = src;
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
      const src = imageSrc(b.props.src, c, true);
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
      const button = buttonHtml(b.props, width, c);
      return button && cell(button, vpad(12, b.props), b.props.align);
    }
    case "Divider":
      return cell(
        `<div style="border-top:${b.props.thickness}px solid ${b.props.color};font-size:0;line-height:0;height:0">&nbsp;</div>`,
        vpad(12, b.props),
      );
    case "Spacer":
      return cell("&nbsp;", `height:${b.props.height}px;font-size:0;line-height:0`);
    case "Video": {
      const p = b.props;
      const src = imageSrc(p.src, c);
      if (!src) return "";
      const w = Math.max(1, Math.floor((width * p.width) / 100));
      const img = `<img src="${escapeHtml(src)}" alt="${escapeHtml(fill(p.alt, c.person, false))}" width="${w}" style="display:block;width:100%;max-width:${w}px;height:auto;border:0;outline:none;text-decoration:none${p.radius ? `;border-radius:${p.radius}px` : ""}">`;
      const href = web(fill(p.url, c.person, "url"));
      const inner = href ? `<a href="${escapeHtml(href)}" style="display:block">${img}</a>` : img;
      return cell(`<table role="presentation" width="${w}" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:${w}px"><tr><td>${inner}</td></tr></table>`, vpad(8, p), p.align);
    }
    case "Social": {
      const p = b.props;
      const asset = c.e.assetUrl ?? ((path: string) => path);
      const icons = p.links
        .map((l) => ({ ...l, href: l.network === "email" ? mailto(l.href) : web(fill(l.href, c.person, "url")) }))
        .filter((l) => l.href)
        .map(
          (l, i, all) =>
            `<td style="padding:0 ${i < all.length - 1 ? p.gap : 0}px 0 0"><a href="${escapeHtml(l.href)}" style="display:block"><img src="${escapeHtml(asset(`/email/social/${l.network}-${p.style}.png`))}" alt="${NETWORK_NAMES[l.network]}" width="${p.size}" height="${p.size}" style="display:block;width:${p.size}px;height:${p.size}px;border:0"></a></td>`,
        );
      if (!icons.length) return "";
      return cell(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr>${icons.join("")}</tr></table>`, vpad(12, p), p.align);
    }
    case "Menu": {
      const p = b.props;
      const color = p.color || c.link;
      const sep = { dot: "·", bar: "|", none: "" }[p.separator];
      const links = p.items
        .map((it) => ({ label: fill(it.label, c.person, false).trim(), href: web(fill(it.href, c.person, "url")) }))
        .filter((it) => it.label)
        .map((it) => {
          const style = `color:${color};text-decoration:none${p.bold ? ";font-weight:600" : ""}`;
          return it.href ? `<a href="${escapeHtml(it.href)}" style="${style}">${escapeHtml(it.label)}</a>` : `<span style="${style}">${escapeHtml(it.label)}</span>`;
        });
      if (!links.length) return "";
      const between = sep ? `<span style="color:${color};opacity:.5;padding:0 8px">${sep}</span>` : `<span style="padding:0 10px"></span>`;
      return cell(links.join(between), `${vpad(8, p)};font-family:${c.font};font-size:${p.size}px;line-height:1.6;text-align:${p.align}`);
    }
    case "Card": {
      const p = b.props;
      const color = p.color || c.text;
      const inner = width - 2 * p.padding;
      const parts: string[] = [];
      const src = imageSrc(p.src, c);
      if (src)
        parts.push(
          `<img src="${escapeHtml(src)}" alt="${escapeHtml(fill(p.alt, c.person, false))}" width="${inner}" style="display:block;width:100%;max-width:${inner}px;height:auto;border:0;outline:none${p.radius && !p.padding ? `;border-radius:${p.radius}px ${p.radius}px 0 0` : p.radius ? `;border-radius:${Math.max(0, p.radius - 4)}px` : ""}">`,
        );
      const heading = fill(p.heading, c.person, false).trim();
      if (heading) parts.push(`<p style="margin:${src ? 16 : 0}px 0 0;font-size:20px;line-height:1.3;font-weight:700;color:${color}">${escapeHtml(heading)}</p>`);
      const text = fill(p.text, c.person, false).trim();
      if (text) parts.push(`<p style="margin:${src || heading ? 8 : 0}px 0 0;font-size:15px;line-height:1.6;color:${color}">${escapeHtml(text).replace(/\r?\n/g, "<br>")}</p>`);
      const button = buttonHtml({ label: p.label, href: p.href, background: p.buttonBackground, color: p.buttonColor, radius: 6, size: "sm", style: "filled", width: "fit", fixed: 0, borderWidth: 0 }, inner, c);
      if (button) parts.push(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${p.align === "center" ? "center" : p.align}" style="margin-top:16px"><tr><td>${button}</td></tr></table>`);
      if (!parts.length) return "";
      const bg = p.background ? ` bgcolor="${p.background}"` : "";
      return cell(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${bg} style="border-collapse:separate${p.background ? `;background:${p.background}` : ""}${p.radius ? `;border-radius:${p.radius}px;overflow:hidden` : ""}"><tr><td align="${p.align}" style="padding:${p.padding}px;font-family:${c.font};text-align:${p.align}">${parts.join("")}</td></tr></table>`,
        vpad(8, p),
      );
    }
    case "Quote": {
      const p = b.props;
      const text = fill(p.text, c.person, false).trim();
      if (!text) return "";
      const color = p.color || c.text;
      const name = fill(p.name, c.person, false).trim();
      const role = fill(p.role, c.person, false).trim();
      const photo = imageSrc(p.src, c);
      const who =
        name || role
          ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${p.align === "center" ? ' align="center"' : ""} style="margin-top:12px;border-collapse:collapse"><tr>` +
            (photo ? `<td style="padding-right:12px" valign="middle"><img src="${escapeHtml(photo)}" alt="" width="44" height="44" style="display:block;width:44px;height:44px;border-radius:22px;border:0"></td>` : "") +
            `<td valign="middle" style="font-family:${c.font};font-size:14px;line-height:1.4;color:${color};text-align:left">${name ? `<strong>${escapeHtml(name)}</strong>` : ""}${name && role ? "<br>" : ""}${role ? `<span style="opacity:.7">${escapeHtml(role)}</span>` : ""}</td></tr></table>`
          : "";
      const bar = p.align === "left" ? `border-left:4px solid ${p.accent};padding:4px 0 4px 20px;` : "";
      return cell(
        `<div style="${bar}text-align:${p.align}"><p style="margin:0;font-family:${c.font};font-size:${p.size}px;line-height:1.5;font-style:italic;color:${color}">${escapeHtml(text).replace(/\r?\n/g, "<br>")}</p>${who}</div>`,
        vpad(12, p),
      );
    }
    case "Table": {
      const p = b.props;
      // In the builder, every row and cell is drawn, empty ones too, each saying where it is, so it can be typed into.
      const marks = c.e.marks;
      const rows = marks ? p.cells : p.cells.filter((r) => r.some((x) => x.trim()));
      if (!rows.length) return "";
      const empty = marks ? `<span style="opacity:.4">${escapeHtml(marks.placeholders.cell ?? "")}</span>` : "";
      const trs = rows.map((r, i) => {
        const head = p.header && i === 0;
        const tag = head ? "th" : "td";
        const stripe = p.stripes && !head && (p.header ? i : i + 1) % 2 === 0 ? ` bgcolor="#f6f6f4"` : "";
        return `<tr${stripe}>${r
          .map((x, j) => {
            const words = escapeHtml(fill(x, c.person, false));
            return `<${tag}${marks ? ` data-cell="${i}:${j}"` : ""} align="${p.align}" style="padding:8px 10px;border-bottom:1px solid ${p.border};text-align:${p.align};${head ? "font-weight:700;" : ""}${stripe ? "background:#f6f6f4;" : ""}">${words || empty}</${tag}>`;
          })
          .join("")}</tr>`;
      });
      return cell(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:${c.font};font-size:${p.size}px;line-height:1.5;color:${c.text}">${trs.join("")}</table>`,
        vpad(8, p),
      );
    }
    case "Event": {
      const p = b.props;
      const heading = fill(p.heading, c.person, false).trim();
      const when = eventWhen(p, c.e.language);
      if (!heading && !when) return "";
      const color = p.color || c.text;
      const location = fill(p.location, c.person, false).trim();
      const details = fill(p.details, c.person, false).trim();
      const line = (text: string, style: string) => `<p style="margin:0;${style}">${text}</p>`;
      const parts = [
        heading && line(escapeHtml(heading), "font-size:20px;line-height:1.3;font-weight:700"),
        when && line(escapeHtml(when), `margin-top:${heading ? 8 : 0}px;font-size:15px;line-height:1.5;font-weight:600`),
        location && line(escapeHtml(location), "margin-top:4px;font-size:15px;line-height:1.5"),
        details && line(escapeHtml(details).replace(/\r?\n/g, "<br>"), "margin-top:10px;font-size:15px;line-height:1.6;opacity:.85"),
      ].filter(Boolean);
      const href = when && c.e.eventUrl ? c.e.eventUrl(p.id) : "";
      const button = href
        ? buttonHtml({ label: p.label, href: "", background: p.buttonBackground, color: p.buttonColor, radius: 6, size: "sm", style: "filled", width: "fit", fixed: 0, borderWidth: 0 }, width, c, href)
        : "";
      if (button) parts.push(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${p.align === "center" ? "center" : p.align}" style="margin-top:16px"><tr><td>${button}</td></tr></table>`);
      return cell(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${p.background}" style="border-collapse:separate;background:${p.background}${p.radius ? `;border-radius:${p.radius}px` : ""}"><tr><td align="${p.align}" style="padding:20px;font-family:${c.font};color:${color};text-align:${p.align}">${parts.join("")}</td></tr></table>`,
        vpad(8, p),
      );
    }
    case "Code": {
      const p = b.props;
      const code = fill(p.code, c.person, false).trim();
      if (!code) return "";
      const color = p.color || c.text;
      const caption = fill(p.caption, c.person, false).trim();
      return cell(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${p.background}" style="border-collapse:separate;background:${p.background};border:2px dashed ${p.border};border-radius:10px"><tr><td align="center" style="padding:18px 16px;text-align:center;font-family:${c.font};color:${color}">` +
          (caption ? `<p style="margin:0 0 6px;font-size:13px;line-height:1.4;opacity:.75">${escapeHtml(caption)}</p>` : "") +
          `<p style="margin:0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:${p.size}px;line-height:1.2;font-weight:700;letter-spacing:2px">${escapeHtml(code)}</p></td></tr></table>`,
        vpad(12, p),
      );
    }
  }
}

type ButtonLook = {
  label: string;
  href: string;
  background: string;
  color: string;
  radius: number;
  size: "sm" | "md" | "lg";
  style: "filled" | "outline";
  width: "fit" | "full" | "fixed";
  fixed: number;
  borderWidth: number;
};

/** A button's own table, placed by whoever holds it: '' without a label or a link. A link the app made itself (`own`: a calendar file, or '#' in the builder) is used as it is. */
function buttonHtml(p: ButtonLook, width: number, c: Ctx, own?: string): string {
  const label = fill(p.label, c.person, false).trim();
  const href = own === "#" ? "#" : web(own ?? fill(p.href, c.person, "url"));
  if (!label || !href) return "";
  const size = BUTTON_SIZES[p.size];
  const outline = p.style === "outline";
  const fixed = p.width === "fixed" ? Math.min(p.fixed, width) : 0;
  const wide = p.width === "full" || fixed > 0;
  const tableWidth = p.width === "full" ? ' width="100%"' : fixed ? ` width="${fixed}"` : "";
  const tableStyle = p.width === "full" ? ";width:100%" : fixed ? `;width:${fixed}px` : "";
  // A coloured cell with the link inside: Outlook draws the colour even where it ignores the link's own. Outline: no
  // colour, a border in it instead.
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${tableWidth} style="border-collapse:separate${tableStyle}"><tr>` +
    `<td align="center"${outline ? "" : ` bgcolor="${p.background}"`} style="${outline ? `border:${p.borderWidth}px solid ${p.background};` : `background:${p.background};`}border-radius:${p.radius}px">` +
    `<a href="${escapeHtml(href)}" style="display:${wide ? "block" : "inline-block"};padding:${size.pad};font-family:${c.font};font-size:${size.font}px;line-height:1.25;font-weight:600;color:${p.color};text-decoration:none;border-radius:${p.radius}px">${escapeHtml(label)}</a>` +
    `</td></tr></table>`
  );
}

const mailto = (v: string) => {
  const a = v.trim().replace(/^mailto:/i, "");
  return /^[^\s@"<>]+@[^\s@"<>]+\.[^\s@"<>]+$/.test(a) ? `mailto:${a}` : "";
};

/** The icons' alt text: what a screen reader says (mail that goes out stays English). */
const NETWORK_NAMES: Record<Network, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  x: "X",
  linkedin: "LinkedIn",
  youtube: "YouTube",
  tiktok: "TikTok",
  threads: "Threads",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  pinterest: "Pinterest",
  github: "GitHub",
  website: "Website",
  email: "Email",
};

/** Puts `data-block` on the outer table of a row's or block's HTML, for the builder's canvas. */
const marked = (html: string, id: string) => html.replace(/^<table/, `<table data-block="${escapeHtml(id)}"`);

/** The builder's placeholder: a dashed box with its (translated) name, where there's nothing to show yet. */
const placeholder = (label: string, c: Ctx) =>
  `<div style="border:1.5px dashed #b4b9b1;border-radius:8px;padding:20px 12px;text-align:center;font-family:${c.font};font-size:13px;line-height:1.4;color:#7b827c">${escapeHtml(label)}</div>`;

/** In the builder, blocks whose own "Show if" doesn't hold for the person shown: dimmed, still there to pick. */
function hiddenCss(doc: EmailDocument, person: Person): string {
  const ids: string[] = [];
  const visit = (list: Item[]) => {
    for (const it of list) {
      const when = (it.props as { when?: Condition }).when;
      if (when && /^[\w-]{1,64}$/.test(it.props.id) && !conditionHolds(when, person)) ids.push(it.props.id);
      if (it.type === "Row") SLOTS.forEach((sl) => visit(it.props[sl]));
      else if (isLogic(it)) it.props.branches.forEach((b) => visit(b.content));
    }
  };
  visit(doc.content);
  return ids.length ? `${ids.map((id) => `[data-block="${id}"]`).join(",")}{opacity:.4}` : "";
}

/** The builder's red outline on blocks with a mistake (ids as the builder makes them; any other is left out). */
const errorCss = (ids: string[] | undefined) => {
  const safe = (ids ?? []).filter((id) => /^[\w-]{1,64}$/.test(id));
  return safe.length ? `${safe.map((id) => `[data-block="${id}"]`).join(",")}{outline:2px dashed #e5484d;outline-offset:-2px}` : "";
};

/**
 * One block as HTML; with marks, marked, and a placeholder where there's nothing to send yet. A logic block is only
 * ever drawn in the builder (mail is resolved first). `rows`: whether what's around it can hold rows.
 */
function blockHtml(piece: Piece, width: number, c0: Ctx, rows = false): string {
  if (isLogic(piece)) return c0.e.marks ? logicHtml(piece, width, c0, rows) : "";
  const b = piece;
  const c = forBlock(b, c0);
  const html = drawBlock(b, width, c);
  if (!c.e.marks) return html;
  if (html) return marked(html, b.props.id);
  return marked(cell(placeholder(c.e.marks.placeholders[b.type], c), "padding:8px 0"), b.props.id);
}

/** A Repeat's items the canvas draws after the first one (the rest are left out there, not in the email). */
const MORE_ITEMS = 50;

/** The builder's look for logic: a dashed frame in the builder's violet, tabs as pills. */
const LOGIC = { line: "#b9a5f8", ink: "#5b3fd1", soft: "#f3effe", active: "#8155f6" };

/**
 * A logic block in the builder: a frame, a tab for each branch (the open one filled), a button to add a branch, and the
 * open branch's blocks in a cell that says which branch it is (`data-branch`) and whether it takes rows.
 */
function logicHtml(l: Logic, width: number, c: Ctx, rows: boolean): string {
  const m = c.e.marks!;
  const words = m.logic;
  const branches = l.props.branches;
  const openId = words?.open[l.props.id];
  const open = branches.find((b) => b.id === openId) ?? branches[0];
  const pill = (active: boolean) =>
    `display:inline-block;margin:0 4px 4px 0;padding:3px 10px;border-radius:999px;font-family:${c.font};font-size:12px;line-height:18px;font-weight:600;white-space:nowrap;cursor:pointer;` +
    (active ? `background:${LOGIC.active};color:#ffffff` : `background:${LOGIC.soft};color:${LOGIC.ink}`);
  // The branch the person shown gets wears a dot, whichever is open.
  const theirs = openFor(l, c.person);
  const dot = (b: Branch) => (b === theirs ? `<span title="${escapeHtml(words?.gets ?? "")}" style="display:inline-block;width:6px;height:6px;margin:0 6px 1px 0;border-radius:3px;background:${b === open ? "#ffffff" : LOGIC.active}"></span>` : "");
  const tabs = branches.map((b) => `<span data-tab="${escapeHtml(b.id)}" data-of="${escapeHtml(l.props.id)}" style="${pill(b === open)}">${dot(b)}${escapeHtml(words?.tabs[b.id] ?? l.type)}</span>`);
  if (words && l.type !== "Repeat") {
    tabs.push(`<span data-add="${escapeHtml(l.props.id)}" style="${pill(false)};background:transparent;border:1px dashed ${LOGIC.line}">+ ${escapeHtml(words.add[l.type])}</span>`);
    if (!branches.some((b) => b.else)) tabs.push(`<span data-add-else="${escapeHtml(l.props.id)}" style="${pill(false)};background:transparent;border:1px dashed ${LOGIC.line}">+ ${escapeHtml(words.addElse[l.type])}</span>`);
  }
  // Inside a Repeat's items, the blocks are filled with the person's first item.
  let who = c;
  const repeat = l.type === "Repeat" && open === branches[0] ? l : null;
  const items = repeat ? repeatItems(repeat, c.person) : [];
  if (repeat && items.length) who = { ...c, person: withItem(c.person, repeat.props.as, items[0], 0, items.length) };
  const inner = width - 16;
  let blocks = open.content.map((it) => (it.type === "Row" ? rowHtml(it, inner, who) : blockHtml(it, inner, who, rows))).join("");
  if (!blocks) blocks = `<div data-column="branch" style="padding:8px 0">${placeholder(m.placeholders.branch, c)}</div>`;
  // Their other items (PRD 37, test values): drawn after the first as they get them, to see the list whole. Without
  // the builder's marks, so they can't be picked: the first is the one to change. At most 50 on the canvas.
  else if (repeat && items.length > 1) {
    const plain: Ctx = { ...c, e: { ...c.e, marks: undefined } };
    let more = "";
    for (let i = 1; i < Math.min(items.length, MORE_ITEMS + 1); i++) {
      const item = withItem(c.person, repeat.props.as, items[i], i, items.length);
      const r = resolve({ ...c.e.document, content: open.content }, item);
      const at: Ctx = { ...plain, person: item, people: r.people };
      more += r.document.content.map((it) => (it.type === "Row" ? rowHtml(it, inner, at) : blockHtml(it, inner, at, false))).join("");
    }
    blocks += `<div data-repeat-more="${escapeHtml(l.props.id)}" style="opacity:.65;pointer-events:none">${more}</div>`;
  }
  return (
    `<table data-block="${escapeHtml(l.props.id)}" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border:1.5px dashed ${LOGIC.line};border-radius:10px;margin:${8 + l.props.above}px 0 ${8 + l.props.below}px">` +
    `<tr><td style="padding:8px 8px 4px">${tabs.join("")}</td></tr>` +
    `<tr><td data-branch="${escapeHtml(open.id)}"${rows ? ' data-rows="1"' : ""} style="padding:0 8px 8px">${blocks}</td></tr></table>`
  );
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
function rowHtml(it: RowBlock, width: number, c0: Ctx, bleed = false): string {
  const c = forBlock(it, c0);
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
  const picture = bleed ? "" : rowImage(p.image, c);
  const bg = (bgColour ? `;background:${bgColour}` : "") + (picture ? `;background-image:url('${picture}');background-size:cover;background-position:center` : "");
  const corners = p.radius && !bleed ? `;border-collapse:separate;border-radius:${p.radius}px;overflow:hidden` : ";border-collapse:collapse";
  const hide = bleed ? "" : hideClass(p.hide);
  const table = `<table${c.e.marks && !bleed ? ` data-block="${escapeHtml(p.id)}"` : ""}${hide ? ` class="${hide}"` : ""} role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${corners.slice(1)}${bg}${hide === "gm-hide-computer" && !c.e.marks ? ";display:none;mso-hide:all" : ""}"${bgColour ? ` bgcolor="${bgColour}"` : ""}${picture ? ` background="${picture}"` : ""}><tr><td style="padding:${p.padding}px"><table role="presentation"${reverse ? ' dir="rtl"' : ""} width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr>${cells.join("")}</tr></table></td></tr></table>`;
  // Space above and below: around the row, outside its background.
  if (!p.above && !p.below) return table;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td style="padding:${p.above}px 0 ${p.below}px">${table}</td></tr></table>`;
}

/** A row's background picture, escaped for an attribute and a CSS url(): '' for none. Never the one that counts opens. */
const rowImage = (image: string, c: Ctx) => {
  const src = UUID.test(image) ? web(c.e.imageUrl(image)) : "";
  return src && !/['()\\]/.test(src) ? escapeHtml(src) : "";
};

function itemHtml(it: Item, width: number, c: Ctx): string {
  return it.type === "Row" ? rowHtml(it, width, c) : blockHtml(it, width, c, true);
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

/** Only what styleText keeps matters to the text part, not the look. */
const PLAIN_STYLE = { color: "", link: "", font: "" };

/** The plain-text version: each block in reading order, columns one after the other. */
function plainText(doc: EmailDocument, email: Person, language?: string, people?: WeakMap<object, Person>): string[] {
  const out: string[] = [];
  const add = (piece: Piece) => {
    if (isLogic(piece)) return;
    const b = piece;
    const person = people?.get(b) ?? email;
    // A text with a link goes through styleText first, as the HTML part does: a link it wouldn't send (javascript:,
    // data:) isn't in the text part either. Only then: it costs a pass over every text.
    if (b.type === "Text") out.push(fill(composerText(/<a\b/i.test(b.props.text) ? styleText(b.props.text, PLAIN_STYLE) : b.props.text), person, false).trim());
    else if (b.type === "Button") {
      const label = fill(b.props.label, person, false).trim();
      const href = web(fill(b.props.href, person, "url"));
      if (label && href) out.push(`${label}: ${href}`);
    } else if (b.type === "Image") {
      const href = web(fill(b.props.href, person, "url"));
      const alt = fill(b.props.alt, person, false).trim();
      if (href) out.push(alt ? `${alt}: ${href}` : href);
    } else if (b.type === "Video") {
      const href = web(fill(b.props.url, person, "url"));
      const alt = fill(b.props.alt, person, false).trim();
      if (href && b.props.src) out.push(alt ? `${alt}: ${href}` : href);
    } else if (b.type === "Social") {
      const lines = b.props.links.map((l) => [NETWORK_NAMES[l.network], l.network === "email" ? mailto(l.href).slice(7) : web(fill(l.href, person, "url"))]).filter(([, h]) => h);
      if (lines.length) out.push(lines.map(([n, h]) => `${n}: ${h}`).join("\n"));
    } else if (b.type === "Menu") {
      const lines = b.props.items.map((it) => [fill(it.label, person, false).trim(), web(fill(it.href, person, "url"))]).filter(([l]) => l);
      if (lines.length) out.push(lines.map(([l, h]) => (h ? `${l}: ${h}` : l)).join("\n"));
    } else if (b.type === "Card") {
      const label = fill(b.props.label, person, false).trim();
      const href = web(fill(b.props.href, person, "url"));
      out.push([fill(b.props.heading, person, false).trim(), fill(b.props.text, person, false).trim(), label && href ? `${label}: ${href}` : ""].filter(Boolean).join("\n"));
    } else if (b.type === "Quote") {
      const text = fill(b.props.text, person, false).trim();
      const who = [fill(b.props.name, person, false).trim(), fill(b.props.role, person, false).trim()].filter(Boolean).join(", ");
      if (text) out.push(`“${text}”${who ? `\n— ${who}` : ""}`);
    } else if (b.type === "Table") {
      const rows = b.props.cells.filter((r) => r.some((x) => x.trim())).map((r) => r.map((x) => fill(x, person, false).trim()).join(" | "));
      if (rows.length) out.push(rows.join("\n"));
    } else if (b.type === "Event") {
      const when = eventWhen(b.props, language);
      out.push([fill(b.props.heading, person, false).trim(), when, fill(b.props.location, person, false).trim(), fill(b.props.details, person, false).trim()].filter(Boolean).join("\n"));
    } else if (b.type === "Code") {
      const code = fill(b.props.code, person, false).trim();
      const caption = fill(b.props.caption, person, false).trim();
      if (code) out.push(caption ? `${caption}: ${code}` : code);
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
/** `opensWith`: the uploaded image that got `openImage`, the first one drawn for this person (none: the pixel, if given). */
export function renderDocumentEmail(e: DocumentEmail, who: Person, footer?: Footer): Rendered & { opensWith?: string } {
  const person: Person = e.language && !who.language ? { ...who, language: e.language } : who;
  // Mail (and the preview) gets each person's own version: logic resolved, Show if applied. The builder draws it all.
  let people: WeakMap<object, Person> | undefined;
  if (!e.marks) {
    const r = resolve(e.document, person);
    e = { ...e, document: r.document };
    people = r.people;
  }
  const s = e.document.root.props;
  const c: Ctx = { person, e, font: FONTS[s.font], text: s.text, link: s.link, firstUpload: { used: false }, people };
  const subject = fill(e.subject, person, false).replace(/[\r\n]+/g, " ").trim();
  const preview = fill(e.preview, person, false).trim();
  const inner = s.width - 2 * PADDING;

  const parts: string[] = [];
  // The preview text: shown by inboxes after the subject, hidden in the email itself.
  if (preview)
    parts.push(`<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preview)}${"&#847;&zwnj;&nbsp;".repeat(30)}</div>`);
  // View in browser: a small line above the email, to this person's own web version.
  const view = s.viewOnline && footer?.viewLabel ? (e.viewUrl === "#" ? "#" : web(e.viewUrl ?? "")) || (e.marks ? "#" : "") : "";
  if (view)
    parts.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${s.background}" style="background:${s.background}"><tr><td align="center" style="padding:12px 12px 0;font-family:${c.font};font-size:12px;line-height:1.4;color:#6b6b6b"><a href="${escapeHtml(view)}" style="color:#6b6b6b;text-decoration:underline">${escapeHtml(footer!.viewLabel!)}</a></td></tr></table>`,
    );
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
        const picture = rowImage(p.image, c);
        parts.push(
          `<table${c.e.marks ? ` data-block="${escapeHtml(p.id)}"` : ""}${hide ? ` class="${hide}"` : ""} role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${p.background ? ` bgcolor="${p.background}"` : ""}${picture ? ` background="${picture}"` : ""} style="border-collapse:collapse${p.background ? `;background:${p.background}` : ""}${picture ? `;background-image:url('${picture}');background-size:cover;background-position:center` : ""}${hide === "gm-hide-computer" && !c.e.marks ? ";display:none;mso-hide:all" : ""}"><tr><td align="center" style="padding:0 12px">` +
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
    `<style>@media only screen and (max-width:${s.width}px){.gm-col{display:block!important;width:100%!important;max-width:100%!important;padding:0!important}.gm-col+.gm-col{padding-top:8px!important}${hideCss(!!e.marks)} }${e.marks ? ".gm-hide-computer{opacity:.35}" : ""}${e.marks ? hiddenCss(e.document, person) : ""}${errorCss(e.marks?.errors)}</style>`;
  const html = `<!DOCTYPE html><html><head>${head}</head><body style="margin:0;padding:0;background:${s.background}">${parts.join("")}</body></html>`;

  const text = plainText(e.document, person, e.language, people);
  if (view && view !== "#") text.unshift(`${footer!.viewLabel}: ${view}`);
  if (footer)
    text.push(["--", footer.reason, footer.sender, footer.address.trim(), `${footer.unsubscribeLabel}: ${footer.unsubscribeUrl}`].filter(Boolean).join("\n"));
  return { subject, html, text: text.join("\n\n"), ...(c.firstUpload.src ? { opensWith: c.firstUpload.src } : {}) };
}
