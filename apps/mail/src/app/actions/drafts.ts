"use server";

import { env } from "cloudflare:workers";
import { requestInfo, serverAction, serverQuery } from "rwsdk/worker";
import { signedIn } from "@/app/actions/guards";
import { COMPOSER_HTML_LIMIT, COMPOSER_RAW_LIMIT, cleanComposerHtml, composerText } from "@/lib/compose-html";
import { type MessageRow, getMailboxForUser } from "@/lib/db";
import {
  DRAFT_FILES_LIMIT,
  DRAFT_FILES_MAX,
  type DraftFile,
  type DraftRow,
  deleteDraft,
  deleteStored,
  draftFiles,
  getDraft,
  publicFile,
} from "@/lib/drafts";
import { byteLength, chunks, newId, now } from "@/lib/util";
import { t } from "@lingui/core/macro";

/*
 * Saving a draft and adding or removing its files happen while the person writes, so those are POST
 * queries: like actions they change data and check access, but the page (and the composer on it) isn't
 * drawn again after each one. Deleting, restoring and discarding are actions: the page shows the result.
 */

export type DraftFields = { to: string; cc: string; bcc: string; subject: string; html: string; body: string; signature: boolean };

export type DraftResult =
  /** id null: nothing worth keeping, and no draft (any there was is deleted). */
  | { status: "saved"; id: string | null; version: number | null; files?: DraftFile[] }
  /** Another window saved since this one's version: nothing was written. */
  | { status: "conflict"; theirs: DraftFields & { version: number } }
  /** Sent or discarded elsewhere. */
  | { status: "gone" }
  /** Deleted from the Drafts list: Undo there, or Keep it here, brings it back. */
  | { status: "deleted" }
  | { status: "error"; error: string };

type Where = { mailboxId: string; id: string | null; mode: string | null; originalId: string | null };

const noAccessText = () => t({ id: "errors.no_mailbox_access", message: "You don't have access to this mailbox." });
const noAccess = (): DraftResult => ({ status: "error", error: noAccessText() });
const tooLong = (): DraftResult => ({ status: "error", error: t({ id: "drafts.too_long", message: "This message is too long to be saved." }) });

const fieldsOf = (d: DraftRow): DraftFields => ({
  to: d.to_text,
  cc: d.cc_text,
  bcc: d.bcc_text,
  subject: d.subject,
  html: d.html,
  body: d.body,
  signature: !!d.signature,
});

/** The mailbox and, if it has one, the draft: only the writer's own, in a mailbox they can still open. */
async function load(w: Pick<Where, "mailboxId" | "id">) {
  const user = requestInfo.ctx.user!;
  const mailbox = await getMailboxForUser(user, w.mailboxId);
  if (!mailbox) return null;
  const draft = w.id ? await getDraft(user, mailbox.id, w.id) : null;
  return { user, mailbox, draft };
}

/** No draft under that id: deleted from the list (still there for Undo), or gone for good. */
async function missing(userId: string, mailboxId: string, id: string): Promise<DraftResult> {
  const row = await env.DB.prepare("SELECT 1 FROM drafts WHERE id = ? AND mailbox_id = ? AND user_id = ? AND deleted_at IS NOT NULL")
    .bind(id, mailboxId, userId)
    .first();
  return row ? { status: "deleted" } : { status: "gone" };
}

/** A new, empty draft: the message it replies to or forwards must be in the same mailbox. */
async function createDraft(userId: string, mailboxId: string, w: Where): Promise<DraftRow> {
  const original =
    w.originalId && (w.mode === "reply" || w.mode === "forward")
      ? await env.DB.prepare("SELECT id, thread_id FROM messages WHERE id = ? AND mailbox_id = ?")
          .bind(w.originalId, mailboxId)
          .first<Pick<MessageRow, "id" | "thread_id">>()
      : null;
  const ts = now();
  const row: DraftRow = {
    id: newId(),
    mailbox_id: mailboxId,
    user_id: userId,
    mode: original ? (w.mode as "reply" | "forward") : null,
    original_id: original?.id ?? null,
    thread_id: original && w.mode === "reply" ? original.thread_id : null,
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
    .bind(row.id, mailboxId, userId, row.mode, row.original_id, row.thread_id, ts, ts)
    .run();
  return row;
}

/** Keeps the composer's own formatting, as sending does, and writes the plain text from it. */
async function cleanFields(f: DraftFields): Promise<DraftFields | null> {
  const clip = (s: unknown, n: number) => String(s ?? "").slice(0, n);
  let html = "";
  let body = clip(f.body, COMPOSER_HTML_LIMIT);
  if (typeof f.html === "string" && f.html.trim()) {
    if (f.html.length > COMPOSER_RAW_LIMIT) return null;
    const clean = await cleanComposerHtml(f.html);
    const plain = composerText(clean);
    if (byteLength(clean) + byteLength(plain) > COMPOSER_HTML_LIMIT) return null;
    if (plain) {
      html = clean;
      body = plain;
    } else body = "";
  }
  return {
    to: clip(f.to, 10_000),
    cc: clip(f.cc, 10_000),
    bcc: clip(f.bcc, 10_000),
    subject: clip(f.subject, 1_000),
    html,
    body,
    signature: !!f.signature,
  };
}

const isEmpty = (f: DraftFields) => ![f.to, f.cc, f.bcc, f.subject, f.body].some((v) => v.trim());

/**
 * Saves what the composer holds. `version` is the one this window last saved or opened: if the
 * draft has moved on since, nothing is written and the other version comes back, unless `force`.
 */
export const saveDraft = serverQuery([
  signedIn,
  async (input: Where & { version: number | null; fields: DraftFields; force?: boolean }): Promise<DraftResult> => {
    const found = await load(input);
    if (!found) return noAccess();
    const { user, mailbox } = found;
    let draft = found.draft;
    if (input.id && !draft) return missing(user.id, mailbox.id, input.id);

    const fields = await cleanFields(input.fields);
    if (!fields) return tooLong();
    // Checked before anything is written or deleted: an older window never undoes a newer save.
    if (draft && !input.force && draft.version !== input.version) return { status: "conflict", theirs: { ...fieldsOf(draft), version: draft.version } };
    const files = draft ? await draftFiles(draft.id) : [];

    // An empty draft is never kept.
    if (isEmpty(fields) && !files.length) {
      if (draft) await deleteDraft(draft);
      return { status: "saved", id: null, version: null };
    }

    if (!draft) draft = await createDraft(user.id, mailbox.id, input);

    // The version written is the one returned, in the same statement: never another window's.
    const saved = await env.DB.prepare(
      `UPDATE drafts SET to_text = ?, cc_text = ?, bcc_text = ?, subject = ?, html = ?, body = ?, signature = ?,
         version = version + 1, updated_at = ?
       WHERE id = ? AND user_id = ? AND deleted_at IS NULL ${input.force ? "" : "AND version = ?"}
       RETURNING version`,
    )
      .bind(
        fields.to,
        fields.cc,
        fields.bcc,
        fields.subject,
        fields.html,
        fields.body,
        fields.signature ? 1 : 0,
        now(),
        draft.id,
        user.id,
        ...(input.force ? [] : [draft.version]),
      )
      .first<{ version: number }>();
    if (!saved) {
      // Another window saved between the read and the write.
      const latest = await getDraft(user, mailbox.id, draft.id);
      return latest ? { status: "conflict", theirs: { ...fieldsOf(latest), version: latest.version } } : missing(user.id, mailbox.id, draft.id);
    }
    return { status: "saved", id: draft.id, version: saved.version };
  },
], { method: "POST" });

/**
 * Uploads files to a draft as they're added, creating the draft if there's none yet.
 * The form holds mailbox_id, draft_id, mode, original and the files.
 */
export const addDraftFiles = serverQuery([
  signedIn,
  async (form: FormData): Promise<DraftResult> => {
    const str = (k: string) => String(form.get(k) ?? "") || null;
    const w: Where = { mailboxId: str("mailbox_id") ?? "", id: str("draft_id"), mode: str("mode"), originalId: str("original") };
    const found = await load(w);
    if (!found) return noAccess();
    if (w.id && !found.draft) return missing(found.user.id, found.mailbox.id, w.id);

    const incoming = form.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0);
    const existing = found.draft ? await draftFiles(found.draft.id) : [];
    const total = [...existing, ...incoming].reduce((n, f) => n + f.size, 0);
    if (total > DRAFT_FILES_LIMIT) return { status: "error", error: t({ id: "errors.attachments_limit", message: "Attachments are limited to 25 MB in total." }) };
    if (existing.length + incoming.length > DRAFT_FILES_MAX)
      return { status: "error", error: t({ id: "errors.max_files", message: "A message can carry at most 32 files, images inside it included." }) };

    const draft = found.draft ?? (await createDraft(found.user.id, found.mailbox.id, w));
    const ts = now();
    const stmts: D1PreparedStatement[] = [];
    for (const f of incoming) {
      const id = newId();
      const key = `drafts/${found.mailbox.id}/${draft.id}/${id}`;
      const type = f.type || "application/octet-stream";
      // Stored first: one left without its row, if the next step fails, is swept a day later.
      await env.MAIL_BUCKET.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: type }, customMetadata: { filename: f.name } });
      stmts.push(
        env.DB.prepare("INSERT INTO draft_files (id, draft_id, filename, content_type, size, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
          id,
          draft.id,
          f.name.slice(0, 255) || "file",
          type,
          f.size,
          key,
          ts,
        ),
      );
    }
    stmts.push(env.DB.prepare("UPDATE drafts SET updated_at = ? WHERE id = ?").bind(ts, draft.id));
    await env.DB.batch(stmts);
    return { status: "saved", id: draft.id, version: draft.version, files: (await draftFiles(draft.id)).map(publicFile) };
  },
], { method: "POST" });

export const removeDraftFile = serverQuery([
  signedIn,
  async (input: { mailboxId: string; id: string; fileId: string }): Promise<DraftResult> => {
    const found = await load(input);
    if (!found) return noAccess();
    if (!found.draft) return missing(found.user.id, found.mailbox.id, input.id);
    const file = (await draftFiles(found.draft.id)).find((f) => f.id === input.fileId);
    if (file) {
      await env.DB.prepare("DELETE FROM draft_files WHERE id = ?").bind(file.id).run();
      await deleteStored([file.r2_key]);
    }
    return { status: "saved", id: found.draft.id, version: found.draft.version, files: (await draftFiles(found.draft.id)).map(publicFile) };
  },
], { method: "POST" });

/** Deletes the draft and its files. Already gone counts as done. */
export const discardDraft = serverAction([
  signedIn,
  async (input: { mailboxId: string; id: string }): Promise<DraftResult> => {
    const found = await load(input);
    if (!found) return noAccess();
    if (found.draft) await deleteDraft(found.draft);
    return { status: "saved", id: null, version: null };
  },
]);

export type DeleteResult = { ok: true; ids: string[] } | { ok: false; error: string };

/** Marks the writer's own drafts in a mailbox, among `ids`, as `deleted` (a time) or not (null). Returns those changed. */
async function markDeleted(mailboxId: string, ids: string[], deleted: number | null): Promise<DeleteResult> {
  const user = requestInfo.ctx.user!;
  const mailbox = await getMailboxForUser(user, mailboxId);
  if (!mailbox) return { ok: false, error: noAccessText() };
  const changed: string[] = [];
  for (const part of chunks([...new Set(ids.map(String))].slice(0, 500), 90)) {
    const { results } = await env.DB.prepare(
      `UPDATE drafts SET deleted_at = ? WHERE mailbox_id = ? AND user_id = ? AND deleted_at IS ${deleted === null ? "NOT NULL" : "NULL"}
         AND id IN (${part.map(() => "?").join(",")}) RETURNING id`,
    )
      .bind(deleted, mailbox.id, user.id, ...part)
      .all<{ id: string }>();
    changed.push(...results.map((r) => r.id));
  }
  return { ok: true, ids: changed };
}

/**
 * Deletes drafts from the list without opening them. They're hidden at once and removed for good,
 * with their files, a few minutes later, so Undo can bring them back meanwhile.
 */
export const deleteDrafts = serverAction([
  signedIn,
  async (input: { mailboxId: string; ids: string[] }): Promise<DeleteResult> => markDeleted(input.mailboxId, input.ids, now()),
]);

/** Undo: brings back drafts deleted from the list, if they're not removed for good yet. */
export const restoreDrafts = serverAction([
  signedIn,
  async (input: { mailboxId: string; ids: string[] }): Promise<DeleteResult> => markDeleted(input.mailboxId, input.ids, null),
]);
