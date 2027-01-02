import { and, eq, isNull, sql } from "drizzle-orm";
import { type Grant, type ListGrant, SCOPES, grantBits } from "@/lib/apikeys";
import { type User, sha256 } from "@/lib/auth";
import { b64url, newId, now } from "@/lib/util";
import { db, statement } from "../db";
import { apiKeyGrants, apiKeyListGrants, apiKeys, oauthCodes } from "../schema";

/*
 * Writes to API keys and connected assistants (see query.ts). An assistant's sign-in and its tokens are in lib/oauth.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

/** A grant's permissions as columns: can_read, can_send… */
const grantColumns = (g: Grant) => Object.fromEntries(SCOPES.map((s, i) => [`can_${s}`, grantBits(g)[i]])) as Record<`can_${(typeof SCOPES)[number]}`, number>;

/** Replaces what a key may do, on mailboxes and on lists. */
const grantQueries = (keyId: string, grants: Grant[], listGrants: ListGrant[]) => [
  db.delete(apiKeyGrants).where(eq(apiKeyGrants.key_id, keyId)),
  ...grants.map((g) => db.insert(apiKeyGrants).values({ key_id: keyId, target_type: g.target_type, target_id: g.target_id, ...grantColumns(g) })),
  db.delete(apiKeyListGrants).where(eq(apiKeyListGrants.key_id, keyId)),
  ...listGrants.map((g) => db.insert(apiKeyListGrants).values({ key_id: keyId, list_id: g.list_id, can_read: g.can_read, can_write: g.can_write })),
];

/** Ends every assistant connection of this person, and their sign-ins not yet traded for tokens (to batch). */
export const endConnectionQueries = (userId: string) => [db.delete(apiKeys).where(eq(apiKeys.user_id, userId)), db.delete(oauthCodes).where(eq(oauthCodes.user_id, userId))] as const;

export class ApiKeyMutation {
  /** Creates a key and returns the plain value. It is shown once and only its hash is stored. */
  static async add(k: { name: string; grants: Grant[]; listGrants: ListGrant[]; campaigns: boolean; userId: string }): Promise<string> {
    const key = `gm_${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
    const id = newId();
    await db.batch([
      db.insert(apiKeys).values({
        id,
        name: k.name,
        prefix: key.slice(0, 10),
        key_hash: await sha256(key),
        mailbox_id: null,
        scopes: "",
        can_campaign: k.campaigns ? 1 : 0,
        created_by: k.userId,
        created_at: now(),
      }),
      ...grantQueries(id, k.grants, k.listGrants),
    ]);
    return key;
  }

  /**
   * Replaces a key's grants; the key itself is unchanged. Also clears the legacy
   * api_keys.mailbox_id, whose ON DELETE CASCADE would otherwise delete the key
   * along with that mailbox.
   */
  static async setGrants(id: string, grants: Grant[], listGrants: ListGrant[], campaigns: boolean): Promise<void> {
    await db.batch([
      db.update(apiKeys).set({ mailbox_id: null, can_campaign: campaigns ? 1 : 0 }).where(and(eq(apiKeys.id, id), isNull(apiKeys.user_id))),
      ...grantQueries(id, grants, listGrants),
    ]);
  }

  /** When a key was last used: after the answer, never holding it up. */
  static touch(id: string): Promise<unknown> {
    return db.update(apiKeys).set({ last_used_at: now() }).where(eq(apiKeys.id, id)).run();
  }

  /** Only a key: an assistant is disconnected instead. */
  static async revoke(id: string): Promise<void> {
    await db
      .update(apiKeys)
      .set({ revoked_at: now() })
      .where(and(eq(apiKeys.id, id), isNull(apiKeys.revoked_at), isNull(apiKeys.user_id)));
  }

  /** Disconnects an assistant: this person's own, or anyone's if they're an admin. False if there's none they may disconnect. */
  static async disconnect(id: string, by: Pick<User, "id" | "role">): Promise<boolean> {
    const theirs = sql`${apiKeys.id} = ${id} AND ${apiKeys.user_id} IS NOT NULL AND (${apiKeys.user_id} = ${by.id} OR ${by.role} = 'admin')`;
    const [, { meta }] = await db.batch([
      // Its sign-ins not yet traded for tokens too, or the app could connect again with one within minutes.
      db.delete(oauthCodes).where(
        sql`EXISTS (SELECT 1 FROM ${apiKeys} WHERE ${theirs} AND ${apiKeys.client_id} = ${oauthCodes.client_id} AND ${apiKeys.user_id} = ${oauthCodes.user_id})`,
      ),
      // Its grants and tokens go with it (ON DELETE CASCADE).
      db.delete(apiKeys).where(theirs),
    ]);
    return meta.changes > 0;
  }

  /**
   * Ends every assistant connection of this person, and sign-ins not yet traded
   * for tokens (statements for a batch): their password or two-step was reset.
   */
  static endConnections(userId: string): D1PreparedStatement[] {
    return endConnectionQueries(userId).map(statement);
  }
}
