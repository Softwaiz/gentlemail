import { env } from "cloudflare:workers";
import { fieldsOf, kindOf, usable } from "./conditions";
import { blocksOf, parseDocument } from "./document/index.ts";
import { copyDesignImages, copyHeaderImage, deleteCampaignImages, deleteHeaderImage, isUploadedImage } from "./image";
import { composerText } from "../compose/html";
import { readyTemplate } from "./templates";
import { sesEvents } from "../senders";
import { sesAccount } from "../ses";
import { newId } from "../util";
import { CampaignMutation } from "@/data/campaigns/mutation";
import { CampaignQuery } from "@/data/campaigns/query";
import { MailboxQuery } from "@/data/mailboxes/query";
import { SenderQuery } from "@/data/senders/query";
import { type CampaignSettings, SettingQuery } from "@/data/settings/query";

/*
 * Campaigns (PRD 16, phase 3): what one is, starting a new one from a template or another campaign, and what stops one
 * from being sent. Reading and saving them is in data/campaigns/. Who may do what is checked by the callers
 * (campaignsOnly, adminOnly, mailbox access).
 */

export type CampaignStatus = "draft" | "scheduled" | "sending" | "paused" | "done" | "cancelled";

export type CampaignRow = {
  id: string;
  number: number;
  name: string;
  sender_id: string | null;
  reply_mailbox_id: string | null;
  default_language: string;
  header_image: string;
  /** 1: each email loads its image from its own address, and the first load is recorded (off by default). */
  track_opens: number;
  status: CampaignStatus;
  batch_size: number | null;
  interval_minutes: number | null;
  scheduled_at: number | null;
  started_at: number | null;
  finished_at: number | null;
  next_batch_at: number | null;
  stopped_reason: string | null;
  replies: number;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  /** The builder's design (PRD 36) as JSON, with the default language's words; null for one written in the editor. */
  document: string | null;
};

export type VersionRow = {
  campaign_id: string;
  language: string;
  subject: string;
  preview: string;
  html: string;
  text: string;
  button_label: string;
  button_url: string;
  updated_at: number;
  /** For a designed campaign, this language's own words by block (JSON); null for the default language. */
  words: string | null;
};

/** A campaign can be changed only before it starts. */
export const isEditable = (s: CampaignStatus) => s === "draft";

/* ---------- Writing ---------- */

/** A new draft, from nothing or from a ready template. Returns its id. */
export async function createCampaign(input: { name: string; userId: string; language: string; template?: string | null }): Promise<string> {
  const tpl = input.template ? readyTemplate(input.template) : null;
  const saved = input.template && !tpl ? await CampaignQuery.template(input.template) : null;
  const v = tpl
    ? { subject: tpl.subject, preview: tpl.preview, html: tpl.html, text: "", button_label: tpl.buttonLabel, button_url: tpl.buttonUrl, header_image: "" }
    : saved ?? { subject: "", preview: "", html: "", text: "", button_label: "", button_url: "", header_image: "" };
  return CampaignMutation.add({
    name: input.name,
    userId: input.userId,
    language: input.language,
    content: {
      ...v,
      text: v.text || htmlTextGuess(v.html),
      // A saved template can only hold an address: uploaded images belong to one campaign.
      header_image: isUploadedImage(v.header_image) ? "" : v.header_image,
    },
  });
}

/** The plain text of a template's HTML before the composer has written it (paragraphs to lines, tags off). */
const htmlTextGuess = (html: string) =>
  html
    .replace(/<p><br><\/p>/g, "\n")
    .replace(/<\/p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();

/**
 * A new draft with the same content, lists and settings as this campaign, and its own copy of the header image.
 * Returns its id, or null if the campaign was deleted meanwhile.
 */
export async function duplicateCampaign(id: string, userId: string, name: string): Promise<string | null> {
  const original = await CampaignQuery.get(id);
  if (!original) return null;
  // Its image is copied first, so the new draft points at its own copy from the start.
  const copy = newId();
  const image = await copyHeaderImage(id, copy, original.header_image);
  // A design's images too (PRD 36, answer 18): the copy points at its own, so deleting either never breaks the other.
  const document = original.document ? await copyDesignImages(id, copy, original.document) : null;
  let made = false;
  try {
    made = await CampaignMutation.duplicate(id, copy, { userId, name, headerImage: image, document });
  } finally {
    // Not added (the original was deleted meanwhile, or the database failed): no draft holds the copies.
    if (!made) await deleteCampaignImages(copy);
  }
  return made ? copy : null;
}

/* ---------- Before sending ---------- */

export type SendProblem =
  | "no_lists"
  | "no_recipients"
  /** People are on the lists, but none matches the conditions. */
  | "no_match"
  /** A condition on a field of these lists has no value, or one that doesn't fit (it would be ignored: more people). */
  | "condition_incomplete"
  /** A condition on a field none of these lists has any more (a list unticked, a field deleted). */
  | "condition_field_gone"
  | "no_sender"
  | "no_reply"
  | "no_subject"
  | "no_content"
  | "no_postal_address"
  | "no_ses"
  /** The bounce reports are gone from SES: nothing is sent without them. */
  | "no_reports";

/** Whether a design says anything: a text with words, an image, or a button with its label and link. */
export function designHasContent(json: string): boolean {
  const d = parseDocument(json);
  if (!d.ok) return false;
  return blocksOf(d.value).some((b) =>
    b.type === "Text" ? !!composerText(b.props.text).trim() : b.type === "Image" ? !!b.props.src : b.type === "Button" ? !!(b.props.label.trim() && b.props.href.trim()) : false,
  );
}

/** What stops this campaign from being sent, in the order to fix it. Empty when it's ready. */
export async function sendProblems(c: CampaignRow, settings?: CampaignSettings): Promise<{ problems: SendProblem[]; recipients: number }> {
  const [listIds, conditions, versions, s, sender, reply] = await Promise.all([
    CampaignQuery.listIds(c.id),
    CampaignQuery.conditions(c.id),
    CampaignQuery.versions(c.id),
    settings ?? SettingQuery.campaignSettings(),
    c.sender_id ? SenderQuery.isVerified(c.sender_id) : null,
    c.reply_mailbox_id ? MailboxQuery.exists(c.reply_mailbox_id) : null,
  ]);
  const recipients = await CampaignQuery.countRecipients(listIds, conditions);
  const fields = conditions.length ? await fieldsOf(env.DB, listIds) : [];
  const problems: SendProblem[] = [];
  if (!listIds.length) problems.push("no_lists");
  else if (!recipients) {
    const narrowed = conditions.some((k) => usable(k, fields));
    problems.push(narrowed && (await CampaignQuery.countRecipients(listIds)) ? "no_match" : "no_recipients");
  }
  // A condition that can't be used would be left out, and the campaign would reach more people than meant: half
  // written, or on a field these lists don't have any more, it stops the send until it's fixed or removed.
  if (conditions.some((k) => kindOf(k.field, fields) && !usable(k, fields))) problems.push("condition_incomplete");
  if (conditions.some((k) => !kindOf(k.field, fields))) problems.push("condition_field_gone");
  if (!sender) problems.push("no_sender");
  if (!reply) problems.push("no_reply");
  if (!versions.length || versions.some((v) => !v.subject.trim())) problems.push("no_subject");
  if (!versions.length || (c.document ? !designHasContent(c.document) : versions.some((v) => !v.text.trim() && !/<img\b/i.test(v.html)))) problems.push("no_content");
  if (!s.postalAddress.trim()) problems.push("no_postal_address");
  const ses = await sesAccount();
  if (!ses || !ses.sendingEnabled) problems.push("no_ses");
  else if ((await sesEvents())?.lost) problems.push("no_reports");
  return { problems, recipients };
}
