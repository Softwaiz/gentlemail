"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t } from "@lingui/core/macro";
import { toast } from "sonner";
import type { EditorVariable } from "@/app/components/campaigns/variable-picker";
import { Segmented } from "@/app/components/ui/segmented";
import { type DocumentStyle, type EmailDocument, type Item, type Words, inLanguage, newItem as makeItem } from "@/lib/campaigns/document";
import { renderDocumentEmail } from "@/lib/campaigns/document/render";
import { onlyHeading } from "@/lib/campaigns/document/text";
import { NEWSLETTER, footer as sampleFooter, imageUrl as sampleImageUrl, person as samplePerson, withDrawings } from "@/lib/campaigns/document/sample";
import { type Footer, type Person, escapeHtml } from "@/lib/campaigns/render";
import { cropImage } from "./crop";
import { EmailPreview } from "./preview";
import { Canvas, CanvasMenu } from "./canvas";
import { type Drop, coloursOf, duplicate, findItem, insert, move, position, relocate, remove, settingsOf, update } from "./model";
import type { ButtonSettings, DividerSettings, HeadingSettings, ImageSettings, RowSettings, SpacerSettings, TextSettings } from "./model";
import { type BlockKind, BlocksPanel, EmailSettings, LayersPanel, blockName, describeItem } from "./panels";
import {
  ActionButtons,
  type BlockActions,
  BlockHeader,
  ButtonFields,
  DividerFields,
  HeadingFields,
  ImageFields,
  RowFields,
  SpacerFields,
  TextFields,
} from "./settings";
import { BuilderShell, type Device, type PhonePanel, type SaveState } from "./shell";

/*
 * The email builder (PRD 36): a design and its words, changed in place, with undo and redo, saved a moment after each
 * change. `Builder` takes everything from its props (how to save, how to upload an image, where images load from), so
 * the campaign's page (campaign.tsx) and the made-up newsletter (BuilderPreview, for stories) share it.
 *
 * Languages: one layout, the words per language. Writing in another language than the default changes only its words
 * (texts, button labels and links, alt text); everything else is shared, and changes for every language.
 */

/** The made-up lists' fields, offered as variables (names people gave them, so not translated). */
const SAMPLE_FIELDS = [
  { key: "company", label: "Company" },
  { key: "favourite_piece", label: "Favourite piece" },
];

let counter = 0;
// Random, so a block added after a reload never takes the id of one saved before it.
const newId = () => crypto.randomUUID();

/** A new block of a kind, with its settings' defaults. */
function newItem(kind: BlockKind): Item {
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
  }[kind];
  return makeItem(raw);
}

/** A design and each other language's words: what's saved, and what undo goes back through. */
export type DesignState = { doc: EmailDocument; words: Record<string, Words> };
export type Saver = (state: DesignState) => Promise<{ ok: true } | { ok: false; error: string }>;
export type Uploader = (file: File) => Promise<{ ok: true; image: string } | { ok: false; error: string }>;

/** What a language changes of a block: its words. Everything else is the layout, shared. */
const WORD_KEYS: Record<string, readonly string[]> = {
  Text: ["text"],
  Button: ["label", "href"],
  Image: ["alt"],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How long after the last change it's saved, and how long before a save that failed is tried again. */
const SAVE_AFTER = 800;
const RETRY_AFTER = 4000;

export type BuilderProps = {
  name: string;
  back: string;
  document: EmailDocument;
  words?: Record<string, Words>;
  /** The campaign's languages (codes), the default first or not; one or none hides the switch. */
  languages?: string[];
  defaultLanguage?: string;
  /** Whose details fill the variables in the canvas. */
  person: Person;
  footer?: Footer;
  subject?: string;
  preview?: string;
  /** Where an uploaded image loads from. */
  imageUrl: (id: string) => string;
  /** The canvas's HTML before it's shown (stories swap the image addresses for drawings). */
  draw?: (html: string) => string;
  fields: EditorVariable[];
  save: Saver;
  upload: Uploader;
  /** Each language's footer, as its readers get it (else `footer`). */
  footers?: Record<string, Footer>;
  /** Send a test: `saveNow` saves what's on screen first and says whether it worked. Hidden without it. */
  onTestSend?: (saveNow: () => Promise<boolean>) => void;
  initialDevice?: Device;
  initialSelected?: string | null;
};

export function Builder(p: BuilderProps) {
  const defaultLanguage = p.defaultLanguage ?? "en";
  const languages = p.languages?.length ? p.languages : [defaultLanguage];
  const draw = p.draw ?? ((h: string) => h);

  // The design and its history. A ref keeps the latest, so changes made one after the other build on each other.
  type History = { past: DesignState[]; now: DesignState; next: DesignState[] };
  const [history, setHistoryState] = useState<History>({
    past: [],
    now: { doc: p.document, words: p.words ?? {} },
    next: [],
  });
  const latest = useRef(history);
  const commit = (h: History) => {
    latest.current = h;
    setHistoryState(h);
  };
  const { doc, words } = history.now;

  // Saving: a moment after the last change. A late answer never marks a newer change saved; a failure tries again.
  const [saved, setSaved] = useState<SaveState>("saved");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const round = useRef(0);
  const saveRef = useRef(p.save);
  saveRef.current = p.save;
  const told = useRef("");
  const flush = useCallback(async (): Promise<boolean> => {
    const mine = ++round.current;
    const state = latest.current.now;
    setSaved("saving");
    let r: Awaited<ReturnType<Saver>>;
    try {
      r = await saveRef.current(state);
    } catch {
      r = {
        ok: false,
        error: t({
          id: "builder.save_offline",
          message: "The design couldn't be saved: check the connection.",
        }),
      };
    }
    if (mine !== round.current) return r.ok;
    if (r.ok) {
      told.current = "";
      setSaved(latest.current.now === state ? "saved" : "unsaved");
      return true;
    }
    setSaved("failed");
    // Said once, not at every try.
    if (told.current !== r.error) toast.error(r.error);
    told.current = r.error;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, RETRY_AFTER);
    return false;
  }, []);
  const saveNow = useCallback(() => {
    clearTimeout(timer.current);
    return flush();
  }, [flush]);
  const touch = () => {
    setSaved("unsaved");
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_AFTER);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  // Leaving with a change not saved yet: the browser asks first.
  useEffect(() => {
    if (saved === "saved") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saved]);

  // Typing in a text is one step per pause: changes to the same words less than 1.2 s apart join the last step.
  // `quiet`: not a step of its own (a cropped file replacing its original), so undo never stops on it.
  const lastMerge = useRef<{ key: string; at: number } | null>(null);
  const change = (next: DesignState, merge?: string, quiet = false) => {
    const h = latest.current;
    const now = Date.now();
    const join = quiet || (!!merge && lastMerge.current?.key === merge && now - lastMerge.current.at < 1200);
    if (!quiet) lastMerge.current = merge ? { key: merge, at: now } : null;
    commit(join ? { ...h, now: next, next: quiet ? h.next : [] } : { past: [...h.past, h.now].slice(-100), now: next, next: [] });
    touch();
  };
  const changeDoc = (d: EmailDocument, merge?: string, quiet = false) => change({ ...latest.current.now, doc: d }, merge, quiet);
  const undo = () => {
    lastMerge.current = null;
    const h = latest.current;
    if (!h.past.length) return;
    commit({
      past: h.past.slice(0, -1),
      now: h.past[h.past.length - 1],
      next: [h.now, ...h.next],
    });
    touch();
  };
  const redo = () => {
    lastMerge.current = null;
    const h = latest.current;
    if (!h.next.length) return;
    commit({ past: [...h.past, h.now], now: h.next[0], next: h.next.slice(1) });
    touch();
  };

  const [language, setLanguage] = useState(defaultLanguage);
  const local = language !== defaultLanguage;
  // What's on screen: the layout, in the words of the language being written.
  const view = useMemo(() => (local ? inLanguage(doc, words[language] ?? {}) : doc), [doc, words, language, local]);
  const setWord = (id: string, patch: Words[string], merge?: string) => {
    const cur = latest.current.now;
    const mine = cur.words[language] ?? {};
    change(
      {
        ...cur,
        words: {
          ...cur.words,
          [language]: { ...mine, [id]: { ...mine[id], ...patch } },
        },
      },
      merge,
    );
  };

  const [device, setDevice] = useState<Device>(p.initialDevice ?? "computer");
  const [left, setLeft] = useState<"blocks" | "layers">("blocks");
  const [selected, setSelected] = useState<string | null>(p.initialSelected ?? null);
  const [phonePanel, setPhonePanel] = useState<PhonePanel>(null);

  const footer = p.footers?.[language] ?? p.footer;
  const html = useMemo(() => {
    const marks = {
      placeholders: {
        Text: t({ id: "builder.empty_text", message: "Empty text" }),
        Image: t({ id: "builder.empty_image", message: "No image yet" }),
        Button: t({
          id: "builder.empty_button",
          message: "A button needs a label and a link",
        }),
        Divider: blockName("Divider"),
        Spacer: blockName("Spacer"),
        column: t({ id: "builder.empty_column", message: "Drop a block here" }),
        email: t({
          id: "builder.empty_email",
          message: "Your email is empty. Drag a block here, or pick one on the left.",
        }),
      },
    };
    return draw(
      renderDocumentEmail(
        {
          subject: p.subject ?? "",
          preview: p.preview ?? "",
          document: view,
          imageUrl: p.imageUrl,
          marks,
        },
        p.person,
        footer,
      ).html,
    );
  }, [view, p.imageUrl, p.person, footer, p.subject, p.preview, draw]);
  // The preview: drawn only while it's open, without the builder's marks.
  const [previewing, setPreviewing] = useState(false);
  const previewHtml = useMemo(
    () =>
      previewing
        ? draw(
            renderDocumentEmail(
              {
                subject: p.subject ?? "",
                preview: p.preview ?? "",
                document: view,
                imageUrl: p.imageUrl,
              },
              p.person,
              footer,
            ).html,
          )
        : "",
    [previewing, view, p.imageUrl, p.person, footer, p.subject, p.preview, draw],
  );
  const swatches = useMemo(() => coloursOf(doc), [doc]);

  const item = selected ? findItem(view.content, selected) : null;
  const what = item ? describeItem(item) : null;

  const setContent = (content: Item[], merge?: string) => changeDoc({ ...latest.current.now.doc, content }, merge);
  const add = (kind: BlockKind) => {
    const it = newItem(kind);
    setContent([...doc.content, it]);
    setSelected(it.props.id);
    setPhonePanel(null);
  };
  const setStyle = (style: DocumentStyle) => changeDoc({ ...doc, root: { props: style } });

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

  // Texts and headings are typed into on the canvas: their words as written in this language, variables unfilled.
  const editable = (id: string) => {
    const it = findItem(view.content, id);
    return it?.type === "Text" ? { html: it.props.text, heading: onlyHeading(it.props.text) } : null;
  };
  const onText = (id: string, html: string) =>
    local
      ? setWord(id, { text: html }, `text:${language}:${id}`)
      : changeDoc(
          {
            ...latest.current.now.doc,
            content: update(latest.current.now.doc.content, id, { text: html }),
          },
          `text:${id}`,
        );
  const textStyle = {
    color: doc.root.props.text,
    link: doc.root.props.link,
    font: "inherit",
  };

  const nameOf = (id: string) => {
    const it = findItem(view.content, id);
    return it ? blockName(describeItem(it).kind) : "";
  };

  // A block's settings changed: in another language, its words go to that language and the rest to the layout.
  const onSettings = (id: string, type: string, patch: Record<string, unknown>) => {
    const keys = local ? (WORD_KEYS[type] ?? []) : [];
    const mine = Object.fromEntries(Object.entries(patch).filter(([k]) => keys.includes(k)));
    const shared = Object.fromEntries(Object.entries(patch).filter(([k]) => !keys.includes(k)));
    // An image going back to whole shows its original, not the cropped file.
    if (type === "Image" && shared.fit === "contain") {
      const it = findItem(doc.content, id);
      if (it?.type === "Image") shared.src = it.props.original || it.props.src;
    }
    if (Object.keys(mine).length) setWord(id, mine as Words[string]);
    if (Object.keys(shared).length) setContent(update(latest.current.now.doc.content, id, shared));
  };

  // Images: uploaded as they're picked. A cropped one gets its file made here, from the original, a moment after its
  // shape or centre last changed, and replaces the shown file quietly (undo goes back to the shape, not the file).
  const [busy, setBusy] = useState<string | null>(null);
  const replaceImage = async (id: string, file: File) => {
    setBusy(id);
    const r = await p.upload(file);
    setBusy(null);
    if (!r.ok) return void toast.error(r.error);
    setContent(
      update(latest.current.now.doc.content, id, {
        src: r.image,
        original: r.image,
      }),
    );
  };
  const cropKey = (() => {
    const it = item?.type === "Image" ? findItem(doc.content, item.props.id) : null;
    if (it?.type !== "Image" || it.props.fit !== "cover" || !UUID.test(it.props.original)) return "";
    return JSON.stringify([it.props.id, it.props.original, it.props.shape, it.props.focus]);
  })();
  const cropped = useRef(new Map<string, string>());
  useEffect(() => {
    if (!cropKey) return;
    const [id, original, shape, focus] = JSON.parse(cropKey);
    const known = cropped.current.get(cropKey);
    if (known) {
      const it = findItem(latest.current.now.doc.content, id);
      if (it?.type === "Image" && it.props.src !== known)
        changeDoc(
          {
            ...latest.current.now.doc,
            content: update(latest.current.now.doc.content, id, { src: known }),
          },
          undefined,
          true,
        );
      return;
    }
    const wait = setTimeout(async () => {
      try {
        const file = await cropImage(p.imageUrl(original), shape, focus);
        const r = await p.upload(file);
        if (!r.ok) return void toast.error(r.error);
        cropped.current.set(cropKey, r.image);
        const it = findItem(latest.current.now.doc.content, id);
        // Still the same picture, shape and centre: the cropped file is the one shown and sent.
        if (
          it?.type === "Image" &&
          it.props.original === original &&
          it.props.fit === "cover" &&
          JSON.stringify([it.props.shape, it.props.focus]) === JSON.stringify([shape, focus])
        )
          changeDoc(
            {
              ...latest.current.now.doc,
              content: update(latest.current.now.doc.content, id, {
                src: r.image,
              }),
            },
            undefined,
            true,
          );
      } catch {
        toast.error(
          t({
            id: "builder.crop_failed",
            message: "This image couldn't be cropped. Try another one.",
          }),
        );
      }
    }, 600);
    return () => clearTimeout(wait);
  }, [cropKey]);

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
    const on = (patch: object) => onSettings(selected, item.type, patch as Record<string, unknown>);
    const s = settingsOf(item);
    const common = { swatches };
    const fields = {
      Heading: () => <HeadingFields s={s as unknown as HeadingSettings} on={on} {...common} />,
      Text: () => <TextFields s={s as unknown as TextSettings} on={on} {...common} />,
      Image: () => {
        const img = s as unknown as ImageSettings;
        // The crop frame is drawn over the original.
        const src = img.fit === "cover" ? img.original || img.src : img.src;
        return (
          <ImageFields
            s={img}
            on={on}
            {...common}
            preview={src ? draw(p.imageUrl(src)) : ""}
            busy={busy === selected}
            onReplace={(file) => replaceImage(selected, file)}
          />
        );
      },
      Button: () => <ButtonFields s={s as unknown as ButtonSettings} on={on} {...common} />,
      Divider: () => <DividerFields s={s as unknown as DividerSettings} on={on} {...common} />,
      Spacer: () => <SpacerFields s={s as unknown as SpacerSettings} on={on} />,
      Row: () => <RowFields s={s as unknown as RowSettings} on={on} {...common} />,
    }[what.kind];
    settings = (
      <>
        <BlockHeader kind={what.kind} onClose={() => setSelected(null)} actions={actions} />
        {fields()}
      </>
    );
  }

  const switcher =
    languages.length > 1 ? (
      <Segmented
        size="sm"
        label={t({ id: "builder.language", message: "Words in" })}
        value={language}
        onChange={setLanguage}
        options={languages.map((l) => ({ value: l, label: l.toUpperCase() }))}
      />
    ) : undefined;

  return (
    <>
      <BuilderShell
        name={p.name}
        back={p.back}
        saved={saved}
        device={device}
        onDevice={setDevice}
        canUndo={history.past.length > 0}
        canRedo={history.next.length > 0}
        onUndo={undo}
        onRedo={redo}
        onPreview={() => setPreviewing(true)}
        onTestSend={p.onTestSend ? () => p.onTestSend!(saveNow) : undefined}
        languages={switcher}
        blocks={<BlocksPanel onAdd={add} onDrag={setDragging} />}
        layers={
          <LayersPanel
            document={view}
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
            menu={
              actions && (
                <CanvasMenu>
                  <ActionButtons a={actions} compact />
                </CanvasMenu>
              )
            }
            dragging={dragging ? { intoColumns: dragging !== "Row" } : null}
            onDrop={drop}
            onMove={moveTo}
            canGoInColumn={canGoInColumn}
            editable={editable}
            onText={onText}
            textStyle={textStyle}
            fields={p.fields}
          />
        }
        phonePanel={phonePanel}
        onPhonePanel={setPhonePanel}
      />
      <EmailPreview open={previewing} onOpenChange={setPreviewing} html={previewHtml} subject={p.subject ?? ""} initialDevice={device} />
    </>
  );
}

/**
 * The builder on the made-up newsletter, for stories and `/campaigns/builder-preview`: saving is pretended, and an
 * image picked stays in this tab (read as a data: address, which the app's content policy shows).
 */
export function BuilderPreview({
  name,
  back,
  initialDevice,
  initialSelected,
  empty = false,
  languages,
}: {
  name: string;
  back: string;
  initialDevice?: Device;
  initialSelected?: string | null;
  /** Start from an empty email instead of the newsletter. */
  empty?: boolean;
  /** Languages to write it in (a French version's words start from the default's). */
  languages?: string[];
}) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const imageUrl = useCallback((id: string) => picked[id] ?? sampleImageUrl(id), [picked]);
  const upload: Uploader = (file) =>
    new Promise((resolve) => {
      const id = `f1000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
      const reader = new FileReader();
      reader.onload = () => {
        setPicked((p) => ({ ...p, [id]: String(reader.result) }));
        resolve({ ok: true, image: id });
      };
      reader.readAsDataURL(file);
    });
  const save: Saver = () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 400));
  return (
    <Builder
      name={name}
      back={back}
      document={empty ? { ...NEWSLETTER, content: [] } : NEWSLETTER}
      languages={languages}
      defaultLanguage={languages?.[0] ?? "en"}
      person={samplePerson}
      footer={sampleFooter}
      subject="December"
      preview="Three new pieces"
      imageUrl={imageUrl}
      draw={withDrawings}
      fields={SAMPLE_FIELDS}
      save={save}
      upload={upload}
      initialDevice={initialDevice}
      initialSelected={initialSelected}
    />
  );
}
