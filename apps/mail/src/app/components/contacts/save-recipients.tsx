"use client";

import { UserPlus } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { AddContactPanel } from "@/app/components/contacts/add";
import { PopoverSheet } from "@/app/components/ui/popover-sheet";
import type { Addr } from "@/lib/util";
import { plural, t } from "@lingui/core/macro";

/*
 * Once a message is sent, saving who it went to: a line in "Message sent.", which opens the same panel as Add contact.
 * Nobody is saved without it.
 */

type Offer = { mailboxId: string; people: Addr[] };

let opened: { offer: Offer; seq: number } | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const set = (next: typeof opened) => {
  opened = next;
  for (const l of listeners) l();
};

/** What a "Message sent." toast gets besides: the line, and time to read it. Nothing when everyone is saved already. */
export function offerToSave(offer: Offer | undefined) {
  if (!offer?.people.length) return {};
  const [first] = offer.people;
  const name = first.name || first.address;
  const one = offer.people.length === 1;
  const description = (
    <button
      type="button"
      onClick={(e) => {
        // Sonner puts the focus back where it was as soon as it leaves the toast. Done now, or it would take it from the
        // panel, which would close.
        e.currentTarget.blur();
        toast.dismiss();
        set({ offer, seq: ++seq });
      }}
      title={one ? first.address : undefined}
      aria-label={one ? t({ id: "contacts.save_one", message: `Add ${name} to contacts` }) : undefined}
      className="-ml-2 inline-flex min-h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-violet active:bg-foreground/12"
    >
      <UserPlus className="size-4 shrink-0" aria-hidden="true" />
      {one ? (
        // Who, under what it does: a long name or address is shortened on its line, never cut across lines.
        <span className="flex min-w-0 flex-col leading-tight">
          <span>{t({ id: "contacts.save_to", message: "Add to contacts" })}</span>
          <span className="truncate text-xs font-normal">{name}</span>
        </span>
      ) : (
        <span className="min-w-0">
          {t({ id: "contacts.save_some", message: plural(offer.people.length, { one: "Add # person to contacts", other: "Add # people to contacts" }) })}
        </span>
      )}
    </button>
  );
  return { description, duration: 8000 };
}

/** The panel that line opens. In the shell, so it's there whatever page follows the sending. */
export function SaveRecipients() {
  const now = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => opened,
    () => null,
  );
  // Still drawn while it closes.
  const [last, setLast] = useState(now);
  if (now && now !== last) setLast(now);
  return (
    <PopoverSheet
      open={!!now}
      onOpenChange={(o) => !o && set(null)}
      label={t({ id: "contacts.add", message: "Add contact" })}
      align="center"
      anchor={<span aria-hidden="true" className="pointer-events-none fixed top-4 left-1/2 size-0" />}
    >
      {last && <AddContactPanel key={last.seq} mailboxId={last.offer.mailboxId} people={last.offer.people.map((p) => ({ ...p, contact: null }))} all onDone={() => set(null)} />}
    </PopoverSheet>
  );
}
