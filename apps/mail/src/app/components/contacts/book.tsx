"use client";

import { ArrowLeft, Loader2, Pencil, Plus, Search, Trash2, UserPlus, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { createContext, use, useEffect, useId, useMemo, useRef, useState } from "react";
import { navigate } from "rwsdk/client";
import { deleteContact, listContacts, saveContact } from "@/app/actions/contacts";
import { ConfirmAction, FormError, useServerAction } from "@/app/components/action-form";
import { ContactsMenu } from "@/app/components/contacts/menu";
import { EmptyState } from "@/app/components/empty-state";
import { FolderArt } from "@/app/components/folder-art";
import { MergeContact } from "@/app/components/contacts/merge";
import { Pane, threadTitle } from "@/app/components/pane";
import { SideBySide } from "@/app/components/side-by-side";
import { Button } from "@/app/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/app/components/ui/dialog";
import { IconButton } from "@/app/components/ui/icon-button";
import { Initials } from "@/app/components/ui/initials";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { NameInput } from "@/app/components/ui/name-input";
import { RowCard } from "@/app/components/ui/row-card";
import { Textarea } from "@/app/components/ui/textarea";
import { CONTACTS_STEP, CONTACT_COMPANY_MAX, CONTACT_EMAILS_MAX, CONTACT_NAME_MAX, CONTACT_NOTE_MAX, CONTACT_PHONE_MAX, foldName } from "@/lib/contacts";
import { initials } from "@/lib/util";
import { cn } from "@/lib/utils";
import { plural, t } from "@lingui/core/macro";

/** A contact in the list. `emails`: its addresses, separated by commas, the one to write to first. */
export type ContactItem = { id: string; name: string; company: string; emails: string };
export type ContactDetails = { id: string; name: string; emails: string[]; phone: string; company: string; note: string };
type Found = { contacts: ContactItem[]; total: number };

const EASE = [0.22, 1, 0.36, 1] as const;

/** The way back to the list, for what's drawn in the open contact's pane. */
const Book = createContext<{ close: () => void }>({ close: () => {} });

/** A mailbox's contacts, and the open one beside them, as the inbox and its emails. */
export function ContactBook({ mailboxId, address, saved, openId, children }: { mailboxId: string; address: string; saved: Found; openId: string | null; children: React.ReactNode }) {
  const [typed, setTyped] = useState("");
  const [limit, setLimit] = useState(CONTACTS_STEP);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const { found, busy, failed } = useFound(mailboxId, saved, typed.trim(), limit);

  // Where a click is taking us, until the page has followed: the row and the pane change at once.
  const [going, setGoing] = useState<{ from: string | null; to: string | null } | null>(null);
  useEffect(() => setGoing(null), [openId]);
  const activeId = going && going.from === openId ? going.to : openId;
  const fromList = useRef(false);
  useEffect(() => {
    if (!openId) fromList.current = false;
  }, [openId]);
  const opening = (id: string) => {
    if (!openId) fromList.current = true;
    setGoing(id === openId ? null : { from: openId, to: id });
  };
  /** On a phone, as the Back button would, so the list is where it was. */
  const close = () => {
    setGoing(openId ? { from: openId, to: null } : null);
    if (fromList.current && matchMedia("(max-width: 47.999rem)").matches) history.back();
    else void navigate(`/mb/${mailboxId}/contacts`);
  };

  const title = t({ id: "contacts.title", message: "Contacts" });
  const add = t({ id: "contacts.new", message: "New contact" });
  return (
    <Book value={{ close }}>
      <SideBySide
        label={title}
        activeId={activeId}
        close={close}
        top={
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 pt-3 pb-3 md:px-1.5 md:pt-4 md:pb-4">
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl leading-tight font-bold tracking-[-0.025em]">{title}</h1>
              <p className="truncate text-[13px] text-muted-foreground">
                {saved.total ? t({ id: "contacts.count", message: plural(saved.total, { one: "# person", other: "# people" }) }) : address}
              </p>
            </div>
            <div className="flex items-center gap-1 @2xl:order-last">
              <Button ref={addButton} variant="raised" className="h-10" onClick={() => setAdding(true)}>
                <UserPlus /> {add}
              </Button>
              <ContactsMenu mailboxId={mailboxId} empty={!saved.total} />
            </div>
            {saved.total > 0 && (
              <div role="search" className="relative w-full @2xl:w-80">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  type="search"
                  value={typed}
                  onChange={(e) => {
                    setTyped(e.currentTarget.value);
                    setLimit(CONTACTS_STEP);
                  }}
                  placeholder={t({ id: "contacts.search", message: "Search contacts" })}
                  aria-label={t({ id: "contacts.search", message: "Search contacts" })}
                  autoComplete="off"
                  maxLength={100}
                  className="h-10 border-transparent bg-card pr-9 pl-9 shadow-[0_1px_2px_light-dark(#080b1012,#00000000)] max-md:text-base dark:bg-card [&::-webkit-search-cancel-button]:hidden"
                />
                <span className="absolute inset-y-0 right-1 grid place-items-center">
                  {busy ? (
                    <Loader2 className="mr-2 size-4 text-muted-foreground motion-safe:animate-spin" aria-hidden="true" />
                  ) : (
                    typed && (
                      <IconButton size="sm" hint={false} label={t({ id: "contacts.clear", message: "Clear the search" })} onClick={() => setTyped("")}>
                        <X />
                      </IconButton>
                    )
                  )}
                </span>
              </div>
            )}
          </div>
        }
        list={
          !saved.total ? (
            <EmptyState
              page
              art={<FolderArt scene="contacts" />}
              title={t({ id: "contacts.empty", message: "No contacts yet" })}
              hint={t({ id: "contacts.empty_hint", message: "Open an email and choose Add contact, write one here, or import a file from another address book." })}
            />
          ) : failed || !found.contacts.length ? (
            <EmptyState
              page
              art={<FolderArt scene="search" />}
              title={failed ? t({ id: "contacts.search_failed", message: "Couldn't search" }) : t({ id: "mailbox.nothing_found", message: "Nothing found" })}
              hint={
                failed
                  ? t({ id: "contacts.search_failed_hint", message: "Check your connection and type again." })
                  : t({ id: "contacts.no_match_hint", message: "Try the start of a name, an address or a company." })
              }
            />
          ) : (
            <>
              <ContactRows mailboxId={mailboxId} contacts={found.contacts} letters={!typed.trim()} activeId={activeId} onOpen={opening} />
              {found.contacts.length < found.total && (
                <div className="flex justify-center px-4 pt-2 pb-6">
                  <Button variant="outline" size="sm" aria-busy={busy} onClick={() => setLimit((n) => n + CONTACTS_STEP)}>
                    {busy && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}
                    {t({ id: "contacts.more", message: "Show more" })}
                  </Button>
                </div>
              )}
            </>
          )
        }
      >
        {activeId === openId ? children : <Opening item={found.contacts.find((c) => c.id === activeId)} />}
      </SideBySide>
      <ContactDialog
        mailboxId={mailboxId}
        open={adding}
        onOpenChange={(o) => {
          setAdding(o);
          if (!o) requestAnimationFrame(() => addButton.current?.focus());
        }}
      />
    </Book>
  );
}

/** Whether a contact is one the server would find for what's typed (ContactQuery.list). */
function matches(c: ContactItem, typed: string) {
  const q = typed.toLowerCase();
  return ` ${foldName(c.name)}`.includes(` ${foldName(typed)}`) || ` ${foldName(c.company)}`.includes(` ${foldName(typed)}`) || c.emails.split(", ").some((e) => e.toLowerCase().startsWith(q));
}

/**
 * The contacts for what's typed. Those the page brought are searched here, at once; the server is only asked when the
 * mailbox has more. What's listed stays until its answer comes, and one that arrives late is dropped.
 */
function useFound(mailboxId: string, saved: Found, typed: string, limit: number) {
  const [answer, setAnswer] = useState<{ typed: string; found: Found } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const here = useMemo(() => {
    const contacts = typed ? saved.contacts.filter((c) => matches(c, typed)) : saved.contacts;
    return { contacts, total: typed ? contacts.length : saved.total };
  }, [saved, typed]);
  const enough = saved.contacts.length >= saved.total || (!typed && limit === CONTACTS_STEP);
  useEffect(() => {
    setFailed(false);
    if (enough) {
      setAnswer(null);
      return setBusy(false);
    }
    let current = true;
    // Only said once it takes long enough to be noticed.
    const slow = setTimeout(() => setBusy(true), 200);
    const wait = setTimeout(
      () =>
        listContacts(mailboxId, typed, limit)
          .then((r) => current && r && setAnswer({ typed, found: r }))
          .catch(() => current && setFailed(true))
          .finally(() => {
            clearTimeout(slow);
            if (current) setBusy(false);
          }),
      typed ? 120 : 0,
    );
    return () => {
      current = false;
      clearTimeout(slow);
      clearTimeout(wait);
    };
  }, [mailboxId, saved, typed, limit, enough]);
  const answered = answer?.typed === typed;
  // Nobody among those here isn't nobody at all: what was listed stays until the server has said.
  const found = enough ? here : answered ? answer.found : here.contacts.length ? here : (answer?.found ?? saved);
  return { found, busy, failed: failed && !answered };
}

/** The letter a name is listed under: its first one without its accent, # for a digit or a sign. */
const letterOf = (name: string) => foldName(name).match(/^\p{L}/u)?.[0].toUpperCase() ?? "#";

function ContactRows({ mailboxId, contacts, letters, activeId, onOpen }: { mailboxId: string; contacts: ContactItem[]; letters: boolean; activeId: string | null; onOpen: (id: string) => void }) {
  const still = useReducedMotion();
  return (
    <ul className="@container px-1 pb-2 md:px-0.5">
      {/* One that's deleted slides off and the ones below close up; a search only changes what's there. */}
      <AnimatePresence initial={false}>
        {contacts.map((c, i) => {
          const letter = letterOf(c.name);
          const first = letters && (i === 0 || letterOf(contacts[i - 1].name) !== letter);
          const [email, ...others] = c.emails.split(", ").filter(Boolean);
          const active = c.id === activeId;
          return (
            <motion.li
              key={c.id}
              data-row={c.id}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto", x: 0 }}
              exit={{ opacity: 0, height: 0, transition: still ? { duration: 0 } : { duration: 0.18, ease: EASE } }}
              transition={still ? { duration: 0 } : { duration: 0.26, ease: EASE, opacity: { duration: 0.16 } }}
              className="overflow-hidden px-1 pb-1.5"
            >
              {first && (
                <p className="px-3 pt-2 pb-1.5 text-xs font-semibold text-muted-foreground @2xl:px-4" aria-hidden="true">
                  {letter}
                </p>
              )}
              <RowCard active={active}>
                <Initials letters={initials(c.name)} />
                <a
                  href={`/mb/${mailboxId}/contacts/${c.id}`}
                  aria-current={active || undefined}
                  onClick={(e) => {
                    if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) onOpen(c.id);
                  }}
                  className="grid min-w-0 flex-1 content-center gap-x-4 rounded-md py-2.5 pr-2 outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-violet @2xl:min-h-14 @2xl:grid-cols-[minmax(140px,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] @2xl:items-center @2xl:py-0"
                >
                  <span className="truncate font-medium @max-2xl:text-[15px]">{c.name}</span>
                  <span className="flex min-w-0 items-baseline gap-1.5 text-[13px] text-muted-foreground">
                    <span className="truncate">{email ?? c.company}</span>
                    {others.length > 0 && <span className="shrink-0 text-xs tabular-nums">+{others.length}</span>}
                  </span>
                  <span className="truncate text-[13px] text-muted-foreground @max-2xl:hidden">{email && c.company}</span>
                </a>
              </RowCard>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

/** A contact on its way: who it is, which the list already knows, and the shape of the rest. */
function Opening({ item }: { item?: ContactItem }) {
  return (
    <Pane open top={<ContactBar />} label={t({ id: "contacts.one", message: "Contact" })}>
      <div className="px-1 md:px-0.5" aria-busy="true">
        <ContactHeading name={item?.name ?? ""} company={item?.company ?? ""} />
        <div aria-hidden="true" className="mt-5 grid gap-3 rounded-2xl bg-card p-5 motion-safe:animate-pulse">
          <div className="h-3.5 w-56 rounded bg-muted" />
          <div className="h-3.5 w-40 rounded bg-muted" />
        </div>
      </div>
    </Pane>
  );
}

export function ContactHeading({ name, company }: { name: string; company: string }) {
  return (
    <div className="flex items-center gap-4 px-3 md:px-4">
      <Initials letters={initials(name)} tone="me" className="size-14 text-lg" />
      <div className="min-w-0">
        <h1 className={cn(threadTitle, "px-0 md:px-0")}>{name}</h1>
        {company && <p className="mt-0.5 truncate text-sm text-muted-foreground">{company}</p>}
      </div>
    </div>
  );
}

/** Above the open contact: the way back, and what can be done with it. */
export function ContactBar({ mailboxId, contact }: { mailboxId?: string; contact?: ContactDetails }) {
  const { close } = use(Book);
  const [editing, setEditing] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex h-14 items-center gap-1 px-2 md:px-4">
      <IconButton label={t({ id: "thread.back", message: "Back to the list" })} onClick={close} className="xl:hidden">
        <ArrowLeft className="size-5" />
      </IconButton>
      <IconButton label={t({ id: "thread.close", message: "Close" })} onClick={close} className="max-xl:hidden">
        <X className="size-5" />
      </IconButton>
      <span className="flex-1" />
      {mailboxId && contact && (
        <>
          <IconButton ref={edit} label={t({ id: "contacts.edit", message: "Edit contact" })} onClick={() => setEditing(true)}>
            <Pencil />
          </IconButton>
          <MergeContact key={contact.id} mailboxId={mailboxId} contact={contact} />
          <ConfirmAction
            trigger={
              <IconButton danger label={t({ id: "contacts.delete", message: "Delete contact" })}>
                <Trash2 />
              </IconButton>
            }
            title={t({ id: "contacts.delete_title", message: `Delete ${contact.name}?` })}
            description={t({ id: "contacts.delete_hint", message: "They leave the contacts of this mailbox, for everyone who sees them. The emails you exchanged stay." })}
            confirmLabel={t({ id: "contacts.delete", message: "Delete contact" })}
            action={deleteContact}
            args={[contact.id]}
          />
          <ContactDialog
            mailboxId={mailboxId}
            contact={contact}
            open={editing}
            onOpenChange={(o) => {
              setEditing(o);
              if (!o) requestAnimationFrame(() => edit.current?.focus());
            }}
          />
        </>
      )}
    </div>
  );
}

/** Writes a new contact, or changes one. */
export function ContactDialog({ mailboxId, contact, open, onOpenChange }: { mailboxId: string; contact?: ContactDetails; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <ContactForm mailboxId={mailboxId} contact={contact} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ContactForm({ mailboxId, contact, onDone }: { mailboxId: string; contact?: ContactDetails; onDone: () => void }) {
  const still = useReducedMotion();
  const id = useId();
  // Each address keeps its own field when one above it goes.
  const next = useRef(0);
  const field = (value: string) => ({ key: next.current++, value });
  const [emails, setEmails] = useState(() => (contact?.emails.length ? contact.emails : [""]).map(field));
  const added = useRef(false);
  const { run, pending, error } = useServerAction(saveContact, { onSuccess: onDone });
  const label = t({ id: "contacts.address", message: "Email address" });
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        const form = new FormData(e.currentTarget);
        const text = (name: string) => String(form.get(name) ?? "");
        run({ id: contact?.id, mailboxId, name: text("name"), emails: emails.map((x) => x.value), phone: text("phone"), company: text("company"), note: text("note") });
      }}
    >
      <DialogHeader>
        <DialogTitle>{contact ? t({ id: "contacts.edit", message: "Edit contact" }) : t({ id: "contacts.new", message: "New contact" })}</DialogTitle>
        <DialogDescription>{t({ id: "contacts.shared", message: "Everyone who can open this mailbox sees its contacts." })}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-name`}>{t({ id: "contacts.name", message: "Name" })}</Label>
        <NameInput id={`${id}-name`} name="name" defaultValue={contact?.name} maxLength={CONTACT_NAME_MAX} autoComplete="off" className="max-md:text-base" />
      </div>
      <fieldset className="grid">
        <legend className="mb-2 text-sm leading-none font-medium">{t({ id: "contacts.addresses", message: "Email addresses" })}</legend>
        <AnimatePresence initial={false}>
          {emails.map((x, i) => (
            <motion.div
              key={x.key}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0, transition: { duration: still ? 0 : 0.16 } }}
              transition={still ? { duration: 0 } : { duration: 0.24, ease: EASE }}
              // Room for the focus ring, which the unfolding would cut.
              className="-mx-1 overflow-hidden px-1"
            >
              <div className="flex items-center gap-1 py-1">
                <Input
                  type="email"
                  value={x.value}
                  autoFocus={added.current && i === emails.length - 1}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    setEmails((all) => all.map((y) => (y.key === x.key ? { ...y, value } : y)));
                  }}
                  aria-label={emails.length > 1 ? `${label} ${i + 1}` : label}
                  placeholder={i === 0 ? t({ id: "contacts.address_example", message: "name@example.com" }) : undefined}
                  autoComplete="off"
                  className="max-md:text-base"
                />
                {emails.length > 1 && (
                  <IconButton danger size="sm" label={t({ id: "contacts.remove_address", message: "Remove this address" })} onClick={() => setEmails((all) => all.filter((y) => y.key !== x.key))}>
                    <X />
                  </IconButton>
                )}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
        {emails.length < CONTACT_EMAILS_MAX && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-1 justify-self-start"
            onClick={() => {
              added.current = true;
              setEmails((all) => [...all, field("")]);
            }}
          >
            <Plus /> {t({ id: "contacts.another_address", message: "Another address" })}
          </Button>
        )}
      </fieldset>
      <div className="grid gap-5 sm:grid-cols-2 sm:gap-3">
        <div className="grid gap-2">
          <Label htmlFor={`${id}-phone`}>{t({ id: "contacts.phone", message: "Phone" })}</Label>
          <Input id={`${id}-phone`} name="phone" type="tel" defaultValue={contact?.phone} maxLength={CONTACT_PHONE_MAX} autoComplete="off" className="max-md:text-base" />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-company`}>{t({ id: "contacts.company", message: "Company" })}</Label>
          <Input id={`${id}-company`} name="company" defaultValue={contact?.company} maxLength={CONTACT_COMPANY_MAX} autoComplete="off" className="max-md:text-base" />
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-note`}>{t({ id: "contacts.note", message: "Note" })}</Label>
        <Textarea id={`${id}-note`} name="note" defaultValue={contact?.note} maxLength={CONTACT_NOTE_MAX} className="max-h-48 max-md:text-base" />
      </div>
      <FormError error={error} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            {t({ id: "common.cancel", message: "Cancel" })}
          </Button>
        </DialogClose>
        <Button type="submit" aria-busy={pending}>
          {pending && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}
          {contact ? t({ id: "contacts.save", message: "Save" }) : t({ id: "contacts.add", message: "Add contact" })}
        </Button>
      </DialogFooter>
    </form>
  );
}
