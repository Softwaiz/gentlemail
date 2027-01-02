import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { textNoCase } from "./columns.ts";
import { senders } from "./senders.ts";

/** Mailing lists (0013; sender 0015). */
export const lists = sqliteTable("lists", {
  id: text().primaryKey(),
  name: text().notNull(),
  description: text().notNull().default(""), // shown on its subscribe page
  confirm: integer().notNull().default(1), // people who subscribe on the page confirm by email first
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
  sender_id: text().references(() => senders.id, { onDelete: "set null" }),
});

/** A list's own fields, the variables of its campaigns (0013; 'data' 0026). */
export const listFields = sqliteTable(
  "list_fields",
  {
    list_id: text().notNull().references(() => lists.id, { onDelete: "cascade" }),
    key: text().notNull(), // the variable's name: {{company}}
    label: text().notNull(),
    type: text({ enum: ["text", "number", "date", "data"] }).notNull().default("text"),
    position: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.list_id, t.key] }), check("list_fields_type", sql`${t.type} IN ('text', 'number', 'date', 'data')`)],
);

/** The people on lists, once each whatever lists they're on (0013). */
export const subscribers = sqliteTable(
  "subscribers",
  {
    id: text().primaryKey(),
    email: textNoCase().notNull(),
    first_name: text().notNull().default(""),
    last_name: text().notNull().default(""),
    language: text(), // 'en', 'fr'… or null: campaigns send their default version
    fields: text().notNull().default("{}"), // JSON: the values of list fields, by key
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [unique().on(t.email)],
);

/** Who is on which list, and how they came and went (0013). */
export const listMembers = sqliteTable(
  "list_members",
  {
    list_id: text().notNull().references(() => lists.id, { onDelete: "cascade" }),
    subscriber_id: text().notNull().references(() => subscribers.id, { onDelete: "cascade" }),
    status: text({ enum: ["pending", "subscribed", "unsubscribed", "bounced"] }).notNull(),
    source: text({ enum: ["page", "api", "import", "manual"] }).notNull(),
    joined_at: integer(), // when they became subscribed
    left_at: integer(), // when they unsubscribed or bounced
    left_via: text(), // 'link', 'header', 'api', 'manual', 'bounce'
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.list_id, t.subscriber_id] }),
    check("list_members_status", sql`${t.status} IN ('pending', 'subscribed', 'unsubscribed', 'bounced')`),
    check("list_members_source", sql`${t.source} IN ('page', 'api', 'import', 'manual')`),
    index("list_members_by_status").on(t.list_id, t.status, t.created_at),
    index("list_members_by_subscriber").on(t.subscriber_id),
  ],
);

/** The people erased, as the SHA-256 of their address: an import never puts them back (0013). */
export const erasedSubscribers = sqliteTable("erased_subscribers", {
  email_hash: text().primaryKey(),
  erased_at: integer().notNull(),
});

/** Subscriptions from a list's page waiting for their confirmation (0017). */
export const subscribeRequests = sqliteTable(
  "subscribe_requests",
  {
    id: text().primaryKey(), // in the signed confirmation link
    list_id: text().notNull().references(() => lists.id, { onDelete: "cascade" }),
    email: text().notNull(),
    first_name: text().notNull().default(""),
    last_name: text().notNull().default(""),
    language: text(),
    created_at: integer().notNull(),
    confirmed_at: integer(), // clicked: the link then says "already subscribed"
  },
  (t) => [unique().on(t.list_id, t.email), index("subscribe_requests_by_email").on(t.email)],
);
