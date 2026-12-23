"use client";

import { Check, Loader2, UserPlus, UserRoundCheck, UserRoundSearch } from "lucide-react";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { addContactAddress, addContacts, searchEditableContacts } from "@/app/actions/contacts";
import { FormError, useServerAction } from "@/app/components/action-form";
import { ContactSearch, type Match } from "@/app/components/contacts/search";
import { Button } from "@/app/components/ui/button";
import { Checkbox } from "@/app/components/ui/checkbox";
import { IconButton } from "@/app/components/ui/icon-button";
import { Initials } from "@/app/components/ui/initials";
import { NameInput } from "@/app/components/ui/name-input";
import { PopoverSheet } from "@/app/components/ui/popover-sheet";
import { Steps } from "@/app/components/ui/steps";
import { CONTACT_NAME_MAX, foldName } from "@/lib/contacts";
import { initials } from "@/lib/util";
import { cn } from "@/lib/utils";
import { plural, t } from "@lingui/core/macro";

/** Someone on an email: as it names them, and the contact they're saved as, if any. */
export type Person = { name: string; address: string; contact: string | null; /** Its page, if they're saved. */ contactId?: string };

const EASE = [0.22, 1, 0.36, 1] as const;
const nameOf = (p: Person) => p.contact ?? (p.name || p.address);

/** Saves the people of an email as contacts. Its button shows a tick once they all are. */
export function AddContact({
  mailboxId,
  people,
  open,
  onOpenChange,
  className,
}: {
  mailboxId: string;
  people: Person[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
}) {
  if (!people.length) return null;
  const all = people.every((p) => p.contact);
  const label = all ? t({ id: "contacts.saved", message: "In your contacts" }) : t({ id: "contacts.add", message: "Add contact" });
  return (
    <PopoverSheet
      open={open}
      onOpenChange={onOpenChange}
      label={label}
      anchor={
        <IconButton label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpenChange(!open)} className={cn(open && "bg-foreground/10 text-foreground", className)}>
          <MotionConfig reducedMotion="user">
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span
                key={all ? "saved" : "add"}
                initial={{ opacity: 0, scale: 0.5 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.5 }}
                transition={{ type: "spring", duration: 0.35, bounce: 0.35 }}
                className="grid place-items-center"
              >
                {all ? <UserRoundCheck /> : <UserPlus />}
              </motion.span>
            </AnimatePresence>
          </MotionConfig>
        </IconButton>
      }
    >
      <AddContactPanel mailboxId={mailboxId} people={people} onDone={() => onOpenChange(false)} />
    </PopoverSheet>
  );
}

/** What the popover or the sheet holds: who to save, then, for one of them, which contact to add the address to. */
export function AddContactPanel({ mailboxId, people, all, onDone }: { mailboxId: string; people: Person[]; /** Everyone starts ticked, not only the first. */ all?: boolean; onDone: () => void }) {
  const [joining, setJoining] = useState<Person | null>(null);
  return (
    <Steps step={joining ? "join" : "new"} forward={!!joining}>
      {joining ? (
        <JoinContact mailboxId={mailboxId} person={joining} onBack={() => setJoining(null)} onDone={onDone} />
      ) : (
        <NewContacts mailboxId={mailboxId} people={people} all={all} onJoin={setJoining} onDone={onDone} />
      )}
    </Steps>
  );
}

function NewContacts({ mailboxId, people, all, onJoin, onDone }: { mailboxId: string; people: Person[]; all?: boolean; onJoin: (p: Person) => void; onDone: () => void }) {
  const unsaved = people.filter((p) => !p.contact);
  // The first one is the sender, or who a sent message is for. The others are a tick away.
  const [ticked, setTicked] = useState(() => new Set((all ? unsaved : unsaved.slice(0, 1)).map((p) => p.address)));
  const [names, setNames] = useState<Record<string, string>>({});
  const { run, pending, error } = useServerAction(addContacts, { onSuccess: onDone });
  const chosen = unsaved.filter((p) => ticked.has(p.address));
  const tick = (address: string) => {
    const next = new Set(ticked);
    if (!next.delete(address)) next.add(address);
    setTicked(next);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending && chosen.length) run({ mailboxId, people: chosen.map((p) => ({ address: p.address, name: names[p.address] ?? p.name })) });
      }}
    >
      <h2 className="px-4 pt-3 pb-2 font-semibold md:pt-4">
        {unsaved.length ? t({ id: "contacts.add", message: "Add contact" }) : t({ id: "contacts.saved", message: "In your contacts" })}
      </h2>
      <ul className="scrollbar-thin grid gap-0.5 overflow-y-auto overscroll-contain px-2 md:max-h-[min(22rem,50dvh)]">
        {people.map((p, i) => (
          <motion.li key={p.address} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: EASE, delay: Math.min(i, 8) * 0.03 }}>
            <PersonRow
              mailboxId={mailboxId}
              person={p}
              // One person: nothing to choose, only their name.
              choose={unsaved.length > 1}
              on={ticked.has(p.address)}
              onTick={() => tick(p.address)}
              name={names[p.address] ?? p.name}
              onName={(name) => setNames((n) => ({ ...n, [p.address]: name }))}
              onJoin={() => onJoin(p)}
            />
          </motion.li>
        ))}
      </ul>
      {unsaved.length > 0 ? (
        <div className="grid gap-3 p-4 pt-3">
          <FormError error={error} />
          <Button type="submit" className="max-md:h-11" disabled={!chosen.length} aria-busy={pending}>
            {pending && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}
            {chosen.length > 1 ? t({ id: "contacts.add_some", message: plural(chosen.length, { one: "Add # contact", other: "Add # contacts" }) }) : t({ id: "contacts.add", message: "Add contact" })}
          </Button>
        </div>
      ) : (
        <div className="h-3" />
      )}
    </form>
  );
}

function PersonRow({
  mailboxId,
  person: p,
  choose,
  on,
  onTick,
  name,
  onName,
  onJoin,
}: {
  mailboxId: string;
  person: Person;
  choose: boolean;
  on: boolean;
  onTick: () => void;
  name: string;
  onName: (name: string) => void;
  onJoin: () => void;
}) {
  const still = useReducedMotion();
  const id = useId();
  const fields = useRef<HTMLDivElement>(null);
  const who = (
    <>
      <Initials letters={initials(nameOf(p))} tone={on && !p.contact ? "me" : "quiet"} className="transition-colors duration-150" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{nameOf(p)}</span>
        {nameOf(p) !== p.address && <span className="block truncate text-xs text-muted-foreground">{p.address}</span>}
      </span>
    </>
  );
  const row = "flex min-h-12 items-center gap-3 rounded-xl px-2 py-1.5";
  if (p.contact) {
    const saved = (
      <>
        {who}
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          <Check className="size-3.5" aria-hidden="true" /> {t({ id: "contacts.saved_short", message: "Saved" })}
        </span>
      </>
    );
    if (!p.contactId) return <div className={row}>{saved}</div>;
    return (
      <a href={`/mb/${mailboxId}/contacts/${p.contactId}`} className={cn(row, "transition-colors outline-none hover:bg-foreground/6 focus-visible:outline-2 focus-visible:outline-violet active:bg-foreground/10")}>
        {saved}
      </a>
    );
  }
  return (
    <div>
      {choose ? (
        <label className={cn(row, "cursor-pointer transition-colors hover:bg-foreground/6 has-focus-visible:bg-foreground/6")}>
          {who}
          <Checkbox checked={on} onCheckedChange={onTick} className="size-5 rounded-md border-foreground/35" />
        </label>
      ) : (
        <div className={row}>{who}</div>
      )}
      <AnimatePresence initial={false}>
        {on && (
          <motion.div
            ref={fields}
            // Unfolded below what's visible: the list follows.
            onAnimationComplete={() => choose && fields.current?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" })}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={still ? { duration: 0 } : { duration: 0.24, ease: EASE }}
            className="overflow-hidden"
          >
            {/* Room for the focus ring, which the unfolding would cut. */}
            <div className="grid gap-1.5 px-2 pt-1 pb-2">
              <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
                {t({ id: "contacts.name", message: "Name" })}
              </label>
              <NameInput
                id={id}
                variant="inset"
                value={name}
                onChange={(e) => onName(e.currentTarget.value)}
                placeholder={p.address}
                maxLength={CONTACT_NAME_MAX}
                autoComplete="off"
                className="max-md:text-base"
              />
              <SameName mailboxId={mailboxId} person={p} onJoin={onJoin} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The way to an existing contact; when one already has this name, it says so. */
function SameName({ mailboxId, person, onJoin }: { mailboxId: string; person: Person; onJoin: () => void }) {
  const [known, setKnown] = useState(false);
  useEffect(() => {
    if (!person.name) return;
    let here = true;
    searchEditableContacts(mailboxId, person.name)
      .then((found) => here && setKnown(!!found?.some((c: Match) => foldName(c.name) === foldName(person.name))))
      .catch(() => {});
    return () => {
      here = false;
    };
  }, [mailboxId, person.name]);
  return (
    <button
      type="button"
      onClick={onJoin}
      className={cn(
        "flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-violet",
        known ? "bg-foreground/6 text-foreground" : "text-muted-foreground",
      )}
    >
      <UserRoundSearch className="size-4 shrink-0" aria-hidden="true" />
      {known
        ? t({ id: "contacts.same_name", message: `You already have a contact named ${person.name}. Add this address to it?` })
        : t({ id: "contacts.to_existing", message: "Add to an existing contact" })}
    </button>
  );
}

function JoinContact({ mailboxId, person, onBack, onDone }: { mailboxId: string; person: Person; onBack: () => void; onDone: () => void }) {
  const [saving, setSaving] = useState<string | null>(null);
  const { run, pending, error } = useServerAction(addContactAddress, { onSuccess: onDone });
  return (
    <ContactSearch
      mailboxId={mailboxId}
      first={person.name}
      title={t({ id: "contacts.to_existing", message: "Add to an existing contact" })}
      hint={person.address}
      empty={t({ id: "contacts.none_yet", message: "This mailbox has no contacts yet. Go back to add this person as the first." })}
      onBack={onBack}
      busy={pending ? saving : null}
      error={error}
      onPick={(c) => {
        setSaving(c.id);
        run(c.id, person.address);
      }}
    />
  );
}
