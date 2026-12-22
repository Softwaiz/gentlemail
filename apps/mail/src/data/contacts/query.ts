import { env } from "cloudflare:workers";
import type { User } from "@/lib/auth";
import { foldName } from "@/lib/contacts";
import type { Addr } from "@/lib/util";
import { type Mailboxes, exists, likeText, rows } from "../rows";

/*
 * Everything read about contacts: the webmail's pages and actions read through ContactQuery alone. Writes are in
 * mutation.ts; who sees a mailbox's contacts is set by admins (AdminQuery, AdminMutation).
 *
 * Every method takes the person asking, and its SQL only finds what they may see. Whether they may use the mailbox they
 * write to is for the action to check. So never add "use server" to this file: browsers could then choose who is asking.
 */

export type Contact = {
  id: string;
  mailbox_id: string;
  name: string;
  phone: string;
  company: string;
  note: string;
  created_by_name: string;
  created_at: number;
  updated_at: number;
};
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

/** The mailboxes a person can open, for `column IN (…)`. */
function openable(user: User): Mailboxes {
  if (user.role === "admin") return { sql: "SELECT id FROM mailboxes", binds: [] };
  return { sql: "SELECT mailbox_id FROM mailbox_members WHERE user_id = ?", binds: [user.id] };
}

/** The mailboxes whose contacts a person sees: those they can open, and those opened to them by an admin. */
function visible(user: User): Mailboxes {
  const open = openable(user);
  if (user.role === "admin") return open;
  return {
    sql: `${open.sql}
      UNION SELECT id FROM mailboxes WHERE contacts_for = 'everyone'
      UNION SELECT v.mailbox_id FROM contact_viewers v JOIN mailboxes m ON m.id = v.mailbox_id WHERE m.contacts_for = 'people' AND v.user_id = ?`,
    binds: [...open.binds, user.id],
  };
}

/** A contact's addresses in the order they were added, the first being the one to write to. */
const EMAILS = "(SELECT GROUP_CONCAT(email, ', ') FROM (SELECT a.email FROM contact_addresses a WHERE a.contact_id = c.id ORDER BY a.created_at, a.rowid))";

const COLUMNS = "c.id, c.mailbox_id, c.name, c.phone, c.company, c.note, c.created_by_name, c.created_at, c.updated_at";

/** A contact `c` found by what's typed: a word of the name or of the company, or an address, starts with it. */
const typedMatch = (q: string) => ({
  sql: `(c.search LIKE ? ESCAPE '\\' OR c.company_search LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM contact_addresses a WHERE a.contact_id = c.id AND a.email LIKE ? ESCAPE '\\'))`,
  binds: [`% ${likeText(foldName(q))}%`, `% ${likeText(foldName(q))}%`, `${likeText(q)}%`],
});

const FULL = `SELECT ${COLUMNS}, b.address AS mailbox_address, COALESCE(${EMAILS}, '') AS emails FROM contacts c JOIN mailboxes b ON b.id = c.mailbox_id`;

export class ContactQuery {
  /** A contact this person sees, or null. */
  static async contact(user: User, id: string): Promise<Contact | null> {
    const scope = visible(user);
    return env.DB.prepare(`SELECT ${COLUMNS} FROM contacts c WHERE c.id = ? AND c.mailbox_id IN (${scope.sql})`)
      .bind(id, ...scope.binds)
      .first<Contact>();
  }

  /** A contact this person may change: one of a mailbox they can open. Seeing it isn't enough. */
  static async editableContact(user: User, id: string): Promise<Contact | null> {
    const scope = openable(user);
    return env.DB.prepare(`SELECT ${COLUMNS} FROM contacts c WHERE c.id = ? AND c.mailbox_id IN (${scope.sql})`)
      .bind(id, ...scope.binds)
      .first<Contact>();
  }

  /**
   * A mailbox's contacts by name, for someone who can open it, and how many there are in all. With something typed: a word
   * of the name or of the company, or an address, starts with it.
   */
  static async list(user: User, mailboxId: string, typed: string, limit: number): Promise<{ contacts: ContactRow[]; total: number }> {
    const scope = openable(user);
    const q = typed.trim();
    const match = q ? typedMatch(q) : null;
    const where = `c.mailbox_id = ? AND c.mailbox_id IN (${scope.sql})${match ? ` AND ${match.sql}` : ""}`;
    const binds = [mailboxId, ...scope.binds, ...(match?.binds ?? [])];
    const [found, count] = await env.DB.batch([
      env.DB.prepare(`SELECT c.id, c.name, c.company, COALESCE(${EMAILS}, '') AS emails FROM contacts c WHERE ${where} ORDER BY c.search, c.id LIMIT ?`).bind(...binds, limit),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM contacts c WHERE ${where}`).bind(...binds),
    ]);
    return { contacts: found.results as ContactRow[], total: (count.results as { n: number }[])[0].n };
  }

  /** The addresses of a contact this person sees, the first added first. */
  static async addresses(user: User, contactId: string): Promise<string[]> {
    const scope = visible(user);
    const found = await rows<{ email: string }>(
      env.DB.prepare(`SELECT email FROM contact_addresses WHERE contact_id = ? AND mailbox_id IN (${scope.sql}) ORDER BY created_at, rowid`).bind(contactId, ...scope.binds),
    );
    return found.map((r) => r.email);
  }

  /**
   * The conversations with a contact, newest first: mail from any of their addresses, and mail sent to them. Only in the
   * mailboxes this person can open, whoever the contact belongs to, and never from Trash.
   */
  static async exchanged(user: User, contactId: string, limit: number): Promise<Exchange[]> {
    const [seen, open] = [visible(user), openable(user)];
    const columns = "m.mailbox_id, m.thread_id, m.folder, m.direction, m.subject, m.snippet, m.date, m.is_read, m.has_attachments";
    return rows<Exchange>(
      env.DB.prepare(
        `WITH theirs AS (SELECT email FROM contact_addresses WHERE contact_id = ? AND mailbox_id IN (${seen.sql})),
              open AS (${open.sql}),
              mail AS (
                SELECT ${columns} FROM theirs t CROSS JOIN messages m ON m.from_addr = t.email COLLATE NOCASE
                WHERE m.direction = 'in' AND m.folder != 'trash' AND m.mailbox_id IN (SELECT * FROM open)
                UNION ALL
                SELECT ${columns} FROM theirs t CROSS JOIN sent_to s ON s.email = t.email CROSS JOIN messages m ON m.id = s.message_id
                WHERE m.folder != 'trash' AND m.mailbox_id IN (SELECT * FROM open)
              )
         SELECT m.mailbox_id, b.address AS mailbox_address, m.thread_id, m.folder, m.direction, m.subject, m.snippet, MAX(m.date) AS date, m.is_read, m.has_attachments
         FROM mail m JOIN mailboxes b ON b.id = m.mailbox_id
         GROUP BY m.mailbox_id, m.thread_id ORDER BY MAX(m.date) DESC LIMIT ?`,
      ).bind(contactId, ...seen.binds, ...open.binds, limit),
    );
  }

  /** Which of these addresses are contacts in this mailbox already. The addresses go as one value: there can be many. */
  static async savedAddresses(user: User, mailboxId: string, emails: string[]): Promise<SavedAddress[]> {
    if (!emails.length) return [];
    const scope = openable(user);
    return rows<SavedAddress>(
      env.DB.prepare(
        `SELECT a.email, a.contact_id, c.name FROM contact_addresses a JOIN contacts c ON c.id = a.contact_id
         WHERE a.mailbox_id = ? AND a.mailbox_id IN (${scope.sql}) AND a.email IN (SELECT value FROM json_each(?))`,
      ).bind(mailboxId, ...scope.binds, JSON.stringify(emails.map((e) => e.toLowerCase()))),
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
    const scope = openable(user);
    return rows<{ id: string; name: string; emails: string }>(
      env.DB.prepare(
        `SELECT c.id, c.name, (SELECT GROUP_CONCAT(a.email, ', ') FROM contact_addresses a WHERE a.contact_id = c.id) AS emails
         FROM contacts c
         WHERE c.mailbox_id = ? AND c.mailbox_id IN (${scope.sql}) AND (c.search LIKE ? ESCAPE '\\'
           OR EXISTS (SELECT 1 FROM contact_addresses a WHERE a.contact_id = c.id AND a.email LIKE ? ESCAPE '\\'))
         ORDER BY c.search LIMIT ?`,
      ).bind(mailboxId, ...scope.binds, `% ${likeText(foldName(typed))}%`, `${likeText(typed)}%`, limit),
    );
  }

  /**
   * Who a recipient being typed could be: contacts this person sees first, then addresses written to from the mailboxes
   * they can open. One address comes once.
   */
  static async suggestions(user: User, typed: string, limit = 8): Promise<Suggestion[]> {
    const q = typed.trim();
    if (!q) return [];
    const [seen, open] = [visible(user), openable(user)];
    const name = `% ${likeText(foldName(q))}%`;
    const email = `${likeText(q)}%`;
    const [contacts, written] = await env.DB.batch<{ name: string; email: string; contactId: string | null }>([
      env.DB.prepare(
        `SELECT c.name, a.email, MIN(c.id) AS contactId FROM contacts c JOIN contact_addresses a ON a.contact_id = c.id
         WHERE c.mailbox_id IN (${seen.sql}) AND (c.search LIKE ? ESCAPE '\\' OR a.email LIKE ? ESCAPE '\\')
         GROUP BY a.email ORDER BY c.search, a.email LIMIT ?`,
      ).bind(...seen.binds, name, email, limit),
      env.DB.prepare(
        `SELECT w.name, w.email, NULL AS contactId, MAX(w.last_at) AS last_at FROM written_to w
         WHERE w.mailbox_id IN (${open.sql}) AND (w.email LIKE ? ESCAPE '\\' OR ' ' || w.name LIKE ? ESCAPE '\\')
           AND NOT EXISTS (SELECT 1 FROM contact_addresses a WHERE a.email = w.email AND a.mailbox_id IN (${seen.sql}))
         GROUP BY w.email ORDER BY last_at DESC LIMIT ?`,
      ).bind(...open.binds, email, `% ${likeText(q)}%`, ...seen.binds, limit),
    ]);
    return [...contacts.results, ...written.results].slice(0, limit).map(({ name, email, contactId }) => ({ name, email, contactId }));
  }

  /**
   * The contacts of a mailbox that people in a file may already be: those with one of their addresses, and those without any
   * whose name is one of theirs. For someone who can open it. Both lists go as one value each: they can be long.
   */
  static async alreadyThere(user: User, mailboxId: string, emails: string[], searches: string[]): Promise<{ byEmail: Map<string, string>; contacts: Map<string, KnownContact> }> {
    const scope = openable(user);
    const [withAddress, nameless] = await env.DB.batch([
      env.DB.prepare(
        `SELECT a.email, c.id, c.search, c.phone, c.company, c.note, (SELECT COUNT(*) FROM contact_addresses x WHERE x.contact_id = c.id) AS addresses
         FROM contact_addresses a JOIN contacts c ON c.id = a.contact_id
         WHERE a.mailbox_id = ? AND a.mailbox_id IN (${scope.sql}) AND a.email IN (SELECT value FROM json_each(?))`,
      ).bind(mailboxId, ...scope.binds, JSON.stringify(emails)),
      env.DB.prepare(
        `SELECT c.id, c.search, c.phone, c.company, c.note, 0 AS addresses FROM contacts c
         WHERE c.mailbox_id = ? AND c.mailbox_id IN (${scope.sql}) AND c.search IN (SELECT value FROM json_each(?))
           AND NOT EXISTS (SELECT 1 FROM contact_addresses a WHERE a.contact_id = c.id)`,
      ).bind(mailboxId, ...scope.binds, JSON.stringify(searches)),
    ]);
    const found = withAddress.results as (KnownContact & { email: string })[];
    return {
      byEmail: new Map(found.map((c) => [c.email.toLowerCase(), c.id])),
      contacts: new Map([...found, ...(nameless.results as KnownContact[])].map((c) => [c.id, c])),
    };
  }

  /** A mailbox's contacts to write in a file, `size` at a time from the one after `after`, for someone who can open it. */
  static async toExport(user: User, mailboxId: string, after: string, size: number): Promise<{ id: string; name: string; phone: string; company: string; note: string; emails: string }[]> {
    const scope = openable(user);
    return rows(
      env.DB.prepare(
        `SELECT c.id, c.name, c.phone, c.company, c.note, COALESCE(${EMAILS}, '') AS emails FROM contacts c
         WHERE c.mailbox_id = ? AND c.mailbox_id IN (${scope.sql}) AND c.id > ? ORDER BY c.id LIMIT ?`,
      ).bind(mailboxId, ...scope.binds, after, size),
    );
  }

  /** The most addresses one contact of a mailbox has. */
  static async mostAddresses(mailboxId: string): Promise<number> {
    const found = await env.DB.prepare("SELECT COUNT(*) AS n FROM contact_addresses WHERE mailbox_id = ? GROUP BY contact_id ORDER BY n DESC LIMIT 1").bind(mailboxId).first<{ n: number }>();
    return found?.n ?? 0;
  }

  /**
   * Contacts for a program or an AI assistant, by name, and how many there are in all. `mailboxes`: those whose contacts it
   * may read. `q` as in list(); `email`: the one with exactly this address.
   */
  static async page(mailboxes: Mailboxes, f: { mailboxId?: string; q?: string; email?: string; page: number; limit: number }): Promise<{ contacts: FullContact[]; total: number }> {
    const where = [`c.mailbox_id IN (${mailboxes.sql})`];
    const binds: (string | number)[] = [...mailboxes.binds];
    if (f.mailboxId) {
      where.push("c.mailbox_id = ?");
      binds.push(f.mailboxId);
    }
    if (f.q) {
      const found = typedMatch(f.q);
      where.push(found.sql);
      binds.push(...found.binds);
    }
    if (f.email) {
      where.push("c.id IN (SELECT contact_id FROM contact_addresses WHERE email = ?)");
      binds.push(f.email);
    }
    const [found, count] = await env.DB.batch([
      env.DB.prepare(`${FULL} WHERE ${where.join(" AND ")} ORDER BY c.search, c.id LIMIT ? OFFSET ?`).bind(...binds, f.limit, (f.page - 1) * f.limit),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM contacts c WHERE ${where.join(" AND ")}`).bind(...binds),
    ]);
    return { contacts: found.results as FullContact[], total: (count.results as { n: number }[])[0].n };
  }

  /** One of the contacts of these mailboxes, or null. */
  static async among(mailboxes: Mailboxes, id: string): Promise<FullContact | null> {
    return env.DB.prepare(`${FULL} WHERE c.id = ? AND c.mailbox_id IN (${mailboxes.sql})`)
      .bind(id, ...mailboxes.binds)
      .first<FullContact>();
  }

  /** Who has one of these addresses in a mailbox, if anyone: for a write that already checked it may use the mailbox. */
  static async holders(mailboxId: string, emails: string[]): Promise<SavedAddress[]> {
    return rows<SavedAddress>(
      env.DB.prepare(
        `SELECT a.email, a.contact_id, c.name FROM contact_addresses a JOIN contacts c ON c.id = a.contact_id
         WHERE a.mailbox_id = ? AND a.email IN (SELECT value FROM json_each(?))`,
      ).bind(mailboxId, JSON.stringify(emails)),
    );
  }

  static async addressSaved(mailboxId: string, email: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM contact_addresses WHERE mailbox_id = ? AND email = ?").bind(mailboxId, email));
  }

  /* ---------- Who else sees a mailbox's contacts ---------- */

  /** Every user who can't open this mailbox, and whether each was ticked to see its contacts. */
  static async viewers(id: string): Promise<{ id: string; name: string; email: string; sees: number }[]> {
    return rows<{ id: string; name: string; email: string; sees: number }>(
      env.DB.prepare(
        `SELECT u.id, u.name, u.email, EXISTS(SELECT 1 FROM contact_viewers v WHERE v.user_id = u.id AND v.mailbox_id = ?1) AS sees
         FROM users u WHERE u.role != 'admin' AND NOT EXISTS (SELECT 1 FROM mailbox_members mm WHERE mm.user_id = u.id AND mm.mailbox_id = ?1)
         ORDER BY u.name`,
      ).bind(id),
    );
  }

}
