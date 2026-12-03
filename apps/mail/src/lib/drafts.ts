import { env } from "cloudflare:workers";
import type { User } from "./auth";
import { chunks, makeSnippet } from "./util";

/* Drafts: private to the person writing them, in a mailbox they can open. Every read here takes the user. */

export type DraftRow = {
  id: string;
  mailbox_id: string;
  user_id: string;
  mode: "reply" | "forward" | null;
  original_id: string | null;
  thread_id: string | null;
  to_text: string;
  cc_text: string;
  bcc_text: string;
  subject: string;
  html: string;
  body: string;
  signature: number;
  version: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
};

export type DraftFile = { id: string; filename: string; content_type: string; size: number };
type DraftFileRow = DraftFile & { draft_id: string; r2_key: string; created_at: number };

/** What a draft's files may add up to, as for sending. */
export const DRAFT_FILES_LIMIT = 25 * 1024 * 1024;
/** Files a message can carry (the email service's limit, images in the text included). */
export const DRAFT_FILES_MAX = 32;
/** Uploads that no draft holds are deleted this long after they were made. */
export const ORPHAN_AFTER_MS = 24 * 3600_000;
/** A draft deleted from the list can be brought back (Undo) until it's removed for good, this long after. */
export const DELETED_KEPT_MS = 10 * 60_000;

/** One of this person's drafts in this mailbox, or null. The caller has checked the mailbox. */
export function getDraft(user: User, mailboxId: string, id: string) {
  return env.DB.prepare("SELECT * FROM drafts WHERE id = ? AND mailbox_id = ? AND user_id = ? AND deleted_at IS NULL")
    .bind(id, mailboxId, user.id)
    .first<DraftRow>();
}

export async function listDrafts(user: User, mailboxId: string): Promise<DraftRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM drafts WHERE mailbox_id = ? AND user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200")
    .bind(mailboxId, user.id)
    .all<DraftRow>();
  return results;
}

export async function countDrafts(user: User, mailboxId: string): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM drafts WHERE mailbox_id = ? AND user_id = ? AND deleted_at IS NULL")
    .bind(mailboxId, user.id)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** This person's draft replies in a conversation, newest first. */
export async function threadDrafts(user: User, mailboxId: string, threadId: string): Promise<DraftRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM drafts WHERE mailbox_id = ? AND thread_id = ? AND user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC",
  )
    .bind(mailboxId, threadId, user.id)
    .all<DraftRow>();
  return results;
}

export async function draftFiles(draftId: string): Promise<DraftFileRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM draft_files WHERE draft_id = ? ORDER BY created_at")
    .bind(draftId)
    .all<DraftFileRow>();
  return results;
}

export const publicFile = (f: DraftFile): DraftFile => ({ id: f.id, filename: f.filename, content_type: f.content_type, size: f.size });

export const draftSnippet = (d: Pick<DraftRow, "body">) => makeSnippet(d.body);

/** Deletes a draft, then its files. A file left behind if storage fails is swept by purgeOrphanDraftFiles. */
export async function deleteDraft(draft: Pick<DraftRow, "id">) {
  const files = await draftFiles(draft.id);
  await env.DB.prepare("DELETE FROM drafts WHERE id = ?").bind(draft.id).run();
  await deleteStored(files.map((f) => f.r2_key));
}

export async function deleteStored(keys: string[]) {
  for (const part of chunks(keys, 1000)) await env.MAIL_BUCKET.delete(part);
}

/** Every minute: removes for good, with their files, drafts deleted from the list a while ago. */
export async function purgeDeletedDrafts(at = Date.now(), max = 100) {
  const { results } = await env.DB.prepare("SELECT id FROM drafts WHERE deleted_at IS NOT NULL AND deleted_at < ? LIMIT ?")
    .bind(at - DELETED_KEPT_MS, max)
    .all<{ id: string }>();
  for (const d of results) await deleteDraft(d);
  return results.length;
}

const SWEEP_CURSOR = "draft_files_sweep_cursor";

/**
 * Hourly: deletes uploads that no draft holds a day after they were made (an upload whose draft
 * was never saved, a draft deleted while a file was on its way, a mailbox or person deleted).
 * Each run looks at a few pages and carries on from there the next hour, starting over at the end.
 */
export async function purgeOrphanDraftFiles(at = Date.now(), maxPages = 5) {
  const cutoff = at - ORPHAN_AFTER_MS;
  const kept = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(SWEEP_CURSOR).first<{ value: string }>();
  let cursor: string | undefined = kept?.value || undefined;
  let removed = 0;
  for (let page = 0; page < maxPages; page++) {
    // A cursor kept from the last run that storage no longer takes: start over.
    const list = await env.MAIL_BUCKET.list({ prefix: "drafts/", cursor }).catch(() => env.MAIL_BUCKET.list({ prefix: "drafts/" }));
    const old = list.objects.filter((o) => o.uploaded.getTime() < cutoff).map((o) => o.key);
    const held = new Set<string>();
    for (const part of chunks(old)) {
      const { results } = await env.DB.prepare(`SELECT r2_key FROM draft_files WHERE r2_key IN (${part.map(() => "?").join(",")})`)
        .bind(...part)
        .all<{ r2_key: string }>();
      for (const r of results) held.add(r.r2_key);
    }
    const orphans = old.filter((k) => !held.has(k));
    await deleteStored(orphans);
    removed += orphans.length;
    cursor = list.truncated ? list.cursor : undefined;
    if (!cursor) break;
  }
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(SWEEP_CURSOR, cursor ?? "")
    .run();
  return removed;
}

/** Files for sending: read from storage. null if one is missing. */
export async function draftFilesForSending(draftId: string) {
  const out: { filename: string; type: string; content: ArrayBuffer }[] = [];
  for (const f of await draftFiles(draftId)) {
    const obj = await env.MAIL_BUCKET.get(f.r2_key);
    if (!obj) return null;
    out.push({ filename: f.filename, type: f.content_type, content: await obj.arrayBuffer() });
  }
  return out;
}
