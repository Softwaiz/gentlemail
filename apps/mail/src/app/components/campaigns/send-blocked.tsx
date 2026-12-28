"use client";

import { ArrowRight, CircleAlert, Send } from "lucide-react";
import { useRef, useState } from "react";
import { EDITOR_FORM } from "@/app/components/campaigns/editor";
import { Button } from "@/app/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/app/components/ui/popover";
import type { SendProblem } from "@/lib/campaigns";
import { t } from "@lingui/core/macro";

/*
 * Send… while the campaign can't go yet. It looks disabled, but a click (or tap, or Enter) opens what's missing,
 * each linked to its field in the editor, instead of a button that does nothing.
 */

export type BlockedReason = { problem: SendProblem; text: string };

/** The editor field each problem points at (by its form name). Settings problems have none: an admin fixes them elsewhere. */
const FIELD: Partial<Record<SendProblem, string>> = {
  no_lists: "list_ids",
  no_recipients: "list_ids",
  no_match: "conditions",
  condition_incomplete: "conditions",
  condition_field_gone: "conditions",
  no_sender: "sender_id",
  no_reply: "reply_mailbox_id",
  no_subject: "subject_",
  no_content: "html_",
  template_error: "html_",
  words_invalid: "html_",
};

/** Scrolls to a field of the editor and puts the focus on what can be typed in or clicked there. */
function goTo(name: string) {
  const form = document.getElementById(EDITOR_FORM);
  // The field, or its section when it has nothing to focus yet (no lists to tick).
  const el =
    form?.querySelector<HTMLElement>(name.endsWith("_") ? `[name^="${name}"]` : `[name="${name}"]`) ??
    form?.querySelector<HTMLElement>(`[data-goto="${name}"]`);
  if (!el) return;
  const box = el.closest<HTMLElement>("[data-slot=field], label, fieldset") ?? el.parentElement ?? el;
  const target =
    (el.matches("input:not([type=hidden]), textarea") ? el : null) ??
    box.querySelector<HTMLElement>('[contenteditable="true"], button, input:not([type=hidden]), textarea') ??
    el;
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  box.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" });
  target.focus({ preventScroll: true });
}

export function SendBlocked({ reasons }: { reasons: BlockedReason[] }) {
  const [open, setOpen] = useState(false);
  const going = useRef<string | null>(null);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {/* Not `disabled`: a disabled button gets no click, so it couldn't say why. */}
        <Button aria-disabled="true" aria-haspopup="dialog" className="opacity-50 max-md:w-full" data-testid="send-blocked">
          <Send /> {t({ id: "campaigns.send_button", message: "Send…" })}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 p-0"
        // Going to a field: the focus goes there, not back to Send….
        onCloseAutoFocus={(e) => {
          const field = going.current;
          going.current = null;
          if (!field) return;
          e.preventDefault();
          goTo(field);
        }}
      >
        <p className="flex items-center gap-2 px-4 pt-3 text-sm font-medium">
          <CircleAlert className="size-4 text-violet" aria-hidden="true" />
          {t({ id: "campaigns.blocked_title", message: "Not ready to send yet" })}
        </p>
        <ul className="grid gap-0.5 p-2 text-sm">
          {reasons.map(({ problem, text }) => {
            const field = FIELD[problem];
            return (
              <li key={problem}>
                {field ? (
                  <button
                    type="button"
                    className="group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    onClick={() => {
                      going.current = field;
                      setOpen(false);
                    }}
                  >
                    <span className="flex-1">{text}</span>
                    <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0" aria-hidden="true" />
                  </button>
                ) : (
                  <p className="px-2 py-1.5 text-muted-foreground">{text}</p>
                )}
              </li>
            );
          })}
        </ul>
        <p className="border-t px-4 py-2.5 text-xs text-muted-foreground">
          {t({ id: "campaigns.blocked_save", message: "This follows what's saved: after a change, Save, then Send." })}
        </p>
      </PopoverContent>
    </Popover>
  );
}
