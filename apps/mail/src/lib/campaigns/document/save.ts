import { CampaignMutation, type SavedDesign } from "@/data/campaigns/mutation";
import { CampaignQuery } from "@/data/campaigns/query";
import { SettingMutation } from "@/data/settings/mutation";
import { cleanComposerHtml } from "@/lib/compose/html";
import { type EmailDocument, type Item, type Words, blocksOf, everyItem, mapItems, parseDocument, parseWords } from "./index";

/*
 * Saving a draft's design (PRD 36), the same way from the builder and from the API: checked against the blocks
 * GentleMail knows, its text cleaned as the editor's is, each language's words kept, and its look kept as the brand
 * the next design starts with. Callers check who may do it first.
 */

/** At most this much JSON for one design and its words: far above what an inbox shows before it clips (102 KB). */
export const DESIGN_LIMIT = 2_000_000;

/** A design's text blocks, cleaned as the editor's text is: only the composer's tags, with headings. */
export async function cleanDesign(doc: EmailDocument): Promise<EmailDocument> {
  const cleaned = new Map<string, string>();
  for (const b of blocksOf(doc)) if (b.type === "Text") cleaned.set(b.props.id, await cleanComposerHtml(b.props.text, { headings: true }));
  const swap = (b: Item): Item => (b.type === "Text" && cleaned.has(b.props.id) ? { ...b, props: { ...b.props, text: cleaned.get(b.props.id)! } } : b);
  return { root: doc.root, content: mapItems(doc.content, swap) };
}

/** One language's words, their text cleaned the same way. */
export async function cleanWords(w: Words): Promise<Words> {
  const out: Words = {};
  for (const [id, entry] of Object.entries(w)) out[id] = entry.text === undefined ? entry : { ...entry, text: await cleanComposerHtml(entry.text, { headings: true }) };
  return out;
}

export type DesignSave = { ok: true; document: EmailDocument } | { ok: false; reason: DesignFailure; detail?: string };

/** Why a design wasn't saved. `default_changed`: the campaign's default language changed since it was made. */
export type DesignFailure = "too_long" | "invalid" | "started" | "default_changed";

/** Why a design can't be saved, checked before anything is written: too big, or one GentleMail doesn't know. */
export function designProblem(document: unknown, words: Record<string, unknown> = {}): { ok: false; reason: "too_long" | "invalid"; detail?: string } | null {
  if (JSON.stringify(document ?? null).length + JSON.stringify(words ?? {}).length > DESIGN_LIMIT) return { ok: false, reason: "too_long" };
  const parsed = parseDocument(document);
  return parsed.ok ? null : { ok: false, reason: "invalid", detail: parsed.error };
}

/**
 * A design made ready to write, nothing written: checked, its text cleaned, and the words of each of `languages`
 * (other than `defaultLanguage`) that `words` has as a key. A language left out keeps the words it has: a caller
 * that didn't know of it can't wipe its translation. Words that can't be read are saved empty, and words of a block
 * no longer in the design are dropped.
 */
export async function prepareDesign(
  languages: string[],
  defaultLanguage: string,
  document: unknown,
  words: Record<string, unknown> = {},
): Promise<{ ok: true; design: SavedDesign; document: EmailDocument } | { ok: false; reason: "too_long" | "invalid"; detail?: string }> {
  const problem = designProblem(document, words);
  if (problem) return problem;
  const clean = await cleanDesign((parseDocument(document) as { ok: true; value: EmailDocument }).value);
  // Only the words of blocks still in the design: a deleted block's would pile up until the newest were cut (300).
  const ids = new Set(everyItem(clean.content).map((it) => it.props.id));
  const kept: Record<string, string> = {};
  for (const language of languages) {
    if (language === defaultLanguage || !words || !Object.hasOwn(words, language)) continue;
    const raw = words[language];
    const w = parseWords(raw && typeof raw === "object" && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).filter(([id]) => ids.has(id))) : (raw ?? null));
    kept[language] = JSON.stringify(w.ok ? await cleanWords(w.value) : {});
  }
  return { ok: true, design: { document: JSON.stringify(clean), words: kept }, document: clean };
}

/** Why a draft's design wasn't written: it started (or is gone), or its default language changed. */
export async function notWritten(id: string): Promise<"started" | "default_changed"> {
  const c = await CampaignQuery.get(id);
  return c && c.status === "draft" ? "default_changed" : "started";
}

/** After a design is written: its look is the brand the next design starts with. */
export const keepBrand = (document: EmailDocument) => SettingMutation.campaignBrand(document.root.props).run();

/**
 * Saves a draft's design: the document (with the default language's words) and each other language's words, if the
 * campaign's default language is still `c.default_language`. Only the languages the campaign is written in keep
 * words; one left out keeps the words it has. Refused for one too big, one GentleMail doesn't know (`detail` says
 * where), a campaign that started meanwhile, or one whose default language changed.
 */
export async function saveDraftDesign(c: { id: string; default_language: string }, document: unknown, words: Record<string, unknown> = {}): Promise<DesignSave> {
  const languages = (await CampaignQuery.versions(c.id)).map((v) => v.language);
  const ready = await prepareDesign(languages, c.default_language, document, words);
  if (!ready.ok) return ready;
  if (!(await CampaignMutation.saveDesign(c.id, ready.design, c.default_language))) return { ok: false, reason: await notWritten(c.id) };
  await keepBrand(ready.document);
  return { ok: true, document: ready.document };
}
