import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { textNoCase } from "./columns.ts";

/** The people who sign in (0001; two-step 0006, language 0010, campaigns 0013). */
export const users = sqliteTable(
  "users",
  {
    id: text().primaryKey(),
    email: textNoCase().notNull(), // what they sign in with
    name: text().notNull(),
    password_hash: text().notNull(),
    role: text({ enum: ["admin", "member"] }).notNull().default("member"),
    created_at: integer().notNull(),
    mfa_secret: text(),
    mfa_enabled_at: integer(),
    mfa_last_step: integer(),
    language: text(), // null follows the browser
    can_campaign: integer().notNull().default(0),
  },
  (t) => [unique().on(t.email), check("users_role", sql`${t.role} IN ('admin', 'member')`)],
);

/** Who is signed in where: the id is the SHA-256 of the cookie's token (0001). */
export const sessions = sqliteTable(
  "sessions",
  {
    id: text().primaryKey(),
    user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    expires_at: integer().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [index("sessions_user").on(t.user_id)],
);

/** Two-step recovery codes, hashed (0006). */
export const mfaRecoveryCodes = sqliteTable(
  "mfa_recovery_codes",
  {
    user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    code_hash: text().notNull(),
    used_at: integer(),
  },
  (t) => [primaryKey({ columns: [t.user_id, t.code_hash] })],
);

/** A password that was right, waiting for its second step: the id is the SHA-256 of the cookie's value (0006). */
export const loginChallenges = sqliteTable("login_challenges", {
  id: text().primaryKey(),
  user_id: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  next: text().notNull().default("/"),
  attempts: integer().notNull().default(0),
  expires_at: integer().notNull(),
});
