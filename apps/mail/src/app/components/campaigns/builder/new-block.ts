import { t } from "@lingui/core/macro";
import { type Item, newItem as makeItem } from "@/lib/campaigns/document";
import { escapeHtml } from "@/lib/campaigns/render";
import { emptyCondition } from "./model";
import { newId } from "./store";

/* What each new block starts with, ready to change: words to write over, a colour, a link, a date. */

export type BlockKind = "Row" | "Heading" | "Text" | "Image" | "Logo" | "Button" | "Card" | "Video" | "Quote" | "Table" | "Code" | "Event" | "Menu" | "Social" | "Divider" | "Spacer" | "If" | "Switch" | "Repeat";

/** A week from now at 18:00, as a wall time: where a new event starts until it's given its own. */
function nextEvening(): string {
  const d = new Date(Date.now() + 7 * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T18:00`;
}

/** A new block of a kind, with its settings' defaults. A Switch starts on the lists' first field. */
export function newItem(kind: BlockKind, firstField = ""): Item {
  const id = newId();
  const raw = {
    Row: { type: "Row", props: { id, layout: "1-1" } },
    Heading: { type: "Text", props: { id, text: `<h2>${escapeHtml(t({ id: "builder.new_heading", message: "A new heading" }))}</h2>` } },
    Text: { type: "Text", props: { id, text: `<p>${escapeHtml(t({ id: "builder.new_text", message: "Write something here." }))}</p>` } },
    Image: { type: "Image", props: { id, src: "" } },
    Button: {
      type: "Button",
      props: {
        id,
        label: t({ id: "builder.new_button", message: "A button" }),
        href: "https://example.com",
        background: "#1a56db",
      },
    },
    Divider: { type: "Divider", props: { id } },
    Spacer: { type: "Spacer", props: { id } },
    Logo: { type: "Image", props: { id, src: "", width: 30, align: "center" } },
    Video: { type: "Video", props: { id, url: "" } },
    Card: {
      type: "Card",
      props: {
        id,
        heading: t({ id: "builder.new_card_heading", message: "A product" }),
        text: t({ id: "builder.new_card_text", message: "A few words about it." }),
        label: t({ id: "builder.new_card_button", message: "Shop now" }),
        href: "https://example.com",
        background: "#f6f6f4",
        padding: 16,
        radius: 8,
      },
    },
    Quote: {
      type: "Quote",
      props: { id, text: t({ id: "builder.new_quote", message: "It changed how we work." }), name: t({ id: "builder.new_quote_name", message: "Alex Martin" }), role: t({ id: "builder.new_quote_role", message: "Customer" }) },
    },
    Table: {
      type: "Table",
      props: {
        id,
        cells: [
          [t({ id: "builder.new_table_item", message: "Item" }), t({ id: "builder.new_table_price", message: "Price" })],
          ["", ""],
        ],
      },
    },
    Code: { type: "Code", props: { id, code: "WELCOME10", caption: t({ id: "builder.new_code_caption", message: "Your code" }) } },
    Event: {
      type: "Event",
      props: {
        id,
        heading: t({ id: "builder.new_event_title", message: "Our event" }),
        start: nextEvening(),
        end: "",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        label: t({ id: "builder.new_event_button", message: "Add to calendar" }),
      },
    },
    Menu: {
      type: "Menu",
      props: {
        id,
        items: [
          { label: t({ id: "builder.new_menu_shop", message: "Shop" }), href: "https://example.com" },
          { label: t({ id: "builder.new_menu_blog", message: "Blog" }), href: "https://example.com/blog" },
          { label: t({ id: "builder.new_menu_contact", message: "Contact" }), href: "https://example.com/contact" },
        ],
      },
    },
    Social: {
      type: "Social",
      props: {
        id,
        links: [
          { network: "instagram", href: "https://instagram.com/" },
          { network: "facebook", href: "https://facebook.com/" },
          { network: "linkedin", href: "https://linkedin.com/" },
        ],
      },
    },
    If: { type: "If", props: { id, branches: [{ id: newId(), when: emptyCondition(), content: [] }] } },
    Switch: { type: "Switch", props: { id, field: firstField, branches: [{ id: newId(), values: [], content: [] }, { id: newId(), else: true, content: [] }] } },
    Repeat: { type: "Repeat", props: { id, list: "", as: "item", branches: [{ id: newId(), content: [] }, { id: newId(), else: true, content: [] }] } },
  }[kind];
  return makeItem(raw);
}
