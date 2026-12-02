import type { ComposerData, ComposerLoad, ComposerOpen } from "@/lib/composer";
import { answer } from "../server";

/* Specific answers for src/app/actions/composer.ts: a made-up message to write, new or a reply. */

const sampleComposer = (open: ComposerOpen = {}): ComposerData => ({
  mailboxId: "hello",
  from: { name: "Hello", address: "hello@acme.test" },
  draft: { id: open.draftId ?? null, version: open.draftId ? 3 : null, files: [] },
  mode: open.reply ? "reply" : open.forward ? "forward" : null,
  original: open.reply || open.forward ? { id: "m1", threadId: "t1", folder: "inbox" } : null,
  to: open.reply ? "Anna <anna@example.test>" : "",
  cc: "",
  bcc: "",
  subject: open.reply ? "Re: Lunch on Friday" : open.draftId ? "Quarterly report" : "",
  html: open.draftId ? "<p>Here are the numbers for the last three months.</p>" : "",
  signature: null,
  quote: open.reply ? { intro: "On Thu, 26 Nov 2026 at 10:42, Anna <anna@example.test> wrote:", from: "Anna", text: "Lunch on Friday? 12:30 at the usual place." } : null,
  forwardFiles: [],
});

export const openComposer = async (input: ComposerOpen & { mailboxId: string }): Promise<ComposerLoad> => {
  console.info("[fake] openComposer");
  const r = await answer<ComposerLoad>({ ok: true, data: sampleComposer(input) });
  if ("error" in r) throw new Error(r.error);
  return r;
};
