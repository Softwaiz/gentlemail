import { env } from "cloudflare:workers";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { hashPassword } from "@/lib/auth";
import { forgetUpdateNews } from "@/lib/updates";
import { newId, now } from "@/lib/util";
import { endConnectionQueries } from "../api-keys/mutation";
import { db, statement } from "../db";
import { mailboxMembers, mailboxes, mfaRecoveryCodes, sessions, users } from "../schema";

/*
 * Everything written about the people who sign in. Reads are in query.ts. What sign-in itself writes (sessions, a used
 * code, new recovery codes) is in lib/auth.ts and lib/mfa.ts.
 *
 * Nothing here checks access or what was typed: callers do, before calling. So never add "use server" to this file:
 * browsers could then call these directly.
 */

type Role = "admin" | "member";
export type UserFields = { name: string; email: string; role: Role; canCampaign: boolean; /** Only kept for members: admins open every mailbox. */ mailboxIds: string[] };

/** Adds the account alone; returns its id. Throws (UNIQUE) if the email is taken. */
async function insert(u: { email: string; name: string; password: string; role: Role }): Promise<string> {
  const id = newId();
  await db.insert(users).values({ id, email: u.email.trim().toLowerCase(), name: u.name.trim(), password_hash: await hashPassword(u.password), role: u.role, created_at: now() });
  return id;
}

/** Replaces the mailboxes a user can open: only mailboxes that exist. */
const accessQueries = (userId: string, mailboxIds: string[]) => [
  db.delete(mailboxMembers).where(eq(mailboxMembers.user_id, userId)),
  ...mailboxIds.map((mid) =>
    db
      .insert(mailboxMembers)
      .select(db.select({ mailbox_id: mailboxes.id, user_id: sql<string>`${userId}`.as("user_id") }).from(mailboxes).where(eq(mailboxes.id, mid)))
      .onConflictDoNothing(),
  ),
];

/** Turns someone's two-step off, with its recovery codes. */
const clearMfa = (id: string) =>
  [
    db.update(users).set({ mfa_secret: null, mfa_enabled_at: null, mfa_last_step: null }).where(eq(users.id, id)),
    db.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.user_id, id)),
  ] as const;

export class UserMutation {
  static async add({ name, email, role, canCampaign, mailboxIds, password }: UserFields & { password: string }): Promise<void> {
    const id = await insert({ email, name, password, role });
    await db.batch([db.update(users).set({ can_campaign: canCampaign ? 1 : 0 }).where(eq(users.id, id)), ...(role === "member" ? accessQueries(id, mailboxIds) : [])]);
  }

  /** The admin made by /setup. Returns their id. */
  static async addFirstAdmin(u: { name: string; email: string; password: string }): Promise<string> {
    return insert({ ...u, role: "admin" });
  }

  /**
   * Saves a user, all or nothing; throws if the email is someone else's. `password`, when it changes, also ends their
   * assistants' connections and their sessions, except `keepSession`.
   */
  static async save(id: string, u: UserFields & { password?: { hash: string; keepSession: string | null } }): Promise<void> {
    await db.batch([
      db.update(users).set({ name: u.name, email: u.email, role: u.role, can_campaign: u.canCampaign ? 1 : 0 }).where(eq(users.id, id)),
      ...(u.password
        ? [
            db.update(users).set({ password_hash: u.password.hash }).where(eq(users.id, id)),
            ...endConnectionQueries(id),
            db.delete(sessions).where(sql`${sessions.user_id} = ${id} AND ${sessions.id} IS NOT ${u.password.keepSession}`),
          ]
        : []),
      ...(u.role === "member" ? accessQueries(id, u.mailboxIds) : []),
    ]);
  }

  /** With the update notice it closed, a setting kept by lib/updates.ts (a D1 statement, so this batch stays one). */
  static async remove(id: string): Promise<void> {
    await env.DB.batch([statement(db.delete(users).where(eq(users.id, id))), forgetUpdateNews(id)]);
  }

  /** Null follows the browser's language. */
  static async setLanguage(id: string, language: string | null): Promise<void> {
    await db.update(users).set({ language }).where(eq(users.id, id));
  }

  /* ---------- Two-step verification ---------- */

  /** A new secret, not active until turnOnMfa. Changes nothing for someone who has two-step on. */
  static async setMfaSecret(id: string, secret: string): Promise<void> {
    await db
      .update(users)
      .set({ mfa_secret: secret, mfa_last_step: null })
      .where(and(eq(users.id, id), isNull(users.mfa_enabled_at)));
  }

  /** Once a code from the secret was right (verifySecondFactor in lib/mfa.ts). */
  static async turnOnMfa(id: string): Promise<void> {
    await db
      .update(users)
      .set({ mfa_enabled_at: now() })
      .where(and(eq(users.id, id), isNotNull(users.mfa_secret)));
  }

  /** With its recovery codes. They stay signed in. */
  static async turnOffMfa(id: string): Promise<void> {
    await db.batch(clearMfa(id));
  }

  /** Turns someone's two-step off, signs them out everywhere and ends their assistants' connections. */
  static async resetMfa(id: string): Promise<void> {
    await db.batch([...clearMfa(id), db.delete(sessions).where(eq(sessions.user_id, id)), ...endConnectionQueries(id)]);
  }
}
