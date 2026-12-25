import { CampaignMutation } from "@/data/campaigns/mutation";
import { CampaignQuery } from "@/data/campaigns/query";
import { SettingMutation } from "@/data/settings/mutation";
import { cleanComposerHtml } from "@/lib/compose/html";
import { type EmailDocument, type Words, blocksOf, parseDocument, parseWords } from "./index";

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
  const swap = <T extends { type: string; props: { id: string } }>(b: T): T => (b.type === "Text" && cleaned.has(b.props.id) ? { ...b, props: { ...b.props, text: cleaned.get(b.props.id) } } : b);
  return {
    root: doc.root,
    content: doc.content.map((it) => (it.type === "Row" ? { ...it, props: { ...it.props, one: it.props.one.map(swap), two: it.props.two.map(swap), three: it.props.three.map(swap), four: it.props.four.map(swap) } } : swap(it))),
  };
}

/** One language's words, their text cleaned the same way. */
export async function cleanWords(w: Words): Promise<Words> {
  const out: Words = {};
  for (const [id, entry] of Object.entries(w)) out[id] = entry.text === undefined ? entry : { ...entry, text: await cleanComposerHtml(entry.text, { headings: true }) };
  return out;
}

export type DesignSave = { ok: true; document: EmailDocument } | { ok: false; reason: "too_long" | "invalid" | "started"; detail?: string };

/**
 * Saves a draft's design: the document (with the default language's words) and each other language's words. Only the
 * languages the campaign is written in, other than its default, keep words; one it isn't written in is ignored. Refused
 * for one too big, one GentleMail doesn't know (`detail` says where), or a campaign that started meanwhile.
 */
export async function saveDraftDesign(c: { id: string; default_language: string }, document: unknown, words: Record<string, unknown> = {}): Promise<DesignSave> {
  if (JSON.stringify(document ?? null).length + JSON.stringify(words ?? {}).length > DESIGN_LIMIT) return { ok: false, reason: "too_long" };
  const parsed = parseDocument(document);
  if (!parsed.ok) return { ok: false, reason: "invalid", detail: parsed.error };
  const clean = await cleanDesign(parsed.value);
  const languages = (await CampaignQuery.versions(c.id)).map((v) => v.language).filter((l) => l !== c.default_language);
  const kept: Record<string, string> = {};
  for (const language of languages) {
    const w = parseWords(words?.[language] ?? null);
    kept[language] = JSON.stringify(w.ok ? await cleanWords(w.value) : {});
  }
  if (!(await CampaignMutation.saveDesign(c.id, JSON.stringify(clean), kept))) return { ok: false, reason: "started" };
  await SettingMutation.campaignBrand(clean.root.props).run();
  return { ok: true, document: clean };
}
