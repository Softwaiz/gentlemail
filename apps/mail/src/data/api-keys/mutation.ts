import { env } from "cloudflare:workers";
import { GRANT_COLUMNS, type Grant, type ListGrant, SCOPES, grantBits } from "@/lib/apikeys";
import { type User, sha256 } from "@/lib/auth";
import { b64url, newId, now } from "@/lib/util";

/*
 * Writes to API keys and connected assistants (see query.ts). An assistant's sign-in and its tokens are in lib/oauth.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

/** Replaces what a key may do, on mailboxes and on lists. */
const grantStatements = (keyId: string, grants: Grant[], listGrants: ListGrant[]): D1PreparedStatement[] => [
  env.DB.prepare("DELETE FROM api_key_grants WHERE key_id = ?").bind(keyId),
  ...grants.map((g) =>
    env.DB.prepare(
      `INSERT INTO api_key_grants (key_id, target_type, target_id, ${GRANT_COLUMNS}) VALUES (?, ?, ?, ${SCOPES.map(() => "?").join(", ")})`,
    ).bind(keyId, g.target_type, g.target_id, ...grantBits(g)),
  ),
  env.DB.prepare("DELETE FROM api_key_list_grants WHERE key_id = ?").bind(keyId),
  ...listGrants.map((g) =>
    env.DB.prepare("INSERT INTO api_key_list_grants (key_id, list_id, can_read, can_write) VALUES (?, ?, ?, ?)").bind(keyId, g.list_id, g.can_read, g.can_write),
  ),
];

export class ApiKeyMutation {
  /** Creates a key and returns the plain value. It is shown once and only its hash is stored. */
  static async add(k: { name: string; grants: Grant[]; listGrants: ListGrant[]; campaigns: boolean; userId: string }): Promise<string> {
    const key = `gm_${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
    const id = newId();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO api_keys (id, name, prefix, key_hash, mailbox_id, scopes, can_campaign, created_by, created_at)
         VALUES (?, ?, ?, ?, NULL, '', ?, ?, ?)`,
      ).bind(id, k.name, key.slice(0, 10), await sha256(key), k.campaigns ? 1 : 0, k.userId, now()),
      ...grantStatements(id, k.grants, k.listGrants),
    ]);
    return key;
  }

  /**
   * Replaces a key's grants; the key itself is unchanged. Also clears the legacy
   * api_keys.mailbox_id, whose ON DELETE CASCADE would otherwise delete the key
   * along with that mailbox.
   */
  static async setGrants(id: string, grants: Grant[], listGrants: ListGrant[], campaigns: boolean): Promise<void> {
    await env.DB.batch([
      env.DB.prepare("UPDATE api_keys SET mailbox_id = NULL, can_campaign = ? WHERE id = ? AND user_id IS NULL").bind(campaigns ? 1 : 0, id),
      ...grantStatements(id, grants, listGrants),
    ]);
  }

  /** When a key was last used: after the answer, never holding it up. */
  static touch(id: string): Promise<unknown> {
    return env.DB.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").bind(now(), id).run();
  }

  /** Only a key: an assistant is disconnected instead. */
  static async revoke(id: string): Promise<void> {
    await env.DB.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL AND user_id IS NULL").bind(now(), id).run();
  }

  /** Disconnects an assistant: this person's own, or anyone's if they're an admin. False if there's none they may disconnect. */
  static async disconnect(id: string, by: Pick<User, "id" | "role">): Promise<boolean> {
    const theirs = "id = ?1 AND user_id IS NOT NULL AND (user_id = ?2 OR ?3 = 'admin')";
    const [, { meta }] = await env.DB.batch([
      // Its sign-ins not yet traded for tokens too, or the app could connect again with one within minutes.
      env.DB.prepare(
        `DELETE FROM oauth_codes WHERE EXISTS (SELECT 1 FROM api_keys WHERE ${theirs} AND client_id = oauth_codes.client_id AND user_id = oauth_codes.user_id)`,
      ).bind(id, by.id, by.role),
      // Its grants and tokens go with it (ON DELETE CASCADE).
      env.DB.prepare(`DELETE FROM api_keys WHERE ${theirs}`).bind(id, by.id, by.role),
    ]);
    return meta.changes > 0;
  }

  /**
   * Ends every assistant connection of this person, and sign-ins not yet traded
   * for tokens (statements for a batch): their password or two-step was reset.
   */
  static endConnections(userId: string): D1PreparedStatement[] {
    return [env.DB.prepare("DELETE FROM api_keys WHERE user_id = ?").bind(userId), env.DB.prepare("DELETE FROM oauth_codes WHERE user_id = ?").bind(userId)];
  }
}
