"use client";

import type { Editor } from "@tiptap/core";
import { Bold, Braces, Italic, Link2, List, ListOrdered, Underline } from "lucide-react";
import { type ReactNode, useEffect, useReducer, useState } from "react";
import { t } from "@lingui/core/macro";
import { type EditorVariable, VariablePicker } from "@/app/components/campaigns/variable-picker";
import { Button } from "@/app/components/ui/button";
import { IconButton } from "@/app/components/ui/icon-button";
import { PopoverSheet } from "@/app/components/ui/popover-sheet";
import { cn } from "@/lib/utils";
import { LinkField, linkOk } from "./fields";
import { insertVariable } from "./inline-text";

/*
 * The menu over a text while it's typed into (PRD 36): bold, italic, underline, a link, lists, and a variable. It
 * replaces the block's own menu (move, duplicate, delete) until the typing ends. Pressing a button never takes the caret
 * out of the text; what's on under the caret shows pressed. The link opens next to its button (a sheet on a phone),
 * the variable picker is the campaigns' own, and typing {{ opens it at the caret.
 */

/** A mark's button: pressed while the caret is in it. */
function MarkButton({ label, on, onPress, children }: { label: string; on: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <IconButton
      size="sm"
      label={label}
      aria-pressed={on}
      // The caret stays in the text.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
      className={cn(on && "bg-violet/15 text-violet hover:bg-violet/20 hover:text-violet")}
    >
      {children}
    </IconButton>
  );
}

const Bar = () => <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />;

export function TextMenu({
  editor,
  heading,
  fields,
  braces,
  onBracesClose,
}: {
  editor: Editor;
  /** A heading has no lists. */
  heading: boolean;
  fields: EditorVariable[];
  /** Where {{ was typed, and the caret's place on screen: the picker opens there. */
  braces: { at: number; rect: DOMRect } | null;
  onBracesClose: () => void;
}) {
  // Drawn again on each change of the text or the caret, so the pressed buttons follow it.
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    editor.on("transaction", redraw);
    return () => void editor.off("transaction", redraw);
  }, [editor]);

  const run = (fn: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => fn(editor.chain().focus()).run();
  const [variable, setVariable] = useState(false);

  return (
    <div className="flex items-center gap-0.5">
      <MarkButton label={t({ id: "builder.bold", message: "Bold" })} on={editor.isActive("bold")} onPress={() => run((c) => c.toggleBold())}>
        <Bold />
      </MarkButton>
      <MarkButton label={t({ id: "builder.italic", message: "Italic" })} on={editor.isActive("italic")} onPress={() => run((c) => c.toggleItalic())}>
        <Italic />
      </MarkButton>
      <MarkButton label={t({ id: "builder.underline", message: "Underline" })} on={editor.isActive("underline")} onPress={() => run((c) => c.toggleUnderline())}>
        <Underline />
      </MarkButton>
      <Bar />
      <LinkButton editor={editor} />
      {!heading && (
        <>
          <Bar />
          <MarkButton label={t({ id: "builder.bullets", message: "Bulleted list" })} on={editor.isActive("bulletList")} onPress={() => run((c) => c.toggleBulletList())}>
            <List />
          </MarkButton>
          <MarkButton label={t({ id: "builder.numbers", message: "Numbered list" })} on={editor.isActive("orderedList")} onPress={() => run((c) => c.toggleOrderedList())}>
            <ListOrdered />
          </MarkButton>
        </>
      )}
      <Bar />
      <VariablePicker
        open={variable}
        onOpenChange={setVariable}
        fields={fields}
        onInsert={(token) => insertVariable(editor, token)}
        trigger={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onMouseDown={(e) => e.preventDefault()}
            aria-label={t({ id: "campaigns.insert_variable", message: "Insert a variable" })}
            className="h-8 gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <Braces className="size-3.5" /> {t({ id: "campaigns.variable", message: "Variable" })}
          </Button>
        }
      />
      {/* Typed {{: the same picker, at the caret, replacing the braces. */}
      <VariablePicker
        open={!!braces}
        onOpenChange={(o) => {
          if (!o) {
            onBracesClose();
            editor.commands.focus();
          }
        }}
        anchor={() => braces?.rect ?? new DOMRect()}
        fields={fields}
        onInsert={(token) => braces && insertVariable(editor, token, braces.at)}
      />
    </div>
  );
}

/** The link under the caret, or a new one on the words selected (or written as the address when none are). */
function LinkButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [href, setHref] = useState("");
  const [range, setRange] = useState<{ from: number; to: number }>({ from: 0, to: 0 });
  const on = editor.isActive("link");
  const ok = !!href.trim() && linkOk(href);

  const openIt = () => {
    const { from, to } = editor.state.selection;
    setRange({ from, to });
    setHref(on ? String(editor.getAttributes("link").href ?? "") : "");
    setOpen(true);
  };
  const apply = () => {
    if (!ok) return;
    const url = href.trim();
    const chain = editor.chain().focus().setTextSelection(range);
    if (range.from === range.to && !on) chain.insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
    else chain.extendMarkRange("link").setLink({ href: url }).run();
    setOpen(false);
  };
  const unlink = () => {
    editor.chain().focus().setTextSelection(range).extendMarkRange("link").unsetLink().run();
    setOpen(false);
  };

  return (
    <PopoverSheet
      open={open}
      onOpenChange={setOpen}
      label={t({ id: "builder.link", message: "Link" })}
      align="start"
      className="w-80"
      anchor={
        <span>
          <MarkButton label={t({ id: "builder.link", message: "Link" })} on={on || open} onPress={() => (open ? setOpen(false) : openIt())}>
            <Link2 />
          </MarkButton>
        </span>
      }
    >
      <form
        className="grid gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <LinkField label={t({ id: "builder.link_address", message: "Address" })} value={href} onChange={setHref} />
        <div className="flex items-center gap-2">
          {on && (
            <Button type="button" variant="ghost-destructive" size="sm" onClick={unlink}>
              {t({ id: "builder.link_remove", message: "Remove the link" })}
            </Button>
          )}
          <Button type="submit" variant="raised" size="sm" disabled={!ok} className="ml-auto">
            {on ? t({ id: "builder.link_update", message: "Update" }) : t({ id: "builder.link_add", message: "Add the link" })}
          </Button>
        </div>
      </form>
    </PopoverSheet>
  );
}
