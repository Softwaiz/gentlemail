import { env } from "cloudflare:workers";
import { chunks, makeSnippet } from "./util";
import { DraftMutation } from "@/data/drafts/mutation";
import { DraftQuery } from "@/data/drafts/query";
import { SettingMutation } from "@/data/settings/mutation";
import { SettingQuery } from "@/data/settings/query";

/*
 * Drafts: their limits, and what involves their files in storage (deleting, sending, the sweeps). Reading and saving them
 * is in data/drafts/.
 */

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
export type DraftFileRow = DraftFile & { draft_id: string; r2_key: string; created_at: number };

/** What's written in a draft. */
export type DraftFields = { to: string; cc: string; bcc: string; subject: string; html: string; body: string; signature: boolean };

/** What a draft's files may add up to, as for sending. */
export const DRAFT_FILES_LIMIT = 25 * 1024 * 1024;
/** Files a message can carry (the email service's limit, images in the text included). */
export const DRAFT_FILES_MAX = 32;
/** Uploads that no draft holds are deleted this long after they were made. */
export const ORPHAN_AFTER_MS = 24 * 3600_000;
/** A draft deleted from the list can be brought back (Undo) until it's removed for good, this long after. */
export const DELETED_KEPT_MS = 10 * 60_000;

export const publicFile = (f: DraftFile): DraftFile => ({ id: f.id, filename: f.filename, content_type: f.content_type, size: f.size });

export const draftSnippet = (d: Pick<DraftRow, "body">) => makeSnippet(d.body);

/** Deletes a draft, then its files. A file left behind if storage fails is swept by purgeOrphanDraftFiles. */
export async function deleteDraft(draft: Pick<DraftRow, "id">) {
  const files = await DraftQuery.files(draft.id);
  await DraftMutation.remove(draft.id).run();
  await deleteStored(files.map((f) => f.r2_key));
}

export async function deleteStored(keys: string[]) {
  for (const part of chunks(keys, 1000)) await env.MAIL_BUCKET.delete(part);
}

/** Every minute: removes for good, with their files, drafts deleted from the list a while ago. */
export async function purgeDeletedDrafts(at = Date.now(), max = 100) {
  const deleted = await DraftQuery.deletedBefore(at - DELETED_KEPT_MS, max);
  for (const d of deleted) await deleteDraft(d);
  return deleted.length;
}

const SWEEP_CURSOR = "draft_files_sweep_cursor";

/**
 * Hourly: deletes uploads that no draft holds a day after they were made (an upload whose draft
 * was never saved, a draft deleted while a file was on its way, a mailbox or person deleted).
 * Each run looks at a few pages and carries on from there the next hour, starting over at the end.
 */
export async function purgeOrphanDraftFiles(at = Date.now(), maxPages = 5) {
  const cutoff = at - ORPHAN_AFTER_MS;
  let cursor: string | undefined = (await SettingQuery.get(SWEEP_CURSOR)) || undefined;
  let removed = 0;
  for (let page = 0; page < maxPages; page++) {
    // A cursor kept from the last run that storage no longer takes: start over.
    const list = await env.MAIL_BUCKET.list({ prefix: "drafts/", cursor }).catch(() => env.MAIL_BUCKET.list({ prefix: "drafts/" }));
    const old = list.objects.filter((o) => o.uploaded.getTime() < cutoff).map((o) => o.key);
    const held = await DraftQuery.heldFiles(old);
    const orphans = old.filter((k) => !held.has(k));
    await deleteStored(orphans);
    removed += orphans.length;
    cursor = list.truncated ? list.cursor : undefined;
    if (!cursor) break;
  }
  await SettingMutation.put(SWEEP_CURSOR, cursor ?? "").run();
  return removed;
}

/** Files for sending: read from storage. null if one is missing. */
export async function draftFilesForSending(draftId: string) {
  const out: { filename: string; type: string; content: ArrayBuffer }[] = [];
  for (const f of await DraftQuery.files(draftId)) {
    const obj = await env.MAIL_BUCKET.get(f.r2_key);
    if (!obj) return null;
    out.push({ filename: f.filename, type: f.content_type, content: await obj.arrayBuffer() });
  }
  return out;
}
