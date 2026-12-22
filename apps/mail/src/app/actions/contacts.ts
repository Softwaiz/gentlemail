"use server";

import { requestInfo, serverAction, serverQuery } from "rwsdk/worker";
import { type ActionResult, fail, ok, signedIn } from "@/app/actions/guards";
import { type Completed, ContactMutation, ContactsChanged } from "@/data/contacts/mutation";
import { type ContactRow, ContactQuery, type Suggestion } from "@/data/contacts/query";
import { CONTACT_FILE_BATCH, type FilePerson, digits } from "@/lib/contacts/files";
import { CONTACT_COMPANY_MAX, CONTACT_EMAILS_MAX, CONTACT_NAME_MAX, CONTACT_NOTE_MAX, CONTACT_PHONE_MAX, foldName, searchName } from "@/lib/contacts";
import { type Addr, isEmail } from "@/lib/util";
import { plural, t } from "@lingui/core/macro";
import { MailboxQuery } from "@/data/mailboxes/query";

/* Contacts. signedIn runs first; each action then checks the person can open the mailbox. SQL is in src/data/contact-*.ts. */

const me = () => requestInfo.ctx.user!;

/** A message can go to 50 people at most, so there are never more to save from one. */
const PEOPLE_MAX = 50;

const alreadySaved = (who: string) => fail(t({ id: "contacts.already_saved", message: `${who} is already in this mailbox's contacts.` }));
const badAddress = (a: Pick<Addr, "address">) => fail(t({ id: "errors.bad_address", message: `${a.address} isn't a valid address.` }));
const gone = () => fail(t({ id: "contacts.gone", message: "This contact no longer exists, or you can't change it." }));
const isTaken = (e: unknown) => /UNIQUE constraint/i.test(String((e as Error)?.message));

/** Saves people from an email as new contacts of its mailbox, each with the name given. */
export const addContacts = serverAction([
  signedIn,
  async (input: { mailboxId: string; people: Addr[] }): Promise<ActionResult> => {
    const mailbox = await MailboxQuery.getFor(me(), String(input.mailboxId));
    if (!mailbox) return fail(t({ id: "errors.no_mailbox_access", message: "You don't have access to this mailbox." }));
    const people = new Map<string, Addr>();
    for (const p of Array.isArray(input.people) ? input.people.slice(0, PEOPLE_MAX) : []) {
      const address = String(p?.address ?? "").trim().toLowerCase();
      if (!isEmail(address)) return badAddress({ address });
      people.set(address, { address, name: String(p?.name ?? "").trim().slice(0, CONTACT_NAME_MAX) || address });
    }
    if (!people.size) return fail(t({ id: "contacts.choose_one", message: "Choose at least one person." }));
    const [saved] = await ContactQuery.savedAddresses(me(), mailbox.id, [...people.keys()]);
    if (saved) return alreadySaved(saved.email);
    const list = [...people.values()];
    try {
      await ContactMutation.addContacts(mailbox.id, list, me());
    } catch (e) {
      // Saved by a teammate in between.
      if (isTaken(e)) return alreadySaved(list.length === 1 ? list[0].address : t({ id: "contacts.one_of_them", message: "One of these people" }));
      throw e;
    }
    const [{ name }] = list;
    return ok(
      list.length === 1
        ? t({ id: "contacts.added", message: `${name} is in your contacts.` })
        : t({ id: "contacts.added_many", message: plural(list.length, { one: "# contact added.", other: "# contacts added." }) }),
    );
  },
]);

/** Gives a contact another address. */
export const addContactAddress = serverAction([
  signedIn,
  async (contactId: string, email: string): Promise<ActionResult> => {
    const contact = await ContactQuery.editableContact(me(), String(contactId));
    if (!contact) return gone();
    const address = String(email).trim().toLowerCase();
    if (!isEmail(address)) return badAddress({ address });
    if (await ContactQuery.addressSaved(contact.mailbox_id, address)) return alreadySaved(address);
    try {
      await ContactMutation.addAddress(contact, address);
    } catch (e) {
      if (isTaken(e)) return alreadySaved(address);
      if (e instanceof ContactsChanged && !(await ContactQuery.editableContact(me(), contact.id))) return gone();
      if (e instanceof ContactsChanged) return fail(t({ id: "contacts.full", message: `${contact.name} already has ${CONTACT_EMAILS_MAX} addresses, the most a contact holds.` }));
      throw e;
    }
    return ok(t({ id: "contacts.address_added", message: `${address} added to ${contact.name}.` }));
  },
]);

/** A contact written or changed by hand: with an id it's that one, without it's a new one of the mailbox. */
export const saveContact = serverAction([
  signedIn,
  async (input: { id?: string; mailboxId: string; name: string; emails: string[]; phone: string; company: string; note: string }): Promise<ActionResult> => {
    const mailbox = await MailboxQuery.getFor(me(), String(input.mailboxId));
    if (!mailbox) return fail(t({ id: "errors.no_mailbox_access", message: "You don't have access to this mailbox." }));
    const contact = input.id ? await ContactQuery.editableContact(me(), String(input.id)) : null;
    if (input.id && contact?.mailbox_id !== mailbox.id) return gone();
    const line = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
    const typed = Array.isArray(input.emails) ? input.emails.map((e) => String(e ?? "").trim().toLowerCase()).filter(Boolean) : [];
    const emails = [...new Set(typed)].slice(0, CONTACT_EMAILS_MAX);
    const wrong = emails.find((e) => !isEmail(e));
    if (wrong) return badAddress({ address: wrong });
    const name = line(input.name, CONTACT_NAME_MAX) || emails[0];
    if (!name) return fail(t({ id: "contacts.name_or_address", message: "Enter a name or an address." }));
    const fields = { name, emails, phone: line(input.phone, CONTACT_PHONE_MAX), company: line(input.company, CONTACT_COMPANY_MAX), note: String(input.note ?? "").trim().slice(0, CONTACT_NOTE_MAX) };
    const saved = await ContactQuery.savedAddresses(me(), mailbox.id, emails);
    const taken = saved.find((s) => s.contact_id !== contact?.id);
    if (taken) return fail(t({ id: "contacts.address_taken", message: `${taken.email} is already on ${taken.name}'s contact.` }));
    try {
      if (contact) {
        await ContactMutation.update(contact, fields);
        return ok(t({ id: "contacts.changed", message: "Contact saved." }));
      }
      const id = await ContactMutation.create(mailbox.id, fields, me());
      return ok(t({ id: "contacts.added", message: `${name} is in your contacts.` }), { redirect: `/mb/${mailbox.id}/contacts/${id}` });
    } catch (e) {
      // Saved by a teammate in between.
      if (isTaken(e)) return alreadySaved(emails.length === 1 ? emails[0] : t({ id: "contacts.one_address", message: "One of these addresses" }));
      if (e instanceof ContactsChanged) return gone();
      throw e;
    }
  },
]);

/**
 * Merges a contact into another: the one kept has the addresses of both, and the name chosen. What both have and only one
 * can be kept (a second phone or company) goes in the note, so nothing is lost.
 */
export const mergeContacts = serverAction([
  signedIn,
  async (input: { keep: string; other: string; name: string }): Promise<ActionResult> => {
    // Again from the start when a teammate changed one of them in between: what's written comes from what was read.
    for (let tries = 1; ; tries++) {
      const [keep, other] = await Promise.all([ContactQuery.editableContact(me(), String(input.keep)), ContactQuery.editableContact(me(), String(input.other))]);
      if (!keep || !other || keep.mailbox_id !== other.mailbox_id) return gone();
      if (keep.id === other.id) return fail(t({ id: "contacts.merge_self", message: "Choose someone else: this is the same contact." }));
      const addresses = await Promise.all([keep, other].map((c) => ContactQuery.addresses(me(), c.id)));
      if (addresses.flat().length > CONTACT_EMAILS_MAX) return fail(t({ id: "contacts.merge_addresses", message: `Together they have more than ${CONTACT_EMAILS_MAX} addresses, the most a contact holds. Remove some first.` }));
      const second = (a: string, b: string) => (a && b && foldName(a) !== foldName(b) ? b : "");
      const note = [keep.note, second(keep.phone, other.phone), second(keep.company, other.company), other.note === keep.note ? "" : other.note].filter(Boolean).join("\n");
      if (note.length > CONTACT_NOTE_MAX) return fail(t({ id: "contacts.merge_notes", message: "Their two notes are too long for one contact. Shorten one first." }));
      const name = input.name === other.name ? other.name : keep.name;
      try {
        await ContactMutation.merge(keep, other, { name, phone: keep.phone || other.phone, company: keep.company || other.company, note });
      } catch (e) {
        if (tries < 8 && e instanceof ContactsChanged) continue;
        throw e;
      }
      return ok(t({ id: "contacts.merged", message: `${name} is now one contact.` }));
    }
  },
]);

/**
 * What an import does with someone: "new", "completed" (an existing contact gets what it lacked), "same" (nothing to add).
 * Their contact has no room for every address: "partly" when something was added, "full" when nothing was.
 */
export type ImportOutcome = "new" | "completed" | "same" | "partly" | "full";

/**
 * A batch of people read from a file: says what each would be, and saves them unless it's only to see. They are matched by
 * address, so importing a file twice adds nobody twice. What's written on an existing contact is never replaced.
 */
async function takeIn(mailboxId: string, sent: FilePerson[], save: boolean): Promise<ActionResult<ImportOutcome[]>> {
  const mailbox = await MailboxQuery.getFor(me(), String(mailboxId));
  if (!mailbox) return fail(t({ id: "errors.no_mailbox_access", message: "You don't have access to this mailbox." }));
  if (!Array.isArray(sent) || sent.length > CONTACT_FILE_BATCH) return fail(t({ id: "contacts.import_invalid", message: "This file couldn't be read. Choose it again." }));
  const line = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  const people: FilePerson[] = sent.map((p) => {
    const emails = Array.isArray(p?.emails) ? [...new Set(p.emails.map((e) => String(e).trim().toLowerCase()))].filter(isEmail).slice(0, CONTACT_EMAILS_MAX) : [];
    return {
      name: line(p?.name, CONTACT_NAME_MAX) || emails[0] || "",
      emails,
      phone: line(p?.phone, CONTACT_PHONE_MAX),
      company: line(p?.company, CONTACT_COMPANY_MAX),
      note: String(p?.note ?? "").trim().slice(0, CONTACT_NOTE_MAX),
    };
  });
  if (people.some((p) => !p.name)) return fail(t({ id: "contacts.import_invalid", message: "This file couldn't be read. Choose it again." }));
  const plan = async () => {
    const { byEmail, contacts } = await ContactQuery.alreadyThere(me(), mailbox.id, people.flatMap((p) => p.emails), people.filter((p) => !p.emails.length).map((p) => searchName(p.name)));
    const outcomes: ImportOutcome[] = [];
    const added: FilePerson[] = [];
    // By contact: several people in the batch can be the same one, by different addresses.
    const completed = new Map<string, Completed>();
    // An address goes to one contact, even when two people in the batch have it.
    const taken = new Set(byEmail.keys());
    for (const p of people) {
      const id = p.emails.map((e) => byEmail.get(e)).find(Boolean) ?? (p.emails.length ? undefined : [...contacts.values()].find((c) => !c.addresses && c.search === searchName(p.name) && digits(c.phone) === digits(p.phone))?.id);
      const known = id ? contacts.get(id) : undefined;
      const free = p.emails.filter((e) => !taken.has(e));
      const emails = free.slice(0, known ? Math.max(0, CONTACT_EMAILS_MAX - known.addresses) : CONTACT_EMAILS_MAX);
      const left = free.length > emails.length;
      for (const e of emails) taken.add(e);
      if (!known) {
        // Everything they had went to someone earlier in the batch.
        if (p.emails.length && !emails.length) outcomes.push("same");
        else {
          outcomes.push("new");
          added.push({ ...p, emails });
        }
        continue;
      }
      const fill = { phone: known.phone ? "" : p.phone, company: known.company ? "" : p.company, note: known.note ? "" : p.note };
      if (!emails.length && !fill.phone && !fill.company && !fill.note) outcomes.push(left ? "full" : "same");
      else {
        outcomes.push(left ? "partly" : "completed");
        const was = { addresses: known.addresses, phone: !!known.phone, company: !!known.company, note: !!known.note };
        const c = completed.get(known.id) ?? { id: known.id, emails: [], phone: "", company: "", note: "", was };
        completed.set(known.id, { ...c, emails: [...c.emails, ...emails], phone: c.phone || fill.phone, company: c.company || fill.company, note: c.note || fill.note });
        // What it has by now is what the next ones in the batch find.
        known.addresses += emails.length;
        known.phone ||= p.phone;
        known.company ||= p.company;
        known.note ||= p.note;
      }
    }
    return { outcomes, added, completed: [...completed.values()] };
  };
  // A teammate who writes to the same contacts in between: looked at again, so what's answered is what was saved.
  for (let tries = 1; ; tries++) {
    const { outcomes, added, completed } = await plan();
    if (save && (added.length || completed.length)) {
      try {
        await ContactMutation.importPeople(mailbox.id, added, completed, me());
      } catch (e) {
        if (tries < 8 && (isTaken(e) || e instanceof ContactsChanged)) continue;
        throw e;
      }
    }
    return ok(undefined, { data: outcomes });
  }
}

/** What importing these people would do. Nothing is saved. */
export const previewImport = serverQuery([signedIn, async (mailboxId: string, people: FilePerson[]) => takeIn(mailboxId, people, false)], { method: "POST" });
/** Saves one batch of an import: a write made many times in a row, so a query (POST, same checks) that doesn't draw the page again each time. */
export const importContacts = serverQuery([signedIn, async (mailboxId: string, people: FilePerson[]) => takeIn(mailboxId, people, true)], { method: "POST" });
/** Once an import ends: as an action, it draws the list again with its new people. */
export const importContactsDone = serverAction([signedIn, async (): Promise<ActionResult> => ok()]);

/** Deletes a contact. The emails exchanged with them stay. */
export const deleteContact = serverAction([
  signedIn,
  async (id: string): Promise<ActionResult> => {
    const contact = await ContactQuery.editableContact(me(), String(id));
    if (!contact) return gone();
    await ContactMutation.remove(contact.id);
    return ok(t({ id: "contacts.deleted", message: `${contact.name} is no longer in your contacts.` }), { redirect: `/mb/${contact.mailbox_id}/contacts` });
  },
]);

/** A mailbox's contacts for what's typed, and how many there are. */
export const listContacts = serverQuery([
  signedIn,
  async (mailboxId: string, typed: string, limit: number): Promise<{ contacts: ContactRow[]; total: number }> =>
    ContactQuery.list(me(), String(mailboxId), String(typed).slice(0, 100), Math.min(Math.max(1, Math.trunc(Number(limit)) || 1), 10_000)),
]);

/** Who the recipient being typed could be. */
export const suggestRecipients = serverQuery([signedIn, async (typed: string): Promise<Suggestion[]> => ContactQuery.suggestions(me(), String(typed).slice(0, 100))]);

/** A mailbox's contacts an address can be added to, for what's typed. */
export const searchEditableContacts = serverQuery([
  signedIn,
  async (mailboxId: string, typed: string) => ContactQuery.editableMatches(me(), String(mailboxId), String(typed).trim().slice(0, 100)),
]);
