import { parseDocument } from "./index";

/*
 * A made-up newsletter for stories and the builder's preview (PRD 36): its images are drawn here and put in place of
 * the app's image addresses after rendering, so nothing loads from outside.
 */

const COLOURS: Record<string, string> = { hero: "#3d5a80", chair: "#8d6e63", lamp: "#e0a458", bowl: "#6a994e", stool: "#9c6644" };
export const ids = Object.fromEntries(Object.keys(COLOURS).map((k, i) => [k, `f0000000-0000-4000-8000-00000000000${i}`]));
const drawn = (name: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="320"><rect width="600" height="320" fill="${COLOURS[name]}"/><text x="300" y="175" font-family="sans-serif" font-size="40" fill="#fff" text-anchor="middle">${name}</text></svg>`)}`;
const BASE = "https://mail.example.test/campaign-image/c1/";
export const imageUrl = (id: string) => BASE + id;
/** The app's image addresses, swapped for the drawings (stories load nothing from outside). */
export const withDrawings = (html: string) => Object.entries(ids).reduce((h, [name, id]) => h.replaceAll(BASE + id, drawn(name)), html);

export const footer = {
  reason: "You're receiving this because you subscribed to Atelier news.",
  sender: "Atelier Brindille",
  address: "12 rue des Copeaux\n69001 Lyon",
  unsubscribeLabel: "Unsubscribe",
  unsubscribeUrl: "https://mail.example.test/u/abc",
};
export const person = { email: "anna@example.com", first_name: "Anna" };

const text = (id: string, html: string, align = "left") => ({ type: "Text", props: { id, text: html, align } });
const image = (id: string, name: string, alt: string) => ({ type: "Image", props: { id, src: ids[name], alt, href: "https://example.com/shop", radius: 8 } });
const button = (id: string, label: string, align = "left") => ({ type: "Button", props: { id, label, href: "https://example.com/shop?e={{email}}", align } });

/** A made-up newsletter: a header, a two-column feature, three products and a button. */
const parsed = parseDocument({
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
if (!parsed.ok) throw new Error(parsed.error);
export const NEWSLETTER = parsed.value;
