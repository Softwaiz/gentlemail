import { env } from "cloudflare:workers";
import type { User } from "../auth";
import { type Mailbox, type MessageRow, getHtmlBody, replyRecipients } from "../db";
import { MessageQuery } from "@/data/messages/query";
import { DraftQuery } from "@/data/drafts/query";
import { type DraftFile, publicFile } from "../drafts";
import { replyIntro } from "../outbound";
import { hasSignature, logoUrl, signatureLook } from "../signature";
import { signatureBlock } from "../signature/html";
import { formatAddr, htmlToText, textToHtml } from "../util";

/*
 * What a composer opens with, wherever it's drawn: the full page, a panel docked at the bottom
 * right, or a reply inside its conversation. Only reads; the caller has checked the mailbox.
 */

export type ComposerOpen = {
  /** A draft to go on with. */
  draftId?: string | null;
  /** A message to reply to (with `all` for everyone) or forward. */
  reply?: string | null;
  all?: boolean;
  forward?: string | null;
  /** Recipients to start with (a mailto-style link). */
  to?: string | null;
};

export type ComposerData = {
  mailboxId: string;
  from: { name: string; address: string };
  draft: { id: string | null; version: number | null; files: DraftFile[] };
  mode: "reply" | "forward" | null;
  original: { id: string; threadId: string; folder: string } | null;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  /** The text to start with, as HTML. */
  html: string;
  /** The mailbox's signature as it will look, or null if it has none; and whether to add it. */
  signature: { html: string; on: boolean } | null;
  /** The message replied to or forwarded, shown under the text. */
  quote: { intro: string; from: string; text: string } | null;
  /** Files a forward carries along. */
  forwardFiles: { id: string; filename: string; size: number }[];
};

export type ComposerLoad = { ok: true; data: ComposerData } | { ok: false; reason: "gone" | "missing" };

const prefix = (p: string, s: string) => (s.toLowerCase().startsWith(p.toLowerCase()) ? s : `${p} ${s}`);

async function loadOriginal(mailbox: Mailbox, id: string | null | undefined) {
  if (!id) return null;
  return env.DB.prepare("SELECT * FROM messages WHERE id = ? AND mailbox_id = ?").bind(id, mailbox.id).first<MessageRow>();
}

export async function loadComposer(user: User, mailbox: Mailbox, open: ComposerOpen): Promise<ComposerLoad> {
  let draft = open.draftId ? await DraftQuery.get(user, mailbox.id, open.draftId) : null;
  // Sent or discarded since the link was made.
  if (open.draftId && !draft) return { ok: false, reason: "gone" };
  const replyId = draft ? (draft.mode === "reply" ? draft.original_id : null) : open.reply;
  const forwardId = draft ? (draft.mode === "forward" ? draft.original_id : null) : open.forward;
  const original = await loadOriginal(mailbox, replyId ?? forwardId);
  if ((open.reply || open.forward) && !original && !draft) return { ok: false, reason: "missing" };
  const mode = original ? (replyId ? "reply" : "forward") : null;

  // Reply opens the reply already being written in this conversation, rather than a second one.
  if (!draft && original && mode === "reply") [draft = null] = await DraftQuery.inThread(user, mailbox.id, original.thread_id);

  let to = open.to ?? "";
  let cc = "";
  let bcc = "";
  let subject = "";
  if (draft) ({ to_text: to, cc_text: cc, bcc_text: bcc, subject } = draft);
  else if (original && mode === "reply") {
    const r = replyRecipients(original, mailbox.address, !!open.all);
    to = r.to.map(formatAddr).join(", ");
    cc = r.cc.map(formatAddr).join(", ");
    subject = prefix("Re:", original.subject);
  } else if (original && mode === "forward") subject = prefix("Fwd:", original.subject);

  const quoteText = original
    ? original.text_body?.trim()
      ? original.text_body
      : htmlToText((await getHtmlBody(original)) ?? original.snippet)
    : "";
  // Images shown in the message go along inside it, so they aren't listed as files.
  const forwardFiles =
    original && mode === "forward"
      ? (await MessageQuery.attachments([original.id])).filter((a) => a.disposition !== "inline" || !a.content_id).map((a) => ({ id: a.id, filename: a.filename, size: a.size }))
      : [];

  return {
    ok: true,
    data: {
      mailboxId: mailbox.id,
      from: { name: mailbox.display_name, address: mailbox.address },
      draft: { id: draft?.id ?? null, version: draft?.version ?? null, files: draft ? (await DraftQuery.files(draft.id)).map(publicFile) : [] },
      mode,
      original: original ? { id: original.id, threadId: original.thread_id, folder: original.folder } : null,
      to,
      cc,
      bcc,
      subject,
      html: draft ? draft.html || (draft.body && textToHtml(draft.body)) || "" : "",
      signature: hasSignature(mailbox) ? { html: signatureBlock(signatureLook(mailbox, logoUrl(mailbox))), on: draft ? !!draft.signature : true } : null,
      // The intro is written as it goes out, in English.
      quote: original ? { intro: mode === "reply" ? replyIntro(original) : "", from: original.from_name || original.from_addr, text: quoteText.slice(0, 2000) } : null,
      forwardFiles,
    },
  };
}
