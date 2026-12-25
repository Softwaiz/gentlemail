/**
 * Themes (PRD 36, phase 7): ready-made looks picked in one click. A theme sets the whole email's colours and font,
 * and the look of what has one of its own (buttons, cards, events, codes, quotes, lines and tables, rows with a
 * colour): never a word, a link, an image or the layout. Applying one is a plain function of the document, so the
 * builder's undo takes it back in one step.
 */
import type { Block, DocumentStyle, EmailDocument, Font, Item } from "./index.ts";

export type Theme = {
  id: string;
  /** Around the email, behind it, its text, its links, its font. */
  style: Pick<DocumentStyle, "background" | "content" | "text" | "link" | "font">;
  /** Buttons: their colour and the colour of their words (an outline button's words take its colour). */
  accent: string;
  onAccent: string;
  radius: number;
  button: "filled" | "outline";
  /** Behind cards, events, codes and coloured rows. */
  soft: string;
  /** Lines: dividers, table borders, a code's dashes. */
  line: string;
  /** Social icons in a single colour turn light on a dark theme, dark otherwise; colourful ones stay. */
  dark: boolean;
};

const theme = (id: string, font: Font, background: string, content: string, text: string, link: string, rest: Omit<Theme, "id" | "style">): Theme => ({
  id,
  style: { background, content, text, link, font },
  ...rest,
});

export const THEMES: readonly Theme[] = [
  theme("paper", "sans", "#f4f4f2", "#ffffff", "#1a1a1a", "#1a56db", { accent: "#1a1a1a", onAccent: "#ffffff", radius: 8, button: "filled", soft: "#f6f6f4", line: "#e5e5e5", dark: false }),
  theme("journal", "serif", "#f3efe8", "#fffdf8", "#2b2620", "#8a4b2a", { accent: "#8a4b2a", onAccent: "#fffdf8", radius: 2, button: "filled", soft: "#f3ece1", line: "#e4dccf", dark: false }),
  theme("mint", "sans", "#eaf4ef", "#ffffff", "#17302a", "#0f7a5c", { accent: "#0f7a5c", onAccent: "#ffffff", radius: 24, button: "filled", soft: "#eef7f2", line: "#d5e8de", dark: false }),
  theme("citrus", "sans", "#fff6dc", "#ffffff", "#1f1a0e", "#b45309", { accent: "#f59e0b", onAccent: "#1f1a0e", radius: 12, button: "filled", soft: "#fff8e6", line: "#f3e3b5", dark: false }),
  theme("minimal", "sans", "#ffffff", "#ffffff", "#111111", "#111111", { accent: "#111111", onAccent: "#111111", radius: 0, button: "outline", soft: "#f5f5f5", line: "#e0e0e0", dark: false }),
  theme("night", "sans", "#0f1115", "#181b21", "#e8e8e6", "#9ec5ff", { accent: "#e8ff59", onAccent: "#0f1115", radius: 8, button: "filled", soft: "#22262e", line: "#323844", dark: true }),
];

export const themeById = (id: string): Theme | undefined => THEMES.find((t) => t.id === id);

/** The theme a document already wears, if its whole-email colours and font are one's. */
export function currentTheme(doc: EmailDocument): string | null {
  const s = doc.root.props;
  const t = THEMES.find((t) => (Object.keys(t.style) as (keyof Theme["style"])[]).every((k) => s[k] === t.style[k]));
  return t?.id ?? null;
}

function dress(b: Block, t: Theme): Block {
  const onButton = t.button === "outline" ? t.accent : t.onAccent;
  switch (b.type) {
    case "Button":
      return { ...b, props: { ...b.props, background: t.accent, color: onButton, radius: t.radius, style: t.button } };
    case "Card":
      return { ...b, props: { ...b.props, background: t.soft, color: "", buttonBackground: t.accent, buttonColor: t.onAccent, radius: Math.min(t.radius, 32) } };
    case "Event":
      return { ...b, props: { ...b.props, background: t.soft, color: "", buttonBackground: t.accent, buttonColor: t.onAccent, radius: Math.min(t.radius, 32) } };
    case "Code":
      return { ...b, props: { ...b.props, background: t.soft, color: "", border: t.line } };
    case "Quote":
      return { ...b, props: { ...b.props, color: "", accent: t.accent } };
    case "Divider":
      return { ...b, props: { ...b.props, color: t.line } };
    case "Table":
      return { ...b, props: { ...b.props, border: t.line } };
    case "Text":
      return { ...b, props: { ...b.props, color: "" } };
    case "Menu":
      return { ...b, props: { ...b.props, color: "" } };
    case "Social":
      return b.props.style === "colour" ? b : { ...b, props: { ...b.props, style: t.dark ? "light" : "dark" } };
    default:
      return b;
  }
}

/** The document in a theme: the same blocks, words, links and images, in its colours, font and buttons. */
export function applyTheme(doc: EmailDocument, t: Theme): EmailDocument {
  const item = (it: Item): Item =>
    it.type === "Row"
      ? {
          ...it,
          props: {
            ...it.props,
            // A row with its own colour takes the theme's; a row without one stays see-through.
            background: it.props.background ? t.soft : "",
            one: it.props.one.map((b) => dress(b, t)),
            two: it.props.two.map((b) => dress(b, t)),
            three: it.props.three.map((b) => dress(b, t)),
            four: it.props.four.map((b) => dress(b, t)),
          },
        }
      : dress(it, t);
  return { root: { props: { ...doc.root.props, ...t.style } }, content: doc.content.map(item) };
}
