import { env } from "cloudflare:workers";
import { type ApiKeyRow, type Connection, type Grant, type ListGrant, MAILBOX_PERMS_SQL, SCOPES, type Scope, liveListGrantSql } from "@/lib/apikeys";
import { exists, rows } from "../rows";

/*
 * API keys, and the assistants people connected by signing in: the same table, where an assistant has a user_id. Writes
 * are in mutation.ts. Checking the key of a request, and what a grant covers, is in lib/apikeys.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type KeyKind = "keys" | "connections";
type Page = { size: number; offset: number };

export class ApiKeyQuery {
  /** The mailboxes a key or assistant can do something on (`covered`: coveredMailboxes in lib/apikeys.ts), with what it can do on each. */
  static async mailboxes(covered: { sql: string; binds: unknown[] }) {
    const { results } = await env.DB.prepare(
      `SELECT b.id, b.address, b.display_name, b.active,
       ${MAILBOX_PERMS_SQL}
     FROM ${covered.sql}
     GROUP BY b.id HAVING ${SCOPES.map((s) => `MAX(g.can_${s}) = 1`).join(" OR ")}
     ORDER BY b.address`,
    )
      .bind(...covered.binds)
      .all<{ id: string; address: string; display_name: string; active: number } & Record<`can_${Scope}`, number>>();
    return results;
  }

  /** A page of the keys made in Admin, active ones first. Assistants are in connections(). */
  static async list({ size, offset }: Page): Promise<ApiKeyRow[]> {
    return rows<ApiKeyRow>(
      env.DB.prepare("SELECT * FROM api_keys WHERE user_id IS NULL ORDER BY revoked_at IS NOT NULL, created_at DESC LIMIT ? OFFSET ?").bind(size, offset),
    );
  }

  /** The live API key (not an assistant) with this hash. */
  static async byHash(hash: string): Promise<ApiKeyRow | null> {
    return env.DB.prepare("SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL AND user_id IS NULL").bind(hash).first<ApiKeyRow>();
  }

  /** Whether this is a key (not an assistant) that wasn't revoked. */
  static async isActive(id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM api_keys WHERE id = ? AND revoked_at IS NULL AND user_id IS NULL").bind(id));
  }

  /** Assistants connected by signing in, newest first: one person's, or a page of everyone's. */
  static async connections(of: { userId: string } | Page): Promise<Connection[]> {
    const mine = "userId" in of;
    return rows<Connection>(
      env.DB.prepare(
        `SELECT k.*, u.email AS user_email FROM api_keys k JOIN users u ON u.id = k.user_id
         WHERE k.revoked_at IS NULL ${mine ? "AND k.user_id = ?" : ""} ORDER BY k.created_at DESC
         ${mine ? "" : "LIMIT ? OFFSET ?"}`,
      ).bind(...(mine ? [of.userId] : [of.size, of.offset])),
    );
  }

  /** What every live key, or every live assistant (or one person's), may do on mailboxes. */
  static async grants(kind: KeyKind, userId?: string): Promise<(Grant & { key_id: string })[]> {
    return rows<Grant & { key_id: string }>(
      env.DB.prepare(
        `SELECT g.* FROM api_key_grants g JOIN api_keys k ON k.id = g.key_id
         WHERE k.revoked_at IS NULL AND k.user_id IS ${kind === "keys" ? "NULL" : "NOT NULL"} ${userId ? "AND k.user_id = ?" : ""}`,
      ).bind(...(userId ? [userId] : [])),
    );
  }

  /** The same on lists: only lists that still exist, and for an assistant, only while its person has the Campaigns right. */
  static async listGrants(kind: KeyKind, userId?: string): Promise<(ListGrant & { key_id: string })[]> {
    return rows<ListGrant & { key_id: string }>(
      env.DB.prepare(
        `SELECT g.* FROM api_key_list_grants g JOIN api_keys k ON k.id = g.key_id
         WHERE k.revoked_at IS NULL AND k.user_id IS ${kind === "keys" ? "NULL" : "NOT NULL"}
           AND ${liveListGrantSql("g")}
           ${kind === "connections" ? "AND EXISTS (SELECT 1 FROM users u WHERE u.id = k.user_id AND (u.role = 'admin' OR u.can_campaign = 1))" : ""}
           ${userId ? "AND k.user_id = ?" : ""}`,
      ).bind(...(userId ? [userId] : [])),
    );
  }
}
