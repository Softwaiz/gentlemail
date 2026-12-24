import { Editor, Extension } from "@tiptap/core";
import Bold from "@tiptap/extension-bold";
import Document from "@tiptap/extension-document";
import HardBreak from "@tiptap/extension-hard-break";
import Heading from "@tiptap/extension-heading";
import Italic from "@tiptap/extension-italic";
import Link from "@tiptap/extension-link";
import { BulletList, ListItem, ListKeymap, OrderedList } from "@tiptap/extension-list";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import Underline from "@tiptap/extension-underline";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { type TextStyle, textCss } from "@/lib/campaigns/document/text";
import { linkOk } from "./fields";

/*
 * Typing into a text or a heading on the builder's canvas (PRD 36): a TipTap editor mounted in the block's place inside
 * the email's frame, so the words keep the look they'll have when sent. Only the marks the email draws: bold, italic,
 * underline, links, lists, and for a heading nothing but the heading itself. Variables stay as people write them,
 * {{first_name | "there"}}, shown as a tinted pill while typing. No history of its own: the builder's undo covers it.
 * Puck's inline text is TipTap too, so 2b hands these same extensions to Puck.
 */

/** The class of the element the editor is mounted in, inside the frame. */
export const EDITING = "gm-edit";

const VARIABLE = /\{\{[^{}]*\}\}/g;
const variablesKey = new PluginKey<DecorationSet>("variables");

/** Variables written in the text, tinted while it's typed into. Decorations only: the text keeps them as written. */
const Variables = Extension.create({
  name: "variables",
  addProseMirrorPlugins() {
    const find = (doc: Parameters<typeof DecorationSet.create>[0]) => {
      const found: Decoration[] = [];
      doc.descendants((node, pos) => {
        if (!node.isText || !node.text) return;
        for (const m of node.text.matchAll(VARIABLE)) found.push(Decoration.inline(pos + m.index, pos + m.index + m[0].length, { class: "gm-var" }));
      });
      return DecorationSet.create(doc, found);
    };
    return [
      new Plugin({
        key: variablesKey,
        state: { init: (_, { doc }) => find(doc), apply: (tr, old) => (tr.docChanged ? find(tr.doc) : old) },
        props: { decorations: (state) => variablesKey.getState(state) },
      }),
    ];
  },
});

/** The editor's own look inside the frame: the email's tags, the caret, the variable pills. */
export function editorCss(s: TextStyle): string {
  return [
    textCss(`.${EDITING}`, s),
    `.${EDITING} .ProseMirror{outline:none;white-space:pre-wrap;word-wrap:break-word;caret-color:#8155f6}`,
    `.${EDITING} .ProseMirror, .${EDITING} .ProseMirror *{cursor:text!important}`,
    `.${EDITING} li>p{margin:0}`,
    `.${EDITING} .gm-var{background:#8155f61f;box-shadow:0 0 0 1px #8155f640;border-radius:4px;padding:0 2px;color:inherit}`,
    `.${EDITING} ::selection{background:#8155f640}`,
  ].join("\n");
}

/** A heading block holds one heading, nothing else; a text block, paragraphs and lists. */
const HeadingOnly = Document.extend({ content: "heading" });

export function createInlineEditor({
  mount,
  html,
  heading,
  onChange,
  onBraces,
  onSelection,
}: {
  mount: HTMLElement;
  html: string;
  heading: boolean;
  onChange: (html: string) => void;
  /** {{ was just typed: the picker opens at the caret, and what's picked replaces the braces. */
  onBraces: (at: number) => void;
  /** The marks under the caret changed: the menu shows them. */
  onSelection: () => void;
}): Editor {
  const editor = new Editor({
    element: mount,
    content: html,
    injectCSS: false,
    extensions: [
      heading ? HeadingOnly : Document,
      Paragraph,
      Text,
      Heading.configure({ levels: [1, 2, 3] }),
      ...(heading ? [] : [BulletList, OrderedList, ListItem, ListKeymap, HardBreak]),
      Bold,
      Italic,
      Underline,
      Link.configure({
        openOnClick: false,
        autolink: false,
        linkOnPaste: true,
        // The email's own links: https, mailto or a variable; nothing else becomes one.
        isAllowedUri: (url) => !!url.trim() && linkOk(url),
        HTMLAttributes: { target: null, rel: null, class: null },
      }),
      Variables,
    ],
    onUpdate: ({ editor, transaction }) => {
      onChange(editor.getHTML());
      // Typed by hand (not pasted, not inserted by the picker): {{ just before the caret opens the picker.
      if (transaction.getMeta("paste") || transaction.getMeta("variable")) return;
      const { from, empty } = editor.state.selection;
      const before = editor.state.doc.textBetween(Math.max(0, from - 3), from, "\n", "\n");
      if (empty && before.endsWith("{{") && !before.endsWith("{{{")) onBraces(from);
    },
    onSelectionUpdate: onSelection,
    onTransaction: onSelection,
  });
  // Never fewer words than the block had: if the heading-only editor dropped some, the full one takes over.
  const words = (s: string) => s.replace(/\s+/g, "");
  const had = words(new DOMParser().parseFromString(html, "text/html").body.textContent ?? "");
  if (heading && words(editor.state.doc.textContent) !== had) {
    editor.destroy();
    mount.replaceChildren();
    return createInlineEditor({ mount, html, heading: false, onChange, onBraces, onSelection });
  }
  return editor;
}

/** Puts a variable where the caret is, or in place of the {{ typed at `braces`. */
export function insertVariable(editor: Editor, token: string, braces?: number) {
  const chain = editor.chain().focus();
  if (braces !== undefined && editor.state.doc.textBetween(braces - 2, braces) === "{{") chain.deleteRange({ from: braces - 2, to: braces });
  chain.insertContent(token).setMeta("variable", true).run();
}
