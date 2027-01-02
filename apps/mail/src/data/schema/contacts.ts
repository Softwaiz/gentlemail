import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { textNoCase } from "./columns.ts";
import { mailboxes } from "./mailboxes.ts";
import { users } from "./users.ts";

/** A mailbox's contacts (0024). */
export const contacts = sqliteTable(
  "contacts",
  {
    id: text().primaryKey(),
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    name: text().notNull(),
    search: text().notNull(), // the name in small letters, without accents, with a space before it
    phone: text().notNull().default(""),
    company: text().notNull().default(""),
    company_search: text().notNull().default(""), // the company, written as `search` is
    note: text().notNull().default(""),
    created_by: text().references(() => users.id, { onDelete: "set null" }),
    created_by_name: text().notNull(), // still shown once that person is gone
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index("contacts_mailbox").on(t.mailbox_id, t.search)],
);

/** A contact's addresses: each is one contact's in a mailbox (0024). */
export const contactAddresses = sqliteTable(
  "contact_addresses",
  {
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    email: textNoCase().notNull(),
    contact_id: text().notNull().references(() => contacts.id, { onDelete: "cascade" }),
    created_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.mailbox_id, t.email] }), index("contact_addresses_contact").on(t.contact_id)],
);

/** Who sees a mailbox's contacts when it's set to chosen people (0024). */
export const contactViewers = sqliteTable(
  "contact_viewers",
  {
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.mailbox_id, t.user_id] }), index("contact_viewers_user").on(t.user_id)],
);

/** The people a mailbox wrote to, for suggestions (0024). */
export const writtenTo = sqliteTable(
  "written_to",
  {
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    email: textNoCase().notNull(),
    name: text().notNull().default(""),
    last_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.mailbox_id, t.email] })],
);
