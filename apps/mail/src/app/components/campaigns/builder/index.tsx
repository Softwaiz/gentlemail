"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { t } from "@lingui/core/macro";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import type { EditorVariable } from "@/app/components/campaigns/variable-picker";
import { Segmented } from "@/app/components/ui/segmented";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger } from "@/app/components/ui/select";
import { FlaskConical, UserRound } from "lucide-react";
import { type Condition, type DocumentStyle, type EmailDocument, type Item, type Logic, type Words, everyItem, inLanguage, isLogic, newItem as makeItem } from "@/lib/campaigns/document";
import { openFor } from "@/lib/campaigns/document/logic";
import { renderDocumentEmail } from "@/lib/campaigns/document/render";
import { onlyHeading } from "@/lib/campaigns/document/text";
import { LOGIC_FIELDS, NEWSLETTER, PEOPLE, PIECES, SAVED_BLOCKS, TEST_SETS, WITH_LOGIC, WITH_MISTAKES, footer as sampleFooter, imageUrl as sampleImageUrl, person as samplePerson, withDrawings } from "@/lib/campaigns/document/sample";
import { type Footer, type Person, escapeHtml } from "@/lib/campaigns/render";
import { cropImage, withPlayMark } from "./crop";
import { EmailPreview } from "./preview";
import { Canvas, CanvasMenu } from "./canvas";
import { type Drop, addBranch, addElse, coloursOf, duplicate, emptyCondition, findItem, insert, move, moveBranch, position, relocate, remove, removeBranch, settingsOf, update, updateBranch } from "./model";
import { type FieldChoice, LogicFields, ShowIfGroup, branchLabel, conditionText } from "./logic";
import type { ButtonSettings, CardSettings, CodeSettings, EventSettings, DividerSettings, HeadingSettings, ImageSettings, MenuSettings, QuoteSettings, RowSettings, SocialSettings, SpacerSettings, TableSettings, TextSettings, VideoSettings } from "./model";
import { applyTheme, currentTheme, themeById } from "@/lib/campaigns/document/themes";
import { type TemplateProblem, templateProblems } from "@/lib/campaigns/problems";
import { MistakesButton, MistakesNote } from "./mistakes";
import { TestValuesButton } from "./test-values";
import { type TestSet, type TestValues, personOf, shapeOf, valuesOf } from "@/lib/campaigns/test-values";
import type { TestSetSaved } from "@/app/actions/campaign-test-sets";
import { emailChecks } from "@/lib/campaigns/document/checks";
import { type BlockKind, BlocksPanel, EmailChecksNote, EmailSettings, LayersPanel, blockName, describeItem } from "./panels";
import {
  ActionButtons,
  type BlockActions,
  BlockHeader,
  ButtonFields,
  CardFields,
  CodeFields,
  EventFields,
  DividerFields,
  HeadingFields,
  ImageFields,
  MenuFields,
  type Picture,
  QuoteFields,
  RowFields,
  SocialFields,
  SpacerFields,
  TableFields,
  TextFields,
  VideoFields,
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

/** A new block of a kind, with its settings' defaults. A Switch starts on the lists' first field. */
function newItem(kind: BlockKind, firstField = ""): Item {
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
    Logo: { type: "Image", props: { id, src: "", width: 30, align: "center" } },
    Video: { type: "Video", props: { id, url: "" } },
    Card: {
      type: "Card",
      props: {
        id,
        heading: t({ id: "builder.new_card_heading", message: "A product" }),
        text: t({ id: "builder.new_card_text", message: "A few words about it." }),
        label: t({ id: "builder.new_card_button", message: "Shop now" }),
        href: "https://example.com",
        background: "#f6f6f4",
        padding: 16,
        radius: 8,
      },
    },
    Quote: {
      type: "Quote",
      props: { id, text: t({ id: "builder.new_quote", message: "It changed how we work." }), name: t({ id: "builder.new_quote_name", message: "Alex Martin" }), role: t({ id: "builder.new_quote_role", message: "Customer" }) },
    },
    Table: {
      type: "Table",
      props: {
        id,
        cells: [
          [t({ id: "builder.new_table_item", message: "Item" }), t({ id: "builder.new_table_price", message: "Price" })],
          ["", ""],
        ],
      },
    },
    Code: { type: "Code", props: { id, code: "WELCOME10", caption: t({ id: "builder.new_code_caption", message: "Your code" }) } },
    Event: {
      type: "Event",
      props: {
        id,
        heading: t({ id: "builder.new_event_title", message: "Our event" }),
        start: nextEvening(),
        end: "",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        label: t({ id: "builder.new_event_button", message: "Add to calendar" }),
      },
    },
    Menu: {
      type: "Menu",
      props: {
        id,
        items: [
          { label: t({ id: "builder.new_menu_shop", message: "Shop" }), href: "https://example.com" },
          { label: t({ id: "builder.new_menu_blog", message: "Blog" }), href: "https://example.com/blog" },
          { label: t({ id: "builder.new_menu_contact", message: "Contact" }), href: "https://example.com/contact" },
        ],
      },
    },
    Social: {
      type: "Social",
      props: {
        id,
        links: [
          { network: "instagram", href: "https://instagram.com/" },
          { network: "facebook", href: "https://facebook.com/" },
          { network: "linkedin", href: "https://linkedin.com/" },
        ],
      },
    },
    If: { type: "If", props: { id, branches: [{ id: newId(), when: emptyCondition(), content: [] }] } },
    Switch: { type: "Switch", props: { id, field: firstField, branches: [{ id: newId(), values: [], content: [] }, { id: newId(), else: true, content: [] }] } },
    Repeat: { type: "Repeat", props: { id, list: "", as: "item", branches: [{ id: newId(), content: [] }, { id: newId(), else: true, content: [] }] } },
  }[kind];
  return makeItem(raw);
}

/** A design and each other language's words: what's saved, and what undo goes back through. */
export type DesignState = { doc: EmailDocument; words: Record<string, Words> };
export type Saver = (state: DesignState) => Promise<{ ok: true } | { ok: false; error: string }>;
export type Uploader = (file: File) => Promise<{ ok: true; image: string } | { ok: false; error: string }>;
export type SavedBlock = { id: string; name: string; item: Item };

/** A week from now at 18:00, as a wall time: where a new event starts until it's given its own. */
function nextEvening(): string {
  const d = new Date(Date.now() + 7 * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T18:00`;
}

/** What a language changes of a block: its words. Everything else is the layout, shared. */
const WORD_KEYS: Record<string, readonly string[]> = {
  Text: ["text"],
  Button: ["label", "href"],
  Image: ["alt"],
  Video: ["alt"],
  Card: ["alt", "heading", "text", "label", "href"],
  Quote: ["text", "name", "role"],
  Code: ["code", "caption"],
  Event: ["heading", "location", "details", "label"],
  Menu: ["items"],
  Table: ["cells"],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Links the app can bring a picture for. */
const VIDEO_LINK = /^https:\/\/(www\.|m\.)?(youtube\.com\/(watch|shorts\/|live\/)|youtu\.be\/|vimeo\.com\/\d)/i;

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
  /** People it goes to, to see it as each of them gets it ("Preview as"); the first is shown first. */
  people?: Person[];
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
  /** Rows and blocks people saved, to drop in; with the three below, Saved shows in the Blocks panel and blocks can be saved. */
  savedBlocks?: SavedBlock[];
  saveBlock?: (item: Item, name: string) => Promise<{ ok: true; block: SavedBlock } | { ok: false; error: string }>;
  /** A saved block for this email: its images copied, new ids. */
  placeBlock?: (id: string) => Promise<{ ok: true; item: Item } | { ok: false; error: string }>;
  deleteBlock?: (id: string) => Promise<{ ok: boolean }>;
  /** A video link's picture (YouTube, Vimeo), kept by the app: an uploaded image's id. Without it, pictures are uploaded by hand. */
  thumbnail?: (url: string) => Promise<{ ok: true; image: string } | { ok: false; error: string }>;
  /** Each language's footer, as its readers get it (else `footer`). */
  footers?: Record<string, Footer>;
  /**
   * Send a test: `saveNow` saves what's on screen first and says whether it worked; `test`, the test values in use (a
   * kept set by id when unchanged, else the values) and the name to show. Hidden without it.
   */
  onTestSend?: (saveNow: () => Promise<boolean>, test?: TestChoice) => void;
  /** The campaign's kept test value sets (PRD 37); with the two below, sets can be kept, changed and deleted. */
  testSets?: TestSet[];
  saveTestSet?: (input: { id?: string; name: string; values: TestValues }) => Promise<TestSetSaved>;
  deleteTestSet?: (id: string) => Promise<{ ok: boolean }>;
  initialDevice?: Device;
  initialSelected?: string | null;
};

/** What Send a test uses when test values are on. */
export type TestChoice = { set?: string; values?: TestValues; name: string };

export function Builder(p: BuilderProps) {
  const defaultLanguage = p.defaultLanguage ?? "en";
  const languages = p.languages?.length ? p.languages : [defaultLanguage];
  const draw = p.draw ?? ((h: string) => h);
  // Who the canvas shows it as: one of the people it goes to, picked in the top bar.
  const [who, setWho] = useState(0);
  const picked = p.people?.[who] ?? p.person;
  // Or test values (PRD 37, amendment 2): typed by hand, or a kept set, perhaps changed since.
  const [sets, setSets] = useState<TestSet[]>(p.testSets ?? []);
  const [test, setTest] = useState<{ set: string | null; values: TestValues } | null>(null);
  const live = useMemo(() => (test ? personOf(test.values, picked.email) : picked), [test, picked]);
  // The email is drawn for this one a moment later: typing a value never waits for the redraw.
  const person = useDeferredValue(live);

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

  // Mistakes in the Liquid of what was last saved (PRD 37): every language, against the lists' fields.
  const findProblems = (state: DesignState): TemplateProblem[] =>
    templateProblems({
      document: state.doc,
      versions: languages.map((l) => ({ language: l, subject: "", preview: "", words: l === defaultLanguage || !state.words[l] ? null : JSON.stringify(state.words[l]) })),
      defaultLanguage,
      fields: p.fields.map((f) => f.key),
    });
  const [problems, setProblems] = useState<TemplateProblem[]>(() => findProblems({ doc: p.document, words: p.words ?? {} }));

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
      setProblems(findProblems(state));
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
  const errors = useMemo(() => [...new Set(problems.flatMap((x) => (x.block ? [x.block] : [])))], [problems]);
  // The count's click: the first block with a mistake, selected and brought into view, in the language it's in.
  const goToMistake = () => {
    const first = problems.find((x) => x.block);
    if (!first?.block) return;
    if (languages.length > 1 && first.language !== language) setLanguage(first.language);
    setSelected(first.block);
    // On a phone, the settings open in their sheet to say what's wrong.
    if (window.matchMedia("(max-width: 767px)").matches) setPhonePanel("settings");
  };
  // Which branch each logic block shows on the canvas: the one picked (a tab, a card, Layers), else the one the person
  // gets. Picking another person goes back to theirs.
  const [opened, setOpened] = useState<Record<string, string>>({});
  useEffect(() => setOpened({}), [who, test]);
  const logicBlocks = useMemo(() => everyItem(view.content).filter(isLogic), [view]);
  const openOf = (l: Logic) => (l.props.branches.some((b) => b.id === opened[l.props.id]) ? opened[l.props.id] : openFor(l, person).id);
  const logicMarks = useMemo(() => {
    const tabs: Record<string, string> = {};
    const open: Record<string, string> = {};
    for (const l of logicBlocks) {
      l.props.branches.forEach((b, i) => (tabs[b.id] = branchLabel(l, b, i)));
      open[l.props.id] = openOf(l);
    }
    return {
      tabs,
      open,
      add: { If: t({ id: "builder.logic.add_else_if", message: "Else if" }), Switch: t({ id: "builder.logic.add_case", message: "Case" }) },
      addElse: { If: t({ id: "builder.logic.add_else", message: "Else" }), Switch: t({ id: "builder.logic.add_default", message: "Default" }) },
      gets: t({ id: "builder.logic.gets", message: `What ${person.first_name || person.email} gets` }),
    };
  }, [logicBlocks, opened, person]);
  const openBranch = (logic: string, branch: string) => setOpened((o) => ({ ...o, [logic]: branch }));
  // A block selected inside a branch (from Layers, a mistake): the branches around it open, so it's on the canvas.
  useEffect(() => {
    if (!selected) return;
    const around: Record<string, string> = {};
    const visit = (list: Item[]): boolean =>
      list.some((it) => {
        if (it.props.id === selected) return true;
        if (it.type === "Row") return [it.props.one, it.props.two, it.props.three, it.props.four].some(visit);
        if (isLogic(it))
          for (const b of it.props.branches)
            if (visit(b.content)) {
              around[it.props.id] = b.id;
              return true;
            }
        return false;
      });
    visit(latest.current.now.doc.content);
    if (Object.keys(around).length) setOpened((o) => (Object.entries(around).every(([k, v]) => o[k] === v) ? o : { ...o, ...around }));
  }, [selected]);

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
        Video: t({ id: "builder.empty_video", message: "Paste a link to the video" }),
        Social: t({ id: "builder.empty_social", message: "Add icons and their links" }),
        Menu: t({ id: "builder.empty_menu", message: "Add links" }),
        Card: t({ id: "builder.empty_card", message: "Add an image, a heading or a text" }),
        Quote: t({ id: "builder.empty_quote", message: "Write what they said" }),
        Table: t({ id: "builder.empty_table", message: "Type in the cells" }),
        Code: t({ id: "builder.empty_code", message: "Type the code" }),
        Event: t({ id: "builder.empty_event", message: "Give the event a title and a start" }),
        column: t({ id: "builder.empty_column", message: "Drop a block here" }),
        branch: t({ id: "builder.empty_branch", message: "Drop blocks here: they're shown only in this branch" }),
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
          language,
          eventUrl: () => "#",
          marks: { ...marks, errors, logic: logicMarks },
        },
        person,
        footer,
      ).html,
    );
  }, [view, p.imageUrl, person, footer, p.subject, p.preview, draw, language, errors, logicMarks]);
  // Before sending (phase 6): the email as it goes out, measured for Gmail's cut and its pictures' descriptions.
  // Deferred, so typing never waits for it.
  const later = useDeferredValue(view);
  const checks = useMemo(
    () =>
      emailChecks(
        later,
        renderDocumentEmail({ subject: p.subject ?? "", preview: p.preview ?? "", document: later, imageUrl: p.imageUrl, language, eventUrl: () => "#", viewUrl: "#" }, person, footer).html,
      ),
    [later, p.subject, p.preview, p.imageUrl, language, person, footer],
  );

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
                language,
                eventUrl: () => "#",
                viewUrl: "#",
              },
              person,
              footer,
            ).html,
          )
        : "",
    [previewing, view, p.imageUrl, person, footer, p.subject, p.preview, draw, language],
  );
  const swatches = useMemo(() => coloursOf(doc), [doc]);

  const item = selected ? findItem(view.content, selected) : null;
  const what = item ? describeItem(item) : null;

  const setContent = (content: Item[], merge?: string) => changeDoc({ ...latest.current.now.doc, content }, merge);
  const firstField = p.fields[0]?.key ?? "";
  const add = (kind: BlockKind) => {
    const it = newItem(kind, firstField);
    setContent([...doc.content, it]);
    setSelected(it.props.id);
    setPhonePanel(null);
  };
  const setStyle = (style: DocumentStyle) => changeDoc({ ...doc, root: { props: style } });
  const setTheme = (id: string) => {
    const theme = themeById(id);
    if (theme) changeDoc(applyTheme(doc, theme));
  };

  // Saved blocks: dropped in at the end (the server copies their images into this email), saved, deleted.
  const [kept, setKept] = useState<SavedBlock[]>(p.savedBlocks ?? []);
  const [placing, setPlacing] = useState<string | null>(null);
  const place = async (id: string) => {
    if (!p.placeBlock || placing) return;
    setPlacing(id);
    try {
      const r = await p.placeBlock(id);
      if (!r.ok) return void toast.error(r.error);
      setContent([...latest.current.now.doc.content, r.item]);
      setSelected(r.item.props.id);
      setPhonePanel(null);
    } catch {
      toast.error(t({ id: "builder.save_offline", message: "The design couldn't be saved: check the connection." }));
    } finally {
      setPlacing(null);
    }
  };
  const forget = async (id: string) => {
    const before = kept;
    setKept((all) => all.filter((b) => b.id !== id));
    const r = await p.deleteBlock?.(id).catch(() => ({ ok: false }));
    if (!r?.ok) setKept(before);
  };
  const keep = async (id: string, name: string): Promise<boolean> => {
    // In the default language's words: the layout and words every campaign starts from.
    const it = findItem(latest.current.now.doc.content, id);
    if (!it || !p.saveBlock) return false;
    const r = await p.saveBlock(it, name).catch(() => ({ ok: false as const, error: t({ id: "builder.save_offline", message: "The design couldn't be saved: check the connection." }) }));
    if (!r.ok) return void toast.error(r.error), false;
    setKept((all) => [r.block, ...all]);
    toast.success(t({ id: "builder.block_saved", message: `${name} is in Saved, in the blocks.` }));
    return true;
  };

  // A block dragged from the Blocks panel, dropped into the email or a column.
  const [dragging, setDragging] = useState<BlockKind | null>(null);
  const drop = (d: Drop) => {
    if (!dragging) return;
    const it = newItem(dragging, firstField);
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
  const isRow = (id: string) => findItem(doc.content, id)?.type === "Row";

  // Branches of logic blocks, changed from the canvas or the panel: a new one opens, and the block stays selected.
  const branchActions = (id: string) => ({
    onBranch: (branch: string, patch: { when?: Condition; values?: string[] }) => setContent(updateBranch(latest.current.now.doc.content, id, branch, patch), `branch:${branch}`),
    onAdd: () => {
      const r = addBranch(latest.current.now.doc.content, id, newId);
      setContent(r.content);
      openBranch(id, r.branch);
      setSelected(id);
    },
    onAddElse: () => {
      const r = addElse(latest.current.now.doc.content, id, newId);
      setContent(r.content);
      openBranch(id, r.branch);
      setSelected(id);
    },
    onRemove: (branch: string) => setContent(removeBranch(latest.current.now.doc.content, id, branch)),
    onMove: (branch: string, by: -1 | 1) => setContent(moveBranch(latest.current.now.doc.content, id, branch, by)),
  });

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

  // Other pictures (a card's, a quote's photo, a row's background): uploaded into their property as they're picked.
  const uploadInto = async (id: string, key: string, file: File) => {
    setBusy(`${id}:${key}`);
    const r = await p.upload(file);
    setBusy(null);
    if (!r.ok) return void toast.error(r.error);
    setContent(update(latest.current.now.doc.content, id, { [key]: r.image }));
  };
  const pictureOf = (id: string, key: string, src: string): Picture => ({
    preview: src ? draw(p.imageUrl(src)) : "",
    busy: busy === `${id}:${key}`,
    onReplace: (f) => uploadInto(id, key, f),
    onRemove: () => setContent(update(latest.current.now.doc.content, id, { [key]: "" })),
  });

  // A video's picture: its thumbnail (fetched by the app from YouTube or Vimeo, or uploaded) with a play mark drawn in.
  const videoPicture = async (id: string, original: string) => {
    const file = await withPlayMark(p.imageUrl(original));
    const r = await p.upload(file);
    if (!r.ok) return void toast.error(r.error);
    setContent(update(latest.current.now.doc.content, id, { original, src: r.image }));
  };
  const uploadVideoPicture = async (id: string, file: File) => {
    setBusy(`${id}:src`);
    try {
      const r = await p.upload(file);
      if (!r.ok) return void toast.error(r.error);
      await videoPicture(id, r.image);
    } catch {
      toast.error(t({ id: "builder.video_picture_failed", message: "This picture couldn't be used. Try another one." }));
    } finally {
      setBusy(null);
    }
  };
  const [fetching, setFetching] = useState<string | null>(null);
  const fetchedFor = useRef(new Map<string, string>());
  const videoKey = (() => {
    const it = item?.type === "Video" ? findItem(doc.content, item.props.id) : null;
    return it?.type === "Video" ? JSON.stringify([it.props.id, it.props.url.trim(), it.props.original]) : "";
  })();
  useEffect(() => {
    if (!videoKey || !p.thumbnail) return;
    const [id, url, original] = JSON.parse(videoKey) as [string, string, string];
    // A video opened with its picture already keeps it; a link that changes brings its own.
    if (!fetchedFor.current.has(id)) fetchedFor.current.set(id, original ? url : "");
    if (fetchedFor.current.get(id) === url || !VIDEO_LINK.test(url)) return;
    const wait = setTimeout(async () => {
      fetchedFor.current.set(id, url);
      setFetching(id);
      try {
        const r = await p.thumbnail!(url);
        if (!r.ok) return void toast.error(r.error);
        const it = findItem(latest.current.now.doc.content, id);
        if (it?.type === "Video" && it.props.url.trim() === url) await videoPicture(id, r.image);
      } catch {
        toast.error(t({ id: "builder.video_picture_failed", message: "This picture couldn't be used. Try another one." }));
      } finally {
        setFetching(null);
      }
    }, 700);
    return () => clearTimeout(wait);
  }, [videoKey]);

  const whole = t({ id: "builder.whole_email", message: "The whole email" });

  // What a condition can be about: each person's own details, the lists' fields, and inside a Repeat, its item.
  const conditionFields = (id: string): FieldChoice[] => {
    const own: FieldChoice[] = [
      { key: "first_name", label: t({ id: "builder.field.first_name", message: "First name" }) },
      { key: "last_name", label: t({ id: "builder.field.last_name", message: "Last name" }) },
      { key: "email", label: t({ id: "builder.field.email", message: "Email address" }) },
      { key: "language", label: t({ id: "builder.field.language", message: "Language" }) },
    ];
    const items: FieldChoice[] = [];
    const visit = (list: Item[]): boolean =>
      list.some((it) => {
        if (it.props.id === id) return true;
        if (it.type === "Row") return [it.props.one, it.props.two, it.props.three, it.props.four].some(visit);
        if (isLogic(it))
          return it.props.branches.some((b, i) => {
            const inside = visit(b.content);
            if (inside && it.type === "Repeat" && i === 0) items.push({ key: it.props.as, label: it.props.as }, { key: "forloop.index", label: "forloop.index" });
            return inside;
          });
        return false;
      });
    visit(doc.content);
    return [...items, ...p.fields.map((f) => ({ key: f.key, label: f.label })), ...own];
  };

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
      ...(p.saveBlock && { onSave: (name: string) => keep(selected, name) }),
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

  let settings: React.ReactNode = (
    <EmailSettings
      style={doc.root.props}
      onChange={setStyle}
      swatches={swatches}
      theme={currentTheme(doc)}
      onTheme={setTheme}
      checks={<EmailChecksNote checks={checks} onAlt={() => checks.missingAlt[0] && setSelected(checks.missingAlt[0])} />}
    />
  );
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
      Row: () => <RowFields s={s as unknown as RowSettings} on={on} {...common} image={pictureOf(selected, "image", (s as unknown as RowSettings).image)} />,
      Logo: () => null,
      Video: () => {
        const v = s as unknown as VideoSettings;
        return (
          <VideoFields
            s={v}
            on={on}
            fetching={fetching === selected}
            thumbnail={{ ...pictureOf(selected, "src", v.src), onReplace: (f) => uploadVideoPicture(selected, f), onRemove: () => on({ src: "", original: "" }) }}
          />
        );
      },
      Social: () => <SocialFields s={s as unknown as SocialSettings} on={on} />,
      Menu: () => <MenuFields s={s as unknown as MenuSettings} on={on} {...common} local={local} />,
      Card: () => <CardFields s={s as unknown as CardSettings} on={on} {...common} image={pictureOf(selected, "src", (s as unknown as CardSettings).src)} />,
      Quote: () => <QuoteFields s={s as unknown as QuoteSettings} on={on} {...common} photo={pictureOf(selected, "src", (s as unknown as QuoteSettings).src)} />,
      Table: () => <TableFields s={s as unknown as TableSettings} on={on} {...common} local={local} />,
      Code: () => <CodeFields s={s as unknown as CodeSettings} on={on} {...common} />,
      Event: () => <EventFields s={s as unknown as EventSettings} on={on} {...common} local={local} />,
      If: () => null,
      Switch: () => null,
      Repeat: () => null,
    }[what.kind];
    const logicBlock = isLogic(item) ? item : null;
    settings = (
      <>
        <BlockHeader kind={what.kind} onClose={() => setSelected(null)} actions={actions} />
        <MistakesNote problems={problems.filter((x) => x.block === selected)} languages={languages.length} />
        {logicBlock ? (
          local ? (
            <p className="px-4 py-4 text-xs text-muted-foreground">{t({ id: "builder.logic.same_everywhere", message: "Conditions are the same in every language: change them in the default one." })}</p>
          ) : (
            <LogicFields block={logicBlock} fields={conditionFields(selected)} a={{ ...branchActions(selected), open: openOf(logicBlock), onOpen: (b) => openBranch(selected, b), onProps: (patch) => setContent(update(latest.current.now.doc.content, selected, patch), `logic:${selected}`) }} />
          )
        ) : (
          <>
            {fields()}
            {!local && (
              <ShowIfGroup
                when={(item.props as { when?: Condition }).when}
                onChange={(when) => setContent(update(latest.current.now.doc.content, selected, { when }), `when:${selected}`)}
                fields={conditionFields(selected)}
              />
            )}
          </>
        )}
      </>
    );
  }

  // What the email reads from a person, for the test values' form: from the design a moment after it changes.
  const shape = useMemo(() => shapeOf(later, [{ language, subject: p.subject ?? "", preview: p.preview ?? "", words: null }], language), [later, language, p.subject, p.preview]);
  const chosenSet = test?.set ? (sets.find((x) => x.id === test.set) ?? null) : null;
  const dirty = !!test && (!chosenSet || JSON.stringify(chosenSet.values) !== JSON.stringify(test.values));
  // Values in a language the campaign is written in show its words, as a person's would.
  const applyValues = (values: TestValues, set: string | null) => {
    setTest({ set, values });
    if (typeof values.language === "string" && languages.includes(values.language) && values.language !== language) setLanguage(values.language);
  };
  const testValues = (
    <TestValuesButton
      shape={shape}
      values={test?.values ?? valuesOf(picked)}
      labels={Object.fromEntries(p.fields.map((f) => [f.key, f.label]))}
      languages={languages}
      active={!!test}
      set={chosenSet}
      dirty={dirty}
      onChange={(values) => applyValues(values, test?.set ?? null)}
      onReset={() => (chosenSet ? applyValues(chosenSet.values, chosenSet.id) : setTest(null))}
      onStop={() => setTest(null)}
      onSave={
        p.saveTestSet && chosenSet && test
          ? async () => {
              const r = await p.saveTestSet!({ id: chosenSet.id, name: chosenSet.name, values: test.values });
              if (!r.ok) return r.error;
              setSets((all) => all.map((x) => (x.id === r.set.id ? r.set : x)));
              return null;
            }
          : undefined
      }
      onSaveAs={
        p.saveTestSet && test
          ? async (name) => {
              const r = await p.saveTestSet!({ name, values: test.values });
              if (!r.ok) return r.error;
              setSets((all) => [...all, r.set]);
              setTest({ set: r.set.id, values: r.set.values });
              return null;
            }
          : undefined
      }
      onDelete={
        p.deleteTestSet && chosenSet
          ? async () => {
              const r = await p.deleteTestSet!(chosenSet.id);
              if (!r.ok) return t({ id: "builder.test_values.set_gone", message: "This set no longer exists." });
              setSets((all) => all.filter((x) => x.id !== chosenSet.id));
              setTest(null);
              return null;
            }
          : undefined
      }
    />
  );
  const people = p.people ?? [];
  const peoplePicker =
    people.length > 1 || sets.length || test ? (
      <Select
        value={test ? (test.set ? `s:${test.set}` : "typed") : `p:${who}`}
        onValueChange={(v) => {
          if (v.startsWith("s:")) {
            const set = sets.find((x) => x.id === v.slice(2));
            if (set) applyValues(set.values, set.id);
            return;
          }
          if (!v.startsWith("p:")) return;
          const i = Number(v.slice(2));
          setTest(null);
          setWho(i);
          // As they get it: in their language, when the campaign is written in it.
          const theirs = people[i]?.language;
          if (theirs && languages.includes(theirs)) setLanguage(theirs);
        }}
      >
        <SelectTrigger size="sm" className={cn("h-7 max-w-44 gap-1 text-xs", test && "text-violet")} aria-label={t({ id: "builder.preview_as", message: "See it as" })}>
          {test ? <FlaskConical className="size-3.5 shrink-0" /> : <UserRound className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className="truncate">
            {test ? (chosenSet?.name ?? t({ id: "builder.test_values", message: "Test values" })) : picked.first_name || picked.email}
          </span>
        </SelectTrigger>
        <SelectContent position="popper" align="start">
          {people.length > 0 && (
            <SelectGroup>
              <SelectLabel>{t({ id: "builder.preview_people", message: "People it goes to" })}</SelectLabel>
              {people.map((x, i) => (
                <SelectItem key={i} value={`p:${i}`}>
                  <span className="truncate">{[x.first_name, x.last_name].filter(Boolean).join(" ") || x.email}</span>
                  {(x.first_name || x.last_name) && <span className="ml-1.5 text-xs text-muted-foreground">{x.email}</span>}
                </SelectItem>
              ))}
            </SelectGroup>
          )}
          {(sets.length > 0 || (test && !test.set)) && (
            <>
              {people.length > 0 && <SelectSeparator />}
              <SelectGroup>
                <SelectLabel>{t({ id: "builder.test_values", message: "Test values" })}</SelectLabel>
                {test && !test.set && <SelectItem value="typed">{t({ id: "builder.test_values.typed_short", message: "Typed by hand" })}</SelectItem>}
                {sets.map((x) => (
                  <SelectItem key={x.id} value={`s:${x.id}`}>
                    {x.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </>
          )}
        </SelectContent>
      </Select>
    ) : null;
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
        mistakes={<MistakesButton count={problems.length} onGo={goToMistake} />}
        device={device}
        onDevice={setDevice}
        canUndo={history.past.length > 0}
        canRedo={history.next.length > 0}
        onUndo={undo}
        onRedo={redo}
        onPreview={() => setPreviewing(true)}
        onTestSend={
          p.onTestSend
            ? () =>
                p.onTestSend!(
                  saveNow,
                  test
                    ? {
                        ...(chosenSet && !dirty ? { set: chosenSet.id } : { values: test.values }),
                        name: chosenSet && !dirty ? chosenSet.name : t({ id: "builder.test_values", message: "Test values" }),
                      }
                    : undefined,
                )
            : undefined
        }
        languages={
          <span className="flex items-center gap-2">
            {peoplePicker}
            {testValues}
            {switcher}
          </span>
        }
        blocks={
          <BlocksPanel
            onAdd={add}
            onDrag={setDragging}
            saved={kept.map((b) => ({ id: b.id, name: b.name, kind: describeItem(b.item).kind }))}
            placing={placing}
            onPlace={p.placeBlock ? place : undefined}
            onForget={p.deleteBlock ? forget : undefined}
          />
        }
        layers={
          <LayersPanel
            document={view}
            branchName={(l, b) => branchLabel(l, l.props.branches.find((x) => x.id === b)!, l.props.branches.findIndex((x) => x.id === b))}
            onBranch={(l, b) => {
              openBranch(l.props.id, b);
              setSelected(l.props.id);
            }}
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
            dragging={dragging ? { row: dragging === "Row" } : null}
            onDrop={drop}
            onMove={moveTo}
            isRow={isRow}
            onTab={(l, b) => {
              openBranch(l, b);
              setSelected(l);
            }}
            onAddBranch={(l) => branchActions(l).onAdd()}
            onAddElse={(l) => branchActions(l).onAddElse()}
            conditional={everyItem(view.content).flatMap((it) => {
              const when = (it.props as { when?: Condition }).when;
              return when ? [{ id: it.props.id, label: conditionText(when) }] : [];
            })}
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
  pieces = false,
  mistakes = false,
  logic = false,
  languages,
}: {
  name: string;
  back: string;
  initialDevice?: Device;
  initialSelected?: string | null;
  /** Start from an empty email instead of the newsletter. */
  empty?: boolean;
  /** Start from the newsletter with every other kind of block in it. */
  pieces?: boolean;
  /** Start from the newsletter with Liquid mistakes in it. */
  mistakes?: boolean;
  /** Start from the newsletter with logic blocks in it, seen as made-up people with a plan, a city and favourites. */
  logic?: boolean;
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
      document={empty ? { ...NEWSLETTER, content: [] } : pieces ? PIECES : mistakes ? WITH_MISTAKES : logic ? WITH_LOGIC : NEWSLETTER}
      languages={languages}
      defaultLanguage={languages?.[0] ?? "en"}
      person={samplePerson}
      people={logic ? PEOPLE : undefined}
      footer={sampleFooter}
      subject="December"
      preview="Three new pieces"
      imageUrl={imageUrl}
      draw={withDrawings}
      fields={logic ? LOGIC_FIELDS : SAMPLE_FIELDS}
      save={save}
      upload={upload}
      initialDevice={initialDevice}
      initialSelected={initialSelected}
      savedBlocks={SAVED_BLOCKS}
      saveBlock={(item, name) => new Promise((resolve) => setTimeout(() => resolve({ ok: true, block: { id: `saved-${++counter}`, name, item } }), 300))}
      placeBlock={(id) => {
        const found = SAVED_BLOCKS.find((b) => b.id === id);
        return Promise.resolve(found ? { ok: true as const, item: found.item } : { ok: false as const, error: "Gone" });
      }}
      deleteBlock={() => Promise.resolve({ ok: true })}
      testSets={logic ? TEST_SETS : undefined}
      saveTestSet={({ id, name, values }) => new Promise((resolve) => setTimeout(() => resolve({ ok: true, set: { id: id ?? `set-${++counter}`, name, values } }), 300))}
      deleteTestSet={() => Promise.resolve({ ok: true })}
    />
  );
}
