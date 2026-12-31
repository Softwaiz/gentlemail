import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { textNoCase } from "./columns.ts";
import { mailboxes } from "./mailboxes.ts";

/** Every message, received or sent (0001; spam 0004, campaigns 0018, how it went out 0022). */
export const messages = sqliteTable(
  "messages",
  {
    id: text().primaryKey(),
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    thread_id: text().notNull(),
    folder: text({ enum: ["inbox", "sent", "archive", "trash", "spam"] }).notNull(),
    direction: text({ enum: ["in", "out"] }).notNull(),
    message_id: text(), // RFC 5322 Message-ID, without <>
    in_reply_to: text(),
    references_hdr: text(),
    from_addr: text().notNull(),
    from_name: text().notNull().default(""),
    to_json: text().notNull().default("[]"), // [{name, address}]
    cc_json: text().notNull().default("[]"),
    bcc_json: text().notNull().default("[]"),
    reply_to: text(),
    subject: text().notNull().default(""),
    snippet: text().notNull().default(""),
    text_body: text(),
    html_body: text(),
    html_key: text(), // in storage, when the HTML is too large for the database
    raw_key: text(), // the raw .eml in storage (received)
    size: integer().notNull().default(0),
    has_attachments: integer().notNull().default(0),
    is_read: integer().notNull().default(0),
    is_starred: integer().notNull().default(0),
    date: integer().notNull(), // ms since epoch (sent / received)
    created_at: integer().notNull(),
    spam_reason: text(),
    campaign_id: text(),
    campaign_subscriber_id: text(),
    sent_via: text({ enum: ["cloudflare", "ses"] }), // lib/route.ts
    fallback_reason: text(),
  },
  (t) => [
    check("messages_folder", sql`${t.folder} IN ('inbox', 'sent', 'archive', 'trash', 'spam')`),
    check("messages_direction", sql`${t.direction} IN ('in', 'out')`),
    index("messages_folder").on(t.mailbox_id, t.folder, sql`${t.date} DESC`),
    index("messages_thread").on(t.thread_id, t.date),
    index("messages_msgid").on(t.mailbox_id, t.message_id),
    index("messages_by_campaign").on(t.campaign_id).where(sql`${t.campaign_id} IS NOT NULL`),
    index("messages_sent_via").on(t.sent_via, t.date).where(sql`${t.sent_via} = 'ses'`),
    index("messages_fallback").on(t.date).where(sql`${t.fallback_reason} IS NOT NULL`),
    index("messages_from").on(sql`${t.from_addr} COLLATE NOCASE`).where(sql`${t.direction} = 'in'`),
  ],
);

/** A message's files (0001). */
export const attachments = sqliteTable(
  "attachments",
  {
    id: text().primaryKey(),
    message_id: text().notNull().references(() => messages.id, { onDelete: "cascade" }),
    filename: text().notNull(),
    content_type: text().notNull(),
    size: integer().notNull(),
    r2_key: text().notNull(),
    content_id: text(), // for inline (cid:) images
    disposition: text().notNull().default("attachment"),
    created_at: integer().notNull(),
  },
  (t) => [index("attachments_message").on(t.message_id)],
);

/**
 * Who each sent message went to, one row per address (0024). The migration makes it WITHOUT ROWID, which Drizzle can't
 * say; the agreement test doesn't compare it.
 */
export const sentTo = sqliteTable(
  "sent_to",
  {
    email: textNoCase().notNull(),
    message_id: text().notNull().references(() => messages.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.email, t.message_id] }), index("sent_to_message").on(t.message_id)],
);
