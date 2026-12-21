import { env } from "cloudflare:workers";
import { hashPassword } from "@/lib/auth";
import { forgetUpdateNews } from "@/lib/updates";
import { newId, now } from "@/lib/util";
import { ApiKeyMutation } from "../api-keys/mutation";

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
  await env.DB.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, u.email.trim().toLowerCase(), u.name.trim(), await hashPassword(u.password), u.role, now())
    .run();
  return id;
}

/** Replaces the mailboxes a user can open. */
function accessStatements(userId: string, mailboxIds: string[]): D1PreparedStatement[] {
  return [
    env.DB.prepare("DELETE FROM mailbox_members WHERE user_id = ?").bind(userId),
    ...mailboxIds.map((mid) =>
      env.DB.prepare("INSERT OR IGNORE INTO mailbox_members (mailbox_id, user_id) SELECT id, ? FROM mailboxes WHERE id = ?").bind(userId, mid),
    ),
  ];
}

/** Turns someone's two-step off, with its recovery codes. */
const clearMfa = (id: string): D1PreparedStatement[] => [
  env.DB.prepare("UPDATE users SET mfa_secret = NULL, mfa_enabled_at = NULL, mfa_last_step = NULL WHERE id = ?").bind(id),
  env.DB.prepare("DELETE FROM mfa_recovery_codes WHERE user_id = ?").bind(id),
];

export class UserMutation {
  static async add({ name, email, role, canCampaign, mailboxIds, password }: UserFields & { password: string }): Promise<void> {
    const id = await insert({ email, name, password, role });
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET can_campaign = ? WHERE id = ?").bind(canCampaign ? 1 : 0, id),
      ...(role === "member" ? accessStatements(id, mailboxIds) : []),
    ]);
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
    const statements = [
      env.DB.prepare("UPDATE users SET name = ?, email = ?, role = ?, can_campaign = ? WHERE id = ?").bind(u.name, u.email, u.role, u.canCampaign ? 1 : 0, id),
    ];
    if (u.password) {
      statements.push(
        env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(u.password.hash, id),
        ...ApiKeyMutation.endConnections(id),
        env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND id IS NOT ?").bind(id, u.password.keepSession),
      );
    }
    if (u.role === "member") statements.push(...accessStatements(id, u.mailboxIds));
    await env.DB.batch(statements);
  }

  static async remove(id: string): Promise<void> {
    await env.DB.batch([env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id), forgetUpdateNews(id)]);
  }

  /** Null follows the browser's language. */
  static async setLanguage(id: string, language: string | null): Promise<void> {
    await env.DB.prepare("UPDATE users SET language = ? WHERE id = ?").bind(language, id).run();
  }

  /* ---------- Two-step verification ---------- */

  /** A new secret, not active until turnOnMfa. Changes nothing for someone who has two-step on. */
  static async setMfaSecret(id: string, secret: string): Promise<void> {
    await env.DB.prepare("UPDATE users SET mfa_secret = ?, mfa_last_step = NULL WHERE id = ? AND mfa_enabled_at IS NULL").bind(secret, id).run();
  }

  /** Once a code from the secret was right (verifySecondFactor in lib/mfa.ts). */
  static async turnOnMfa(id: string): Promise<void> {
    await env.DB.prepare("UPDATE users SET mfa_enabled_at = ? WHERE id = ? AND mfa_secret IS NOT NULL").bind(now(), id).run();
  }

  /** With its recovery codes. They stay signed in. */
  static async turnOffMfa(id: string): Promise<void> {
    await env.DB.batch(clearMfa(id));
  }

  /** Turns someone's two-step off, signs them out everywhere and ends their assistants' connections. */
  static async resetMfa(id: string): Promise<void> {
    await env.DB.batch([...clearMfa(id), env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id), ...ApiKeyMutation.endConnections(id)]);
  }
}
