"use server";

import { env } from "cloudflare:workers";
import { requestInfo, serverAction, serverQuery } from "rwsdk/worker";
import { signedIn } from "@/app/actions/guards";
import { COMPOSER_HTML_LIMIT, COMPOSER_RAW_LIMIT, cleanComposerHtml, composerText } from "@/lib/compose/html";
import { type MessageRow } from "@/lib/db";
import {
  DRAFT_FILES_LIMIT,
  DRAFT_FILES_MAX,
  type DraftFields,
  type DraftFile,
  type DraftRow,
  deleteDraft,
  deleteStored,
  publicFile,
} from "@/lib/drafts";
import { byteLength, newId, now } from "@/lib/util";
import { DraftMutation } from "@/data/drafts/mutation";
import { DraftQuery } from "@/data/drafts/query";
import type { User } from "@/lib/auth";
import { t } from "@lingui/core/macro";
import { MailboxQuery } from "@/data/mailboxes/query";

/*
 * Saving a draft and adding or removing its files happen while the person writes, so those are POST
 * queries: like actions they change data and check access, but the page (and the composer on it) isn't
 * drawn again after each one. Deleting, restoring and discarding are actions: the page shows the result.
 */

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
  const mailbox = await MailboxQuery.getFor(user, w.mailboxId);
  if (!mailbox) return null;
  const draft = w.id ? await DraftQuery.get(user, mailbox.id, w.id) : null;
  return { user, mailbox, draft };
}

/** No draft under that id: deleted from the list (still there for Undo), or gone for good. */
async function missing(user: User, mailboxId: string, id: string): Promise<DraftResult> {
  return (await DraftQuery.isDeleted(user, mailboxId, id)) ? { status: "deleted" } : { status: "gone" };
}

/** A new, empty draft: the message it replies to or forwards must be in the same mailbox. */
async function createDraft(user: User, mailboxId: string, w: Where): Promise<DraftRow> {
  const mode = w.mode === "reply" || w.mode === "forward" ? w.mode : null;
  const original =
    w.originalId && mode
      ? await env.DB.prepare("SELECT id, thread_id FROM messages WHERE id = ? AND mailbox_id = ?")
          .bind(w.originalId, mailboxId)
          .first<Pick<MessageRow, "id" | "thread_id">>()
      : null;
  return DraftMutation.add(user, mailboxId, original && mode ? { mode, id: original.id, threadId: original.thread_id } : null);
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
    if (input.id && !draft) return missing(user, mailbox.id, input.id);

    const fields = await cleanFields(input.fields);
    if (!fields) return tooLong();
    // Checked before anything is written or deleted: an older window never undoes a newer save.
    if (draft && !input.force && draft.version !== input.version) return { status: "conflict", theirs: { ...fieldsOf(draft), version: draft.version } };
    const files = draft ? await DraftQuery.files(draft.id) : [];

    // An empty draft is never kept.
    if (isEmpty(fields) && !files.length) {
      if (draft) await deleteDraft(draft);
      return { status: "saved", id: null, version: null };
    }

    if (!draft) draft = await createDraft(user, mailbox.id, input);

    const saved = await DraftMutation.save(user, draft.id, fields, input.force ? null : draft.version);
    if (saved === null) {
      // Another window saved between the read and the write.
      const latest = await DraftQuery.get(user, mailbox.id, draft.id);
      return latest ? { status: "conflict", theirs: { ...fieldsOf(latest), version: latest.version } } : missing(user, mailbox.id, draft.id);
    }
    return { status: "saved", id: draft.id, version: saved };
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
    if (w.id && !found.draft) return missing(found.user, found.mailbox.id, w.id);

    const incoming = form.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0);
    const existing = found.draft ? await DraftQuery.files(found.draft.id) : [];
    const total = [...existing, ...incoming].reduce((n, f) => n + f.size, 0);
    if (total > DRAFT_FILES_LIMIT) return { status: "error", error: t({ id: "errors.attachments_limit", message: "Attachments are limited to 25 MB in total." }) };
    if (existing.length + incoming.length > DRAFT_FILES_MAX)
      return { status: "error", error: t({ id: "errors.max_files", message: "A message can carry at most 32 files, images inside it included." }) };

    const draft = found.draft ?? (await createDraft(found.user, found.mailbox.id, w));
    const ts = now();
    const files: Parameters<typeof DraftMutation.addFiles>[1] = [];
    for (const f of incoming) {
      const id = newId();
      const key = `drafts/${found.mailbox.id}/${draft.id}/${id}`;
      const type = f.type || "application/octet-stream";
      // Stored first: one left without its row, if the next step fails, is swept a day later.
      await env.MAIL_BUCKET.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: type }, customMetadata: { filename: f.name } });
      files.push({ id, filename: f.name.slice(0, 255) || "file", content_type: type, size: f.size, r2_key: key });
    }
    await DraftMutation.addFiles(draft.id, files, ts);
    return { status: "saved", id: draft.id, version: draft.version, files: (await DraftQuery.files(draft.id)).map(publicFile) };
  },
], { method: "POST" });

export const removeDraftFile = serverQuery([
  signedIn,
  async (input: { mailboxId: string; id: string; fileId: string }): Promise<DraftResult> => {
    const found = await load(input);
    if (!found) return noAccess();
    if (!found.draft) return missing(found.user, found.mailbox.id, input.id);
    const file = (await DraftQuery.files(found.draft.id)).find((f) => f.id === input.fileId);
    if (file) {
      await DraftMutation.removeFile(file.id);
      await deleteStored([file.r2_key]);
    }
    return { status: "saved", id: found.draft.id, version: found.draft.version, files: (await DraftQuery.files(found.draft.id)).map(publicFile) };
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

/** Deletes the writer's own drafts in a mailbox, among `ids`, or brings them back. */
async function setDeleted(input: { mailboxId: string; ids: string[] }, deleted: boolean): Promise<DeleteResult> {
  const user = requestInfo.ctx.user!;
  const mailbox = await MailboxQuery.getFor(user, input.mailboxId);
  if (!mailbox) return { ok: false, error: noAccessText() };
  return { ok: true, ids: await DraftMutation.setDeleted(user, mailbox.id, [...new Set(input.ids.map(String))].slice(0, 500), deleted) };
}

/**
 * Deletes drafts from the list without opening them. They're hidden at once and removed for good,
 * with their files, a few minutes later, so Undo can bring them back meanwhile.
 */
export const deleteDrafts = serverAction([
  signedIn,
  async (input: { mailboxId: string; ids: string[] }): Promise<DeleteResult> => setDeleted(input, true),
]);

/** Undo: brings back drafts deleted from the list, if they're not removed for good yet. */
export const restoreDrafts = serverAction([
  signedIn,
  async (input: { mailboxId: string; ids: string[] }): Promise<DeleteResult> => setDeleted(input, false),
]);
