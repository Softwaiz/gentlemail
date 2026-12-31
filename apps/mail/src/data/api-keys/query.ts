import { and, desc, eq, getTableColumns, isNotNull, isNull, sql } from "drizzle-orm";
import { type ApiKeyRow, type Connection, type Grant, type ListGrant, MAILBOX_PERMS_SQL, SCOPES, type Scope, liveListGrantSql } from "@/lib/apikeys";
import { db } from "../db";
import { fragment } from "../rows";
import { apiKeyGrants, apiKeyListGrants, apiKeys, users } from "../schema";

/*
 * API keys, and the assistants people connected by signing in: the same table, where an assistant has a user_id. Writes
 * are in mutation.ts. Checking the key of a request, and what a grant covers, is in lib/apikeys.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type KeyKind = "keys" | "connections";
type Page = { size: number; offset: number };

/** Live keys made in Admin, or live assistants (one person's, with `userId`). */
const live = (kind: KeyKind, userId?: string) =>
  and(isNull(apiKeys.revoked_at), kind === "keys" ? isNull(apiKeys.user_id) : isNotNull(apiKeys.user_id), userId ? eq(apiKeys.user_id, userId) : undefined);

export class ApiKeyQuery {
  /**
   * The mailboxes a key or assistant can do something on (`covered`: coveredMailboxes in lib/apikeys.ts), with what it
   * can do on each. SQL: the rule comes from lib/apikeys.ts as text.
   */
  static async mailboxes(covered: { sql: string; binds: unknown[] }) {
    return db.all<{ id: string; address: string; display_name: string; active: number } & Record<`can_${Scope}`, number>>(
      sql`SELECT b.id, b.address, b.display_name, b.active, ${sql.raw(MAILBOX_PERMS_SQL)}
          FROM ${fragment(covered)}
          GROUP BY b.id HAVING ${sql.raw(SCOPES.map((s) => `MAX(g.can_${s}) = 1`).join(" OR "))}
          ORDER BY b.address`,
    );
  }

  /** A page of the keys made in Admin, active ones first. Assistants are in connections(). */
  static async list({ size, offset }: Page): Promise<ApiKeyRow[]> {
    return db
      .select()
      .from(apiKeys)
      .where(isNull(apiKeys.user_id))
      .orderBy(isNotNull(apiKeys.revoked_at), desc(apiKeys.created_at))
      .limit(size)
      .offset(offset);
  }

  /** The live API key (not an assistant) with this hash. */
  static async byHash(hash: string): Promise<ApiKeyRow | null> {
    return (await db.select().from(apiKeys).where(and(eq(apiKeys.key_hash, hash), live("keys"))).get()) ?? null;
  }

  /** Whether this is a key (not an assistant) that wasn't revoked. */
  static async isActive(id: string): Promise<boolean> {
    return !!(await db.select({ id: apiKeys.id }).from(apiKeys).where(and(eq(apiKeys.id, id), live("keys"))).get());
  }

  /** Assistants connected by signing in, newest first: one person's, or a page of everyone's. */
  static async connections(of: { userId: string } | Page): Promise<Connection[]> {
    const mine = "userId" in of;
    const query = db
      .select({ ...getTableColumns(apiKeys), user_email: users.email })
      .from(apiKeys)
      .innerJoin(users, eq(users.id, apiKeys.user_id))
      .where(and(isNull(apiKeys.revoked_at), mine ? eq(apiKeys.user_id, of.userId) : undefined))
      .orderBy(desc(apiKeys.created_at))
      .$dynamic();
    return mine ? query : query.limit(of.size).offset(of.offset);
  }

  /** What every live key, or every live assistant (or one person's), may do on mailboxes. */
  static async grants(kind: KeyKind, userId?: string): Promise<(Grant & { key_id: string })[]> {
    return db
      .select(getTableColumns(apiKeyGrants))
      .from(apiKeyGrants)
      .innerJoin(apiKeys, eq(apiKeys.id, apiKeyGrants.key_id))
      .where(live(kind, userId));
  }

  /** The same on lists: only lists that still exist, and for an assistant, only while its person has the Campaigns right. */
  static async listGrants(kind: KeyKind, userId?: string): Promise<(ListGrant & { key_id: string })[]> {
    return db
      .select(getTableColumns(apiKeyListGrants))
      .from(apiKeyListGrants)
      .innerJoin(apiKeys, eq(apiKeys.id, apiKeyListGrants.key_id))
      .where(
        and(
          live(kind, userId),
          sql.raw(liveListGrantSql("api_key_list_grants")),
          kind === "connections" ? sql`EXISTS (SELECT 1 FROM ${users} u WHERE u.id = ${apiKeys.user_id} AND (u.role = 'admin' OR u.can_campaign = 1))` : undefined,
        ),
      );
  }
}
