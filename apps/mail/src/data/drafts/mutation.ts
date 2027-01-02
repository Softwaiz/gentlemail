import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { User } from "@/lib/auth";
import type { DraftFields, DraftFileRow, DraftRow } from "@/lib/drafts";
import { chunks, newId, now } from "@/lib/util";
import { db, statement } from "../db";
import { draftFiles, drafts } from "../schema";

/*
 * Writes to drafts and the list of files on them (see query.ts). The files themselves are in storage: lib/drafts.ts and
 * the actions put them there and delete them.
 *
 * Nothing here checks that the person can open the mailbox: callers do, before calling. So never add "use server" to
 * this file: browsers could then call these directly.
 */

export class DraftMutation {
  /** A new, empty draft. `on`: the message it replies to or forwards, which the caller found in the same mailbox. */
  static async add(user: User, mailboxId: string, on: { mode: "reply" | "forward"; id: string; threadId: string } | null): Promise<DraftRow> {
    const ts = now();
    const row: DraftRow = {
      id: newId(),
      mailbox_id: mailboxId,
      user_id: user.id,
      mode: on?.mode ?? null,
      original_id: on?.id ?? null,
      thread_id: on?.mode === "reply" ? on.threadId : null,
      to_text: "",
      cc_text: "",
      bcc_text: "",
      subject: "",
      html: "",
      body: "",
      signature: 1,
      version: 1,
      created_at: ts,
      updated_at: ts,
      deleted_at: null,
    };
    await db.insert(drafts).values({
      id: row.id,
      mailbox_id: mailboxId,
      user_id: user.id,
      mode: row.mode,
      original_id: row.original_id,
      thread_id: row.thread_id,
      version: 1,
      created_at: ts,
      updated_at: ts,
    });
    return row;
  }

  /**
   * Saves what's written, and returns the version written, in the same statement: never another window's. Null when
   * nothing was: the draft is gone, or it isn't at `version` any more (null writes over any version).
   */
  static async save(user: User, id: string, f: DraftFields, version: number | null): Promise<number | null> {
    const [saved] = await db
      .update(drafts)
      .set({
        to_text: f.to,
        cc_text: f.cc,
        bcc_text: f.bcc,
        subject: f.subject,
        html: f.html,
        body: f.body,
        signature: f.signature ? 1 : 0,
        version: sql`${drafts.version} + 1`,
        updated_at: now(),
      })
      .where(and(eq(drafts.id, id), eq(drafts.user_id, user.id), isNull(drafts.deleted_at), version === null ? undefined : eq(drafts.version, version)))
      .returning({ version: drafts.version });
    return saved?.version ?? null;
  }

  /** Marks this person's own drafts in a mailbox, among `ids`, as deleted, or not any more (Undo). Returns those changed. */
  static async setDeleted(user: User, mailboxId: string, ids: string[], deleted: boolean): Promise<string[]> {
    const at = deleted ? now() : null;
    const changed: string[] = [];
    for (const part of chunks(ids, 90)) {
      const results = await db
        .update(drafts)
        .set({ deleted_at: at })
        .where(
          and(
            eq(drafts.mailbox_id, mailboxId),
            eq(drafts.user_id, user.id),
            deleted ? isNull(drafts.deleted_at) : isNotNull(drafts.deleted_at),
            inArray(drafts.id, part),
          ),
        )
        .returning({ id: drafts.id });
      changed.push(...results.map((r) => r.id));
    }
    return changed;
  }

  /**
   * Deletes a draft for good (a statement, to run or to batch: a sent message and its draft change together). Its files
   * stay in storage: see deleteDraft in lib/drafts.ts.
   */
  static remove(id: string): D1PreparedStatement {
    return statement(db.delete(drafts).where(eq(drafts.id, id)));
  }

  /** Files already in storage, all or none. */
  static async addFiles(draftId: string, files: Omit<DraftFileRow, "draft_id" | "created_at">[], at: number): Promise<void> {
    await db.batch([
      db.update(drafts).set({ updated_at: at }).where(eq(drafts.id, draftId)),
      ...files.map((f) =>
        db.insert(draftFiles).values({ id: f.id, draft_id: draftId, filename: f.filename, content_type: f.content_type, size: f.size, r2_key: f.r2_key, created_at: at }),
      ),
    ]);
  }

  static async removeFile(id: string): Promise<void> {
    await db.delete(draftFiles).where(eq(draftFiles.id, id));
  }
}
