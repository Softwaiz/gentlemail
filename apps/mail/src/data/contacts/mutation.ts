import { env } from "cloudflare:workers";
import type { FilePerson } from "@/lib/contacts/files";
import { CONTACT_EMAILS_MAX, type ContactsFor, searchName } from "@/lib/contacts";
import { type Addr, newId, now } from "@/lib/util";

/*
 * Everything written about contacts. Called only from server actions, which check that the person can open the mailbox,
 * check what was typed and choose the message shown. Nothing here does, so never add "use server" to this file: browsers
 * could then call these directly. Reads are in query.ts.
 */

/** Who saves a contact: a person, or a program by the name of its API key. */
export type Author = { id: string | null; name: string };
/** What's written on a contact's page. */
export type ContactFields = { name: string; emails: string[]; phone: string; company: string; note: string };

/** A contact to merge, as it was read. */
export type Merged = { id: string } & Omit<ContactFields, "emails">;
/** What an import gives a contact that's there, and how it was when that was worked out. */
export type Completed = Omit<FilePerson, "name"> & { id: string; was: { addresses: number; phone: boolean; company: boolean; note: boolean } };

/** Someone else changed these contacts since they were read. Nothing was written: read them again. */
export class ContactsChanged extends Error {}

/**
 * Checks and writes are apart, and a teammate can write in between. Put first in a batch, this undoes all of it when
 * `condition` (about what was checked) is true by then: a contact can't be in no mailbox.
 */
const stopIf = (condition: string, ...binds: (string | number)[]) =>
  env.DB.prepare(`INSERT INTO contacts (id, mailbox_id, name, search, created_by_name, created_at, updated_at) SELECT '', NULL, '', '', '', 0, 0 WHERE ${condition}`).bind(...binds);
async function unlessChanged(statements: D1PreparedStatement[]): Promise<void> {
  try {
    await env.DB.batch(statements);
  } catch (e) {
    throw /NOT NULL constraint failed: contacts\.mailbox_id/i.test(String((e as Error)?.message)) ? new ContactsChanged() : e;
  }
}

/** True once a contact is gone: deleted, or merged into another. */
const GONE = "NOT EXISTS (SELECT 1 FROM contacts WHERE id = ?)";

export class ContactMutation {
  /** One contact per person, all or none; throws (UNIQUE) if an address is in a contact of this mailbox already. */
  static async addContacts(mailboxId: string, people: Addr[], by: Author): Promise<void> {
    const t = now();
    await env.DB.batch(
      people.flatMap((p) => {
        const id = newId();
        return [
          env.DB.prepare(
            "INSERT INTO contacts (id, mailbox_id, name, search, created_by, created_by_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          ).bind(id, mailboxId, p.name, searchName(p.name), by.id, by.name, t, t),
          env.DB.prepare("INSERT INTO contact_addresses (mailbox_id, email, contact_id, created_at) VALUES (?, ?, ?, ?)").bind(mailboxId, p.address.toLowerCase(), id, t),
        ];
      }),
    );
  }

  /** A contact written by hand. Returns its id; throws (UNIQUE) if an address is in a contact of this mailbox already. */
  static async create(mailboxId: string, f: ContactFields, by: Author): Promise<string> {
    const t = now();
    const id = newId();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO contacts (id, mailbox_id, name, search, phone, company, company_search, note, created_by, created_by_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(id, mailboxId, f.name, searchName(f.name), f.phone, f.company, searchName(f.company), f.note, by.id, by.name, t, t),
      ...f.emails.map((e) => env.DB.prepare("INSERT INTO contact_addresses (mailbox_id, email, contact_id, created_at) VALUES (?, ?, ?, ?)").bind(mailboxId, e, id, t)),
    ]);
    return id;
  }

  /**
   * Changes the fields given and leaves the others as they are now, whatever was read before. `emails` are all the addresses
   * it keeps: new ones are added, the others go. All or nothing: throws (UNIQUE) if another contact has one of them,
   * ContactsChanged if the contact is gone.
   */
  static async update(contact: { id: string; mailbox_id: string }, f: Partial<ContactFields>): Promise<void> {
    const t = now();
    const set: [string, string | number][] = [["updated_at", t]];
    if (f.name !== undefined) set.push(["name", f.name], ["search", searchName(f.name)]);
    if (f.phone !== undefined) set.push(["phone", f.phone]);
    if (f.company !== undefined) set.push(["company", f.company], ["company_search", searchName(f.company)]);
    if (f.note !== undefined) set.push(["note", f.note]);
    const emails = JSON.stringify(f.emails ?? []);
    await unlessChanged([
      stopIf(GONE, contact.id),
      env.DB.prepare(`UPDATE contacts SET ${set.map(([column]) => `${column} = ?`).join(", ")} WHERE id = ?`).bind(...set.map(([, v]) => v), contact.id),
      ...(f.emails
        ? [
            env.DB.prepare("DELETE FROM contact_addresses WHERE contact_id = ? AND lower(email) NOT IN (SELECT value FROM json_each(?))").bind(contact.id, emails),
            env.DB.prepare(
              `INSERT INTO contact_addresses (mailbox_id, email, contact_id, created_at)
               SELECT ?1, value, ?2, ?3 FROM json_each(?4) WHERE value NOT IN (SELECT lower(email) FROM contact_addresses WHERE contact_id = ?2)`,
            ).bind(contact.mailbox_id, contact.id, t, emails),
          ]
        : []),
    ]);
  }

  /** The contact and its addresses. The emails stay. */
  static async remove(id: string): Promise<void> {
    await env.DB.prepare("DELETE FROM contacts WHERE id = ?").bind(id).run();
  }

  /**
   * Two contacts become one: `keep` gets the fields given and the other's addresses, after its own, and the other goes. The
   * addresses move before it does, or they would go with it. Throws ContactsChanged if either isn't as it was read any more
   * (the fields given come from there: a merge the other way would lose both, an edit would be lost), or if together they
   * have too many addresses by now.
   */
  static async merge(keep: Merged, other: Merged, f: Omit<ContactFields, "emails">): Promise<void> {
    const t = now();
    await unlessChanged([
      ...[keep, other].map((c) => stopIf("NOT EXISTS (SELECT 1 FROM contacts WHERE id = ? AND name = ? AND phone = ? AND company = ? AND note = ?)", c.id, c.name, c.phone, c.company, c.note)),
      stopIf("(SELECT COUNT(*) FROM contact_addresses WHERE contact_id IN (?, ?)) > ?", keep.id, other.id, CONTACT_EMAILS_MAX),
      env.DB.prepare("UPDATE contact_addresses SET contact_id = ?, created_at = ? WHERE contact_id = ?").bind(keep.id, t, other.id),
      env.DB.prepare("UPDATE contacts SET name = ?, search = ?, phone = ?, company = ?, company_search = ?, note = ?, updated_at = ? WHERE id = ?").bind(
        f.name,
        searchName(f.name),
        f.phone,
        f.company,
        searchName(f.company),
        f.note,
        t,
        keep.id,
      ),
      env.DB.prepare("DELETE FROM contacts WHERE id = ?").bind(other.id),
    ]);
  }

  /**
   * Keeps people from a file: `added` as new contacts, `completed` as what existing ones didn't have (a field already
   * filled stays as it is). However many there are, a few statements, all or nothing. Throws if it isn't as it was read any
   * more: (UNIQUE) an address was saved in between, or ContactsChanged.
   */
  static async importPeople(mailboxId: string, added: FilePerson[], completed: Completed[], by: Author): Promise<void> {
    const t = now();
    const contacts = added.map((p) => ({ ...p, id: newId(), search: searchName(p.name), companySearch: searchName(p.company) }));
    const emails = [...contacts, ...completed].flatMap((p) => p.emails.map((email) => ({ email, id: p.id })));
    const filled = completed.map(({ id, phone, company, note }) => ({ id, phone, company, note, companySearch: searchName(company) }));
    const of = (key: string) => `json_extract(value, '$.${key}')`;
    await unlessChanged([
      // As many addresses, and the same fields empty, as when it was decided what each gets.
      stopIf(
        `EXISTS (SELECT 1 FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = ${of("id")} AND (c.phone <> '') = ${of("phone")} AND (c.company <> '') = ${of("company")}
           AND (c.note <> '') = ${of("note")} AND (SELECT COUNT(*) FROM contact_addresses a WHERE a.contact_id = c.id) = ${of("addresses")}))`,
        JSON.stringify(completed.map((p) => ({ id: p.id, ...p.was }))),
      ),
      env.DB.prepare(
        `INSERT INTO contacts (id, mailbox_id, name, search, phone, company, company_search, note, created_by, created_by_name, created_at, updated_at)
         SELECT ${of("id")}, ?1, ${["name", "search", "phone", "company", "companySearch", "note"].map(of).join(", ")}, ?2, ?3, ?4, ?4 FROM json_each(?5)`,
      ).bind(mailboxId, by.id, by.name, t, JSON.stringify(contacts)),
      env.DB.prepare(`INSERT INTO contact_addresses (mailbox_id, email, contact_id, created_at) SELECT ?1, ${of("email")}, ${of("id")}, ?2 FROM json_each(?3)`).bind(mailboxId, t, JSON.stringify(emails)),
      env.DB.prepare(
        `UPDATE contacts SET phone = CASE contacts.phone WHEN '' THEN p.phone ELSE contacts.phone END,
           company_search = CASE contacts.company WHEN '' THEN p.companySearch ELSE contacts.company_search END,
           company = CASE contacts.company WHEN '' THEN p.company ELSE contacts.company END,
           note = CASE contacts.note WHEN '' THEN p.note ELSE contacts.note END, updated_at = ?1
         FROM (SELECT ${["id", "phone", "company", "companySearch", "note"].map((k) => `${of(k)} AS ${k}`).join(", ")} FROM json_each(?2)) p
         WHERE contacts.id = p.id AND contacts.mailbox_id = ?3`,
      ).bind(t, JSON.stringify(filled), mailboxId),
    ]);
  }

  /** Gives a contact one more address; throws (UNIQUE) if a contact of its mailbox has it already, ContactsChanged if it's full or gone. */
  static async addAddress(contact: { id: string; mailbox_id: string }, email: string): Promise<void> {
    const t = now();
    await unlessChanged([
      stopIf(GONE, contact.id),
      stopIf("(SELECT COUNT(*) FROM contact_addresses WHERE contact_id = ?) >= ?", contact.id, CONTACT_EMAILS_MAX),
      env.DB.prepare("INSERT INTO contact_addresses (mailbox_id, email, contact_id, created_at) VALUES (?, ?, ?, ?)").bind(contact.mailbox_id, email.toLowerCase(), contact.id, t),
      env.DB.prepare("UPDATE contacts SET updated_at = ? WHERE id = ?").bind(t, contact.id),
    ]);
  }

  /** Keeps who a sent message went to, for their contact's page. A statement: it runs with the one that keeps the sent copy, after it. */
  static sentTo(messageId: string, people: Addr[]): D1PreparedStatement {
    const emails = [...new Set(people.map((p) => p.address.toLowerCase()))];
    return env.DB.prepare("INSERT INTO sent_to (email, message_id) SELECT value, ? FROM json_each(?)").bind(messageId, JSON.stringify(emails));
  }

  /** Remembers who a message went to, to suggest them later. A statement: it runs with the one that keeps the sent copy. */
  static rememberRecipients(mailboxId: string, people: Addr[]): D1PreparedStatement {
    return env.DB.prepare(
      `INSERT INTO written_to (mailbox_id, email, name, last_at)
       SELECT ?1, lower(json_extract(value, '$.address')), MAX(COALESCE(json_extract(value, '$.name'), '')), ?2 FROM json_each(?3) WHERE true GROUP BY 2
       ON CONFLICT (mailbox_id, email) DO UPDATE SET last_at = excluded.last_at, name = CASE excluded.name WHEN '' THEN name ELSE excluded.name END`,
    ).bind(mailboxId, now(), JSON.stringify(people));
  }

  /** Who sees a mailbox's contacts besides those who can open it. `userIds` only counts for "people"; otherwise none is kept. */
  static async setViewers(id: string, who: ContactsFor, userIds: string[]): Promise<void> {
    await env.DB.batch([
      env.DB.prepare("UPDATE mailboxes SET contacts_for = ? WHERE id = ?").bind(who, id),
      env.DB.prepare("DELETE FROM contact_viewers WHERE mailbox_id = ?").bind(id),
      ...(who === "people" ? userIds : []).map((uid) =>
        env.DB.prepare("INSERT OR IGNORE INTO contact_viewers (mailbox_id, user_id) SELECT ?, id FROM users WHERE id = ?").bind(id, uid),
      ),
    ]);
  }

}
