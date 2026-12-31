import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, real, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { textNoCase } from "./columns.ts";
import { users } from "./users.ts";

/** The mailboxes (0001; signatures 0011, how it sends 0022, who sees its contacts 0024). */
export const mailboxes = sqliteTable(
  "mailboxes",
  {
    id: text().primaryKey(),
    address: textNoCase().notNull(), // hello@example.com
    display_name: text().notNull(),
    signature: text().notNull().default(""), // plain text
    active: integer().notNull().default(1),
    created_at: integer().notNull(),
    signature_html: text().notNull().default(""), // cleaned HTML; empty: shown from the text
    signature_line: integer().notNull().default(1), // a thin line above it
    logo_key: text(), // its file in storage (null: no logo)
    logo_type: text(),
    logo_ratio: real(), // height / width of the image
    logo_width: integer().notNull().default(120),
    logo_link: text().notNull().default(""),
    logo_position: text({ enum: ["left", "above"] }).notNull().default("left"), // left of the text, or above it
    send_via: text({ enum: ["cloudflare", "ses"] }).notNull().default("cloudflare"), // lib/route.ts
    contacts_for: text({ enum: ["members", "everyone", "people"] }).notNull().default("members"), // CONTACTS_FOR in lib/contacts
  },
  (t) => [unique().on(t.address)],
);

/** Who can open a mailbox, besides admins (0001). */
export const mailboxMembers = sqliteTable(
  "mailbox_members",
  {
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.mailbox_id, t.user_id] }), index("mailbox_members_user").on(t.user_id)],
);

/** The domains mail is received and sent for (0002). */
export const domains = sqliteTable(
  "domains",
  {
    id: text().primaryKey(),
    name: textNoCase().notNull(), // example.com
    active: integer().notNull().default(1), // 0 = rejects inbound, blocks sending
    created_at: integer().notNull(),
  },
  (t) => [unique().on(t.name)],
);

/** Senders a mailbox always blocks or always lets in (0004). */
export const senderRules = sqliteTable(
  "sender_rules",
  {
    id: text().primaryKey(),
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    sender: textNoCase().notNull(),
    kind: text({ enum: ["block", "allow"] }).notNull(),
    created_at: integer().notNull(),
  },
  (t) => [unique().on(t.mailbox_id, t.sender), check("sender_rules_kind", sql`${t.kind} IN ('block', 'allow')`)],
);
