"use client";

import { ArrowLeft } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/app/components/ui/command";
import { Input } from "@/app/components/ui/input";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/*
 * Picking a variable for a campaign: first which one (typing filters), then what people without it get. It ends as
 * {{first_name}} or {{first_name | "there"}}, which `onInsert` puts where the cursor was. Opened by typing {{ in the
 * subject, the message or the button, or by the Variable button.
 */

export type EditorVariable = { key: string; label: string };

export const builtInVariables = (): EditorVariable[] => [
  { key: "first_name", label: t({ id: "campaigns.var_first_name", message: "First name" }) },
  { key: "last_name", label: t({ id: "campaigns.var_last_name", message: "Last name" }) },
  { key: "email", label: t({ id: "campaigns.var_email", message: "Email" }) },
];

/** How a variable is written, with its default if there's one. Braces and the quote used around it can't be in a default. */
export function variableToken(key: string, fallback = ""): string {
  const d = fallback.replace(/[{}]/g, "").trim();
  if (!d) return `{{${key}}}`;
  if (!d.includes('"')) return `{{${key} | "${d}"}}`;
  if (!d.includes("'")) return `{{${key} | '${d}'}}`;
  return `{{${key} | "${d.replace(/"/g, "")}"}}`;
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fields: EditorVariable[];
  onInsert: (token: string) => void;
  /** The button that opens it. */
  trigger?: ReactNode;
  /** Where it opens (the cursor, or the field); without it, at the button. */
  anchor?: () => DOMRect;
};

export function VariablePicker({ open, onOpenChange, fields, onInsert, trigger, anchor }: Props) {
  const [chosen, setChosen] = useState<EditorVariable | null>(null);
  const [fallback, setFallback] = useState("");
  const defaultInput = useRef<HTMLInputElement>(null);
  const virtual = useRef({ getBoundingClientRect: () => anchor?.() ?? new DOMRect() });
  virtual.current.getBoundingClientRect = () => anchor?.() ?? new DOMRect();

  useEffect(() => {
    if (!open) {
      setChosen(null);
      setFallback("");
    }
  }, [open]);
  useEffect(() => {
    if (chosen) defaultInput.current?.focus();
  }, [chosen]);

  const builtIn = builtInVariables();
  const item = (v: EditorVariable) => (
    <CommandItem key={v.key} value={`${v.label} ${v.key}`} onSelect={() => setChosen(v)}>
      <span className="flex-1">{v.label}</span>
      <code className="font-mono text-xs text-muted-foreground">{`{{${v.key}}}`}</code>
    </CommandItem>
  );
  const insert = () => {
    if (!chosen) return;
    onInsert(variableToken(chosen.key, fallback));
    onOpenChange(false);
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>}
      {/* With an anchor, it opens there (under the text) even from the button. */}
      {anchor && <PopoverPrimitive.Anchor virtualRef={virtual} />}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          data-testid="variable-picker"
          // The caret stays where it was; the picker takes the keyboard.
          onCloseAutoFocus={(e) => e.preventDefault()}
          className={cn(
            "z-50 w-72 origin-(--radix-popover-content-transform-origin) overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md outline-hidden",
            "duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 motion-reduce:animate-none",
          )}
        >
          {chosen ? (
            <form
              className="grid gap-3 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                e.stopPropagation();
                insert();
              }}
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setChosen(null)}
                  aria-label={t({ id: "campaigns.var_back", message: "Choose another variable" })}
                  className="grid size-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <ArrowLeft className="size-3.5" />
                </button>
                <span className="text-sm font-medium">{chosen.label}</span>
                <code className="ml-auto font-mono text-xs text-muted-foreground">{variableToken(chosen.key, fallback)}</code>
              </div>
              <label className="grid gap-1.5 text-sm">
                <span>{t({ id: "campaigns.var_default", message: "For people without it" })}</span>
                <Input
                  ref={defaultInput}
                  value={fallback}
                  onChange={(e) => setFallback(e.target.value)}
                  maxLength={60}
                  placeholder={t({ id: "campaigns.var_default_placeholder", message: "Optional, such as “there”" })}
                />
                <span className="text-xs text-muted-foreground">{t({ id: "campaigns.var_default_hint", message: "Left empty, nothing is written for them." })}</span>
              </label>
              <Button type="submit" size="sm" className="justify-self-end">
                {t({ id: "campaigns.var_insert", message: "Insert" })}
              </Button>
            </form>
          ) : (
            <Command loop>
              <CommandInput autoFocus placeholder={t({ id: "campaigns.var_find", message: "Find a variable" })} />
              <CommandList>
                <CommandEmpty>{t({ id: "campaigns.var_none", message: "No variable by that name." })}</CommandEmpty>
                <CommandGroup heading={t({ id: "campaigns.variables", message: "Variables" })}>{builtIn.map(item)}</CommandGroup>
                {fields.length > 0 && (
                  <>
                    <CommandSeparator />
                    <CommandGroup heading={t({ id: "campaigns.var_fields", message: "The lists' fields" })}>{fields.map(item)}</CommandGroup>
                  </>
                )}
              </CommandList>
            </Command>
          )}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/** Whether the two characters just before the caret are {{, which opens the picker. */
export const endsWithBraces = (before: string) => before.endsWith("{{") && !before.endsWith("{{{");
