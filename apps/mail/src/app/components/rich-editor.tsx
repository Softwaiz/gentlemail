"use client";

import { Hint } from "@/app/components/ui/tooltip";
import { $generateHtmlFromNodes, $generateNodesFromDOM } from "@lexical/html";
import { $createLinkNode, $isAutoLinkNode, $isLinkNode, $toggleLink, AutoLinkNode, LinkNode } from "@lexical/link";
import { $isListNode, INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND, ListItemNode, ListNode, REMOVE_LIST_COMMAND } from "@lexical/list";
import { AutoFocusPlugin } from "@lexical/react/LexicalAutoFocusPlugin";
import { AutoLinkPlugin, createLinkMatcherWithRegExp } from "@lexical/react/LexicalAutoLinkPlugin";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { LinkPlugin } from "@lexical/react/LexicalLinkPlugin";
import { ListPlugin } from "@lexical/react/LexicalListPlugin";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { $createHeadingNode, $createQuoteNode, $isHeadingNode, $isQuoteNode, HeadingNode, QuoteNode } from "@lexical/rich-text";
import { $setBlocksType } from "@lexical/selection";
import { $findMatchingParent, $getNearestNodeOfType, mergeRegister } from "@lexical/utils";
import {
  $createParagraphNode,
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  type BaseSelection,
  COMMAND_PRIORITY_NORMAL,
  createCommand,
  FORMAT_TEXT_COMMAND,
  HISTORY_MERGE_TAG,
  SKIP_DOM_SELECTION_TAG,
  KEY_DOWN_COMMAND,
  type LexicalCommand,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  ParagraphNode,
  type PointType,
  type TextFormatType,
  TextNode,
} from "lexical";
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  type LucideIcon,
  Pencil,
  Quote,
  RemoveFormatting,
  Strikethrough,
  Subscript,
  Superscript,
  Underline,
  Unlink,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isSendableUrl, trimUrlEnd } from "@/lib/links";
import { cn } from "@/lib/utils";
import { EditorSafetyNet } from "./editor-safety-net";
import { t } from "@lingui/core/macro";

/*
 * The composer's body: formatted text, posted as HTML in a hidden "html" field.
 * The server keeps only the formatting this toolbar can make (src/lib/compose-html.ts)
 * and writes the plain-text version from it.
 */

const THEME = {
  paragraph: "composer-p",
  quote: "composer-quote",
  heading: { h1: "composer-h1", h2: "composer-h2", h3: "composer-h3" },
  link: "composer-link",
  list: { ul: "composer-ul", ol: "composer-ol", listitem: "composer-li", nested: { listitem: "composer-li-nested" } },
  text: {
    bold: "font-semibold",
    italic: "italic",
    underline: "underline",
    strikethrough: "line-through",
    underlineStrikethrough: "[text-decoration:underline_line-through]",
    code: "composer-code",
  },
};

/** Typed web addresses link themselves, under the same rule as the link card (validUrl). */
function URL_MATCHER(text: string) {
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    const url = trimUrlEnd(m[0]);
    if (validUrl(url)) return { index: m.index, length: url.length, text: url, url };
  }
  return null;
}
const EMAIL_MATCHER = createLinkMatcherWithRegExp(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i, (text) => `mailto:${text}`);
/**
 * One list for good: given a new one, the plugin goes over the text again, and Lexical takes the
 * focus back to the editor, out of whatever field is being used beside it.
 */
const MATCHERS = [URL_MATCHER, EMAIL_MATCHER];

/** What a link may point to: web and email addresses, the same rule as when sending (lib/links.ts). */
const validUrl = isSendableUrl;

/**
 * The link a node is in. A typed address the user unlinked is still an automatic-link node,
 * marked unlinked: it shows and is sent as plain text, so it counts as no link.
 */
function $linkOf(node: LexicalNode | null): LinkNode | null {
  const link = !node ? null : $isLinkNode(node) ? node : $findMatchingParent(node, $isLinkNode);
  if (!$isLinkNode(link) || ($isAutoLinkNode(link) && link.getIsUnlinked())) return null;
  return link;
}

/** "example.com" → "https://example.com", "anna@example.com" → "mailto:anna@example.com". */
function normalizeUrl(input: string) {
  const v = input.trim();
  if (!v) return "";
  if (/^(https?:\/\/|mailto:)/i.test(v)) return v;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v)) return `mailto:${v}`;
  return `https://${v.replace(/^\/+/, "")}`;
}

/**
 * The editor's children are more Lexical plugins. `initialHtml` is what it starts with: HTML the server cleaned.
 * `headings` adds Heading 1 to 3 (campaigns: the server keeps them there, and nowhere else).
 */
export function RichEditor({
  name = "html",
  label,
  placeholder,
  initialHtml,
  bodyClassName = "min-h-72",
  autoFocus = false,
  headings = false,
  toolbarEnd,
  children,
}: {
  name?: string;
  label?: string;
  placeholder?: string;
  initialHtml?: string;
  bodyClassName?: string;
  autoFocus?: boolean;
  headings?: boolean;
  /** More toolbar buttons, after the formatting (campaigns: Variable). Inside the editor, so they can use it. */
  toolbarEnd?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const area = useRef<HTMLDivElement>(null);
  const editor = useRef<LexicalEditor>(null);
  return (
    <EditorSafetyNet editor={editor}>
      <LexicalComposer
        initialConfig={{
          namespace: "composer",
          theme: THEME,
          nodes: [ListNode, ListItemNode, QuoteNode, LinkNode, AutoLinkNode, ...(headings ? [HeadingNode] : [])],
          onError: (e: Error) => console.error(e),
        }}
      >
        <Toolbar headings={headings} end={toolbarEnd} />
        <div ref={area} className="relative">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label={label ?? t({ id: "editor.message", message: "Message" })}
                aria-multiline
                className={cn("composer-body block w-full px-5 py-4 text-[15px] leading-relaxed outline-none", bodyClassName)}
              />
            }
            placeholder={<div className="pointer-events-none absolute top-4 left-5 text-[15px] text-muted-foreground select-none">{placeholder ?? t({ id: "editor.placeholder", message: "Write your message…" })}</div>}
            ErrorBoundary={LexicalErrorBoundary}
          />
          <LinkCard area={area} />
        </div>
        <OnlySentFormatting headings={headings} />
        {initialHtml && <InitialHtml html={initialHtml} />}
        <HistoryPlugin />
        <ListPlugin />
        <LinkPlugin validateUrl={validUrl} />
        <AutoLinkPlugin matchers={MATCHERS} />
        {autoFocus && <AutoFocusPlugin />}
        <HtmlField name={name} />
        <KeepEditor in={editor} />
        {children}
      </LexicalComposer>
    </EditorSafetyNet>
  );
}

/**
 * The hidden field the message's HTML is posted in. It is filled as the form's data is
 * gathered, from the editor itself: a word still being typed (on a phone, often the last
 * one when Send is tapped) is in it, which a copy kept after each change could miss.
 */
function HtmlField({ name }: { name: string }) {
  const [editor] = useLexicalComposerContext();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = field.current?.form;
    if (!form) return;
    const fill = (e: FormDataEvent) => {
      // read() applies pending changes first.
      e.formData.set(name, editor.read(() => $generateHtmlFromNodes(editor, null)));
    };
    form.addEventListener("formdata", fill);
    return () => form.removeEventListener("formdata", fill);
  }, [editor, name]);
  // The form hears about changes to the text as it does for its other fields (the draft is saved on
  // them), and can put HTML back in (a copy the browser kept): `composer:set-html` on this field.
  useEffect(() => {
    const input = field.current;
    if (!input) return;
    const set = (e: Event) => {
      const html = (e as CustomEvent<string>).detail;
      editor.update(
        () => {
          const nodes = $generateNodesFromDOM(editor, new DOMParser().parseFromString(html, "text/html"));
          $getRoot().clear().select();
          $insertNodes(nodes);
          $setSelection(null);
        },
        { discrete: true },
      );
    };
    input.addEventListener("composer:set-html", set);
    const stop = editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
      if (dirtyElements.size || dirtyLeaves.size) input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return () => {
      input.removeEventListener("composer:set-html", set);
      stop();
    };
  }, [editor]);
  return <input ref={field} type="hidden" name={name} />;
}

/** Fills the editor once, in the browser: the server has no DOM to read HTML with. */
function InitialHtml({ html }: { html: string }) {
  const [editor] = useLexicalComposerContext();
  const filled = useRef(false);
  useLayoutEffect(() => {
    if (filled.current) return;
    filled.current = true;
    editor.update(
      () => {
        const nodes = $generateNodesFromDOM(editor, new DOMParser().parseFromString(html, "text/html"));
        $getRoot().clear().select();
        $insertNodes(nodes);
        $setSelection(null); // the page's focus stays where it is
      },
      { tag: [HISTORY_MERGE_TAG, SKIP_DOM_SELECTION_TAG], discrete: true },
    );
  }, [editor, html]);
  return null;
}

/** Keeps the editor within reach of what surrounds it. */
function KeepEditor({ in: ref }: { in: React.RefObject<LexicalEditor | null> }) {
  const [editor] = useLexicalComposerContext();
  useLayoutEffect(() => {
    ref.current = editor;
  }, [editor, ref]);
  return null;
}

/** Formats Lexical knows that the server doesn't send: highlight and letter case. */
const UNSENT_FORMATS: TextFormatType[] = ["highlight", "lowercase", "uppercase", "capitalize"];

/**
 * Pasted text can bring formatting that isn't sent (highlight, colours, alignment,
 * indent): clear it as it arrives, so the editor shows what the recipient will get.
 */
function OnlySentFormatting({ headings }: { headings: boolean }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    const block = (node: ParagraphNode | QuoteNode | HeadingNode) => {
      if (node.getFormatType()) node.setFormat("");
      if (node.getIndent()) node.setIndent(0);
    };
    return mergeRegister(
      editor.registerNodeTransform(TextNode, (node) => {
        for (const f of UNSENT_FORMATS) if (node.hasFormat(f)) node.toggleFormat(f);
        if (node.getStyle()) node.setStyle("");
      }),
      editor.registerNodeTransform(ParagraphNode, block),
      editor.registerNodeTransform(QuoteNode, block),
      headings
        ? editor.registerNodeTransform(HeadingNode, (node) => {
            block(node);
            // A pasted heading 4 to 6 becomes a heading 3, as the server sends it.
            if (!["h1", "h2", "h3"].includes(node.getTag())) node.replace($createHeadingNode("h3"), true);
          })
        : () => {},
      // Pasted links to anything but web and email addresses (tel:, sms:…) aren't sent as links.
      editor.registerNodeTransform(LinkNode, unwrapUnsendable),
      editor.registerNodeTransform(AutoLinkNode, unwrapUnsendable),
      // A list item's indent is its nesting: only its alignment goes.
      editor.registerNodeTransform(ListItemNode, (node) => {
        if (node.getFormatType()) node.setFormat("");
      }),
    );
  }, [editor, headings]);
  return null;
}

function unwrapUnsendable(node: LinkNode) {
  if (validUrl(node.getURL())) return;
  for (const child of node.getChildren()) node.insertBefore(child);
  node.remove();
}

type Formats = Record<"bold" | "italic" | "underline" | "strikethrough" | "subscript" | "superscript" | "code", boolean> & {
  link: string | null;
  list: "bullet" | "number" | null;
  quote: boolean;
  heading: HeadingLevel | null;
};
type HeadingLevel = "h1" | "h2" | "h3";
const NO_FORMATS: Formats = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  subscript: false,
  superscript: false,
  code: false,
  link: null,
  list: null,
  quote: false,
  heading: null,
};

/** Opens the link card on the selection: the toolbar's link button and Ctrl/⌘ K. */
const OPEN_LINK_EDITOR: LexicalCommand<void> = createCommand("OPEN_LINK_EDITOR");

function readFormats(): Formats {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return NO_FORMATS;
  const node = selection.anchor.getNode();
  const link = $linkOf(node);
  const list = $getNearestNodeOfType(node, ListNode);
  const top = node.getKey() === "root" ? node : node.getTopLevelElementOrThrow();
  return {
    bold: selection.hasFormat("bold"),
    italic: selection.hasFormat("italic"),
    underline: selection.hasFormat("underline"),
    strikethrough: selection.hasFormat("strikethrough"),
    subscript: selection.hasFormat("subscript"),
    superscript: selection.hasFormat("superscript"),
    code: selection.hasFormat("code"),
    link: link ? link.getURL() : null,
    list: $isListNode(list) ? (list.getListType() === "number" ? "number" : "bullet") : null,
    quote: $isQuoteNode(top),
    heading: $isHeadingNode(top) ? (top.getTag() as HeadingLevel) : null,
  };
}

function Toolbar({ headings, end }: { headings: boolean; end?: React.ReactNode }) {
  const [editor] = useLexicalComposerContext();
  const [formats, setFormats] = useState<Formats>(NO_FORMATS);
  const [mod, setMod] = useState("Ctrl+");

  useEffect(() => setMod(/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl+"), []);

  // On a phone the buttons stay on one line that scrolls sideways; the edges fade where more hide.
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ before: false, after: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const before = el.scrollLeft > 1;
      const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setMore((m) => (m.before === before && m.after === after ? m : { before, after }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      ro.disconnect();
    };
  }, []);
  const fade = (on: boolean) => (on ? "transparent, black 2rem" : "black, black");
  const mask = more.before || more.after ? `linear-gradient(to right, ${fade(more.before)}, ${more.after ? "black calc(100% - 2rem), transparent" : "black"})` : undefined;

  const format = useCallback((f: TextFormatType) => editor.dispatchCommand(FORMAT_TEXT_COMMAND, f), [editor]);
  const openLink = useCallback(() => editor.dispatchCommand(OPEN_LINK_EDITOR, undefined), [editor]);

  useEffect(
    () =>
      mergeRegister(
        editor.registerUpdateListener(({ editorState }) => editorState.read(() => setFormats(readFormats()))),
        // Shortcuts beyond the built-in bold, italic and underline.
        editor.registerCommand(
          KEY_DOWN_COMMAND,
          (e: KeyboardEvent) => {
            // ⌘ on a Mac, Ctrl elsewhere, as Lexical's own bold and italic: on a Mac, Ctrl+E and
            // Ctrl+K keep their text editing (end of line, delete to the end of the line).
            const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
            if (!(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || e.altKey) return false;
            const key = e.key.toLowerCase();
            const action: (() => void) | undefined =
              e.shiftKey && key === "x" ? () => format("strikethrough")
              // The characters, whatever the layout, with or without Shift (which gives "<" and
              // ">" on US keyboards, and is needed for "." on AZERTY).
              : key === "," || key === "<" ? () => format("subscript")
              : key === "." || key === ">" ? () => format("superscript")
              : !e.shiftKey && key === "e" ? () => format("code")
              : !e.shiftKey && key === "k" ? openLink
              : undefined;
            if (!action) return false;
            e.preventDefault();
            action();
            return true;
          },
          COMMAND_PRIORITY_NORMAL,
        ),
      ),
    [editor, format, openLink],
  );

  const toggleQuote = () =>
    editor.update(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) $setBlocksType(selection, () => (formats.quote ? $createParagraphNode() : $createQuoteNode()));
    });

  const toggleHeading = (level: HeadingLevel) =>
    editor.update(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) $setBlocksType(selection, () => (formats.heading === level ? $createParagraphNode() : $createHeadingNode(level)));
    });

  const clear = () =>
    editor.update(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      // extract() splits the text at the selection's edges: only the selected words change.
      if (!selection.isCollapsed()) for (const node of selection.extract()) if ($isTextNode(node)) node.setFormat(0);
      selection.setFormat(0);
    });

  const list = (type: "bullet" | "number") =>
    editor.dispatchCommand(
      formats.list === type ? REMOVE_LIST_COMMAND : type === "bullet" ? INSERT_UNORDERED_LIST_COMMAND : INSERT_ORDERED_LIST_COMMAND,
      undefined,
    );

  const groups: { icon: LucideIcon; label: string; keys?: string; active?: boolean; run: () => void }[][] = [
    ...(headings
      ? [
          [
            { icon: Heading1, label: t({ id: "editor.heading1", message: "Heading 1" }), active: formats.heading === "h1", run: () => toggleHeading("h1") },
            { icon: Heading2, label: t({ id: "editor.heading2", message: "Heading 2" }), active: formats.heading === "h2", run: () => toggleHeading("h2") },
            { icon: Heading3, label: t({ id: "editor.heading3", message: "Heading 3" }), active: formats.heading === "h3", run: () => toggleHeading("h3") },
          ],
        ]
      : []),
    [
      { icon: Bold, label: t({ id: "editor.bold", message: "Bold" }), keys: `${mod}B`, active: formats.bold, run: () => format("bold") },
      { icon: Italic, label: t({ id: "editor.italic", message: "Italic" }), keys: `${mod}I`, active: formats.italic, run: () => format("italic") },
      { icon: Underline, label: t({ id: "editor.underline", message: "Underline" }), keys: `${mod}U`, active: formats.underline, run: () => format("underline") },
      { icon: Strikethrough, label: t({ id: "editor.strikethrough", message: "Strikethrough" }), keys: `${mod}Shift+X`, active: formats.strikethrough, run: () => format("strikethrough") },
    ],
    [
      { icon: Subscript, label: t({ id: "editor.subscript", message: "Subscript" }), keys: `${mod},`, active: formats.subscript, run: () => format("subscript") },
      { icon: Superscript, label: t({ id: "editor.superscript", message: "Superscript" }), keys: `${mod}.`, active: formats.superscript, run: () => format("superscript") },
    ],
    [
      { icon: LinkIcon, label: formats.link ? t({ id: "editor.edit_link", message: "Edit link" }) : t({ id: "editor.add_link", message: "Add link" }), keys: `${mod}K`, active: !!formats.link, run: openLink },
      { icon: List, label: t({ id: "editor.bullets", message: "Bulleted list" }), active: formats.list === "bullet", run: () => list("bullet") },
      { icon: ListOrdered, label: t({ id: "editor.numbers", message: "Numbered list" }), active: formats.list === "number", run: () => list("number") },
      { icon: Quote, label: t({ id: "editor.quote", message: "Quote" }), active: formats.quote, run: toggleQuote },
      { icon: Code, label: t({ id: "editor.code", message: "Code" }), keys: `${mod}E`, active: formats.code, run: () => format("code") },
    ],
    [{ icon: RemoveFormatting, label: t({ id: "editor.clear", message: "Clear formatting" }), run: clear }],
  ];

  return (
    <div
      ref={row}
      role="toolbar"
      aria-label={t({ id: "editor.formatting", message: "Formatting" })}
      style={{ maskImage: mask, WebkitMaskImage: mask }}
      className="mx-3 mt-2 flex items-center gap-x-0.5 gap-y-1 overflow-x-auto overscroll-x-contain rounded-xl bg-foreground/4 px-1.5 py-1 [scrollbar-width:none] md:flex-wrap md:overflow-x-visible [&::-webkit-scrollbar]:hidden"
    >
      {groups.map((group, i) => (
        <div key={i} className={cn("flex shrink-0 items-center gap-0.5", i > 0 && "ml-1 pl-1.5 shadow-[inset_1px_0_0_color-mix(in_oklab,var(--color-foreground)_12%,transparent)]")}>
          {group.map(({ icon: Icon, label, keys, active, run }) => (
            <Hint key={label} label={label} keys={keys}>
            <button
              type="button"
              aria-label={label}
              aria-pressed={active === undefined ? undefined : active}
              // Keep the selection in the text while clicking.
              onMouseDown={(e) => e.preventDefault()}
              onClick={run}
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-[color,background-color,scale] duration-150 hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none active:scale-90",
                active && "bg-card text-foreground shadow-[0_1px_2px_light-dark(#080b101f,#00000099)] hover:bg-card",
              )}
            >
              <Icon className="size-4" />
            </button>
            </Hint>
          ))}
        </div>
      ))}
      {end && <div className="ml-1 flex shrink-0 items-center pl-1.5 shadow-[inset_1px_0_0_color-mix(in_oklab,var(--color-foreground)_12%,transparent)]">{end}</div>}
    </div>
  );
}

/** Whether a kept cursor position still exists in the text. */
function $isStillThere(point: PointType): boolean {
  const node = $getNodeByKey(point.key);
  if (!node?.isAttached()) return false;
  if ($isTextNode(node)) return point.type === "text" && point.offset <= node.getTextContentSize();
  return point.type === "element" && $isElementNode(node) && point.offset <= node.getChildrenSize();
}

type LinkRef = { key: NodeKey; url: string };

/** The link a DOM element sits in, if any. Call inside editor.read. */
function $linkAt(dom: Node | null): LinkRef | null {
  const link = $linkOf(dom ? $getNearestNodeFromDOMNode(dom) : null);
  return link ? { key: link.getKey(), url: link.getURL() } : null;
}

const shownUrl = (url: string) => url.replace(/^mailto:/i, "");

/*
 * The card that floats by a link. Hovering a link, or putting the cursor in one, shows
 * its address with Open, Edit and Remove. The link button and Ctrl/⌘ K open it as a
 * form on the selected text; with nothing selected, the address itself is inserted.
 */
function LinkCard({ area }: { area: React.RefObject<HTMLDivElement | null> }) {
  const [editor] = useLexicalComposerContext();
  const [caret, setCaret] = useState<LinkRef | null>(null);
  const [hover, setHover] = useState<LinkRef | null>(null);
  const [focused, setFocused] = useState(false);
  const [edit, setEdit] = useState<{ key: NodeKey | null; draft: string; rect: DOMRect | null; invalid?: boolean } | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [, setTick] = useState(0);
  const saved = useRef<BaseSelection | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const view = edit ? null : (hover ?? (focused ? caret : null));
  const open = !!(edit || view);

  const keepHover = () => clearTimeout(hideTimer.current);
  const dropHover = () => {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setHover(null), 250);
  };

  // Runs as a command, inside Lexical's own update: the selection is read directly
  // (editor.read() there would commit that update early).
  const startEdit = useCallback(() => {
    const selection = $getSelection();
    saved.current = selection?.clone() ?? null;
    let link: LinkRef | null = null;
    if ($isRangeSelection(selection)) {
      const node = $linkOf(selection.anchor.getNode());
      if (node) link = { key: node.getKey(), url: node.getURL() };
    }
    const dom = window.getSelection();
    const r = dom?.rangeCount ? dom.getRangeAt(0).getBoundingClientRect() : null;
    setHover(null);
    setEdit({ key: link?.key ?? null, draft: link ? shownUrl(link.url) : "", rect: r && (r.width || r.height) ? r : null });
    return true;
  }, []);

  useEffect(() => {
    // Made once per effect, so the root listener below removes the same functions it added.
    const over = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a) return;
      keepHover();
      editor.read(() => setHover($linkAt(a)));
    };
    const out = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (a && !(e.relatedTarget instanceof Node && a.contains(e.relatedTarget))) dropHover();
    };
    const focus = () => setFocused(true);
    // Tab from a link goes to the card's buttons: still "in" the link.
    const blur = (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node && box.current?.contains(e.relatedTarget))) setFocused(false);
    };
    return mergeRegister(
      editor.registerCommand(OPEN_LINK_EDITOR, startEdit, COMMAND_PRIORITY_NORMAL),
      editor.registerUpdateListener(({ editorState }) => {
        editorState.read(() => {
          const selection = $getSelection();
          let link: LinkRef | null = null;
          if ($isRangeSelection(selection)) {
            const a = $linkOf(selection.anchor.getNode());
            const b = $linkOf(selection.focus.getNode());
            if (a && a.is(b)) link = { key: a.getKey(), url: a.getURL() };
          }
          setCaret((c) => (c?.key === link?.key && c?.url === link?.url ? c : link));
        });
        // React may run this later, while drawing, when nothing is being read from the editor:
        // the lookup opens the state itself, or it throws and takes the page down.
        setHover((h) => (h && !editorState.read(() => $getNodeByKey(h.key)) ? null : h));
        setTick((t) => t + 1); // the text moved: place the card again
      }),
      editor.registerRootListener((root, prev) => {
        prev?.removeEventListener("mouseover", over);
        prev?.removeEventListener("mouseout", out);
        prev?.removeEventListener("focus", focus);
        prev?.removeEventListener("blur", blur);
        root?.addEventListener("mouseover", over);
        root?.addEventListener("mouseout", out);
        root?.addEventListener("focus", focus);
        root?.addEventListener("blur", blur);
      }),
    );
  }, [editor, startEdit]);

  // Editing: focus the address; a click anywhere else closes the card.
  const editing = !!edit;
  const placed = !!pos;
  useEffect(() => {
    if (editing && placed) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing, placed]);
  useEffect(() => {
    if (!editing) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setEdit(null);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [editing]);

  useEffect(() => {
    if (!open) return;
    const again = () => setTick((t) => t + 1);
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, [open]);

  // Under the link (above it when there's no room below), kept inside the editor's width.
  useLayoutEffect(() => {
    const wrap = area.current;
    const card = box.current;
    if (!wrap || !card) {
      if (pos) setPos(null);
      return;
    }
    const key = edit ? edit.key : view?.key;
    const target = (key ? editor.getElementByKey(key)?.getBoundingClientRect() : null) ?? edit?.rect ?? null;
    const w = wrap.getBoundingClientRect();
    const r = target ?? new DOMRect(w.left + 20, w.top + 16, 0, 20);
    const h = card.offsetHeight;
    let top = r.bottom - w.top + 6;
    if (r.bottom + 6 + h > w.bottom + 40 && r.top - w.top - h - 6 >= 0) top = r.top - w.top - h - 6;
    const left = Math.round(Math.max(8, Math.min(r.left - w.left, w.width - card.offsetWidth - 8)));
    top = Math.round(top);
    if (!pos || pos.top !== top || pos.left !== left) setPos({ top, left });
  });

  if (!open) return null;

  const close = () => {
    setEdit(null);
    setHover(null);
    editor.focus();
  };

  const removeLink = (key: NodeKey) => {
    editor.update(() => {
      const node = $getNodeByKey(key);
      if ($isAutoLinkNode(node)) {
        // Typed addresses would link themselves again: mark this one as unlinked.
        node.setIsUnlinked(true);
      } else if ($isLinkNode(node)) {
        for (const child of node.getChildren()) node.insertBefore(child);
        node.remove();
      }
    });
    close();
  };

  const apply = () => {
    if (!edit) return;
    if (!edit.draft.trim()) return edit.key ? removeLink(edit.key) : close();
    const url = normalizeUrl(edit.draft);
    if (!validUrl(url)) {
      setEdit({ ...edit, invalid: true });
      return;
    }
    editor.update(() => {
      if (edit.key) {
        const node = $getNodeByKey(edit.key);
        // A typed address keeps following its text; an edited one becomes a plain link.
        if ($isAutoLinkNode(node)) node.replace($createLinkNode(url), true);
        else if ($isLinkNode(node)) node.setURL(url);
        return;
      }
      // The text never had the cursor (focus was in To:, say): add the link at its end.
      // Nor is it used if the text it was on has gone or got shorter since the card opened.
      const kept = saved.current?.clone();
      const selection = $isRangeSelection(kept) && $isStillThere(kept.anchor) && $isStillThere(kept.focus) ? kept : $getRoot().selectEnd();
      $setSelection(selection);
      if (selection.isCollapsed()) selection.insertNodes([$createLinkNode(url).append($createTextNode(shownUrl(url)))]);
      else $toggleLink(url);
    });
    close();
  };

  const button = "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";
  return (
    <div
      ref={box}
      role={edit ? "dialog" : undefined}
      aria-label={edit ? (edit.key ? t({ id: "editor.edit_link", message: "Edit link" }) : t({ id: "editor.add_link", message: "Add link" })) : undefined}
      onMouseEnter={keepHover}
      // Leaving the card by keyboard, to anything but the text, hides it.
      onBlur={(e) => {
        const to = e.relatedTarget;
        if (!(to instanceof Node && (e.currentTarget.contains(to) || editor.getRootElement()?.contains(to)))) setFocused(false);
      }}
      onMouseLeave={() => hover && dropHover()}
      // Keep the cursor in the text when clicking the card's buttons.
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
      // Until it is placed: invisible, but still focusable.
      style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, opacity: 0, pointerEvents: "none" }}
      className="composer-card absolute z-20 flex w-max max-w-[min(26rem,calc(100%-1rem))] items-center gap-1 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
    >
      {edit ? (
        <>
          <input
            ref={input}
            value={edit.draft}
            onChange={(e) => setEdit({ ...edit, draft: e.target.value, invalid: false })}
            onKeyDown={(e) => {
              // Enter must not send the message.
              if (e.key === "Enter") {
                e.preventDefault();
                apply();
              } else if (e.key === "Escape") {
                e.preventDefault();
                close();
              }
            }}
            placeholder={t({ id: "editor.link_placeholder", message: "https://… or name@example.com" })}
            aria-label={t({ id: "editor.link_address", message: "Link address" })}
            aria-invalid={edit.invalid || undefined}
            className={cn(
              "h-7 w-64 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              edit.invalid && "border-destructive focus-visible:ring-destructive/40",
            )}
          />
          <button type="button" onClick={apply} className={cn(button, "bg-primary text-primary-foreground hover:opacity-90")}>
            {edit.key ? t({ id: "common.save", message: "Save" }) : t({ id: "editor.add", message: "Add" })}
          </button>
          {edit.key && (
            <Hint label={t({ id: "editor.remove_link", message: "Remove link" })}>
            <button type="button" onClick={() => removeLink(edit.key!)} aria-label={t({ id: "editor.remove_link", message: "Remove link" })} className={cn(button, "size-7 justify-center rounded-full px-0 text-muted-foreground hover:bg-accent hover:text-foreground")}>
              <Unlink className="size-3.5" />
            </button>
            </Hint>
          )}
        </>
      ) : (
        view && (
          <>
            <a
              href={view.url}
              target="_blank"
              rel="noopener noreferrer"
              title={t({ id: "editor.open_link", message: `Open ${shownUrl(view.url)}` })}
              className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
            >
              <LinkIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate underline underline-offset-2">{shownUrl(view.url)}</span>
            </a>
            <span className="mx-0.5 h-5 border-l" aria-hidden />
            <Hint label={t({ id: "editor.edit_link", message: "Edit link" })}>
            <button
              type="button"
              onClick={() => {
                saved.current = null;
                setHover(null);
                setEdit({ key: view.key, draft: shownUrl(view.url), rect: null });
              }}
              aria-label={t({ id: "editor.edit_link", message: "Edit link" })}
              className={cn(button, "size-7 justify-center rounded-full px-0 text-muted-foreground hover:bg-accent hover:text-foreground")}
            >
              <Pencil className="size-3.5" />
            </button>
            </Hint>
            <Hint label={t({ id: "editor.remove_link", message: "Remove link" })}>
            <button
              type="button"
              onClick={() => removeLink(view.key)}
              aria-label={t({ id: "editor.remove_link", message: "Remove link" })}
              className={cn(button, "size-7 justify-center rounded-full px-0 text-muted-foreground hover:bg-accent hover:text-foreground")}
            >
              <Unlink className="size-3.5" />
            </button>
            </Hint>
          </>
        )
      )}
    </div>
  );
}
