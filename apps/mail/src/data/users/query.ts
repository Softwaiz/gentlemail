import { env } from "cloudflare:workers";
import { exists, rows } from "../rows";

/*
 * Everything read about the people who sign in. Writes are in mutation.ts. Checking a password, a session or a two-step
 * code is sign-in, in lib/auth.ts and lib/mfa.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type UserRow = { id: string; email: string; name: string; role: string; created_at: number; mfa_enabled_at: number | null; can_campaign: number };

export class UserQuery {
  /** Everyone, the first to join first. */
  static async list(): Promise<UserRow[]> {
    return rows<UserRow>(env.DB.prepare("SELECT id, email, name, role, created_at, mfa_enabled_at, can_campaign FROM users ORDER BY created_at"));
  }

  static async get(id: string): Promise<Pick<UserRow, "id" | "name" | "role"> | null> {
    return env.DB.prepare("SELECT id, name, role FROM users WHERE id = ?").bind(id).first<Pick<UserRow, "id" | "name" | "role">>();
  }

  /** How many people there are: none yet means the first admin is still to be made (/setup). */
  static async count(): Promise<number> {
    return (await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())?.n ?? 0;
  }

  /** What signing in checks: the password's hash, and whether a second step follows. */
  static async credentials(email: string): Promise<{ id: string; password_hash: string; mfa_enabled_at: number | null } | null> {
    return env.DB.prepare("SELECT id, password_hash, mfa_enabled_at FROM users WHERE email = ?")
      .bind(email)
      .first<{ id: string; password_hash: string; mfa_enabled_at: number | null }>();
  }

  static async emailTaken(email: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email));
  }

  /** When this person turned two-step verification on, or null while it's off. */
  static async mfaEnabledAt(id: string): Promise<number | null> {
    const row = await env.DB.prepare("SELECT mfa_enabled_at FROM users WHERE id = ?").bind(id).first<{ mfa_enabled_at: number | null }>();
    return row?.mfa_enabled_at ?? null;
  }

  static async recoveryCodesLeft(id: string): Promise<number> {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ? AND used_at IS NULL").bind(id).first<{ n: number }>();
    return row?.n ?? 0;
  }
}
