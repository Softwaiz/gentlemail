import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import { mfaRecoveryCodes, users } from "../schema";

/*
 * Everything read about the people who sign in. Writes are in mutation.ts. Checking a password, a session or a two-step
 * code is sign-in, in lib/auth.ts and lib/mfa.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

const listed = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  created_at: users.created_at,
  mfa_enabled_at: users.mfa_enabled_at,
  can_campaign: users.can_campaign,
};
export type UserRow = { [K in keyof typeof listed]: (typeof users.$inferSelect)[K] };

export class UserQuery {
  /** Everyone, the first to join first. */
  static async list(): Promise<UserRow[]> {
    return db.select(listed).from(users).orderBy(users.created_at);
  }

  static async get(id: string): Promise<Pick<UserRow, "id" | "name" | "role"> | null> {
    return (await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(eq(users.id, id)).get()) ?? null;
  }

  /** How many people there are: none yet means the first admin is still to be made (/setup). */
  static async count(): Promise<number> {
    return db.$count(users);
  }

  /** What signing in checks: the password's hash, and whether a second step follows. */
  static async credentials(email: string): Promise<{ id: string; password_hash: string; mfa_enabled_at: number | null } | null> {
    const row = await db.select({ id: users.id, password_hash: users.password_hash, mfa_enabled_at: users.mfa_enabled_at }).from(users).where(eq(users.email, email)).get();
    return row ?? null;
  }

  static async emailTaken(email: string): Promise<boolean> {
    return !!(await db.select({ id: users.id }).from(users).where(eq(users.email, email)).get());
  }

  /** When this person turned two-step verification on, or null while it's off. */
  static async mfaEnabledAt(id: string): Promise<number | null> {
    const row = await db.select({ mfa_enabled_at: users.mfa_enabled_at }).from(users).where(eq(users.id, id)).get();
    return row?.mfa_enabled_at ?? null;
  }

  static async recoveryCodesLeft(id: string): Promise<number> {
    return db.$count(mfaRecoveryCodes, and(eq(mfaRecoveryCodes.user_id, id), isNull(mfaRecoveryCodes.used_at)));
  }
}
