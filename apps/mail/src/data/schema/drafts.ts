import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { mailboxes } from "./mailboxes.ts";
import { users } from "./users.ts";

/** Messages being written, saved as they're typed (0012). */
export const drafts = sqliteTable(
  "drafts",
  {
    id: text().primaryKey(),
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    mode: text({ enum: ["reply", "forward"] }), // null for a new message
    original_id: text(), // the message replied to or forwarded (it may be deleted since)
    thread_id: text(), // a reply's conversation, where the draft is shown
    to_text: text().notNull().default(""), // recipients as typed
    cc_text: text().notNull().default(""),
    bcc_text: text().notNull().default(""),
    subject: text().notNull().default(""),
    html: text().notNull().default(""),
    body: text().notNull().default(""),
    signature: integer().notNull().default(1),
    version: integer().notNull().default(1), // +1 on each save, so two windows don't overwrite each other
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
    deleted_at: integer(), // hidden, removed for good a few minutes later (until then, Undo)
  },
  (t) => [
    index("drafts_by_writer").on(t.mailbox_id, t.user_id, t.updated_at),
    index("drafts_by_thread").on(t.mailbox_id, t.thread_id),
    index("drafts_deleted").on(t.deleted_at).where(sql`${t.deleted_at} IS NOT NULL`),
  ],
);

/** A draft's files (0012). */
export const draftFiles = sqliteTable(
  "draft_files",
  {
    id: text().primaryKey(),
    draft_id: text().notNull().references(() => drafts.id, { onDelete: "cascade" }),
    filename: text().notNull(),
    content_type: text().notNull(),
    size: integer().notNull(),
    r2_key: text().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [unique().on(t.r2_key), index("draft_files_by_draft").on(t.draft_id)],
);
