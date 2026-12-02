import type { DraftResult } from "@/app/actions/drafts";
import { answer } from "../server";

/*
 * Specific answers for src/app/actions/drafts.ts. Saving answers with a made-up draft and a version
 * one higher each time; files are kept in memory for the story. A draft whose id starts with
 * "deleted-" was deleted from the list in another window, until restoreDrafts brings it back.
 */

let version = 0;
let files: { id: string; filename: string; content_type: string; size: number }[] = [];
const deleted = new Set<string>();
const failed = (r: DraftResult | { ok: false; error: string }): DraftResult => ("ok" in r ? { status: "error", error: r.error } : r);

export const saveDraft = async (input: { id: string | null }): Promise<DraftResult> => {
  console.info("[fake] saveDraft");
  if (input.id?.startsWith("deleted-") && !deleted.has(`back:${input.id}`)) return { status: "deleted" };
  return failed(await answer<DraftResult>({ status: "saved", id: input.id ?? "draft-1", version: ++version }));
};

export const addDraftFiles = async (form: FormData): Promise<DraftResult> => {
  console.info("[fake] addDraftFiles");
  for (const f of form.getAll("files")) if (typeof f !== "string") files.push({ id: `file-${files.length + 1}`, filename: f.name, content_type: f.type, size: f.size });
  return failed(await answer<DraftResult>({ status: "saved", id: String(form.get("draft_id") || "draft-1"), version, files: [...files] }));
};

export const removeDraftFile = async (input: { id: string; fileId: string }): Promise<DraftResult> => {
  console.info("[fake] removeDraftFile");
  files = files.filter((f) => f.id !== input.fileId);
  return failed(await answer<DraftResult>({ status: "saved", id: input.id, version, files: [...files] }));
};

export const discardDraft = async (): Promise<DraftResult> => {
  console.info("[fake] discardDraft");
  return failed(await answer<DraftResult>({ status: "saved", id: null, version: null }));
};

export const deleteDrafts = async (input: { ids: string[] }) => {
  console.info("[fake] deleteDrafts", input.ids.length);
  return answer({ ok: true as const, ids: input.ids });
};

export const restoreDrafts = async (input: { ids: string[] }) => {
  console.info("[fake] restoreDrafts", input.ids.length);
  for (const id of input.ids) deleted.add(`back:${id}`);
  return answer({ ok: true as const, ids: input.ids });
};
