import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, unique, uniqueIndex } from "drizzle-orm/sqlite-core";
import { lists, subscribers } from "./lists.ts";
import { mailboxes } from "./mailboxes.ts";
import { senders } from "./senders.ts";
import { users } from "./users.ts";

export const CAMPAIGN_STATUSES = ["draft", "scheduled", "sending", "paused", "done", "cancelled"] as const;
export const SEND_STATUSES = ["waiting", "sending", "sent", "unknown", "failed", "skipped", "cancelled"] as const;

/** Campaigns (0018; opens 0019, the design 0025). */
export const campaigns = sqliteTable(
  "campaigns",
  {
    id: text().primaryKey(),
    number: integer().notNull(),
    name: text().notNull(), // for the team only: subscribers never see it
    sender_id: text().references(() => senders.id, { onDelete: "set null" }),
    reply_mailbox_id: text().references(() => mailboxes.id, { onDelete: "set null" }),
    default_language: text().notNull().default("en"),
    header_image: text().notNull().default(""),
    status: text({ enum: CAMPAIGN_STATUSES }).notNull().default("draft"),
    batch_size: integer(), // the pace: null takes the instance's default
    interval_minutes: integer(),
    scheduled_at: integer(),
    started_at: integer(),
    finished_at: integer(),
    next_batch_at: integer(),
    stopped_reason: text(), // why sending stopped by itself
    replies: integer().notNull().default(0),
    created_by: text().references(() => users.id, { onDelete: "set null" }),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
    track_opens: integer().notNull().default(0),
    document: text(), // the design, JSON
  },
  (t) => [
    unique().on(t.number),
    check("campaigns_status", sql`${t.status} IN ('draft', 'scheduled', 'sending', 'paused', 'done', 'cancelled')`),
    index("campaigns_by_date").on(t.updated_at),
  ],
);

/** The lists a campaign goes to (0018). */
export const campaignLists = sqliteTable(
  "campaign_lists",
  {
    campaign_id: text().notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    list_id: text().notNull().references(() => lists.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.campaign_id, t.list_id] }), index("campaign_lists_by_list").on(t.list_id)],
);

/** A campaign in each of its languages (0018; the design's words 0025). */
export const campaignVersions = sqliteTable(
  "campaign_versions",
  {
    campaign_id: text().notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    language: text().notNull(), // 'en', 'fr'…
    subject: text().notNull().default(""),
    preview: text().notNull().default(""), // the line inboxes show after the subject
    html: text().notNull().default(""),
    text: text().notNull().default(""),
    button_label: text().notNull().default(""),
    button_url: text().notNull().default(""),
    updated_at: integer().notNull(),
    words: text(),
  },
  (t) => [primaryKey({ columns: [t.campaign_id, t.language] })],
);

/** Saved starting points for campaigns (0018; the design 0027). */
export const campaignTemplates = sqliteTable("campaign_templates", {
  id: text().primaryKey(),
  name: text().notNull(),
  subject: text().notNull().default(""),
  preview: text().notNull().default(""),
  html: text().notNull().default(""),
  text: text().notNull().default(""),
  button_label: text().notNull().default(""),
  button_url: text().notNull().default(""),
  header_image: text().notNull().default(""),
  created_by: text().references(() => users.id, { onDelete: "set null" }),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
  document: text(),
});

/** Each person a campaign goes to, and how it went (0018; opens 0019). */
export const campaignSends = sqliteTable(
  "campaign_sends",
  {
    campaign_id: text().notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    subscriber_id: text().notNull().references(() => subscribers.id, { onDelete: "cascade" }),
    list_id: text().notNull(), // the list named in their footer
    status: text({ enum: SEND_STATUSES }).notNull().default("waiting"),
    language: text(), // the version they were sent
    message_id: text().notNull(), // our Message-ID, unique to the campaign and the person
    provider_id: text(), // SES's message id, once sent
    error: text(),
    position: integer().notNull(), // the order people are sent in
    claimed_at: integer(),
    sent_at: integer(),
    replied_at: integer(),
    opened_at: integer(),
    open_count: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.campaign_id, t.subscriber_id] }),
    check("campaign_sends_status", sql`${t.status} IN ('waiting', 'sending', 'sent', 'unknown', 'failed', 'skipped', 'cancelled')`),
    index("campaign_sends_queue").on(t.campaign_id, t.status, t.position),
    index("campaign_sends_by_subscriber").on(t.subscriber_id),
    uniqueIndex("campaign_sends_by_message_id").on(t.message_id),
    index("campaign_sends_by_provider_id").on(t.provider_id).where(sql`${t.provider_id} IS NOT NULL`),
  ],
);

/** Who among the lists a campaign goes to, by their fields (0020). */
export const campaignConditions = sqliteTable(
  "campaign_conditions",
  {
    campaign_id: text().notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    field: text().notNull(),
    operator: text().notNull(),
    value: text().notNull().default('""'), // JSON
  },
  (t) => [primaryKey({ columns: [t.campaign_id, t.position] })],
);

/** Saved blocks of a design, to use again (0027). */
export const campaignBlocks = sqliteTable("campaign_blocks", {
  id: text().primaryKey(),
  name: text().notNull(),
  item: text().notNull(), // JSON
  created_by: text().references(() => users.id, { onDelete: "set null" }),
  created_at: integer().notNull(),
});

/** Made-up values to try a campaign's variables with (0029). */
export const campaignTestSets = sqliteTable(
  "campaign_test_sets",
  {
    id: text().primaryKey(),
    campaign_id: text().notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    name: text().notNull(),
    data: text().notNull(), // JSON
    created_by: text().references(() => users.id, { onDelete: "set null" }),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index("campaign_test_sets_campaign").on(t.campaign_id, t.created_at)],
);
