"use client";

import { ArrowLeft, Loader2, Mail, Merge } from "lucide-react";
import { useId, useState } from "react";
import { mergeContacts } from "@/app/actions/contacts";
import { FormError, useServerAction } from "@/app/components/action-form";
import { ContactSearch, type Match } from "@/app/components/contacts/search";
import { Button } from "@/app/components/ui/button";
import { Choice } from "@/app/components/ui/choice";
import { IconButton } from "@/app/components/ui/icon-button";
import { Initials } from "@/app/components/ui/initials";
import { PopoverSheet } from "@/app/components/ui/popover-sheet";
import { Steps } from "@/app/components/ui/steps";
import { foldName } from "@/lib/contacts";
import { initials } from "@/lib/util";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

type Kept = { id: string; name: string; emails: string[] };

/** The same person saved twice: finds the other contact, shows what they become together, and merges them into this one. */
export function MergeContact({ mailboxId, contact }: { mailboxId: string; contact: Kept }) {
  const [open, setOpen] = useState(false);
  const label = t({ id: "contacts.merge", message: "Merge with another contact" });
  return (
    <PopoverSheet
      open={open}
      onOpenChange={setOpen}
      label={label}
      anchor={
        <IconButton label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(open && "bg-foreground/10 text-foreground")}>
          <Merge />
        </IconButton>
      }
    >
      <MergePanel mailboxId={mailboxId} contact={contact} onDone={() => setOpen(false)} />
    </PopoverSheet>
  );
}

export function MergePanel({ mailboxId, contact, onDone }: { mailboxId: string; contact: Kept; onDone: () => void }) {
  const [other, setOther] = useState<Match | null>(null);
  return (
    <Steps step={other ? "together" : "find"} forward={!!other}>
      {other ? (
        <Together contact={contact} other={other} onBack={() => setOther(null)} onDone={onDone} />
      ) : (
        <ContactSearch
          mailboxId={mailboxId}
          first={contact.name}
          without={contact.id}
          title={t({ id: "contacts.merge", message: "Merge with another contact" })}
          hint={t({ id: "contacts.merge_hint", message: "The same person, saved twice." })}
          empty={t({ id: "contacts.merge_nobody", message: "This mailbox has no other contact." })}
          onPick={setOther}
        />
      )}
    </Steps>
  );
}

function Together({ contact, other, onBack, onDone }: { contact: Kept; other: Match; onBack: () => void; onDone: () => void }) {
  const group = useId();
  const [name, setName] = useState(contact.name);
  const { run, pending, error } = useServerAction(mergeContacts, { onSuccess: onDone });
  // Once merged, the first has the others' already, while this closes.
  const emails = [...new Set([...contact.emails, ...(other.emails ?? "").split(", ").filter(Boolean)])];
  const choose = foldName(contact.name) !== foldName(other.name);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending) run({ keep: contact.id, other: other.id, name });
      }}
    >
      <div className="flex items-center gap-1 px-2 pt-1 pb-2 md:pt-2.5">
        <IconButton label={t({ id: "contacts.back", message: "Back" })} hint={false} onClick={onBack}>
          <ArrowLeft />
        </IconButton>
        <h2 className="font-semibold">{t({ id: "contacts.merge_title", message: "One contact for both" })}</h2>
      </div>
      <div className="grid gap-3 px-4 pb-4">
        {choose ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{t({ id: "contacts.merge_name", message: "Keep the name" })}</legend>
            {[contact.name, other.name].map((n, i) => (
              <Choice key={i} group={group} value={n} picked={name === n} onPick={setName} name={n} />
            ))}
          </fieldset>
        ) : (
          <p className="flex items-center gap-3 px-2 text-sm font-medium">
            <Initials letters={initials(name)} tone="me" /> <span className="min-w-0 truncate">{name}</span>
          </p>
        )}
        {emails.length > 0 && (
          <ul className="grid gap-1.5 rounded-xl bg-foreground/4 px-3 py-2.5 text-[13px]">
            {emails.map((e) => (
              <li key={e} className="flex items-center gap-2">
                <Mail className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> <span className="min-w-0 [overflow-wrap:anywhere]">{e}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t({ id: "contacts.merge_kept", message: "Their phones, companies and notes are kept too. This can't be undone." })}
        </p>
        <FormError error={error} />
        <Button type="submit" variant="raised" className="h-10 max-md:h-11" aria-busy={pending}>
          {pending ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Merge />}
          {t({ id: "contacts.merge_do", message: "Merge" })}
        </Button>
      </div>
    </form>
  );
}
