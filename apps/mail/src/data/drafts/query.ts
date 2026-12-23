import { env } from "cloudflare:workers";
import type { User } from "@/lib/auth";
import type { DraftFileRow, DraftRow } from "@/lib/drafts";
import { chunks } from "@/lib/util";
import { exists, rows } from "../rows";

/*
 * Drafts and the files on them. Private to the person writing them: every read of what's in a mailbox takes the user.
 * Writes are in mutation.ts. What goes with a file in storage, and the sweeps, are in lib/drafts.ts.
 *
 * Nothing here checks that the person can open the mailbox: callers do, before calling. So never add "use server" to
 * this file: browsers could then call these directly.
 */

export class DraftQuery {
  /** One of this person's drafts in this mailbox, or null. */
  static async get(user: User, mailboxId: string, id: string): Promise<DraftRow | null> {
    return env.DB.prepare("SELECT * FROM drafts WHERE id = ? AND mailbox_id = ? AND user_id = ? AND deleted_at IS NULL").bind(id, mailboxId, user.id).first<DraftRow>();
  }

  /** The last 200 changed, newest first. */
  static async list(user: User, mailboxId: string): Promise<DraftRow[]> {
    return rows<DraftRow>(
      env.DB.prepare("SELECT * FROM drafts WHERE mailbox_id = ? AND user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200").bind(mailboxId, user.id),
    );
  }

  static async count(user: User, mailboxId: string): Promise<number> {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM drafts WHERE mailbox_id = ? AND user_id = ? AND deleted_at IS NULL")
      .bind(mailboxId, user.id)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  /** This person's draft replies in a conversation, newest first. */
  static async inThread(user: User, mailboxId: string, threadId: string): Promise<DraftRow[]> {
    return rows<DraftRow>(
      env.DB.prepare("SELECT * FROM drafts WHERE mailbox_id = ? AND thread_id = ? AND user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC").bind(
        mailboxId,
        threadId,
        user.id,
      ),
    );
  }

  /** Whether this person deleted it from the list, and Undo can still bring it back. */
  static async isDeleted(user: User, mailboxId: string, id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM drafts WHERE id = ? AND mailbox_id = ? AND user_id = ? AND deleted_at IS NOT NULL").bind(id, mailboxId, user.id));
  }

  /** Everyone's drafts deleted from the list before this time: for the sweep only. */
  static async deletedBefore(time: number, max: number): Promise<{ id: string }[]> {
    return rows<{ id: string }>(env.DB.prepare("SELECT id FROM drafts WHERE deleted_at IS NOT NULL AND deleted_at < ? LIMIT ?").bind(time, max));
  }

  /* ---------- Files. The caller has read the draft as its writer. ---------- */

  static async files(draftId: string): Promise<DraftFileRow[]> {
    return rows<DraftFileRow>(env.DB.prepare("SELECT * FROM draft_files WHERE draft_id = ? ORDER BY created_at").bind(draftId));
  }

  /** How many files each draft holds; those with none aren't there. */
  static async fileCounts(ids: string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    for (const part of chunks(ids)) {
      const found = await rows<{ draft_id: string; n: number }>(
        env.DB.prepare(`SELECT draft_id, COUNT(*) AS n FROM draft_files WHERE draft_id IN (${part.map(() => "?").join(",")}) GROUP BY draft_id`).bind(...part),
      );
      for (const r of found) counts.set(r.draft_id, r.n);
    }
    return counts;
  }

  /** Which of these stored files a draft still holds: for the sweep only. */
  static async heldFiles(keys: string[]): Promise<Set<string>> {
    const held = new Set<string>();
    for (const part of chunks(keys)) {
      const found = await rows<{ r2_key: string }>(env.DB.prepare(`SELECT r2_key FROM draft_files WHERE r2_key IN (${part.map(() => "?").join(",")})`).bind(...part));
      for (const r of found) held.add(r.r2_key);
    }
    return held;
  }
}
