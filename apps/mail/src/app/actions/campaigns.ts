"use server";

import { requestInfo, serverAction, serverQuery } from "rwsdk/worker";
import { type ActionResult, adminOnly, campaignsOnly, fail, ok, text } from "@/app/actions/guards";
import { CampaignMutation, type VersionInput } from "@/data/campaigns/mutation";
import { CampaignQuery } from "@/data/campaigns/query";
import { SettingMutation } from "@/data/settings/mutation";
import { SenderQuery } from "@/data/senders/query";
import { checkCampaignPace, checkPaceSettings } from "@/lib/campaigns/pace";
import { readConditions } from "@/lib/campaigns/conditions";
import { type PreviewPerson, personOption } from "@/lib/campaigns/recipients";
import { HEADER_IMAGE_LIMIT, deleteCampaignImages, deleteHeaderImage, headerImageType, storeHeaderImage } from "@/lib/campaigns/image";
import { type EmailDocument, type Item, type Words, parseDocument, parseWords, versionDocument, withDefault } from "@/lib/campaigns/document";
import { renderDocumentEmail } from "@/lib/campaigns/document/render";
import { DESIGN_LIMIT, type DesignFailure, cleanDesign, designProblem, keepBrand, notWritten, prepareDesign, saveDraftDesign } from "@/lib/campaigns/document/save";
import { type Person, type Rendered, headerImageUrl, renderCampaign, versionFor } from "@/lib/campaigns/render";
import { campaignFooter } from "@/lib/campaigns/footer";
import { videoThumbnail } from "@/lib/campaigns/video";
import { createCampaign, deleteBlock, deleteTemplate, duplicateCampaign, isEditable, placeBlock, saveAsTemplate, saveBlock } from "@/lib/campaigns";
import { COMPOSER_RAW_LIMIT, cleanComposerHtml, composerText } from "@/lib/compose/html";
import { senderNotYours } from "@/app/actions/campaign-sending-errors";
import { LOCALES, isLocale } from "@/lib/i18n";
import { cleanName, parseFields } from "@/lib/lists";
import { t } from "@lingui/core/macro";
import { SettingQuery } from "@/data/settings/query";
import { MailboxQuery } from "@/data/mailboxes/query";

/*
 * Campaigns: writing them, and their settings. Every function checks the Campaigns right (campaignsOnly), and admin
 * for the instance's settings, whatever page it's posted from.
 */

const user = () => requestInfo.ctx.user!;
const gone = () => fail(t({ id: "campaigns.gone", message: "This campaign no longer exists." }));
const started = () => fail(t({ id: "campaigns.started", message: "This campaign has started: it can't be changed any more. Duplicate it to write a new one." }));

/**
 * An https address, or '' (http too for the button: some event pages are). Checked with its variables ({{email}})
 * standing in for a value, and kept as typed, so they're filled in for each person when it's sent.
 */
const cleanUrl = (s: string, allowHttp = false) => {
  const v = s.trim().slice(0, 2000);
  if (!v) return "";
  const standIn = v.replace(/\{\{[^{}]*\}\}/g, "x");
  if (/\s/.test(standIn)) return null;
  try {
    const u = new URL(standIn);
    if (u.protocol !== "https:" && !(allowHttp && u.protocol === "http:")) return null;
    // A variable may go in the path or the query, never in the scheme or the host.
    if (!/^https?:\/\/[^/?#{}]+(?:[/?#]|$)/i.test(v)) return null;
    return v;
  } catch {
    return null;
  }
};

export const createCampaignAction = serverAction([
  campaignsOnly,
  async (form: FormData): Promise<ActionResult> => {
    const name = cleanName(text(form, "name"));
    if (!name) return fail(t({ id: "campaigns.enter_name", message: "Give the campaign a name, such as December newsletter." }));
    const template = text(form, "template");
    const settings = await SettingQuery.campaignSettings();
    const first = !(await CampaignQuery.any());
    const id = await createCampaign({ name, userId: user().id, language: settings.language, template: template && template !== "blank" ? template : null });
    // The instance's first campaign: its page congratulates instead of the notice.
    if (first) return ok(undefined, { redirect: `/campaigns/${id}?first=1` });
    return ok(t({ id: "campaigns.created", message: "Campaign created." }), { redirect: `/campaigns/${id}` });
  },
]);

/** Reads one language's version from the editor's form. */
async function readVersion(form: FormData, language: string): Promise<VersionInput | { error: string }> {
  const raw = String(form.get(`html_${language}`) ?? "");
  if (raw.length > COMPOSER_RAW_LIMIT) return { error: t({ id: "campaigns.too_long", message: "This campaign is too long. Make it shorter." }) };
  const html = await cleanComposerHtml(raw, { headings: true });
  const buttonUrl = cleanUrl(text(form, `button_url_${language}`), true);
  if (buttonUrl === null) return { error: t({ id: "campaigns.button_url_invalid", message: "The button's link must be a web address starting with https://." }) };
  return {
    language,
    subject: text(form, `subject_${language}`).replace(/[\r\n]+/g, " ").slice(0, 300),
    preview: text(form, `preview_${language}`).slice(0, 300),
    html,
    text: composerText(html),
    buttonLabel: text(form, `button_label_${language}`).slice(0, 80),
    buttonUrl,
  };
}

/** Saves a draft from the editor. Only drafts change; the Reply-To mailbox must be one the person can open. */
export const saveCampaignAction = serverAction([
  campaignsOnly,
  async (form: FormData): Promise<ActionResult> => {
    const id = text(form, "id");
    const c = await CampaignQuery.get(id);
    if (!c) return gone();
    if (!isEditable(c.status)) return started();
    const name = cleanName(text(form, "name"));
    if (!name) return fail(t({ id: "campaigns.enter_name", message: "Give the campaign a name, such as December newsletter." }));

    const languages = [...new Set(form.getAll("languages").map(String))].filter(isLocale);
    if (!languages.length) return fail(t({ id: "campaigns.need_version", message: "Write the campaign in at least one language." }));
    const defaultLanguage = text(form, "default_language");
    if (!languages.includes(defaultLanguage as (typeof LOCALES)[number])) return fail(t({ id: "campaigns.default_missing", message: "The default language needs its own version." }));

    // Replies go to a mailbox this person can open, or the one already chosen (another person may have picked it).
    const reply = text(form, "reply_mailbox_id");
    let replyMailboxId: string | null = null;
    if (reply && reply !== "none") {
      if (reply !== c.reply_mailbox_id && !(await MailboxQuery.getFor(user(), reply)))
        return fail(t({ id: "campaigns.reply_not_yours", message: "Choose a mailbox you can open for replies." }));
      replyMailboxId = reply;
    }
    const sender = text(form, "sender_id");
    let senderId: string | null = null;
    if (sender && sender !== "none") {
      // A new choice must be verified; the one already saved is kept even if it no longer is (sending says so).
      if (sender !== c.sender_id && !(await SenderQuery.isVerified(sender)))
        return fail(t({ id: "campaigns.sender_unverified", message: "This sender isn't verified in Amazon SES yet." }));
      if (sender !== c.sender_id && !(await SenderQuery.maySendFrom(user(), sender))) return fail(senderNotYours());
      senderId = sender;
    }

    const settings = await SettingQuery.campaignSettings();
    const pace = checkCampaignPace(text(form, "batch_size"), text(form, "interval_minutes"), settings.pace.limits);
    if (!pace.ok) {
      const { maxBatch, minInterval } = settings.pace.limits;
      return fail(
        pace.problem === "batch"
          ? t({ id: "campaigns.pace_batch", message: `A batch is between 1 and ${maxBatch} people: admins set the limit.` })
          : t({ id: "campaigns.pace_interval", message: `Leave at least ${minInterval} minutes between batches: admins set the limit.` }),
      );
    }

    const listIds = [...new Set(form.getAll("list_ids").map(String))].slice(0, 500);
    let conditions: unknown = [];
    try {
      conditions = JSON.parse(String(form.get("conditions") ?? "[]"));
    } catch {}
    const versions: VersionInput[] = [];
    for (const language of languages) {
      const v = await readVersion(form, language);
      if ("error" in v) return fail(v.error);
      versions.push(v);
    }
    // A designed campaign's new default language takes its own words into the design; the old one keeps its as words.
    // Worked out and checked before anything is written, so a design that can't be saved leaves the campaign as it was.
    const design = c.document && defaultLanguage !== c.default_language ? parseDocument(c.document) : null;
    let ready: Awaited<ReturnType<typeof prepareDesign>> | null = null;
    if (design?.ok) {
      const words: Record<string, Words> = {};
      for (const v of await CampaignQuery.versions(id)) {
        const w = parseWords(v.words);
        if (w.ok) words[v.language] = w.value;
        // Its words become the design: unread, the new default would go out in the old one's.
        else if (v.language === defaultLanguage) return fail(t({ id: "campaigns.default_words_invalid", message: "This language's words can't be read. Open the builder in it and save them again before making it the default." }));
      }
      const swapped = withDefault(design.value, words, c.default_language, defaultLanguage);
      ready = await prepareDesign(languages, defaultLanguage, swapped.document, swapped.words);
      if (!ready.ok) return fail(designFailure(ready.reason));
    }
    // The campaign and its swapped design in one write: never the new default with the old one's words.
    const input = { name, senderId, replyMailboxId, defaultLanguage, trackOpens: form.get("track_opens") === "on", pace: pace.pace, listIds, conditions: readConditions(conditions), versions };
    if (!(await CampaignMutation.save(id, { ...input, readDefault: c.default_language, ...(ready?.ok ? { design: ready.design } : {}) })))
      return (await notWritten(id)) === "default_changed" ? fail(defaultChanged()) : started();
    if (ready?.ok) await keepBrand(ready.document);
    return ok(t({ id: "campaigns.saved", message: "Campaign saved." }));
  },
]);

/**
 * A draft's header image, picked in the editor: PNG, JPEG, GIF or WebP (read from its bytes, not its name), up to
 * 2 MB. Stored at once (the rest of the editor is saved with Save); the image it replaces is deleted.
 */
export const uploadHeaderImageAction = serverAction([
  campaignsOnly,
  async (form: FormData): Promise<ActionResult<{ image: string }>> => {
    const id = text(form, "id");
    const c = await CampaignQuery.get(id);
    if (!c) return gone();
    if (!isEditable(c.status)) return started();
    const file = form.get("image");
    if (!file || typeof file === "string" || !file.size) return fail(t({ id: "campaigns.image_none", message: "Choose an image first." }));
    if (file.size > HEADER_IMAGE_LIMIT) return fail(t({ id: "campaigns.image_size", message: "The header image can be at most 2 MB." }));
    const bytes = await file.arrayBuffer();
    const type = headerImageType(bytes);
    if (!type) return fail(t({ id: "campaigns.image_type", message: "Use a PNG, JPEG, GIF or WebP image." }));
    const image = await storeHeaderImage(id, bytes, type);
    if (!(await CampaignMutation.setHeaderImage(id, c.header_image, image))) {
      await deleteHeaderImage(id, image);
      return fail(t({ id: "campaigns.image_changed", message: "This campaign changed meanwhile. Reload the page and try again." }));
    }
    await deleteHeaderImage(id, c.header_image);
    return ok(t({ id: "campaigns.image_added", message: "Header image added." }), { data: { image } });
  },
]);

/** Takes a draft's header image away, and deletes it. */
export const removeHeaderImageAction = serverAction([
  campaignsOnly,
  async (id: string): Promise<ActionResult> => {
    const c = await CampaignQuery.get(String(id));
    if (!c) return gone();
    if (!isEditable(c.status)) return started();
    if (!c.header_image) return ok();
    if (!(await CampaignMutation.setHeaderImage(c.id, c.header_image, ""))) return fail(t({ id: "campaigns.image_changed", message: "This campaign changed meanwhile. Reload the page and try again." }));
    await deleteHeaderImage(c.id, c.header_image);
    return ok(t({ id: "campaigns.image_removed", message: "Header image removed." }));
  },
]);

/* ---------- The builder (PRD 36) ---------- */

export type DesignSaved = { ok: true; saved: number } | { ok: false; error: string };

/** What to tell someone whose design wasn't saved. */
function designFailure(reason: DesignFailure): string {
  return reason === "too_long"
    ? t({ id: "campaigns.too_long", message: "This campaign is too long. Make it shorter." })
    : reason === "invalid"
      ? t({ id: "builder.design_invalid", message: "This design can't be saved. Reload the page and try again." })
      : reason === "default_changed"
        ? defaultChanged()
        : t({ id: "campaigns.started", message: "This campaign has started: it can't be changed any more. Duplicate it to write a new one." });
}

const defaultChanged = () => t({ id: "builder.default_changed", message: "This campaign's default language changed in another tab. Reload the page to go on." });

/**
 * Saves a draft's design as it's changed in the builder: the document (with the default language's words) and each
 * other language's words. A `serverQuery` (POST): it checks access as an action does, without drawing the page again
 * after each change. Refused for a campaign that started, a document the renderer doesn't know, or one too big.
 */
export const saveCampaignDesignQuery = serverQuery(
  [
    campaignsOnly,
    async (input: { id: string; document: unknown; words?: Record<string, unknown>; defaultLanguage?: string }): Promise<DesignSaved> => {
      const id = String(input?.id ?? "");
      const c = await CampaignQuery.get(id);
      if (!c) return { ok: false, error: t({ id: "campaigns.gone", message: "This campaign no longer exists." }) };
      if (!isEditable(c.status)) return { ok: false, error: t({ id: "campaigns.started", message: "This campaign has started: it can't be changed any more. Duplicate it to write a new one." }) };
      // A tab opened before the default language changed holds the design in the old one: saving it would mix them up.
      if (input.defaultLanguage !== undefined && input.defaultLanguage !== c.default_language)
        return { ok: false, error: defaultChanged() };
      const r = await saveDraftDesign(c, input.document, input.words ?? {});
      if (!r.ok)
        return {
          ok: false,
          error: designFailure(r.reason),
        };
      return { ok: true, saved: Date.now() };
    },
  ],
  { method: "POST" },
);

export type ImageUploaded = { ok: true; image: string } | { ok: false; error: string };

/**
 * An image for a draft's design, picked in the builder (a cropped one is made in the browser): PNG, JPEG, GIF or WebP
 * (read from its bytes, not its name), up to 2 MB. Stored at once; the design saved next points at it.
 */
export const uploadCampaignImageQuery = serverQuery(
  [
    campaignsOnly,
    async (form: FormData): Promise<ImageUploaded> => {
      const id = text(form, "id");
      const c = await CampaignQuery.get(id);
      if (!c) return { ok: false, error: t({ id: "campaigns.gone", message: "This campaign no longer exists." }) };
      if (!isEditable(c.status)) return { ok: false, error: t({ id: "campaigns.started", message: "This campaign has started: it can't be changed any more. Duplicate it to write a new one." }) };
      const file = form.get("image");
      if (!file || typeof file === "string" || !file.size) return { ok: false, error: t({ id: "campaigns.image_none", message: "Choose an image first." }) };
      if (file.size > HEADER_IMAGE_LIMIT) return { ok: false, error: t({ id: "builder.image_size", message: "An image can be at most 2 MB." }) };
      const bytes = await file.arrayBuffer();
      const type = headerImageType(bytes);
      if (!type) return { ok: false, error: t({ id: "campaigns.image_type", message: "Use a PNG, JPEG, GIF or WebP image." }) };
      return { ok: true, image: await storeHeaderImage(id, bytes, type) };
    },
  ],
  { method: "POST" },
);

/** A video block's picture: the thumbnail of a YouTube or Vimeo link, fetched by the app and kept with the draft's images. */
export const videoThumbnailQuery = serverQuery(
  [
    campaignsOnly,
    async (input: { id: string; url: string }): Promise<ImageUploaded> => {
      const id = String(input?.id ?? "");
      const c = await CampaignQuery.get(id);
      if (!c) return { ok: false, error: t({ id: "campaigns.gone", message: "This campaign no longer exists." }) };
      if (!isEditable(c.status)) return { ok: false, error: t({ id: "campaigns.started", message: "This campaign has started: it can't be changed any more. Duplicate it to write a new one." }) };
      const r = await videoThumbnail(String(input?.url ?? "").slice(0, 2000), { fetcher: (url, init) => fetch(url, init), sniff: headerImageType, limit: HEADER_IMAGE_LIMIT });
      if (!r.ok)
        return {
          ok: false,
          error:
            r.reason === "link"
              ? t({ id: "builder.video_link_unknown", message: "The picture comes by itself for YouTube and Vimeo links. For another site, upload one." })
              : t({ id: "builder.video_no_picture", message: "This video's picture couldn't be fetched. Check the link, or upload a picture." }),
        };
      return { ok: true, image: await storeHeaderImage(id, r.bytes, r.type) };
    },
  ],
  { method: "POST" },
);

export const duplicateCampaignAction = serverAction([
  campaignsOnly,
  async (id: string): Promise<ActionResult> => {
    const c = await CampaignQuery.get(id);
    if (!c) return gone();
    const copy = await duplicateCampaign(id, user().id, cleanName(t({ id: "campaigns.copy_name", message: `${c.name} (copy)` })));
    if (!copy) return gone();
    return ok(t({ id: "campaigns.duplicated", message: "Duplicated: this is the new draft." }), { redirect: `/campaigns/${copy}` });
  },
]);

export const deleteCampaignAction = serverAction([
  campaignsOnly,
  async (id: string): Promise<ActionResult> => {
    const c = await CampaignQuery.get(id);
    if (!c) return gone();
    if (!(await CampaignMutation.remove(id))) return fail(t({ id: "campaigns.delete_sending", message: "Cancel the campaign before deleting it." }));
    // A draft's image goes with it. One that started keeps it: emails already delivered still show it.
    if (c.status === "draft") await deleteCampaignImages(id);
    return ok(t({ id: "campaigns.deleted", message: `${c.name} deleted.` }), { redirect: "/campaigns" });
  },
]);

/* ---------- Templates and saved blocks (PRD 36, phase 3) ---------- */

const templateName = (v: unknown) => cleanName(String(v ?? "")).slice(0, 120);

/** Keeps a campaign, sent or not, as a template to start others from: its content and design, with copies of its images. */
export const saveAsTemplateAction = serverAction([
  campaignsOnly,
  async (id: string, name: string): Promise<ActionResult> => {
    const clean = templateName(name);
    if (!clean) return fail(t({ id: "campaigns.template_name_empty", message: "Give the template a name." }));
    if (!(await saveAsTemplate(String(id), clean, user().id))) return gone();
    return ok(t({ id: "campaigns.template_saved", message: `Saved as the template ${clean}: it's offered for every new campaign.` }));
  },
]);

export const deleteTemplateAction = serverAction([
  campaignsOnly,
  async (id: string): Promise<ActionResult> => {
    if (!(await deleteTemplate(String(id)))) return fail(t({ id: "campaigns.template_gone", message: "This template no longer exists." }));
    return ok(t({ id: "campaigns.template_deleted", message: "Template deleted. Campaigns started from it keep their content." }));
  },
]);

export type BlockSaved = { ok: true; block: { id: string; name: string; item: Item } } | { ok: false; error: string };

/** Keeps a row or block of a draft's design, with copies of its images, to drop into any campaign. */
export const saveBlockQuery = serverQuery(
  [
    campaignsOnly,
    async (input: { campaignId: string; name: string; item: unknown }): Promise<BlockSaved> => {
      const campaignId = String(input?.campaignId ?? "");
      if (!(await CampaignQuery.get(campaignId))) return { ok: false, error: t({ id: "campaigns.gone", message: "This campaign no longer exists." }) };
      const name = templateName(input?.name);
      if (!name) return { ok: false, error: t({ id: "builder.block_name_empty", message: "Give it a name." }) };
      if (JSON.stringify(input?.item ?? null).length > DESIGN_LIMIT) return { ok: false, error: t({ id: "campaigns.too_long", message: "This campaign is too long. Make it shorter." }) };
      const parsed = parseDocument({ content: [input?.item] });
      if (!parsed.ok) return { ok: false, error: t({ id: "builder.design_invalid", message: "This design can't be saved. Reload the page and try again." }) };
      const [item] = (await cleanDesign(parsed.value)).content;
      const id = await saveBlock(campaignId, item, name, user().id);
      const saved = await CampaignQuery.block(id);
      return { ok: true, block: { id, name, item: JSON.parse(saved!.item) } };
    },
  ],
  { method: "POST" },
);

export type BlockPlaced = { ok: true; item: Item } | { ok: false; error: string };

/** A saved block for a draft: its images copied into the campaign, with new ids. */
export const placeBlockQuery = serverQuery(
  [
    campaignsOnly,
    async (input: { campaignId: string; blockId: string }): Promise<BlockPlaced> => {
      const campaignId = String(input?.campaignId ?? "");
      const c = await CampaignQuery.get(campaignId);
      if (!c) return { ok: false, error: t({ id: "campaigns.gone", message: "This campaign no longer exists." }) };
      if (!isEditable(c.status)) return { ok: false, error: t({ id: "campaigns.started", message: "This campaign has started: it can't be changed any more. Duplicate it to write a new one." }) };
      const item = await placeBlock(String(input?.blockId ?? ""), campaignId);
      return item ? { ok: true, item } : { ok: false, error: t({ id: "builder.block_gone", message: "This saved block no longer exists." }) };
    },
  ],
  { method: "POST" },
);

export const deleteBlockQuery = serverQuery(
  [
    campaignsOnly,
    async (id: string): Promise<{ ok: boolean }> => ({ ok: await deleteBlock(String(id ?? "")) }),
  ],
  { method: "POST" },
);

/**
 * While the lists and conditions are being chosen: how many people the campaign would reach, how many are on the
 * lists before the conditions, and a few who match, to preview as.
 */
export const countRecipientsQuery = serverQuery([
  campaignsOnly,
  async (listIds: string[], rawConditions?: unknown): Promise<{ recipients: number; onLists: number; people: PreviewPerson[] }> => {
    const ids = Array.isArray(listIds) ? listIds.map(String).slice(0, 500) : [];
    const conditions = readConditions(rawConditions);
    const [recipients, onLists, people] = await Promise.all([
      CampaignQuery.countRecipients(ids, conditions),
      conditions.length ? CampaignQuery.countRecipients(ids) : null,
      CampaignQuery.someRecipients(ids, conditions),
    ]);
    return { recipients, onLists: onLists ?? recipients, people: people.map(personOption) };
  },
]);

/** One language version as the editor has it now. */
type PreviewVersion = { subject: string; preview: string; html: string; buttonLabel: string; buttonUrl: string };

/**
 * The campaign as one person will see it, from what's in the editor now (saved or not): the version they would get
 * (the open one, for the sample person), the variables filled with that subscriber's details (or none, to see the
 * defaults), and the footer in the same language. Says which version it shows.
 */
export const previewCampaignQuery = serverQuery(
  [
    campaignsOnly,
    async (input: {
      campaignId: string;
      /** The version open in the editor, and the campaign's default. */
      language: string;
      defaultLanguage: string;
      subscriberId: string | null;
      listName: string;
      senderName: string;
      /** Every version, by language. */
      versions: Record<string, PreviewVersion>;
    }): Promise<(Rendered & { language: string }) | null> => {
      if (!input || !input.versions || typeof input.versions !== "object") return null;
      const languages = Object.keys(input.versions).filter((l) => LOCALES.includes(l as never)).slice(0, LOCALES.length);
      if (!languages.length) return null;
      let person: Person = { email: "anna@example.com", first_name: "", last_name: "", fields: {} };
      let language: string = languages.includes(input.language) ? input.language : languages[0];
      // The footer is in the person's own language, as when it's sent, whichever version they get.
      let footerLanguage: string | null = language;
      if (input.subscriberId) {
        // Only someone on one of this campaign's lists: the preview reads nobody else.
        const s = await CampaignQuery.previewPerson(String(input.campaignId), String(input.subscriberId));
        if (s) {
          person = { email: s.email, first_name: s.first_name, last_name: s.last_name, fields: parseFields(s.fields) };
          // Their version, as sending picks it: their language's, or the default.
          language = versionFor(languages, s.language, languages.includes(input.defaultLanguage) ? input.defaultLanguage : languages[0]);
          footerLanguage = s.language ?? language;
        }
      }
      const v = input.versions[language];
      if (!v || typeof v.html !== "string" || v.html.length > COMPOSER_RAW_LIMIT) return null;
      // The image is the one recorded (uploads are saved at once), from this app, as the page loads it.
      const c = await CampaignQuery.get(String(input.campaignId));
      const settings = await SettingQuery.campaignSettings();
      const str = (v: unknown, max = 2000) => String(v ?? "").slice(0, max);
      const origin = new URL(requestInfo.request.url).origin;
      const footer = campaignFooter(footerLanguage, { listName: str(input.listName, 200), senderName: str(input.senderName, 200), postalAddress: settings.postalAddress, unsubscribeUrl: "#" });
      // A designed campaign: its saved design, in this version's saved words (the builder saves as it goes).
      const design = c?.document ? parseDocument(c.document) : null;
      if (c && design?.ok) {
        const saved = (await CampaignQuery.versions(c.id)).find((x) => x.language === language);
        const document = versionDocument(design.value, saved?.words ?? null, language === c.default_language);
        const rendered = renderDocumentEmail({ subject: str(v.subject, 300), preview: str(v.preview, 300), document, imageUrl: (image) => headerImageUrl(origin, c.id, image), assetUrl: (path) => origin + path }, person, footer);
        return { ...rendered, language };
      }
      const html = await cleanComposerHtml(v.html, { headings: true });
      const rendered = renderCampaign(
        {
          subject: str(v.subject, 300),
          preview: str(v.preview, 300),
          html,
          text: composerText(html),
          buttonLabel: str(v.buttonLabel, 80),
          buttonUrl: cleanUrl(str(v.buttonUrl), true) ?? "",
          headerImage: c ? headerImageUrl(origin, c.id, c.header_image) : "",
        },
        person,
        footer,
      );
      return { ...rendered, language };
    },
  ],
  { method: "POST" },
);

/* ---------- Campaigns → Settings (admins) ---------- */

export const saveCampaignSettingsAction = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const checked = checkPaceSettings({
      batchSize: text(form, "batch_size"),
      intervalMinutes: text(form, "interval_minutes"),
      maxBatch: text(form, "max_batch"),
      minInterval: text(form, "min_interval"),
    });
    if (!checked.ok) {
      return fail(
        {
          max_batch: t({ id: "campaign_settings.max_batch_invalid", message: "The largest batch is between 1 and 100 people." }),
          min_interval: t({ id: "campaign_settings.min_interval_invalid", message: "The shortest wait between batches is at least 1 minute." }),
          batch: t({ id: "campaign_settings.batch_invalid", message: "The default batch can't be larger than the largest batch." }),
          interval: t({ id: "campaign_settings.interval_invalid", message: "The default wait can't be shorter than the shortest wait." }),
        }[checked.problem],
      );
    }
    const language = text(form, "language");
    await SettingMutation.saveCampaignSettings({
      postalAddress: String(form.get("postal_address") ?? "").trim().replace(/\r\n/g, "\n").slice(0, 500),
      pace: checked.settings,
      language: isLocale(language) ? language : "en",
    });
    return ok(t({ id: "campaign_settings.saved", message: "Campaign settings saved." }));
  },
]);
