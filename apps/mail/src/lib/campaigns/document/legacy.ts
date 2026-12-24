import { DEFAULT_STYLE, type EmailDocument, type Item, type Words, newItem } from "./index.ts";

/*
 * A campaign written before the builder (PRD 36, "Campaigns written before"), as a document: its header image, its
 * text as one block, and its button. Done when it's opened in the builder, never on the database: what's saved
 * stays as it was until someone saves the builder's version, and sent campaigns are never changed.
 *
 * The blocks have fixed ids, so each language's own text, button and link become its words.
 */

export type LegacyVersion = { language: string; html: string; button_label: string; button_url: string };

export const LEGACY_IDS = { header: "header", text: "text", button: "button" } as const;

export function fromLegacy(
  c: { header_image: string; default_language: string },
  versions: LegacyVersion[],
): { document: EmailDocument; words: Record<string, Words> } {
  const main = versions.find((v) => v.language === c.default_language) ?? versions[0] ?? { language: c.default_language, html: "", button_label: "", button_url: "" };
  const content: Item[] = [];
  if (c.header_image)
    content.push(newItem({ type: "Image", props: { id: LEGACY_IDS.header, src: c.header_image, alt: "", href: "", width: 100, align: "center", radius: 8 } }));
  content.push(newItem({ type: "Text", props: { id: LEGACY_IDS.text, text: main.html, align: "left" } }));
  // A button if any version had one: a version without stays without (a button with no label isn't drawn).
  if (versions.some((v) => v.button_label.trim() && v.button_url.trim()))
    content.push(
      newItem({
        type: "Button",
        props: { id: LEGACY_IDS.button, label: main.button_label, href: main.button_url, background: "#1a1a1a", color: "#ffffff", radius: 6, full: false, align: "left" },
      }),
    );
  const words: Record<string, Words> = {};
  for (const v of versions) {
    if (v.language === main.language) continue;
    words[v.language] = { [LEGACY_IDS.text]: { text: v.html }, [LEGACY_IDS.button]: { label: v.button_label, href: v.button_url } };
  }
  return { document: { root: { props: { ...DEFAULT_STYLE } }, content }, words };
}
