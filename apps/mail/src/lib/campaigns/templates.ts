import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { type DocumentStyle, type EmailDocument, parseDocument } from "./document/index.ts";

/*
 * GentleMail's own ready templates (PRD 16, decision 7): something to start a campaign from, written in the
 * composer's formatting with variables. What they say is the author's to change; it's English, as written content is.
 * Their names and descriptions on screen are translated.
 *
 * Each is also a design (PRD 36, phase 3), which a new campaign starts from: built with blocks, in the brand (the last
 * design's colours, font and width) unless the template sets its own `look`. Images are empty places to upload into.
 */

export type ReadyTemplate = {
  id: string;
  name: MessageDescriptor;
  description: MessageDescriptor;
  subject: string;
  preview: string;
  html: string;
  buttonLabel: string;
  buttonUrl: string;
  document?: EmailDocument;
  look?: Partial<DocumentStyle>;
};

/** A design from blocks written here, checked like any other: a mistake in one fails the tests, not a campaign. */
const design = (content: unknown[]): EmailDocument => {
  const r = parseDocument({ root: { props: {} }, content });
  if (!r.ok) throw new Error(`ready template: ${r.error}`);
  return r.value;
};
let n = 0;
const id = (name: string) => `${name}-${++n}`;
const text = (html: string, props: object = {}) => ({ type: "Text", props: { id: id("text"), text: html, ...props } });
const button = (label: string, href: string, props: object = {}) => ({ type: "Button", props: { id: id("button"), label, href, background: "#1a1a1a", ...props } });
const image = (props: object = {}) => ({ type: "Image", props: { id: id("image"), src: "", ...props } });
const row = (layout: string, slots: Record<string, unknown[]>, props: object = {}) => ({ type: "Row", props: { id: id("row"), layout, ...slots, ...props } });
const divider = () => ({ type: "Divider", props: { id: id("divider") } });
const menu = () => ({
  type: "Menu",
  props: { id: id("menu"), items: [{ label: "Shop", href: "https://example.com" }, { label: "Blog", href: "https://example.com/blog" }, { label: "Contact", href: "https://example.com/contact" }] },
});
const social = () => ({
  type: "Social",
  props: { id: id("social"), style: "dark", size: 28, links: [{ network: "instagram", href: "https://instagram.com/" }, { network: "linkedin", href: "https://linkedin.com/" }, { network: "website", href: "https://example.com" }] },
});
const card = (heading: string, price: string) => ({
  type: "Card",
  props: { id: id("card"), heading, text: price, label: "Shop now", href: "https://example.com/shop", background: "#f6f6f4", padding: 12, radius: 8 },
});

const p = (...lines: string[]) => lines.map((l) => (l ? `<p>${l}</p>` : "<p><br></p>")).join("");

export const READY_TEMPLATES: ReadyTemplate[] = [
  {
    id: "newsletter",
    name: msg({ id: "campaigns.template_newsletter", message: "Newsletter issue" }),
    description: msg({ id: "campaigns.template_newsletter_hint", message: "A greeting, a few stories and a sign-off." }),
    subject: "What's new this month",
    preview: "Three things we think you'll like.",
    html: p(
      'Hi {{first_name | "there"}},',
      "",
      "Here's what happened this month.",
      "",
      "<strong>First story.</strong> A sentence or two about it.",
      "<strong>Second story.</strong> A sentence or two about it.",
      "<strong>Third story.</strong> A sentence or two about it.",
      "",
      "Just reply to this email if you have a question: it comes straight to us.",
      "",
      "See you next month,",
      "The team",
    ),
    buttonLabel: "Read more",
    buttonUrl: "https://example.com/blog",
    document: design([
      image({ width: 30 }),
      menu(),
      text('<h1>What\'s new this month</h1><p>Hi {{first_name | "there"}}, here\'s what happened.</p>'),
      row("1-2", { one: [image()], two: [text("<h3>First story</h3><p>A sentence or two about it.</p>"), button("Read it", "https://example.com/blog/1", { size: "sm" })] }, { gap: 24, valign: "middle" }),
      row("2-1", { one: [text("<h3>Second story</h3><p>A sentence or two about it.</p>"), button("Read it", "https://example.com/blog/2", { size: "sm" })], two: [image()] }, { gap: 24, valign: "middle", reverse: true }),
      divider(),
      text("<p>Just reply to this email if you have a question: it comes straight to us.</p><p>See you next month,<br>The team</p>"),
      social(),
    ]),
  },
  {
    id: "announcement",
    name: msg({ id: "campaigns.template_announcement", message: "Announcement" }),
    description: msg({ id: "campaigns.template_announcement_hint", message: "One piece of news, and where to see it." }),
    subject: "Introducing something new",
    preview: "It's here, and it's yours to try.",
    html: p(
      'Hi {{first_name | "there"}},',
      "",
      "Today we're launching something we've been working on for a while.",
      "",
      "Say in a sentence what it is, and in another why it matters to the people reading.",
      "",
      "Thanks for being with us,",
      "The team",
    ),
    buttonLabel: "See what's new",
    buttonUrl: "https://example.com/news",
    document: design([
      image({ width: 30 }),
      image({ fit: "cover", shape: "16:9", radius: 8 }),
      text('<h1>Introducing something new</h1><p>Hi {{first_name | "there"}},</p><p>Today we\'re launching something we\'ve been working on for a while. Say in a sentence what it is, and in another why it matters to the people reading.</p>'),
      button("See what's new", "https://example.com/news", { size: "lg", width: "full" }),
      text("<p>Thanks for being with us,<br>The team</p>"),
    ]),
  },
  {
    id: "invitation",
    name: msg({ id: "campaigns.template_invitation", message: "Invitation" }),
    description: msg({ id: "campaigns.template_invitation_hint", message: "An event: what, when, where, and a button to say yes." }),
    subject: "You're invited",
    preview: "Save the date: we'd love to see you there.",
    html: p(
      'Hi {{first_name | "there"}},',
      "",
      "We're getting together and we'd love you to come.",
      "",
      "<strong>When:</strong> the date and time",
      "<strong>Where:</strong> the place, or the link to join",
      "",
      "Reply to this email if you have a question.",
      "",
      "See you soon,",
      "The team",
    ),
    buttonLabel: "Save my seat",
    buttonUrl: "https://example.com/event",
    document: design([
      text('<h1>You\'re invited</h1><p>Hi {{first_name | "there"}}, we\'re getting together and we\'d love you to come.</p>', { align: "center" }),
      { type: "Table", props: { id: id("table"), header: false, cells: [["When", "The date and time"], ["Where", "The place, or the link to join"]] } },
      button("Save my seat", "https://example.com/event", { align: "center", size: "lg" }),
      text("<p>Reply to this email if you have a question.</p><p>See you soon,<br>The team</p>", { align: "center" }),
    ]),
  },
  {
    id: "products",
    name: msg({ id: "campaigns.template_products", message: "Product grid" }),
    description: msg({ id: "campaigns.template_products_hint", message: "Three products side by side, each with its picture, price and button." }),
    subject: "New this season",
    preview: "Three new pieces, made to last.",
    html: "",
    buttonLabel: "",
    buttonUrl: "",
    document: design([
      image({ width: 30 }),
      menu(),
      image({ fit: "cover", shape: "2:1", radius: 8 }),
      text('<h1>New this season</h1><p>Hi {{first_name | "there"}}, three pieces we\'re proud of.</p>', { align: "center" }),
      row("1-1-1", { one: [card("The chair", "€190")], two: [card("The lamp", "€120")], three: [card("The bowl", "€45")] }, { gap: 12 }),
      { type: "Code", props: { id: id("code"), code: "WELCOME10", caption: "10% off your first order with" } },
      social(),
    ]),
  },
  {
    id: "programme",
    name: msg({ id: "campaigns.template_programme", message: "Event programme" }),
    description: msg({ id: "campaigns.template_programme_hint", message: "A day's programme, who is speaking, and a button to register." }),
    subject: "The programme is out",
    preview: "Who's speaking, and when.",
    html: "",
    buttonLabel: "",
    buttonUrl: "",
    document: design([
      image({ fit: "cover", shape: "2:1", radius: 8 }),
      text("<h1>The programme is out</h1><p>Here's the day, hour by hour.</p>"),
      {
        type: "Table",
        props: {
          id: id("table"),
          stripes: true,
          cells: [
            ["Time", "Session"],
            ["9:00", "Welcome and coffee"],
            ["9:30", "Opening talk"],
            ["11:00", "Workshops"],
            ["13:00", "Lunch"],
            ["14:30", "Panel"],
          ],
        },
      },
      row("1-1", {
        one: [{ type: "Quote", props: { id: id("quote"), text: "The best day of the year for our team.", name: "Sam Lee", role: "Last year's guest" } }],
        two: [{ type: "Quote", props: { id: id("quote"), text: "We came back with a dozen ideas.", name: "Ana Ruiz", role: "Speaker" } }],
      }),
      button("Register", "https://example.com/register", { align: "center", size: "lg" }),
    ]),
  },
];

export const readyTemplate = (id: string) => READY_TEMPLATES.find((t) => t.id === id) ?? null;
