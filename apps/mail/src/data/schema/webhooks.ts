import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { mailboxes } from "./mailboxes.ts";

/** Addresses told about events (0003). */
export const webhooks = sqliteTable("webhooks", {
  id: text().primaryKey(),
  name: text().notNull(),
  url: text().notNull(),
  secret: text().notNull(), // HMAC signing secret
  mailbox_id: text().references(() => mailboxes.id, { onDelete: "cascade" }), // null = every mailbox
  events: text().notNull().default("message.received"), // comma list
  active: integer().notNull().default(1),
  created_at: integer().notNull(),
});

/** Each event sent to a webhook, and how it went (0003). */
export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: text().primaryKey(),
    webhook_id: text().notNull().references(() => webhooks.id, { onDelete: "cascade" }),
    event: text().notNull(),
    message_id: text(),
    payload: text().notNull(),
    status: text({ enum: ["pending", "success", "failed"] }).notNull().default("pending"),
    attempts: integer().notNull().default(0),
    last_status: integer(),
    last_error: text(),
    next_attempt_at: integer(),
    created_at: integer().notNull(),
    delivered_at: integer(),
  },
  (t) => [
    check("webhook_deliveries_status", sql`${t.status} IN ('pending', 'success', 'failed')`),
    index("webhook_deliveries_due").on(t.status, t.next_attempt_at),
    index("webhook_deliveries_hook").on(t.webhook_id, sql`${t.created_at} DESC`),
  ],
);
