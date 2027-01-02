import { and, eq, type SQL, sql } from "drizzle-orm";
import type { User } from "@/lib/auth";
import { foldName } from "@/lib/contacts";
import type { Addr } from "@/lib/util";
import { batch, db } from "../db";
import { openableBy } from "../mailboxes/query";
import { type Mailboxes, fragment, likeText } from "../rows";
import { contactAddresses, contacts } from "../schema";

/*
 * Everything read about contacts: the webmail's pages and actions read through ContactQuery alone. Writes are in
 * mutation.ts; who sees a mailbox's contacts is set by admins (AdminQuery, AdminMutation).
 *
 * Every method takes the person asking, and its SQL only finds what they may see. Whether they may use the mailbox they
 * write to is for the action to check. So never add "use server" to this file: browsers could then choose who is asking.
 *
 * Most of it is SQL through Drizzle's sql``: who sees which mailbox comes as SQL (openableBy, or lib/apikeys.ts for keys),
 * and the addresses are put together, searched and compared as lists, which reads better written out.
 */

export type Contact = Omit<typeof contacts.$inferSelect, "search" | "company_search" | "created_by">;
export type Suggestion = { name: string; email: string; /** Null: written to before, not saved. */ contactId: string | null };
export type ContactRow = { id: string; name: string; company: string; emails: string };
/** A conversation with a contact, by its latest message from or to them. */
export type Exchange = {
  mailbox_id: string;
  mailbox_address: string;
  thread_id: string;
  folder: string;
  direction: "in" | "out";
  subject: string;
  snippet: string;
  date: number;
  is_read: number;
  has_attachments: number;
};
export type SavedAddress = { email: string; contact_id: string; name: string };

export type KnownContact = { id: string; search: string; phone: string; company: string; note: string; addresses: number };

/** A contact as the API and AI assistants get it, with the address of its mailbox and its own separated by commas. */
export type FullContact = Contact & { mailbox_address: string; emails: string };

/** The mailboxes whose contacts a person sees: those they can open (MailboxQuery's rule), and those opened to them by an admin. */
function visible(user: User): Mailboxes {
  const open = openableBy(user);
  if (user.role === "admin") return open;
  return {
    sql: `${open.sql}
      UNION SELECT id FROM mailboxes WHERE contacts_for = 'everyone'
      UNION SELECT v.mailbox_id FROM contact_viewers v JOIN mailboxes m ON m.id = v.mailbox_id WHERE m.contacts_for = 'people' AND v.user_id = ?`,
    binds: [...open.binds, user.id],
  };
}

/** `column IN (the mailboxes given)`. */
const inside = (column: SQL, mailboxes: Mailboxes) => sql`${column} IN (${fragment(mailboxes)})`;

/** A contact's addresses in the order they were added, the first being the one to write to. */
const EMAILS = sql.raw("(SELECT GROUP_CONCAT(email, ', ') FROM (SELECT a.email FROM contact_addresses a WHERE a.contact_id = c.id ORDER BY a.created_at, a.rowid))");

const COLUMNS = sql.raw("c.id, c.mailbox_id, c.name, c.phone, c.company, c.note, c.created_by_name, c.created_at, c.updated_at");

/** A contact `c` found by what's typed: a word of the name or of the company, or an address, starts with it. */
const typedMatch = (q: string) => {
  const word = `% ${likeText(foldName(q))}%`;
  return sql`(c.search LIKE ${word} ESCAPE '\\' OR c.company_search LIKE ${word} ESCAPE '\\'
    OR EXISTS (SELECT 1 FROM contact_addresses a WHERE a.contact_id = c.id AND a.email LIKE ${`${likeText(q)}%`} ESCAPE '\\'))`;
};

const FULL = sql`SELECT ${COLUMNS}, b.address AS mailbox_address, COALESCE(${EMAILS}, '') AS emails FROM contacts c JOIN mailboxes b ON b.id = c.mailbox_id`;
const C_MAILBOX = sql.raw("c.mailbox_id");

export class ContactQuery {
  /** A contact this person sees, or null. */
  static async contact(user: User, id: string): Promise<Contact | null> {
    return (await db.get<Contact>(sql`SELECT ${COLUMNS} FROM contacts c WHERE c.id = ${id} AND ${inside(C_MAILBOX, visible(user))}`)) ?? null;
  }

  /** A contact this person may change: one of a mailbox they can open. Seeing it isn't enough. */
  static async editableContact(user: User, id: string): Promise<Contact | null> {
    return (await db.get<Contact>(sql`SELECT ${COLUMNS} FROM contacts c WHERE c.id = ${id} AND ${inside(C_MAILBOX, openableBy(user))}`)) ?? null;
  }

  /**
   * A mailbox's contacts by name, for someone who can open it, and how many there are in all. With something typed: a word
   * of the name or of the company, or an address, starts with it.
   */
  static async list(user: User, mailboxId: string, typed: string, limit: number): Promise<{ contacts: ContactRow[]; total: number }> {
    const q = typed.trim();
    const where = sql`c.mailbox_id = ${mailboxId} AND ${inside(C_MAILBOX, openableBy(user))}${q ? sql` AND ${typedMatch(q)}` : sql``}`;
    const [found, count] = await batch([
      sql`SELECT c.id, c.name, c.company, COALESCE(${EMAILS}, '') AS emails FROM contacts c WHERE ${where} ORDER BY c.search, c.id LIMIT ${limit}`,
      sql`SELECT COUNT(*) AS n FROM contacts c WHERE ${where}`,
    ]);
    return { contacts: found.results as ContactRow[], total: (count.results as { n: number }[])[0].n };
  }

  /** The addresses of a contact this person sees, the first added first. */
  static async addresses(user: User, contactId: string): Promise<string[]> {
    const found = await db
      .select({ email: contactAddresses.email })
      .from(contactAddresses)
      .where(and(eq(contactAddresses.contact_id, contactId), inside(sql`${contactAddresses.mailbox_id}`, visible(user))))
      .orderBy(contactAddresses.created_at, sql`rowid`);
    return found.map((r) => r.email);
  }

  /**
   * The conversations with a contact, newest first: mail from any of their addresses, and mail sent to them. Only in the
   * mailboxes this person can open, whoever the contact belongs to, and never from Trash.
   */
  static async exchanged(user: User, contactId: string, limit: number): Promise<Exchange[]> {
    const columns = sql.raw("m.mailbox_id, m.thread_id, m.folder, m.direction, m.subject, m.snippet, m.date, m.is_read, m.has_attachments");
    return db.all<Exchange>(
      sql`WITH theirs AS (SELECT email FROM contact_addresses WHERE contact_id = ${contactId} AND ${inside(sql.raw("mailbox_id"), visible(user))}),
              open AS (${fragment(openableBy(user))}),
              mail AS (
                SELECT ${columns} FROM theirs t CROSS JOIN messages m ON m.from_addr = t.email COLLATE NOCASE
                WHERE m.direction = 'in' AND m.folder != 'trash' AND m.mailbox_id IN (SELECT * FROM open)
                UNION ALL
                SELECT ${columns} FROM theirs t CROSS JOIN sent_to s ON s.email = t.email CROSS JOIN messages m ON m.id = s.message_id
                WHERE m.folder != 'trash' AND m.mailbox_id IN (SELECT * FROM open)
              )
         SELECT m.mailbox_id, b.address AS mailbox_address, m.thread_id, m.folder, m.direction, m.subject, m.snippet, MAX(m.date) AS date, m.is_read, m.has_attachments
         FROM mail m JOIN mailboxes b ON b.id = m.mailbox_id
         GROUP BY m.mailbox_id, m.thread_id ORDER BY MAX(m.date) DESC LIMIT ${limit}`,
    );
  }

  /** Which of these addresses are contacts in this mailbox already. The addresses go as one value: there can be many. */
  static async savedAddresses(user: User, mailboxId: string, emails: string[]): Promise<SavedAddress[]> {
    if (!emails.length) return [];
    return db.all<SavedAddress>(
      sql`SELECT a.email, a.contact_id, c.name FROM contact_addresses a JOIN contacts c ON c.id = a.contact_id
          WHERE a.mailbox_id = ${mailboxId} AND ${inside(sql.raw("a.mailbox_id"), openableBy(user))}
            AND a.email IN (SELECT value FROM json_each(${JSON.stringify(emails.map((e) => e.toLowerCase()))}))`,
    );
  }

  /** Who among these people isn't in this mailbox's contacts, once each, its own address aside. */
  static async unsaved(user: User, mailbox: { id: string; address: string }, people: Addr[]): Promise<Addr[]> {
    const left = new Map<string, Addr>();
    for (const p of people) {
      const address = p.address.toLowerCase();
      if (address !== mailbox.address.toLowerCase() && !left.get(address)?.name) left.set(address, { address, name: p.name });
    }
    for (const s of await ContactQuery.savedAddresses(user, mailbox.id, [...left.keys()])) left.delete(s.email.toLowerCase());
    return [...left.values()];
  }

  /** This mailbox's contacts, for someone who may add an address to them: a word of the name or an address starts with what's typed. */
  static async editableMatches(user: User, mailboxId: string, typed: string, limit = 8): Promise<{ id: string; name: string; emails: string }[]> {
    return db.all<{ id: string; name: string; emails: string }>(
      sql`SELECT c.id, c.name, (SELECT GROUP_CONCAT(a.email, ', ') FROM contact_addresses a WHERE a.contact_id = c.id) AS emails
          FROM contacts c
          WHERE c.mailbox_id = ${mailboxId} AND ${inside(C_MAILBOX, openableBy(user))} AND (c.search LIKE ${`% ${likeText(foldName(typed))}%`} ESCAPE '\\'
            OR EXISTS (SELECT 1 FROM contact_addresses a WHERE a.contact_id = c.id AND a.email LIKE ${`${likeText(typed)}%`} ESCAPE '\\'))
          ORDER BY c.search LIMIT ${limit}`,
    );
  }

  /**
   * Who a recipient being typed could be: contacts this person sees first, then addresses written to from the mailboxes
   * they can open. One address comes once.
   */
  static async suggestions(user: User, typed: string, limit = 8): Promise<Suggestion[]> {
    const q = typed.trim();
    if (!q) return [];
    const [seen, open] = [visible(user), openableBy(user)];
    const name = `% ${likeText(foldName(q))}%`;
    const email = `${likeText(q)}%`;
    type Found = { name: string; email: string; contactId: string | null };
    const [saved, written] = await batch([
      sql`SELECT c.name, a.email, MIN(c.id) AS contactId FROM contacts c JOIN contact_addresses a ON a.contact_id = c.id
            WHERE ${inside(C_MAILBOX, seen)} AND (c.search LIKE ${name} ESCAPE '\\' OR a.email LIKE ${email} ESCAPE '\\')
            GROUP BY a.email ORDER BY c.search, a.email LIMIT ${limit}`,
      sql`SELECT w.name, w.email, NULL AS contactId, MAX(w.last_at) AS last_at FROM written_to w
            WHERE ${inside(sql.raw("w.mailbox_id"), open)} AND (w.email LIKE ${email} ESCAPE '\\' OR ' ' || w.name LIKE ${`% ${likeText(q)}%`} ESCAPE '\\')
              AND NOT EXISTS (SELECT 1 FROM contact_addresses a WHERE a.email = w.email AND ${inside(sql.raw("a.mailbox_id"), seen)})
            GROUP BY w.email ORDER BY last_at DESC LIMIT ${limit}`,
    ]);
    return [...(saved.results as Found[]), ...(written.results as Found[])].slice(0, limit).map(({ name, email, contactId }) => ({ name, email, contactId }));
  }

  /**
   * The contacts of a mailbox that people in a file may already be: those with one of their addresses, and those without any
   * whose name is one of theirs. For someone who can open it. Both lists go as one value each: they can be long.
   */
  static async alreadyThere(user: User, mailboxId: string, emails: string[], searches: string[]): Promise<{ byEmail: Map<string, string>; contacts: Map<string, KnownContact> }> {
    const scope = openableBy(user);
    const [withAddress, without] = await batch([
      sql`SELECT a.email, c.id, c.search, c.phone, c.company, c.note, (SELECT COUNT(*) FROM contact_addresses x WHERE x.contact_id = c.id) AS addresses
            FROM contact_addresses a JOIN contacts c ON c.id = a.contact_id
            WHERE a.mailbox_id = ${mailboxId} AND ${inside(sql.raw("a.mailbox_id"), scope)} AND a.email IN (SELECT value FROM json_each(${JSON.stringify(emails)}))`,
      sql`SELECT c.id, c.search, c.phone, c.company, c.note, 0 AS addresses FROM contacts c
            WHERE c.mailbox_id = ${mailboxId} AND ${inside(C_MAILBOX, scope)} AND c.search IN (SELECT value FROM json_each(${JSON.stringify(searches)}))
              AND NOT EXISTS (SELECT 1 FROM contact_addresses a WHERE a.contact_id = c.id)`,
    ]);
    const found = withAddress.results as (KnownContact & { email: string })[];
    const nameless = without.results as KnownContact[];
    return {
      byEmail: new Map(found.map((c) => [c.email.toLowerCase(), c.id])),
      contacts: new Map([...found, ...nameless].map((c) => [c.id, c])),
    };
  }

  /** A mailbox's contacts to write in a file, `size` at a time from the one after `after`, for someone who can open it. */
  static async toExport(user: User, mailboxId: string, after: string, size: number): Promise<{ id: string; name: string; phone: string; company: string; note: string; emails: string }[]> {
    return db.all(
      sql`SELECT c.id, c.name, c.phone, c.company, c.note, COALESCE(${EMAILS}, '') AS emails FROM contacts c
          WHERE c.mailbox_id = ${mailboxId} AND ${inside(C_MAILBOX, openableBy(user))} AND c.id > ${after} ORDER BY c.id LIMIT ${size}`,
    );
  }

  /** The most addresses one contact of a mailbox has. */
  static async mostAddresses(mailboxId: string): Promise<number> {
    const found = await db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM contact_addresses WHERE mailbox_id = ${mailboxId} GROUP BY contact_id ORDER BY n DESC LIMIT 1`,
    );
    return found?.n ?? 0;
  }

  /**
   * Contacts for a program or an AI assistant, by name, and how many there are in all. `mailboxes`: those whose contacts it
   * may read. `q` as in list(); `email`: the one with exactly this address.
   */
  static async page(mailboxes: Mailboxes, f: { mailboxId?: string; q?: string; email?: string; page: number; limit: number }): Promise<{ contacts: FullContact[]; total: number }> {
    const where = sql.join(
      [
        inside(C_MAILBOX, mailboxes),
        ...(f.mailboxId ? [sql`c.mailbox_id = ${f.mailboxId}`] : []),
        ...(f.q ? [typedMatch(f.q)] : []),
        ...(f.email ? [sql`c.id IN (SELECT contact_id FROM contact_addresses WHERE email = ${f.email})`] : []),
      ],
      sql` AND `,
    );
    const [found, count] = await batch([
      sql`${FULL} WHERE ${where} ORDER BY c.search, c.id LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}`,
      sql`SELECT COUNT(*) AS n FROM contacts c WHERE ${where}`,
    ]);
    return { contacts: found.results as FullContact[], total: (count.results as { n: number }[])[0].n };
  }

  /** One of the contacts of these mailboxes, or null. */
  static async among(mailboxes: Mailboxes, id: string): Promise<FullContact | null> {
    return (await db.get<FullContact>(sql`${FULL} WHERE c.id = ${id} AND ${inside(C_MAILBOX, mailboxes)}`)) ?? null;
  }

  /** Who has one of these addresses in a mailbox, if anyone: for a write that already checked it may use the mailbox. */
  static async holders(mailboxId: string, emails: string[]): Promise<SavedAddress[]> {
    return db
      .select({ email: contactAddresses.email, contact_id: contactAddresses.contact_id, name: contacts.name })
      .from(contactAddresses)
      .innerJoin(contacts, eq(contacts.id, contactAddresses.contact_id))
      .where(and(eq(contactAddresses.mailbox_id, mailboxId), sql`${contactAddresses.email} IN (SELECT value FROM json_each(${JSON.stringify(emails)}))`));
  }

  static async addressSaved(mailboxId: string, email: string): Promise<boolean> {
    const row = await db
      .select({ email: contactAddresses.email })
      .from(contactAddresses)
      .where(and(eq(contactAddresses.mailbox_id, mailboxId), eq(contactAddresses.email, email)))
      .get();
    return !!row;
  }

  /* ---------- Who else sees a mailbox's contacts ---------- */

  /** Every user who can't open this mailbox, and whether each was ticked to see its contacts. */
  static async viewers(id: string): Promise<{ id: string; name: string; email: string; sees: number }[]> {
    return db.all<{ id: string; name: string; email: string; sees: number }>(
      sql`SELECT u.id, u.name, u.email, EXISTS(SELECT 1 FROM contact_viewers v WHERE v.user_id = u.id AND v.mailbox_id = ${id}) AS sees
          FROM users u WHERE u.role != 'admin' AND NOT EXISTS (SELECT 1 FROM mailbox_members mm WHERE mm.user_id = u.id AND mm.mailbox_id = ${id})
          ORDER BY u.name`,
    );
  }
}
