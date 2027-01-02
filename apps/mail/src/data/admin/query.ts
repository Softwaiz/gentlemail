import { sql } from "drizzle-orm";
import type { User } from "@/lib/auth";
import { type UpdateNews, isUpdateCheckOn, updateNews } from "@/lib/updates";
import { db } from "../db";
import { apiKeys, domains, mailboxes, users, webhooks } from "../schema";

/*
 * What only admins read from the database and no area owns: how many each Admin tab holds, and update checks. The news
 * of an update, which the rest of the app reads too, has its SQL in lib/updates.ts and is called from here. Writes are
 * in mutation.ts.
 *
 * Nothing here checks access: the routes (requireAdmin) and each action (adminOnly) do, before calling it.
 * So never add "use server" to this file: browsers could then call these directly.
 */

export type AdminCounts = Record<"domains" | "users" | "mailboxes" | "keys" | "assistants" | "webhooks", number>;

export class AdminQuery {
  /** How many each of Admin's tabs holds. */
  static async counts(): Promise<AdminCounts> {
    const counts = await db.get<AdminCounts>(
      sql`SELECT (SELECT COUNT(*) FROM ${domains}) AS domains,
                 (SELECT COUNT(*) FROM ${users}) AS users,
                 (SELECT COUNT(*) FROM ${mailboxes}) AS mailboxes,
                 (SELECT COUNT(*) FROM ${apiKeys} WHERE ${apiKeys.user_id} IS NULL) AS keys,
                 (SELECT COUNT(*) FROM ${apiKeys} WHERE ${apiKeys.user_id} IS NOT NULL AND ${apiKeys.revoked_at} IS NULL) AS assistants,
                 (SELECT COUNT(*) FROM ${webhooks}) AS webhooks`,
    );
    return counts!;
  }

  /* ---------- Updates ---------- */

  static async isUpdateCheckOn(): Promise<boolean> {
    return isUpdateCheckOn();
  }

  static async updateNews(user: User): Promise<UpdateNews | null> {
    return updateNews(user);
  }


}
