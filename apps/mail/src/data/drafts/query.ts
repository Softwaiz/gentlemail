import { and, count, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import type { User } from "@/lib/auth";
import type { DraftFileRow, DraftRow } from "@/lib/drafts";
import { chunks } from "@/lib/util";
import { db } from "../db";
import { draftFiles, drafts } from "../schema";

/*
 * Drafts and the files on them. Private to the person writing them: every read of what's in a mailbox takes the user.
 * Writes are in mutation.ts. What goes with a file in storage, and the sweeps, are in lib/drafts.ts.
 *
 * Nothing here checks that the person can open the mailbox: callers do, before calling. So never add "use server" to
 * this file: browsers could then call these directly.
 */

/** This person's drafts in a mailbox, not deleted from the list. */
const theirs = (user: User, mailboxId: string) => and(eq(drafts.mailbox_id, mailboxId), eq(drafts.user_id, user.id), isNull(drafts.deleted_at));

export class DraftQuery {
  /** One of this person's drafts in this mailbox, or null. */
  static async get(user: User, mailboxId: string, id: string): Promise<DraftRow | null> {
    return (await db.select().from(drafts).where(and(eq(drafts.id, id), theirs(user, mailboxId))).get()) ?? null;
  }

  /** The last 200 changed, newest first. */
  static async list(user: User, mailboxId: string): Promise<DraftRow[]> {
    return db.select().from(drafts).where(theirs(user, mailboxId)).orderBy(desc(drafts.updated_at)).limit(200);
  }

  static async count(user: User, mailboxId: string): Promise<number> {
    return db.$count(drafts, theirs(user, mailboxId));
  }

  /** This person's draft replies in a conversation, newest first. */
  static async inThread(user: User, mailboxId: string, threadId: string): Promise<DraftRow[]> {
    return db
      .select()
      .from(drafts)
      .where(and(theirs(user, mailboxId), eq(drafts.thread_id, threadId)))
      .orderBy(desc(drafts.updated_at));
  }

  /** Whether this person deleted it from the list, and Undo can still bring it back. */
  static async isDeleted(user: User, mailboxId: string, id: string): Promise<boolean> {
    const row = await db
      .select({ id: drafts.id })
      .from(drafts)
      .where(and(eq(drafts.id, id), eq(drafts.mailbox_id, mailboxId), eq(drafts.user_id, user.id), isNotNull(drafts.deleted_at)))
      .get();
    return !!row;
  }

  /** Everyone's drafts deleted from the list before this time: for the sweep only. */
  static async deletedBefore(time: number, max: number): Promise<{ id: string }[]> {
    return db
      .select({ id: drafts.id })
      .from(drafts)
      .where(and(isNotNull(drafts.deleted_at), lt(drafts.deleted_at, time)))
      .limit(max);
  }

  /* ---------- Files. The caller has read the draft as its writer. ---------- */

  static async files(draftId: string): Promise<DraftFileRow[]> {
    return db.select().from(draftFiles).where(eq(draftFiles.draft_id, draftId)).orderBy(draftFiles.created_at);
  }

  /** How many files each draft holds; those with none aren't there. */
  static async fileCounts(ids: string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    for (const part of chunks(ids)) {
      const found = await db.select({ draft_id: draftFiles.draft_id, n: count() }).from(draftFiles).where(inArray(draftFiles.draft_id, part)).groupBy(draftFiles.draft_id);
      for (const r of found) counts.set(r.draft_id, r.n);
    }
    return counts;
  }

  /** Which of these stored files a draft still holds: for the sweep only. */
  static async heldFiles(keys: string[]): Promise<Set<string>> {
    const held = new Set<string>();
    for (const part of chunks(keys)) {
      const found = await db.select({ r2_key: draftFiles.r2_key }).from(draftFiles).where(inArray(draftFiles.r2_key, part));
      for (const r of found) held.add(r.r2_key);
    }
    return held;
  }
}
