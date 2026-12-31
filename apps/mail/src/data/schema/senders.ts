import { sql } from "drizzle-orm";
import { check, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { textNoCase } from "./columns.ts";

/** The addresses campaigns and confirmations are sent from through SES (0015; identity 0016, for a mailbox 0023). */
export const senders = sqliteTable(
  "senders",
  {
    id: text().primaryKey(),
    email: textNoCase().notNull(),
    name: text().notNull().default(""), // the From name: "GentleMail updates"
    domain: textNoCase().notNull(), // the SES identity: news.example.com
    status: text({ enum: ["pending", "verified", "failed"] }).notNull().default("pending"),
    dns: text().notNull().default("[]"), // JSON: the records to add, as SES gave them
    checked_at: integer(), // when SES was last asked about it
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
    identity_created: integer().notNull().default(0),
    for_mailbox: integer().notNull().default(0),
  },
  (t) => [unique().on(t.email), check("senders_status", sql`${t.status} IN ('pending', 'verified', 'failed')`)],
);

/** Addresses nothing is sent to, on any list: they bounced for good, complained, or an admin added them (0015). */
export const doNotSend = sqliteTable(
  "do_not_send",
  {
    email: textNoCase().primaryKey(), // lowercased
    reason: text({ enum: ["bounce", "complaint", "manual"] }).notNull(),
    detail: text().notNull().default(""), // what SES said (the bounce's diagnostic), or the admin's note
    created_at: integer().notNull(),
  },
  (t) => [check("do_not_send_reason", sql`${t.reason} IN ('bounce', 'complaint', 'manual')`)],
);
