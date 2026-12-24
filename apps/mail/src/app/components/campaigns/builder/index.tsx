"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "@lingui/core/macro";
import type { DocumentStyle, EmailDocument, Item } from "@/lib/campaigns/document";
import { renderDocumentEmail } from "@/lib/campaigns/document/render";
import { NEWSLETTER, footer, imageUrl, person, withDrawings } from "@/lib/campaigns/document/sample";
import { Canvas, CanvasMenu } from "./canvas";
import { type Drop, coloursOf, duplicate, findItem, insert, move, position, relocate, remove, settingsOf, update } from "./model";
import type { ButtonSettings, DividerSettings, HeadingSettings, ImageSettings, RowSettings, SpacerSettings, TextSettings } from "./model";
import { type BlockKind, BlocksPanel, EmailSettings, LayersPanel, blockName, describeItem } from "./panels";
import { ActionButtons, type BlockActions, BlockHeader, ButtonFields, DividerFields, HeadingFields, ImageFields, RowFields, SpacerFields, TextFields } from "./settings";
import { BuilderShell, type Device, type PhonePanel, type SaveState } from "./shell";

/*
 * The builder's interface on the made-up newsletter (PRD 36, phase 2a), to be tried before it's wired to Puck (2b).
 * Adding, moving, duplicating and deleting blocks, their settings, the whole email's look, undo and redo really change
 * the email; saving is pretended, and an image picked stays in this tab. Settings the renderer doesn't draw yet are
 * kept on the block (2b teaches it).
 */

/** The made-up lists' fields, offered as variables (names people gave them, so not translated). */
const SAMPLE_FIELDS = [
  { key: "company", label: "Company" },
  { key: "favourite_piece", label: "Favourite piece" },
];

/** A text that is one heading and nothing else: typed into as a heading alone. A heading followed by more is a text. */
const onlyHeading = (html: string) => /^\s*<h([1-3])[^>]*>(?:(?!<\/?(?:h[1-3]|p|ul|ol|li|blockquote)\b)[\s\S])*<\/h\1>\s*$/.test(html);

let counter = 0;
const newId = () => `new-${++counter}`;

function newItem(kind: BlockKind): Item {
  const id = newId();
  switch (kind) {
    case "Row":
      return { type: "Row", props: { id, layout: "1-1", stack: true, background: "", padding: 0, one: [], two: [], three: [], four: [] } };
    case "Heading":
      return { type: "Text", props: { id, text: "<h2>A new heading</h2>", align: "left" } };
    case "Text":
      return { type: "Text", props: { id, text: "<p>Write something here.</p>", align: "left" } };
    case "Image":
      return { type: "Image", props: { id, src: "", alt: "", href: "", width: 100, align: "center", radius: 0 } };
    case "Button":
      return { type: "Button", props: { id, label: "A button", href: "https://example.com", background: "#1a56db", color: "#ffffff", radius: 6, full: false, align: "left" } };
    case "Divider":
      return { type: "Divider", props: { id, color: "#e5e5e5", thickness: 1 } };
    case "Spacer":
      return { type: "Spacer", props: { id, height: 24 } };
  }
}

export function BuilderPreview({
  name,
  back,
  initialDevice = "computer",
  initialSelected = null,
  empty = false,
}: {
  name: string;
  back: string;
  initialDevice?: Device;
  initialSelected?: string | null;
  /** Start from an empty email instead of the newsletter. */
  empty?: boolean;
}) {
  // The document and its history, for undo and redo.
  const [history, setHistory] = useState<{ past: EmailDocument[]; now: EmailDocument; next: EmailDocument[] }>({ past: [], now: empty ? { ...NEWSLETTER, content: [] } : NEWSLETTER, next: [] });
  const doc = history.now;
  // Typing in a text is one step per pause: changes to the same words less than 1.2 s apart join the last step.
  const lastMerge = useRef<{ key: string; at: number } | null>(null);
  const change = (next: EmailDocument, merge?: string) => {
    const now = Date.now();
    const join = !!merge && lastMerge.current?.key === merge && now - lastMerge.current.at < 1200;
    lastMerge.current = merge ? { key: merge, at: now } : null;
    setHistory((h) => (join ? { ...h, now: next, next: [] } : { past: [...h.past, h.now].slice(-100), now: next, next: [] }));
    touch();
  };
  const undo = () => {
    lastMerge.current = null;
    setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], next: [h.now, ...h.next] } : h));
    touch();
  };
  const redo = () => {
    lastMerge.current = null;
    setHistory((h) => (h.next.length ? { past: [...h.past, h.now], now: h.next[0], next: h.next.slice(1) } : h));
    touch();
  };

  // Saving, pretended: a moment after each change.
  const [saved, setSaved] = useState<SaveState>("saved");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const touch = () => {
    setSaved("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved("saved"), 700);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  // Images picked in this tab: an id shaped like an upload's, shown from the file (2b uploads it).
  const [picked, setPicked] = useState<Record<string, string>>({});
  const shown = (src: string) => picked[src] ?? (src ? withDrawings(imageUrl(src)) : "");

  const [device, setDevice] = useState<Device>(initialDevice);
  const [left, setLeft] = useState<"blocks" | "layers">("blocks");
  const [selected, setSelected] = useState<string | null>(initialSelected);
  const [phonePanel, setPhonePanel] = useState<PhonePanel>(null);

  const html = useMemo(() => {
    const marks = {
      placeholders: {
        Text: t({ id: "builder.empty_text", message: "Empty text" }),
        Image: t({ id: "builder.empty_image", message: "No image yet" }),
        Button: t({ id: "builder.empty_button", message: "A button needs a label and a link" }),
        Divider: blockName("Divider"),
        Spacer: blockName("Spacer"),
        column: t({ id: "builder.empty_column", message: "Drop a block here" }),
        email: t({ id: "builder.empty_email", message: "Your email is empty. Drag a block here, or pick one on the left." }),
      },
    };
    const out = withDrawings(renderDocumentEmail({ subject: "December", preview: "Three new pieces", document: doc, imageUrl, marks }, person, footer).html);
    return Object.entries(picked).reduce((h, [id, url]) => h.replaceAll(imageUrl(id), url), out);
  }, [doc, picked]);
  const swatches = useMemo(() => coloursOf(doc), [doc]);

  const item = selected ? findItem(doc.content, selected) : null;
  const what = item ? describeItem(item) : null;

  const setContent = (content: Item[]) => change({ ...doc, content });
  const add = (kind: BlockKind) => {
    const it = newItem(kind);
    setContent([...doc.content, it]);
    setSelected(it.props.id);
    setPhonePanel(null);
  };
  const setStyle = (style: DocumentStyle) => change({ ...doc, root: { props: style } });

  // A block dragged from the Blocks panel, dropped into the email or a column.
  const [dragging, setDragging] = useState<BlockKind | null>(null);
  const drop = (d: Drop) => {
    if (!dragging) return;
    const it = newItem(dragging);
    setContent(insert(doc.content, d, it));
    setSelected(it.props.id);
    setDragging(null);
  };
  // A block already in the email, dragged somewhere else in it: it stays selected where it lands.
  const moveTo = (id: string, d: Drop) => {
    const next = relocate(doc.content, id, d);
    if (next !== doc.content) setContent(next);
    setSelected(id);
  };
  const canGoInColumn = (id: string) => findItem(doc.content, id)?.type !== "Row";

  // Texts and headings are typed into on the canvas; their words as written, variables unfilled.
  const editable = (id: string) => {
    const it = findItem(doc.content, id);
    return it?.type === "Text" ? { html: it.props.text, heading: onlyHeading(it.props.text) } : null;
  };
  const onText = (id: string, html: string) => change({ ...doc, content: update(doc.content, id, { text: html }) }, `text:${id}`);
  const textStyle = { color: doc.root.props.text, link: doc.root.props.link, font: "inherit" };

  const nameOf = (id: string) => {
    const it = findItem(doc.content, id);
    return it ? blockName(describeItem(it).kind) : "";
  };

  const whole = t({ id: "builder.whole_email", message: "The whole email" });

  let actions: BlockActions | null = null;
  if (item && selected) {
    const at = position(doc.content, selected)!;
    actions = {
      canUp: at.at > 0,
      canDown: at.at < at.of - 1,
      onUp: () => setContent(move(doc.content, selected, -1)),
      onDown: () => setContent(move(doc.content, selected, 1)),
      onDuplicate: () => {
        const d = duplicate(doc.content, selected, newId);
        setContent(d.content);
        setSelected(d.id);
      },
      onRemove: () => {
        setContent(remove(doc.content, selected));
        setSelected(null);
      },
    };
  }

  // Shortcuts: Escape lets go, Delete removes, ⌘/Ctrl+Z and ⇧ undo and redo, ⌘/Ctrl+D duplicates. Not while typing.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const el = document.activeElement as HTMLElement | null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    if (document.querySelector("[role=dialog]")) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && key === "z") (e.preventDefault(), e.shiftKey ? redo() : undo());
    else if (mod && key === "y") (e.preventDefault(), redo());
    else if (mod && key === "d" && actions) (e.preventDefault(), actions.onDuplicate());
    else if ((e.key === "Delete" || e.key === "Backspace") && actions) (e.preventDefault(), actions.onRemove());
    else if (e.key === "Escape" && selected) setSelected(null);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  let settings: React.ReactNode = <EmailSettings style={doc.root.props} onChange={setStyle} swatches={swatches} />;
  if (item && what && selected && actions) {
    const on = (patch: object) => setContent(update(doc.content, selected, patch as Record<string, unknown>));
    const s = settingsOf(item);
    const common = { swatches };
    const fields = {
      Heading: () => <HeadingFields s={s as unknown as HeadingSettings} on={on} {...common} />,
      Text: () => <TextFields s={s as unknown as TextSettings} on={on} {...common} />,
      Image: () => (
        <ImageFields
          s={s as unknown as ImageSettings}
          on={on}
          {...common}
          preview={shown((s as unknown as ImageSettings).src)}
          onReplace={(file) => {
            const id = `f1000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
            // Read as a data: address: the app's content policy shows those, not blob: ones.
            const reader = new FileReader();
            reader.onload = () => {
              setPicked((p) => ({ ...p, [id]: String(reader.result) }));
              on({ src: id });
            };
            reader.readAsDataURL(file);
          }}
        />
      ),
      Button: () => <ButtonFields s={s as unknown as ButtonSettings} on={on} {...common} />,
      Divider: () => <DividerFields s={s as unknown as DividerSettings} on={on} {...common} />,
      Spacer: () => <SpacerFields s={s as unknown as SpacerSettings} on={on} />,
      Row: () => <RowFields s={s as unknown as RowSettings} on={on} {...common} />,
    }[what.kind];
    settings = (
      <>
        <BlockHeader
          kind={what.kind}
          onClose={() => setSelected(null)}
          actions={actions}
        />
        {fields()}
      </>
    );
  }

  return (
    <BuilderShell
      name={name}
      back={back}
      saved={saved}
      device={device}
      onDevice={setDevice}
      canUndo={history.past.length > 0}
      canRedo={history.next.length > 0}
      onUndo={undo}
      onRedo={redo}
      onPreview={() => {}}
      onTestSend={() => {}}
      blocks={<BlocksPanel onAdd={add} onDrag={setDragging} />}
      layers={
        <LayersPanel
          document={doc}
          selected={item ? selected : null}
          onSelect={(id) => {
            setSelected(id);
            if (phonePanel === "layers") setPhonePanel(id ? "settings" : null);
          }}
        />
      }
      left={left}
      onLeft={setLeft}
      settings={settings}
      settingsTitle={what ? blockName(what.kind) : whole}
      settingsKey={item ? item.props.id : "email"}
      canvas={
        <Canvas
          html={html}
          device={device}
          selected={item ? selected : null}
          onSelect={setSelected}
          nameOf={nameOf}
          menu={actions && <CanvasMenu><ActionButtons a={actions} compact /></CanvasMenu>}
          dragging={dragging ? { intoColumns: dragging !== "Row" } : null}
          onDrop={drop}
          onMove={moveTo}
          canGoInColumn={canGoInColumn}
          editable={editable}
          onText={onText}
          textStyle={textStyle}
          fields={SAMPLE_FIELDS}
        />
      }
      phonePanel={phonePanel}
      onPhonePanel={setPhonePanel}
    />
  );
}
