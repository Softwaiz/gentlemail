import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { mailboxes } from "./mailboxes.ts";
import { users } from "./users.ts";

/** The browsers that get notifications (0021). */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text().primaryKey(),
    user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    endpoint: text().notNull(), // the push service address of that browser
    p256dh: text().notNull(),
    auth: text().notNull(),
    label: text().notNull().default(""), // "Chrome on Android"
    active: integer().notNull().default(1), // 0 = paused on this device
    created_at: integer().notNull(),
    last_sent_at: integer(),
    last_error: text(),
  },
  (t) => [unique().on(t.endpoint), index("push_subscriptions_user").on(t.user_id)],
);

/** How someone wants to be notified, whatever the mailbox (0021). */
export const notificationPrefs = sqliteTable("notification_prefs", {
  user_id: text().primaryKey().references(() => users.id, { onDelete: "cascade" }),
  preview: integer().notNull().default(1), // 1 = show sender and subject
  quiet_start: integer(), // minutes after midnight; null = no quiet hours
  quiet_end: integer(),
  time_zone: text(),
  updated_at: integer().notNull(),
});

/** What someone is notified of, per mailbox (0021). */
export const notificationRules = sqliteTable(
  "notification_rules",
  {
    user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    mode: text({ enum: ["all", "important", "none"] }).notNull().default("all"),
    senders: text().notNull().default(""), // one per line: jane@example.com or @example.com
    keywords: text().notNull().default(""), // one per line
    replies: integer().notNull().default(1),
    updated_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.user_id, t.mailbox_id] }), check("notification_rules_mode", sql`${t.mode} IN ('all', 'important', 'none')`)],
);

/** Conversations someone isn't notified of (0021). */
export const mutedThreads = sqliteTable(
  "muted_threads",
  {
    user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    mailbox_id: text().notNull().references(() => mailboxes.id, { onDelete: "cascade" }),
    thread_id: text().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.user_id, t.mailbox_id, t.thread_id] })],
);
