import { waitUntil } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { ApiKeyMutation } from "@/data/api-keys/mutation";
import { ApiKeyQuery } from "@/data/api-keys/query";
import { CampaignMutation, type VersionInput } from "@/data/campaigns/mutation";
import { CampaignQuery } from "@/data/campaigns/query";
import { ListQuery } from "@/data/lists/query";
import { SenderQuery } from "@/data/senders/query";
import { SettingQuery } from "@/data/settings/query";
import { UserQuery } from "@/data/users/query";
import { type ApiKeyRow, apiError, apiJson } from "@/lib/apikeys";
import { sha256 } from "@/lib/auth";
import { type CampaignRow, type VersionRow, createCampaign, isEditable } from "@/lib/campaigns";
import { type EmailDocument, type Words, parseDocument, parseWords, withDefault, wordsOfDocument } from "@/lib/campaigns/document";
import { keepBrand, notWritten, prepareDesign } from "@/lib/campaigns/document/save";
import { HEADER_IMAGE_LIMIT, deleteCampaignImages, designImageIds, headerImageType, missingImages, storeHeaderImage } from "@/lib/campaigns/image";
import { readyTemplate } from "@/lib/campaigns/templates";
import { sendTest } from "@/lib/campaigns/sender";
import { LOCALES, isLocale } from "@/lib/i18n";
import { cleanName, normalizeEmail } from "@/lib/lists";
import { ACCESS_PREFIX } from "@/lib/token-prefixes";
import { isEmail } from "@/lib/util";

/*
 * Campaigns through the public API (PRD 36), with API keys that hold the Campaigns permission. Apart from mailbox and
 * list grants: a mail or lists key can't reach campaigns. Only drafts are written; sending to the lists stays a
 * decision taken in the app.
 *   GET   /api/v1/campaigns              a page of campaigns, the latest changed first
 *   POST  /api/v1/campaigns              a new draft: name, and optionally template, from, list_ids, languages, document
 *   GET   /api/v1/campaigns/:id          one campaign, its versions and its design
 *   PATCH /api/v1/campaigns/:id          change a draft (only what's given)
 *   POST  /api/v1/campaigns/:id/test     send it to up to 5 addresses
 *   POST  /api/v1/campaigns/images       upload an image for a draft's design (multipart: campaign, image)
 *
 * A design is checked like the builder's own saves: only blocks GentleMail knows, its text cleaned, its uploaded
 * images ones of that campaign. The footer is always added when it's sent.
 */

type Handler = (info: RequestInfo, key: ApiKeyRow) => Promise<Response>;

/** Checks the Bearer key: an API key (not a token from signing in) with the Campaigns permission. */
async function authenticateCampaigns(request: Request): Promise<ApiKeyRow | Response> {
  const header = request.headers.get("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return apiError(401, "unauthorized", "Send your API key as: Authorization: Bearer <key>");
  if (token.startsWith(ACCESS_PREFIX)) return apiError(401, "unauthorized", "Tokens from signing in work on /mcp only. Use an API key here.");
  const key = await ApiKeyQuery.byHash(await sha256(token));
  if (!key) return apiError(401, "unauthorized", "Unknown or revoked API key.");
  if (!key.can_campaign) return apiError(403, "forbidden", "This key doesn't have the Campaigns permission. Give it under Campaigns in Admin → API & webhooks.");
  waitUntil(ApiKeyMutation.touch(key.id).catch((e) => console.error("last_used_at update failed", e)));
  return key;
}

const withCampaignKey =
  (fn: Handler) =>
  async (info: RequestInfo): Promise<Response> => {
    const key = await authenticateCampaigns(info.request);
    if (key instanceof Response) return key;
    try {
      return await fn(info, key);
    } catch (e) {
      console.error("api error", e);
      return apiError(500, "internal", "Something went wrong on our side.");
    }
  };

const notFound = () => apiError(404, "not_found", "No such campaign.");
const notDraft = () => apiError(409, "not_draft", "This campaign has started: only drafts change. Duplicate it in the app to write a new one.");

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** One language version as the API gives it: its subject, preview text and, for a designed campaign, its own words. */
function versionJson(v: VersionRow, isDefault: boolean, designed: boolean) {
  const words = designed && !isDefault && v.words ? parseWords(safeJson(v.words)) : null;
  return { language: v.language, subject: v.subject, preview: v.preview, ...(designed && !isDefault ? { words: words?.ok ? words.value : {} } : {}) };
}

const safeJson = (s: string | null): unknown => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

async function campaignJson(c: CampaignRow) {
  const [versions, listIds, sender] = await Promise.all([CampaignQuery.versions(c.id), CampaignQuery.listIds(c.id), c.sender_id ? SenderQuery.get(c.sender_id) : null]);
  const doc = c.document ? parseDocument(safeJson(c.document)) : null;
  const designed = !!doc?.ok;
  return {
    id: c.id,
    number: c.number,
    name: c.name,
    status: c.status,
    from: sender?.email ?? null,
    list_ids: listIds,
    default_language: c.default_language,
    languages: versions.map((v) => versionJson(v, v.language === c.default_language, designed)),
    document: doc?.ok ? doc.value : null,
    created_at: new Date(c.created_at).toISOString(),
    updated_at: new Date(c.updated_at).toISOString(),
  };
}

/* ---------- Reading what a request asks to change ---------- */

type LanguageInput = { language: string; subject?: string; preview?: string; words?: unknown };
type Draft = {
  name?: string;
  senderId?: string | null;
  listIds?: string[];
  defaultLanguage?: string;
  languages?: LanguageInput[];
  document?: EmailDocument;
};

type Problem = { status: number; code: string; message: string };
const problem = (code: string, message: string, status = 400): Problem => ({ status, code, message });

const NOT_YOUR_SENDER = "Whoever created this key can't send from this address: it belongs to a mailbox they can't open.";

/**
 * Who a key acts for when it picks a sender: the person who created it, as they are now. A key whose creator was
 * removed may only use senders that belong to no mailbox.
 */
async function keyPerson(key: ApiKeyRow): Promise<{ id: string; role: string }> {
  const user = key.created_by ? await UserQuery.get(key.created_by) : null;
  return user ?? { id: "", role: "member" };
}

/**
 * What a POST or PATCH body asks for, checked before anything is written. `campaignId`: the campaign whose images the
 * design may use (none for a new one: its images are uploaded once it exists). `current`: the sender it has now.
 */
async function readDraft(b: unknown, campaignId: string | null, by: { id: string; role: string }, current: string | null = null): Promise<{ draft: Draft } | { problem: Problem }> {
  if (!isObject(b)) return { problem: problem("invalid_body", "Send a JSON object.") };
  const draft: Draft = {};
  if (b.name !== undefined) {
    const name = typeof b.name === "string" ? cleanName(b.name) : "";
    if (!name) return { problem: problem("invalid_name", '"name" must be a non-empty string, such as "December newsletter".') };
    draft.name = name;
  }
  if (b.from !== undefined) {
    if (b.from === null) draft.senderId = null;
    else {
      const sender = typeof b.from === "string" ? await SenderQuery.byEmail(normalizeEmail(b.from)) : null;
      if (!sender || !(await SenderQuery.isVerified(sender.id)))
        return { problem: problem("invalid_from", '"from" must be the address of a sender verified in Amazon SES (Campaigns → Settings), or null.') };
      // The sender it has already stays, as in the app: only a new one must be the key's to send from.
      if (sender.id !== current && !(await SenderQuery.maySendFrom(by, sender.id))) return { problem: problem("sender_not_allowed", NOT_YOUR_SENDER, 403) };
      draft.senderId = sender.id;
    }
  }
  if (b.list_ids !== undefined) {
    if (!Array.isArray(b.list_ids) || b.list_ids.some((x) => typeof x !== "string")) return { problem: problem("invalid_list_ids", '"list_ids" must be an array of list ids.') };
    const ids = [...new Set(b.list_ids as string[])];
    if (ids.length > 500) return { problem: problem("invalid_list_ids", '"list_ids" holds 500 lists at most.') };
    const known = new Set((await ListQuery.names()).map((l) => l.id));
    const unknown = ids.filter((id) => !known.has(id));
    if (unknown.length) return { problem: problem("unknown_list", `No list ${unknown.map((id) => `"${id}"`).join(", ")}.`) };
    draft.listIds = ids;
  }
  if (b.default_language !== undefined) {
    if (!isLocale(b.default_language)) return { problem: problem("invalid_language", `"default_language" must be one of ${LOCALES.join(", ")}.`) };
    draft.defaultLanguage = b.default_language;
  }
  if (b.languages !== undefined) {
    if (!Array.isArray(b.languages) || !b.languages.length) return { problem: problem("invalid_languages", '"languages" must be a non-empty array of versions, such as [{"language": "en", "subject": "Hello"}].') };
    const seen = new Set<string>();
    const out: LanguageInput[] = [];
    for (const v of b.languages) {
      if (!isObject(v) || !isLocale(v.language)) return { problem: problem("invalid_language", `Each version needs "language", one of ${LOCALES.join(", ")}.`) };
      if (seen.has(v.language)) return { problem: problem("invalid_languages", `"${v.language}" is given twice.`) };
      seen.add(v.language);
      for (const k of ["subject", "preview"] as const)
        if (v[k] !== undefined && typeof v[k] !== "string") return { problem: problem(`invalid_${k}`, `"${k}" must be a string.`) };
      if (v.words !== undefined && !parseWords(v.words).ok) return { problem: problem("invalid_words", `The words of "${v.language}" don't match the document's blocks: ${(parseWords(v.words) as { error: string }).error}.`) };
      out.push({ language: v.language, subject: v.subject as string | undefined, preview: v.preview as string | undefined, words: v.words });
    }
    draft.languages = out;
  }
  if (b.document !== undefined) {
    const parsed = parseDocument(b.document);
    if (!parsed.ok) return { problem: problem("invalid_document", `This document isn't one GentleMail knows: ${parsed.error}.`) };
    const ids = designImageIds(parsed.value);
    const missing = campaignId ? await missingImages(campaignId, ids) : ids;
    if (missing.length)
      return {
        problem: problem(
          "unknown_image",
          `${missing.map((id) => `"${id}"`).join(", ")} ${missing.length === 1 ? "isn't an image" : "aren't images"} of this campaign. Upload images with POST /api/v1/campaigns/images, or use an https address.`,
        ),
      };
    draft.document = parsed.value;
  }
  return { draft };
}

/**
 * Writes a checked draft over campaign `c`: what's given changes, the rest stays (Reply-To, pace and conditions are set
 * in the app). A version left out of `languages` is removed, as in the editor; one kept keeps its message.
 */
async function applyDraft(c: CampaignRow, d: Draft): Promise<Response | null> {
  const [versions, listIds, conditions] = await Promise.all([CampaignQuery.versions(c.id), CampaignQuery.listIds(c.id), CampaignQuery.conditions(c.id)]);
  const languages: LanguageInput[] = d.languages ?? versions.map((v) => ({ language: v.language }));
  const defaultLanguage = d.defaultLanguage ?? c.default_language;
  if (!languages.some((v) => v.language === defaultLanguage)) return apiError(400, "default_missing", `The default language "${defaultLanguage}" needs its own version in "languages".`);
  const saved = c.document ? parseDocument(safeJson(c.document)) : null;
  const document = d.document ?? (saved?.ok ? saved.value : null);
  if (!document && languages.some((v) => v.words !== undefined)) return apiError(400, "words_without_document", '"words" are a designed campaign\'s: send a "document" first.');

  // The design and each language's words as they'll be saved, checked before anything is written: a call refused
  // changes nothing. A new default language takes its own words into the document, and the old one keeps its as words.
  const changesDesign = !!document && (!!d.document || !!d.languages?.some((v) => v.words !== undefined) || defaultLanguage !== c.default_language);
  let design: unknown = document;
  const words: Record<string, unknown> = {};
  let ready: Awaited<ReturnType<typeof prepareDesign>> | null = null;
  if (document && changesDesign) {
    const savedWords: Record<string, Words> = {};
    for (const v of versions) {
      const w = parseWords(v.words);
      if (w.ok) savedWords[v.language] = w.value;
      else if (!d.document && v.language === defaultLanguage && defaultLanguage !== c.default_language)
        return apiError(409, "words_invalid", `The words of "${defaultLanguage}" can't be read: save them again before making it the default.`);
    }
    // A new document comes in the new default's words; the old default keeps the words of the document saved before.
    if (d.document && defaultLanguage !== c.default_language && saved?.ok) savedWords[c.default_language] = wordsOfDocument(saved.value);
    const swapped = !d.document && defaultLanguage !== c.default_language ? withDefault(document, savedWords, c.default_language, defaultLanguage) : { document, words: savedWords };
    design = swapped.document;
    // Each language keeps the words it had unless new ones are given. Words that can't be read are left out, so
    // they stay as they are (saving them empty would clear the block for that language's readers).
    for (const l of languages) {
      if (l.language === defaultLanguage) continue;
      if (l.words !== undefined) words[l.language] = l.words;
      else if (Object.hasOwn(swapped.words, l.language)) words[l.language] = swapped.words[l.language];
    }
    ready = await prepareDesign(
      languages.map((l) => l.language),
      defaultLanguage,
      design,
      words,
    );
    if (!ready.ok) return ready.reason === "too_long" ? apiError(413, "too_long", "This design is too big.") : apiError(400, "invalid_document", `This document isn't one GentleMail knows: ${ready.detail}.`);
  }

  const next: VersionInput[] = languages.map((l) => {
    const old = versions.find((v) => v.language === l.language);
    return {
      language: l.language,
      subject: (l.subject ?? old?.subject ?? "").replace(/[\r\n]+/g, " ").slice(0, 300),
      preview: (l.preview ?? old?.preview ?? "").slice(0, 300),
      html: old?.html ?? "",
      text: old?.text ?? "",
      buttonLabel: old?.button_label ?? "",
      buttonUrl: old?.button_url ?? "",
    };
  });
  // The campaign and its design in one write: a new default never lands without its words, nor a design without it.
  const written = await CampaignMutation.save(c.id, {
    name: d.name ?? c.name,
    senderId: d.senderId !== undefined ? d.senderId : c.sender_id,
    replyMailboxId: c.reply_mailbox_id,
    defaultLanguage,
    trackOpens: !!c.track_opens,
    pace: c.batch_size || c.interval_minutes ? { batchSize: c.batch_size ?? undefined, intervalMinutes: c.interval_minutes ?? undefined } : null,
    listIds: d.listIds ?? listIds,
    conditions,
    versions: next,
    ...(ready?.ok ? { design: ready.design } : {}),
    readDefault: c.default_language,
  });
  if (!written)
    return (await notWritten(c.id)) === "default_changed"
      ? apiError(409, "default_changed", "This campaign's default language changed while this call was made: read it again and retry.")
      : notDraft();
  if (ready?.ok) await keepBrand(ready.document);
  return null;
}

/* ---------- Handlers ---------- */

export const campaignsHandler = withCampaignKey(async ({ request }) => {
  const page = Math.max(1, Number.parseInt(new URL(request.url).searchParams.get("page") ?? "1", 10) || 1);
  const r = await CampaignQuery.list(page);
  return apiJson({
    data: r.rows.map((c) => ({
      id: c.id,
      number: c.number,
      name: c.name,
      status: c.status,
      subject: c.subject,
      designed: !!c.document,
      created_at: new Date(c.created_at).toISOString(),
      updated_at: new Date(c.updated_at).toISOString(),
    })),
    total: r.total,
    page: r.page,
    has_more: r.page < r.pages,
  });
});

export const createCampaignHandler = withCampaignKey(async ({ request }, key) => {
  const b = await readJson(request);
  if (!isObject(b) || b.name === undefined) return apiError(400, "invalid_name", '"name" is required, such as "December newsletter".');
  if (b.template !== undefined && b.template !== null) {
    if (typeof b.template !== "string" || (!readyTemplate(b.template) && !(await CampaignQuery.template(b.template))))
      return apiError(400, "unknown_template", '"template" must be a ready template (newsletter, announcement, invitation, products, programme) or the id of a saved one.');
  }
  const read = await readDraft(b, null, await keyPerson(key));
  if ("problem" in read) return apiError(read.problem.status, read.problem.code, read.problem.message);
  const language = read.draft.defaultLanguage ?? (await SettingQuery.campaignSettings()).language;
  const id = await createCampaign({ name: read.draft.name!, userId: key.created_by ?? null, language, template: (b.template as string | null | undefined) ?? null });
  const c = (await CampaignQuery.get(id))!;
  const failed = await applyDraft(c, read.draft);
  if (failed) {
    // Nothing half-made is left behind.
    await CampaignMutation.remove(id);
    await deleteCampaignImages(id);
    return failed;
  }
  return apiJson(await campaignJson((await CampaignQuery.get(id))!), 201);
});

export const campaignApiHandler = withCampaignKey(async ({ params }) => {
  const c = await CampaignQuery.get(params.id);
  if (!c) return notFound();
  return apiJson(await campaignJson(c));
});

export const updateCampaignHandler = withCampaignKey(async ({ request, params }, key) => {
  const c = await CampaignQuery.get(params.id);
  if (!c) return notFound();
  if (!isEditable(c.status)) return notDraft();
  const read = await readDraft(await readJson(request), c.id, await keyPerson(key), c.sender_id);
  if ("problem" in read) return apiError(read.problem.status, read.problem.code, read.problem.message);
  const failed = await applyDraft(c, read.draft);
  if (failed) return failed;
  return apiJson(await campaignJson((await CampaignQuery.get(c.id))!));
});

/** At most 5 addresses for a test, as in the app. */
const TEST_MAX = 5;

export const testCampaignHandler = withCampaignKey(async ({ request, params }, key) => {
  const c = await CampaignQuery.get(params.id);
  if (!c) return notFound();
  const b = await readJson(request);
  const raw = isObject(b) ? b.to : undefined;
  const list = typeof raw === "string" ? raw.split(/[\s,;]+/) : Array.isArray(raw) ? raw.map(String) : [];
  const to = [...new Set(list.map(normalizeEmail).filter(Boolean))];
  if (!to.length || to.some((a) => !isEmail(a))) return apiError(400, "invalid_to", '"to" must be one or more email addresses.');
  if (to.length > TEST_MAX) return apiError(400, "too_many", `A test goes to ${TEST_MAX} addresses at most.`);
  if (c.sender_id && !(await SenderQuery.maySendFrom(await keyPerson(key), c.sender_id))) return apiError(403, "sender_not_allowed", NOT_YOUR_SENDER);
  const r = await sendTest(c.id, to);
  if (!r.ok)
    return r.reason === "no_sender"
      ? apiError(409, "no_sender", 'Set "from" first: a sender verified in Amazon SES.')
      : apiError(409, "no_content", "Write the message of every language version first.");
  const failed = r.results.find((x) => !x.ok);
  if (failed && !failed.ok)
    return failed.kind === "not_connected"
      ? apiError(409, "ses_not_connected", "Amazon SES isn't ready to send yet: an admin connects it in Campaigns → Settings.")
      : apiError(502, "send_failed", `Amazon SES didn't send it: ${failed.message}`);
  return apiJson({ sent: to });
});

export const campaignImageUploadHandler = withCampaignKey(async ({ request }) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return apiError(400, "invalid_body", 'Send multipart/form-data with "campaign" (its id) and "image" (the file).');
  }
  const c = await CampaignQuery.get(String(form.get("campaign") ?? ""));
  if (!c) return notFound();
  if (!isEditable(c.status)) return notDraft();
  const file = form.get("image");
  if (!file || typeof file === "string" || !file.size) return apiError(400, "no_image", 'Send the file as "image".');
  if (file.size > HEADER_IMAGE_LIMIT) return apiError(413, "too_big", "An image can be at most 2 MB.");
  const bytes = await file.arrayBuffer();
  const type = headerImageType(bytes);
  if (!type) return apiError(400, "invalid_image", "Use a PNG, JPEG, GIF or WebP image.");
  const image = await storeHeaderImage(c.id, bytes, type);
  return apiJson({ image, url: `${new URL(request.url).origin}/campaign-image/${c.id}/${image}` }, 201);
});
