import { eq, type SQL, sql } from "drizzle-orm";
import type { FilePerson } from "@/lib/contacts/files";
import { CONTACT_EMAILS_MAX, type ContactsFor, searchName } from "@/lib/contacts";
import { type Addr, newId, now } from "@/lib/util";
import { batch, db, statement } from "../db";
import { databaseMessage } from "../errors";
import { contactAddresses, contactViewers, contacts, mailboxes, users, writtenTo } from "../schema";

/*
 * Everything written about contacts. Called only from server actions, which check that the person can open the mailbox,
 * check what was typed and choose the message shown. Nothing here does, so never add "use server" to this file: browsers
 * could then call these directly. Reads are in query.ts.
 *
 * The writes that stop themselves (stopIf), and those that take a list as one JSON value, are SQL: Drizzle's builder can't
 * write them.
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
const stopIf = (condition: SQL) =>
  sql`INSERT INTO contacts (id, mailbox_id, name, search, created_by_name, created_at, updated_at) SELECT '', NULL, '', '', '', 0, 0 WHERE ${condition}`;
async function unlessChanged(statements: Parameters<typeof batch>[0]): Promise<void> {
  try {
    await batch(statements);
  } catch (e) {
    throw /NOT NULL constraint failed: contacts\.mailbox_id/i.test(databaseMessage(e)) ? new ContactsChanged() : e;
  }
}

/** True once a contact is gone: deleted, or merged into another. */
const gone = (id: string) => sql`NOT EXISTS (SELECT 1 FROM contacts WHERE id = ${id})`;

/** A value of a JSON item, in `json_each`. */
const of = (key: string) => sql.raw(`json_extract(value, '$.${key}')`);

export class ContactMutation {
  /** One contact per person, all or none; throws (UNIQUE) if an address is in a contact of this mailbox already. */
  static async addContacts(mailboxId: string, people: Addr[], by: Author): Promise<void> {
    const t = now();
    const [first, ...rest] = people.flatMap((p) => {
      const id = newId();
      return [
        db.insert(contacts).values({ id, mailbox_id: mailboxId, name: p.name, search: searchName(p.name), created_by: by.id, created_by_name: by.name, created_at: t, updated_at: t }),
        db.insert(contactAddresses).values({ mailbox_id: mailboxId, email: p.address.toLowerCase(), contact_id: id, created_at: t }),
      ];
    });
    if (first) await db.batch([first, ...rest]);
  }

  /** A contact written by hand. Returns its id; throws (UNIQUE) if an address is in a contact of this mailbox already. */
  static async create(mailboxId: string, f: ContactFields, by: Author): Promise<string> {
    const t = now();
    const id = newId();
    await db.batch([
      db.insert(contacts).values({
        id,
        mailbox_id: mailboxId,
        name: f.name,
        search: searchName(f.name),
        phone: f.phone,
        company: f.company,
        company_search: searchName(f.company),
        note: f.note,
        created_by: by.id,
        created_by_name: by.name,
        created_at: t,
        updated_at: t,
      }),
      ...f.emails.map((e) => db.insert(contactAddresses).values({ mailbox_id: mailboxId, email: e, contact_id: id, created_at: t })),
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
    const emails = JSON.stringify(f.emails ?? []);
    await unlessChanged([
      stopIf(gone(contact.id)),
      db
        .update(contacts)
        .set({
          updated_at: t,
          ...(f.name !== undefined && { name: f.name, search: searchName(f.name) }),
          ...(f.phone !== undefined && { phone: f.phone }),
          ...(f.company !== undefined && { company: f.company, company_search: searchName(f.company) }),
          ...(f.note !== undefined && { note: f.note }),
        })
        .where(eq(contacts.id, contact.id)),
      ...(f.emails
        ? [
            sql`DELETE FROM contact_addresses WHERE contact_id = ${contact.id} AND lower(email) NOT IN (SELECT value FROM json_each(${emails}))`,
            sql`INSERT INTO contact_addresses (mailbox_id, email, contact_id, created_at)
                SELECT ${contact.mailbox_id}, value, ${contact.id}, ${t} FROM json_each(${emails})
                WHERE value NOT IN (SELECT lower(email) FROM contact_addresses WHERE contact_id = ${contact.id})`,
          ]
        : []),
    ]);
  }

  /** The contact and its addresses. The emails stay. */
  static async remove(id: string): Promise<void> {
    await db.delete(contacts).where(eq(contacts.id, id));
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
      ...[keep, other].map((c) =>
        stopIf(sql`NOT EXISTS (SELECT 1 FROM contacts WHERE id = ${c.id} AND name = ${c.name} AND phone = ${c.phone} AND company = ${c.company} AND note = ${c.note})`),
      ),
      stopIf(sql`(SELECT COUNT(*) FROM contact_addresses WHERE contact_id IN (${keep.id}, ${other.id})) > ${CONTACT_EMAILS_MAX}`),
      db.update(contactAddresses).set({ contact_id: keep.id, created_at: t }).where(eq(contactAddresses.contact_id, other.id)),
      db
        .update(contacts)
        .set({ name: f.name, search: searchName(f.name), phone: f.phone, company: f.company, company_search: searchName(f.company), note: f.note, updated_at: t })
        .where(eq(contacts.id, keep.id)),
      db.delete(contacts).where(eq(contacts.id, other.id)),
    ]);
  }

  /**
   * Keeps people from a file: `added` as new contacts, `completed` as what existing ones didn't have (a field already
   * filled stays as it is). However many there are, a few statements, all or nothing. Throws if it isn't as it was read any
   * more: (UNIQUE) an address was saved in between, or ContactsChanged.
   */
  static async importPeople(mailboxId: string, added: FilePerson[], completed: Completed[], by: Author): Promise<void> {
    const t = now();
    const people = added.map((p) => ({ ...p, id: newId(), search: searchName(p.name), companySearch: searchName(p.company) }));
    const emails = [...people, ...completed].flatMap((p) => p.emails.map((email) => ({ email, id: p.id })));
    const filled = completed.map(({ id, phone, company, note }) => ({ id, phone, company, note, companySearch: searchName(company) }));
    const values = (...keys: string[]) => sql.join(keys.map(of), sql`, `);
    await unlessChanged([
      // As many addresses, and the same fields empty, as when it was decided what each gets.
      stopIf(
        sql`EXISTS (SELECT 1 FROM json_each(${JSON.stringify(completed.map((p) => ({ id: p.id, ...p.was })))})
            WHERE NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = ${of("id")} AND (c.phone <> '') = ${of("phone")} AND (c.company <> '') = ${of("company")}
              AND (c.note <> '') = ${of("note")} AND (SELECT COUNT(*) FROM contact_addresses a WHERE a.contact_id = c.id) = ${of("addresses")}))`,
      ),
      sql`INSERT INTO contacts (id, mailbox_id, name, search, phone, company, company_search, note, created_by, created_by_name, created_at, updated_at)
          SELECT ${of("id")}, ${mailboxId}, ${values("name", "search", "phone", "company", "companySearch", "note")}, ${by.id}, ${by.name}, ${t}, ${t}
          FROM json_each(${JSON.stringify(people)})`,
      sql`INSERT INTO contact_addresses (mailbox_id, email, contact_id, created_at)
          SELECT ${mailboxId}, ${of("email")}, ${of("id")}, ${t} FROM json_each(${JSON.stringify(emails)})`,
      sql`UPDATE contacts SET phone = CASE contacts.phone WHEN '' THEN p.phone ELSE contacts.phone END,
            company_search = CASE contacts.company WHEN '' THEN p.companySearch ELSE contacts.company_search END,
            company = CASE contacts.company WHEN '' THEN p.company ELSE contacts.company END,
            note = CASE contacts.note WHEN '' THEN p.note ELSE contacts.note END, updated_at = ${t}
          FROM (SELECT ${sql.join(
            ["id", "phone", "company", "companySearch", "note"].map((k) => sql`${of(k)} AS ${sql.raw(k)}`),
            sql`, `,
          )} FROM json_each(${JSON.stringify(filled)})) p
          WHERE contacts.id = p.id AND contacts.mailbox_id = ${mailboxId}`,
    ]);
  }

  /** Gives a contact one more address; throws (UNIQUE) if a contact of its mailbox has it already, ContactsChanged if it's full or gone. */
  static async addAddress(contact: { id: string; mailbox_id: string }, email: string): Promise<void> {
    const t = now();
    await unlessChanged([
      stopIf(gone(contact.id)),
      stopIf(sql`(SELECT COUNT(*) FROM contact_addresses WHERE contact_id = ${contact.id}) >= ${CONTACT_EMAILS_MAX}`),
      db.insert(contactAddresses).values({ mailbox_id: contact.mailbox_id, email: email.toLowerCase(), contact_id: contact.id, created_at: t }),
      db.update(contacts).set({ updated_at: t }).where(eq(contacts.id, contact.id)),
    ]);
  }

  /** Remembers who a message went to, to suggest them later. A statement: it runs with the one that keeps the sent copy. */
  static rememberRecipients(mailboxId: string, people: Addr[]): D1PreparedStatement {
    return statement(
      sql`INSERT INTO ${writtenTo} (mailbox_id, email, name, last_at)
          SELECT ${mailboxId}, lower(json_extract(value, '$.address')), MAX(COALESCE(json_extract(value, '$.name'), '')), ${now()}
          FROM json_each(${JSON.stringify(people)}) WHERE true GROUP BY 2
          ON CONFLICT (mailbox_id, email) DO UPDATE SET last_at = excluded.last_at, name = CASE excluded.name WHEN '' THEN name ELSE excluded.name END`,
    );
  }

  /** Who sees a mailbox's contacts besides those who can open it. `userIds` only counts for "people"; otherwise none is kept. */
  static async setViewers(id: string, who: ContactsFor, userIds: string[]): Promise<void> {
    await db.batch([
      db.update(mailboxes).set({ contacts_for: who }).where(eq(mailboxes.id, id)),
      db.delete(contactViewers).where(eq(contactViewers.mailbox_id, id)),
      ...(who === "people" ? userIds : []).map((uid) =>
        db
          .insert(contactViewers)
          .select(db.select({ mailbox_id: sql<string>`${id}`.as("mailbox_id"), user_id: users.id }).from(users).where(eq(users.id, uid)))
          .onConflictDoNothing(),
      ),
    ]);
  }
}
