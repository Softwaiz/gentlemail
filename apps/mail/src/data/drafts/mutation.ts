import { env } from "cloudflare:workers";
import type { User } from "@/lib/auth";
import type { DraftFields, DraftFileRow, DraftRow } from "@/lib/drafts";
import { chunks, newId, now } from "@/lib/util";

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
    await env.DB.prepare(
      `INSERT INTO drafts (id, mailbox_id, user_id, mode, original_id, thread_id, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
      .bind(row.id, mailboxId, user.id, row.mode, row.original_id, row.thread_id, ts, ts)
      .run();
    return row;
  }

  /**
   * Saves what's written, and returns the version written, in the same statement: never another window's. Null when
   * nothing was: the draft is gone, or it isn't at `version` any more (null writes over any version).
   */
  static async save(user: User, id: string, f: DraftFields, version: number | null): Promise<number | null> {
    const saved = await env.DB.prepare(
      `UPDATE drafts SET to_text = ?, cc_text = ?, bcc_text = ?, subject = ?, html = ?, body = ?, signature = ?,
         version = version + 1, updated_at = ?
       WHERE id = ? AND user_id = ? AND deleted_at IS NULL ${version === null ? "" : "AND version = ?"}
       RETURNING version`,
    )
      .bind(f.to, f.cc, f.bcc, f.subject, f.html, f.body, f.signature ? 1 : 0, now(), id, user.id, ...(version === null ? [] : [version]))
      .first<{ version: number }>();
    return saved?.version ?? null;
  }

  /** Marks this person's own drafts in a mailbox, among `ids`, as deleted, or not any more (Undo). Returns those changed. */
  static async setDeleted(user: User, mailboxId: string, ids: string[], deleted: boolean): Promise<string[]> {
    const at = deleted ? now() : null;
    const changed: string[] = [];
    for (const part of chunks(ids, 90)) {
      const { results } = await env.DB.prepare(
        `UPDATE drafts SET deleted_at = ? WHERE mailbox_id = ? AND user_id = ? AND deleted_at IS ${deleted ? "NULL" : "NOT NULL"}
           AND id IN (${part.map(() => "?").join(",")}) RETURNING id`,
      )
        .bind(at, mailboxId, user.id, ...part)
        .all<{ id: string }>();
      changed.push(...results.map((r) => r.id));
    }
    return changed;
  }

  /**
   * Deletes a draft for good (a statement, to run or to batch: a sent message and its draft change together). Its files
   * stay in storage: see deleteDraft in lib/drafts.ts.
   */
  static remove(id: string): D1PreparedStatement {
    return env.DB.prepare("DELETE FROM drafts WHERE id = ?").bind(id);
  }

  /** Files already in storage, all or none. */
  static async addFiles(draftId: string, files: Omit<DraftFileRow, "draft_id" | "created_at">[], at: number): Promise<void> {
    await env.DB.batch([
      ...files.map((f) =>
        env.DB.prepare("INSERT INTO draft_files (id, draft_id, filename, content_type, size, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
          f.id,
          draftId,
          f.filename,
          f.content_type,
          f.size,
          f.r2_key,
          at,
        ),
      ),
      env.DB.prepare("UPDATE drafts SET updated_at = ? WHERE id = ?").bind(at, draftId),
    ]);
  }

  static async removeFile(id: string): Promise<void> {
    await env.DB.prepare("DELETE FROM draft_files WHERE id = ?").bind(id).run();
  }
}
