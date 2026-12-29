import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor } from "storybook/test";
import { renderCampaign } from "../render";
import { inLanguage, parseDocument, type EmailDocument } from "./index";
import { fromLegacy } from "./legacy";
import { renderDocumentEmail } from "./render";

/*
 * The email a campaign's design becomes (PRD 36), exactly as the renderer writes it, in a frame the width of a
 * computer's reading pane and of a phone. Made-up newsletter; its images are drawn here, put in place of the app's
 * image addresses after rendering (an email loads them from the app).
 */

const COLOURS: Record<string, string> = { hero: "#3d5a80", chair: "#8d6e63", lamp: "#e0a458", bowl: "#6a994e", stool: "#9c6644" };
const ids = Object.fromEntries(Object.keys(COLOURS).map((k, i) => [k, `f0000000-0000-4000-8000-00000000000${i}`]));
const drawn = (name: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="320"><rect width="600" height="320" fill="${COLOURS[name]}"/><text x="300" y="175" font-family="sans-serif" font-size="40" fill="#fff" text-anchor="middle">${name}</text></svg>`)}`;
const BASE = "https://mail.example.test/campaign-image/c1/";
const imageUrl = (id: string) => BASE + id;
/** The app's image addresses, swapped for the drawings (stories load nothing from outside). */
const withDrawings = (html: string) => Object.entries(ids).reduce((h, [name, id]) => h.replaceAll(BASE + id, drawn(name)), html);

const footer = {
  reason: "You're receiving this because you subscribed to Atelier news.",
  sender: "Atelier Brindille",
  address: "12 rue des Copeaux\n69001 Lyon",
  unsubscribeLabel: "Unsubscribe",
  unsubscribeUrl: "https://mail.example.test/u/abc",
};
const person = { email: "anna@example.com", first_name: "Anna" };

const text = (id: string, html: string, align = "left") => ({ type: "Text", props: { id, text: html, align } });
const image = (id: string, name: string, alt: string) => ({ type: "Image", props: { id, src: ids[name], alt, href: "https://example.com/shop", radius: 8 } });
const button = (id: string, label: string, align = "left") => ({ type: "Button", props: { id, label, href: "https://example.com/shop?e={{email}}", align } });

const NEWSLETTER = parseDocument({
  root: { props: { background: "#f4f4f2", content: "#ffffff", text: "#222222", link: "#1a56db" } },
  content: [
    image("hero", "hero", "The workshop in December"),
    text("intro", '<h1>December at Atelier Brindille</h1><p>Hello {{first_name | "there"}}, here\'s what we made this month, and <a href="https://example.com/news">three things</a> worth a look.</p>'),
    {
      type: "Row",
      props: {
        id: "feature",
        layout: "1-1",
        one: [image("chair", "chair", "The oak chair")],
        two: [text("chair-text", "<h3>The oak chair</h3><p>Built from one board, finished with oil. A dozen left before the holidays.</p>"), button("chair-button", "See the chair")],
      },
    },
    { type: "Divider", props: { id: "divider" } },
    {
      type: "Row",
      props: {
        id: "products",
        layout: "1-1-1",
        one: [image("lamp", "lamp", "Lamp"), text("lamp-text", "<p><strong>Lamp</strong><br>€120</p>", "center")],
        two: [image("bowl", "bowl", "Bowl"), text("bowl-text", "<p><strong>Bowl</strong><br>€45</p>", "center")],
        three: [image("stool", "stool", "Stool"), text("stool-text", "<p><strong>Stool</strong><br>€180</p>", "center")],
      },
    },
    { type: "Spacer", props: { id: "space", height: 16 } },
    { type: "Button", props: { id: "shop", label: "Visit the shop", href: "https://example.com/shop", full: true, background: "#3d5a80" } },
  ],
});
if (!NEWSLETTER.ok) throw new Error(NEWSLETTER.error);

const FRENCH = {
  intro: { text: '<h1>Décembre à l\'Atelier Brindille</h1><p>Bonjour {{first_name | "à vous"}}, voici ce que nous avons fait ce mois-ci.</p>' },
  "chair-text": { text: "<h3>La chaise en chêne</h3><p>Taillée dans une seule planche, finie à l'huile.</p>" },
  "chair-button": { label: "Voir la chaise" },
  shop: { label: "Visiter la boutique" },
};

const designed = (document: EmailDocument) => withDrawings(renderDocumentEmail({ subject: "December", preview: "Three new pieces", document, imageUrl }, person, footer).html);

/** The email in a frame of a given width, as an inbox would show it. */
function Frame({ html, width, height, label }: { html: string; width: number; height: number; label: string }) {
  return (
    <figure className="m-0 flex flex-col gap-2">
      <figcaption className="text-xs text-muted-foreground">{label}</figcaption>
      <iframe title={label} srcDoc={html} style={{ width, height, border: 0, borderRadius: 12, background: "#fff", boxShadow: "0 1px 4px rgb(0 0 0 / 0.12)" }} />
    </figure>
  );
}

function Emails({ frames }: { frames: { html: string; width: number; height: number; label: string }[] }) {
  return (
    <div className="flex flex-wrap items-start gap-6 p-4">
      {frames.map((f) => (
        <Frame key={f.label} {...f} />
      ))}
    </div>
  );
}

const meta = { title: "Campaigns/Email from a design", component: Emails } satisfies Meta<typeof Emails>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The text inside a frame, once it has loaded. */
const frameText = async (canvasElement: HTMLElement, title: string) => {
  const frame = canvasElement.querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`)!;
  await waitFor(() => expect(frame.contentDocument?.body?.textContent ?? "").not.toBe(""));
  return frame.contentDocument!.body;
};

/** A newsletter: header image, image beside text, three products, a full-width button, the footer. On a phone, columns stack. */
export const Newsletter: Story = {
  args: {
    frames: [
      { html: designed(NEWSLETTER.value), width: 720, height: 1140, label: "Computer" },
      { html: designed(NEWSLETTER.value), width: 375, height: 1620, label: "Phone" },
    ],
  },
  play: async ({ canvasElement }) => {
    const body = await frameText(canvasElement, "Phone");
    await expect(body.textContent).toContain("Hello Anna");
    await expect(body.textContent).toContain("Unsubscribe");
    // The phone frame is under the media query's width: columns are one under the other.
    const col = body.querySelector<HTMLElement>(".gm-col")!;
    await expect(getComputedStyle(col).display).toBe("block");
  },
};

/** The same layout in French: only the words change; a block without French words keeps the English. */
export const InFrench: Story = {
  args: {
    frames: [
      { html: designed(inLanguage(NEWSLETTER.value, FRENCH)), width: 720, height: 1140, label: "Computer, in French" },
      { html: designed(inLanguage(NEWSLETTER.value, FRENCH)), width: 375, height: 1620, label: "Phone, in French" },
    ],
  },
  play: async ({ canvasElement }) => {
    const body = await frameText(canvasElement, "Computer, in French");
    await expect(body.textContent).toContain("Bonjour Anna");
    await expect(body.textContent).toContain("Voir la chaise");
    await expect(body.textContent).toContain("Lamp");
  },
};

const OLD = {
  header_image: ids.hero,
  default_language: "en",
  versions: [
    {
      language: "en",
      html: '<h2 style="margin:0 0 6px;font-size:22px;line-height:1.3;font-weight:700">Our winter opening hours</h2><p style="margin:0">Hello {{first_name}},</p><p style="margin:0"><br></p><p style="margin:0">From 20 December we open <strong>10:00 to 16:00</strong>, closed on Sundays.</p>',
      button_label: "See the calendar",
      button_url: "https://example.com/hours",
    },
  ],
};

/** A campaign written before the builder: as it's sent today, and as the builder will open it. They should look alike. */
export const WrittenBefore: Story = {
  args: {
    frames: [
      {
        html: withDrawings(
          renderCampaign(
            { subject: "Hours", preview: "", html: OLD.versions[0].html, text: "", buttonLabel: OLD.versions[0].button_label, buttonUrl: OLD.versions[0].button_url, headerImage: imageUrl(OLD.header_image) },
            person,
            footer,
          ).html,
        ),
        width: 560,
        height: 760,
        label: "Sent today",
      },
      { html: designed(fromLegacy(OLD, OLD.versions).document), width: 560, height: 760, label: "Opened in the builder" },
    ],
  },
  play: async ({ canvasElement }) => {
    for (const title of ["Sent today", "Opened in the builder"]) {
      const body = await frameText(canvasElement, title);
      await expect(body.textContent).toContain("Our winter opening hours");
      await expect(body.textContent).toContain("See the calendar");
    }
  },
};
