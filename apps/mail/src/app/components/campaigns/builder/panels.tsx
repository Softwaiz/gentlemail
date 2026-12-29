"use client";

import { BadgePercent, CalendarPlus, Columns3, LoaderCircle, Heading1, Image as ImageIcon, LayoutPanelTop, Mail, Menu, Minus, MousePointerClick, MoveVertical, Quote, Repeat, Search, Share2, Signpost, Sparkle, Split, Table2, Type, Video, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useState } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/app/components/ui/alert-dialog";
import { IconButton } from "@/app/components/ui/icon-button";
import { Input } from "@/app/components/ui/input";
import { type Item, type Layout, isLogic } from "@/lib/campaigns/document";
import { plural, t } from "@lingui/core/macro";
import { useBuilder, useBuilderActions, useBuilderProps } from "./context";
import { useSavedBlocks } from "./hooks/saved-blocks";
import { branchLabel } from "./logic";
import { type BlockKind, newItem } from "./new-block";
import { selectedItem } from "./store";

/*
 * The builder's left column (PRD 36, phase 2a): the blocks that can be added, and the layers of the email. Our own
 * components throughout (answer 20). What a block is called and its icon are here too.
 */

const ICONS: Record<BlockKind, ReactNode> = {
  Row: <Columns3 />,
  Heading: <Heading1 />,
  Text: <Type />,
  Image: <ImageIcon />,
  Logo: <Sparkle />,
  Button: <MousePointerClick />,
  Card: <LayoutPanelTop />,
  Video: <Video />,
  Quote: <Quote />,
  Table: <Table2 />,
  Code: <BadgePercent />,
  Event: <CalendarPlus />,
  Menu: <Menu />,
  Social: <Share2 />,
  Divider: <Minus />,
  Spacer: <MoveVertical />,
  If: <Split />,
  Switch: <Signpost />,
  Repeat: <Repeat />,
};

export const blockName = (kind: BlockKind) =>
  ({
    Row: t({ id: "builder.block.row", message: "Columns" }),
    Heading: t({ id: "builder.block.heading", message: "Heading" }),
    Text: t({ id: "builder.block.text", message: "Text" }),
    Image: t({ id: "builder.block.image", message: "Image" }),
    Logo: t({ id: "builder.block.logo", message: "Logo" }),
    Button: t({ id: "builder.block.button", message: "Button" }),
    Card: t({ id: "builder.block.card", message: "Card" }),
    Video: t({ id: "builder.block.video", message: "Video" }),
    Quote: t({ id: "builder.block.quote", message: "Quote" }),
    Table: t({ id: "builder.block.table", message: "Table" }),
    Code: t({ id: "builder.block.code", message: "Code" }),
    Event: t({ id: "builder.block.event", message: "Event" }),
    Menu: t({ id: "builder.block.menu", message: "Menu" }),
    Social: t({ id: "builder.block.social", message: "Social links" }),
    Divider: t({ id: "builder.block.divider", message: "Divider" }),
    Spacer: t({ id: "builder.block.spacer", message: "Space" }),
    If: t({ id: "builder.block.if", message: "If" }),
    Switch: t({ id: "builder.block.switch", message: "Switch" }),
    Repeat: t({ id: "builder.block.repeat", message: "Repeat" }),
  })[kind];

/* ---------- Blocks ---------- */

/**
 * What can be added, by group, with a search. A card is dragged into the email, or added at the end with a click. Blocks
 * people saved come first.
 */
export function BlocksPanel() {
  const { fields, placeBlock, deleteBlock } = useBuilderProps();
  const { add, setDragging } = useBuilderActions();
  const { place, forget } = useSavedBlocks();
  const saved = useBuilder((s) => s.kept);
  // The saved block being fetched for this email: a spinner on its card.
  const placing = useBuilder((s) => s.placing);
  const [q, setQ] = useState("");
  const [dragged, setDragged] = useState<BlockKind | null>(null);
  const groups: { title: string; kinds: BlockKind[] }[] = [
    { title: t({ id: "builder.group.layout", message: "Layout" }), kinds: ["Row"] },
    { title: t({ id: "builder.group.content", message: "Content" }), kinds: ["Heading", "Text", "Image", "Button"] },
    { title: t({ id: "builder.group.media", message: "Pieces" }), kinds: ["Card", "Video", "Quote", "Table", "Code", "Event"] },
    { title: t({ id: "builder.group.brand", message: "Header and footer" }), kinds: ["Logo", "Menu", "Social"] },
    { title: t({ id: "builder.group.spacing", message: "Spacing" }), kinds: ["Divider", "Spacer"] },
    { title: t({ id: "builder.group.logic", message: "Logic" }), kinds: ["If", "Switch", "Repeat"] },
  ];
  const match = (k: BlockKind) => blockName(k).toLowerCase().includes(q.trim().toLowerCase());
  const shown = groups.map((g) => ({ ...g, kinds: g.kinds.filter(match) })).filter((g) => g.kinds.length);
  const savedShown = saved.filter((b) => b.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="grid gap-4">
      <label className="relative block">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t({ id: "builder.search", message: "Find a block" })} aria-label={t({ id: "builder.search", message: "Find a block" })} className="h-9 pl-8" />
      </label>
      {placeBlock && savedShown.length > 0 && (
        <section className="grid gap-2">
          <h3 className="px-1 text-xs font-medium text-muted-foreground">{t({ id: "builder.group.saved", message: "Saved" })}</h3>
          <ul className="grid gap-1.5">
            <AnimatePresence initial={false}>
              {savedShown.map((b) => (
                <motion.li
                  key={b.id}
                  layout
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0, transition: { duration: 0.15 } }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="flex items-center gap-1 overflow-hidden"
                >
                  <motion.button
                    type="button"
                    onClick={() => place(b.id)}
                    disabled={placing === b.id}
                    whileTap={{ scale: 0.98 }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-foreground/[0.045] p-2 text-left text-sm font-medium transition-colors hover:bg-foreground/[0.08] focus-visible:outline-2 focus-visible:outline-violet disabled:opacity-60 [&_svg]:size-4"
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-card shadow-[0_1px_2px_light-dark(#080b101f,#00000066)]">{placing === b.id ? <LoaderCircle className="animate-spin" /> : ICONS[describe(b.item).kind]}</span>
                    <span className="truncate">{b.name}</span>
                  </motion.button>
                  {deleteBlock && <ForgetBlock name={b.name} onForget={() => forget(b.id)} />}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </section>
      )}
      {shown.length === 0 && savedShown.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t({ id: "builder.search_none", message: "No block by that name." })}</p>}
      {shown.map((g) => (
        <section key={g.title} className="grid gap-2">
          <h3 className="px-1 text-xs font-medium text-muted-foreground">{g.title}</h3>
          <div className="grid grid-cols-2 gap-2">
            {g.kinds.map((k) => (
              // The browser's drag is on this wrapper: motion's own onDragStart is a different gesture.
              <div
                key={k}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", k);
                  e.dataTransfer.effectAllowed = "copy";
                  setDragged(k);
                  setDragging(k);
                }}
                onDragEnd={() => {
                  setDragged(null);
                  setDragging(null);
                }}
                className="grid"
              >
              <motion.button
                type="button"
                onClick={() => add(newItem(k, fields[0]?.key))}
                animate={{ opacity: dragged === k ? 0.45 : 1 }}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.96 }}
                transition={{ type: "spring", duration: 0.28, bounce: 0.1 }}
                className="flex cursor-grab flex-col items-start gap-2 rounded-xl bg-foreground/[0.045] p-3 text-left text-sm font-medium transition-colors hover:bg-foreground/[0.08] focus-visible:outline-2 focus-visible:outline-violet active:cursor-grabbing [&_svg]:size-4"
              >
                <span className="grid size-8 place-items-center rounded-lg bg-card text-foreground shadow-[0_1px_2px_light-dark(#080b101f,#00000066)]">{ICONS[k]}</span>
                {blockName(k)}
              </motion.button>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Deleting a saved block, asked first: campaigns it went into keep their copy. */
function ForgetBlock({ name, onForget }: { name: string; onForget: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <IconButton size="sm" danger label={t({ id: "builder.forget_block", message: "Delete this saved block" })}>
          <X />
        </IconButton>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t({ id: "builder.forget_title", message: `Delete ${name}?` })}</AlertDialogTitle>
          <AlertDialogDescription>{t({ id: "builder.forget_hint", message: "It goes from Saved for everyone. Campaigns it was dropped into keep their copy." })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t({ id: "common.cancel", message: "Cancel" })}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onForget}>
            {t({ id: "builder.forget", message: "Delete" })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ---------- Layers ---------- */

const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const COLUMNS: Record<Layout, number> = { "1": 1, "1-1": 2, "1-2": 2, "2-1": 2, "1-1-1": 3, "1-1-1-1": 4 };
const SLOT_KEYS = ["one", "two", "three", "four"] as const;

/** How the layers name an item: its kind, and a few words of what's in it. */
function describe(item: Item): { kind: BlockKind; detail: string } {
  switch (item.type) {
    case "Row":
      return { kind: "Row", detail: item.props.layout.split("-").join(" · ") };
    case "Text": {
      // A text that starts with a heading is named by that heading alone.
      const heading = item.props.text.match(/^\s*<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/);
      return heading ? { kind: "Heading", detail: plain(heading[1]) } : { kind: "Text", detail: plain(item.props.text) };
    }
    case "Image":
      return { kind: "Image", detail: item.props.alt };
    case "Button":
      return { kind: "Button", detail: item.props.label };
    case "Divider":
      return { kind: "Divider", detail: "" };
    case "Spacer":
      return { kind: "Spacer", detail: `${item.props.height} px` };
    case "Video":
      return { kind: "Video", detail: item.props.alt || item.props.url };
    case "Social":
      return { kind: "Social", detail: item.props.links.map((l) => l.network).join(" · ") };
    case "Menu":
      return { kind: "Menu", detail: item.props.items.map((l) => l.label).join(" · ") };
    case "Card":
      return { kind: "Card", detail: item.props.heading };
    case "Quote":
      return { kind: "Quote", detail: item.props.name || item.props.text };
    case "Table":
      return { kind: "Table", detail: (item.props.cells[0] ?? []).join(" · ") };
    case "Code":
      return { kind: "Code", detail: item.props.code };
    case "Event":
      return { kind: "Event", detail: item.props.heading };
    case "If":
      return { kind: "If", detail: t({ id: "builder.layer_branches", message: plural(item.props.branches.length, { one: "# branch", other: "# branches" }) }) };
    case "Switch":
      return { kind: "Switch", detail: item.props.field };
    case "Repeat":
      return { kind: "Repeat", detail: item.props.list };
  }
}

/**
 * The email as a tree: rows, their columns, logic blocks and their branches, and the blocks in them. Picking one selects
 * it; picking a branch opens it on the canvas, named as its tab is.
 */
export function LayersPanel() {
  const document = useBuilder((s) => s.view);
  const selected = useBuilder((s) => selectedItem(s)?.props.id ?? null);
  const { selectLayer, selectBranch } = useBuilderActions();
  const row = (item: Item, depth: number) => {
    const { kind, detail } = describe(item);
    const on = selected === item.props.id;
    return (
      <li key={item.props.id}>
        <button
          type="button"
          onClick={() => selectLayer(on ? null : item.props.id)}
          aria-pressed={on}
          style={{ paddingLeft: 8 + depth * 16 }}
          className="relative flex h-9 w-full items-center gap-2 rounded-lg pr-2 text-left text-sm transition-colors hover:bg-foreground/[0.06] focus-visible:outline-2 focus-visible:outline-violet [&_svg]:size-4 [&_svg]:shrink-0"
        >
          {on && <motion.span layoutId="layer-row" className="absolute inset-0 rounded-lg bg-foreground/[0.09]" transition={{ type: "spring", duration: 0.28, bounce: 0.12 }} />}
          <span className="relative text-muted-foreground">{ICONS[kind]}</span>
          <span className="relative shrink-0 font-medium">{blockName(kind)}</span>
          {detail && <span className="relative min-w-0 truncate text-muted-foreground">{detail}</span>}
        </button>
        {item.type === "Row" && (
          <ul>
            {SLOT_KEYS.slice(0, COLUMNS[item.props.layout]).map((slot, i) => (
              <li key={slot}>
                <p style={{ paddingLeft: 8 + (depth + 1) * 16 }} className="flex h-7 items-center text-xs text-muted-foreground">
                  {t({ id: "builder.column", message: `Column ${i + 1}` })}
                </p>
                <ul>{item.props[slot].map((child) => row(child, depth + 2))}</ul>
              </li>
            ))}
          </ul>
        )}
        {isLogic(item) && (
          <ul>
            {item.props.branches.map((b, i) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => selectBranch(item.props.id, b.id)}
                  style={{ paddingLeft: 8 + (depth + 1) * 16 }}
                  className="flex h-7 w-full items-center truncate rounded-md pr-2 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-violet active:bg-foreground/[0.08]"
                >
                  <span className="truncate">{branchLabel(item, b, i)}</span>
                </button>
                <ul>{b.content.map((child) => row(child, depth + 2))}</ul>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
      <button
        type="button"
        onClick={() => selectLayer(null)}
        aria-pressed={selected === null}
        className="relative flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-medium transition-colors hover:bg-foreground/[0.06] focus-visible:outline-2 focus-visible:outline-violet [&_svg]:size-4"
      >
        {selected === null && <motion.span layoutId="layer-row" className="absolute inset-0 rounded-lg bg-foreground/[0.09]" transition={{ type: "spring", duration: 0.28, bounce: 0.12 }} />}
        <Mail className="relative text-muted-foreground" />
        <span className="relative">{t({ id: "builder.whole_email", message: "The whole email" })}</span>
      </button>
      <ul>{document.content.map((item) => row(item, 0))}</ul>
    </div>
  );
}

export { describe as describeItem, ICONS as BLOCK_ICONS };
