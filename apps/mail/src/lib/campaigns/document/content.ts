import { composerText } from "../../compose/html.ts";
import { type Block, blocksOf, parseDocument } from "./index.ts";

/* Whether a design has anything in it to send: what the check before sending asks. Pure, so tests run it in Node. */

/** Whether a block shows something to read or look at. A divider or a space alone isn't an email. */
export function saysSomething(b: Block): boolean {
  const has = (...words: string[]) => words.some((w) => !!w.trim());
  switch (b.type) {
    case "Text":
      return !!composerText(b.props.text).trim();
    case "Image":
    case "Video":
      return !!b.props.src.trim();
    case "Button":
      return has(b.props.label) && has(b.props.href);
    case "Card":
      return has(b.props.src, b.props.heading, composerText(b.props.text));
    case "Quote":
      return has(composerText(b.props.text));
    case "Table":
      return b.props.cells.some((row) => row.some((cell) => !!cell.trim()));
    case "Code":
      return has(b.props.code);
    case "Event":
      return has(b.props.heading, b.props.start);
    case "Menu":
      return b.props.items.some((i) => has(i.label) && has(i.href));
    case "Social":
      return b.props.links.some((l) => has(l.href));
    case "Divider":
    case "Spacer":
      return false;
  }
}

/** Whether a design says anything: one block, of any kind, that shows something (in any branch of its logic). */
export function designHasContent(json: string): boolean {
  const d = parseDocument(json);
  if (!d.ok) return false;
  return blocksOf(d.value).some(saysSomething);
}
