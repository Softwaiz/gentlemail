import { env } from "cloudflare:workers";
import { fieldsOf, kindOf, usable } from "./conditions";
import { type Item, SLOTS, blocksOf, parseDocument } from "./document/index.ts";
import { copyDesignImages, copyHeaderImage, deleteCampaignImages, deleteHeaderImage, isUploadedImage } from "./image";
import { composerText } from "../compose/html";
import { readyTemplate } from "./templates";
import { type TemplateProblem, type VersionWords, templateProblems } from "./problems.ts";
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

/**
 * A new draft, from nothing or from a template (GentleMail's or one saved). A template's design comes with its own copy
 * of the template's images; a ready design starts in the brand (the last design's look). Returns its id.
 */
export async function createCampaign(input: { name: string; userId: string | null; language: string; template?: string | null }): Promise<string> {
  const tpl = input.template ? readyTemplate(input.template) : null;
  const saved = input.template && !tpl ? await CampaignQuery.template(input.template) : null;
  const id = await addCampaign(input, tpl, saved);
  let design: string | null = null;
  if (tpl?.document) {
    const brand = await SettingQuery.campaignBrand();
    design = JSON.stringify({ ...tpl.document, root: { props: { ...brand, ...tpl.look } } });
  } else if (saved?.document && input.template) design = await copyDesignImages(input.template, id, saved.document);
  if (design) await CampaignMutation.saveDesign(id, design, {});
  return id;
}

async function addCampaign(
  input: { name: string; userId: string | null; language: string },
  tpl: ReturnType<typeof readyTemplate>,
  saved: Awaited<ReturnType<typeof CampaignQuery.template>>,
): Promise<string> {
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

/**
 * Keeps a campaign as a template to start others from: its default language's subject, preview, message and button,
 * and its design with copies of its images (a template keeps them under its own id, as a campaign does). Null if the
 * campaign is gone.
 */
export async function saveAsTemplate(campaignId: string, name: string, userId: string): Promise<string | null> {
  const c = await CampaignQuery.get(campaignId);
  if (!c) return null;
  const v = (await CampaignQuery.versions(campaignId)).find((x) => x.language === c.default_language);
  const id = newId();
  const document = c.document ? await copyDesignImages(campaignId, id, c.document) : null;
  try {
    await CampaignMutation.addTemplate({
      id,
      name,
      userId,
      content: {
        subject: v?.subject ?? "",
        preview: v?.preview ?? "",
        html: v?.html ?? "",
        text: v?.text ?? "",
        button_label: v?.button_label ?? "",
        button_url: v?.button_url ?? "",
        // An uploaded header image belongs to its campaign; an address written before uploads stays.
        header_image: isUploadedImage(c.header_image) ? "" : c.header_image,
        document,
      },
    });
  } catch (e) {
    await deleteCampaignImages(id);
    throw e;
  }
  return id;
}

/** Deletes a saved template and its images. Campaigns started from it keep their own copies. */
export async function deleteTemplate(id: string): Promise<boolean> {
  const gone = await CampaignMutation.deleteTemplate(id);
  if (gone) await deleteCampaignImages(id);
  return gone;
}

/** Keeps a row or block of a campaign's design to drop into any campaign, with copies of its images. Returns its id. */
export async function saveBlock(campaignId: string, item: Item, name: string, userId: string): Promise<string> {
  const id = newId();
  const json = await copyDesignImages(campaignId, id, JSON.stringify(item));
  try {
    await CampaignMutation.addBlock({ id, name, item: json, userId });
  } catch (e) {
    await deleteCampaignImages(id);
    throw e;
  }
  return id;
}

/**
 * A saved block, ready to drop into a campaign: its images copied into the campaign, and new ids for it and what it
 * holds, so it can go in twice. Null if it was deleted or no longer reads as a block.
 */
export async function placeBlock(blockId: string, campaignId: string): Promise<Item | null> {
  const saved = await CampaignQuery.block(blockId);
  if (!saved) return null;
  const json = await copyDesignImages(blockId, campaignId, saved.item);
  const parsed = parseDocument({ content: [JSON.parse(json)] });
  if (!parsed.ok) return null;
  const fresh = (it: Item): Item => {
    const props = { ...it.props, id: crypto.randomUUID() } as Record<string, unknown>;
    if (it.type === "Row") for (const slot of SLOTS) props[slot] = (it.props[slot] as Item[]).map(fresh);
    return { ...it, props } as Item;
  };
  return fresh(parsed.value.content[0]);
}

/** Deletes a saved block and its images. Campaigns it was dropped into keep their own copies. */
export async function deleteBlock(id: string): Promise<boolean> {
  const gone = await CampaignMutation.deleteBlock(id);
  if (gone) await deleteCampaignImages(id);
  return gone;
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
  /** A mistake in its Liquid (an if without endif, an unknown filter, a condition on a field nobody has). */
  | "template_error"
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

/** The mistakes in a campaign's Liquid, in every language, against the fields of its lists. */
export function campaignProblems(c: Pick<CampaignRow, "document" | "default_language">, versions: VersionWords[], fields: { key: string }[]): TemplateProblem[] {
  const d = c.document ? parseDocument(c.document) : null;
  return templateProblems({ document: d?.ok ? d.value : null, versions, defaultLanguage: c.default_language, fields: fields.map((f) => f.key) });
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
  const fields = await fieldsOf(env.DB, listIds);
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
  if (campaignProblems(c, versions, fields).length) problems.push("template_error");
  if (!s.postalAddress.trim()) problems.push("no_postal_address");
  const ses = await sesAccount();
  if (!ses || !ses.sendingEnabled) problems.push("no_ses");
  else if ((await sesEvents())?.lost) problems.push("no_reports");
  return { problems, recipients };
}
