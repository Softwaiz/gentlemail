import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, unique, uniqueIndex } from "drizzle-orm/sqlite-core";
import { mailboxes } from "./mailboxes.ts";
import { users } from "./users.ts";

/**
 * API keys, and assistants connected by signing in (0003; their person and app 0007, campaigns 0028). Only the key's
 * SHA-256 is kept. `mailbox_id` and `scopes` are no longer used: grants say what a key may do (0005).
 */
export const apiKeys = sqliteTable(
  "api_keys",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    prefix: text().notNull(), // first characters, shown in the UI
    key_hash: text().notNull(),
    mailbox_id: text().references(() => mailboxes.id, { onDelete: "cascade" }),
    scopes: text().notNull().default("send"),
    created_by: text().references(() => users.id, { onDelete: "set null" }),
    created_at: integer().notNull(),
    last_used_at: integer(),
    revoked_at: integer(),
    user_id: text().references(() => users.id, { onDelete: "cascade" }), // an assistant's person
    client_id: text(), // an assistant's app (oauth_clients.id)
    can_campaign: integer().notNull().default(0),
  },
  (t) => [
    unique().on(t.key_hash),
    index("api_keys_user").on(t.user_id),
    uniqueIndex("api_keys_connection").on(t.user_id, t.client_id).where(sql`${t.client_id} IS NOT NULL`),
  ],
);

/** The mailboxes a key reaches, and what it may do there (0005; organize 0009, contacts 0024). */
export const apiKeyGrants = sqliteTable(
  "api_key_grants",
  {
    key_id: text().notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
    target_type: text({ enum: ["all", "domain", "mailbox"] }).notNull(),
    target_id: text().notNull().default(""), // domains.id or mailboxes.id; '' for 'all'
    can_read: integer().notNull().default(0),
    can_send: integer().notNull().default(0),
    can_organize: integer().notNull().default(0),
    can_contacts_read: integer().notNull().default(0),
    can_contacts_write: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.key_id, t.target_type, t.target_id] }),
    check("api_key_grants_target_type", sql`${t.target_type} IN ('all', 'domain', 'mailbox')`),
    index("api_key_grants_target").on(t.target_type, t.target_id),
  ],
);

/** The lists a key reaches (0014). */
export const apiKeyListGrants = sqliteTable(
  "api_key_list_grants",
  {
    key_id: text().notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
    list_id: text().notNull().default(""), // lists.id, or '' for every list, now and later
    can_read: integer().notNull().default(0),
    can_write: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key_id, t.list_id] }), index("api_key_list_grants_list").on(t.list_id)],
);

/** Assistants' apps, as they registered themselves (0007). */
export const oauthClients = sqliteTable("oauth_clients", {
  id: text().primaryKey(), // client_id
  name: text().notNull(),
  redirect_uris: text().notNull(), // JSON array
  secret_hash: text(), // null = public client (PKCE only)
  created_at: integer().notNull(),
  used_at: integer(),
});

/** Sign-in codes waiting to be traded for tokens (0007). */
export const oauthCodes = sqliteTable("oauth_codes", {
  id: text().primaryKey(), // SHA-256 of the code
  client_id: text().notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  redirect_uri: text(),
  code_challenge: text().notNull(),
  grants: text().notNull(), // JSON: what the person allowed
  expires_at: integer().notNull(),
});

/** Assistants' tokens (0007; the answer to a retried refresh 0008). */
export const oauthTokens = sqliteTable(
  "oauth_tokens",
  {
    id: text().primaryKey(), // SHA-256 of the token
    key_id: text().notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
    family: text().notNull(),
    kind: text({ enum: ["access", "refresh"] }).notNull(),
    expires_at: integer().notNull(),
    created_at: integer().notNull(),
    used_at: integer(),
    answer: text(),
  },
  (t) => [
    check("oauth_tokens_kind", sql`${t.kind} IN ('access', 'refresh')`),
    index("oauth_tokens_key").on(t.key_id),
    index("oauth_tokens_family").on(t.family),
    index("oauth_tokens_expiry").on(t.expires_at),
  ],
);
