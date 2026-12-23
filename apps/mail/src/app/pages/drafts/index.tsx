import type { RequestInfo } from "rwsdk/worker";
import { Shell } from "@/app/components/shell";
import { missing } from "@/app/pages/errors";
import { type DraftRow, draftSnippet } from "@/lib/drafts";
import { formatDate } from "@/lib/util";
import { DraftQuery } from "@/data/drafts/query";
import { type DraftItem, DraftsView } from "./views";
import { MailboxQuery } from "@/data/mailboxes/query";

export const draftItem = (d: DraftRow, files = 0): DraftItem => ({
  id: d.id,
  to: [d.to_text, d.cc_text, d.bcc_text].map((s) => s.trim()).filter(Boolean).join(", "),
  subject: d.subject,
  snippet: draftSnippet(d),
  mode: d.mode,
  threadId: d.thread_id,
  files,
  date: formatDate(d.updated_at),
});

export async function DraftsPage(ri: RequestInfo) {
  const { params, ctx } = ri;
  const user = ctx.user!;
  const mailbox = await MailboxQuery.getFor(user, params.mailboxId);
  if (!mailbox) return missing(ri, "mailbox");
  const drafts = await DraftQuery.list(user, mailbox.id);
  const files = await DraftQuery.fileCounts(drafts.map((d) => d.id));
  return (
    <Shell user={user} mailboxId={mailbox.id} folder="drafts" bleed fab>
      <DraftsView mailboxId={mailbox.id} address={mailbox.address} items={drafts.map((d) => draftItem(d, files.get(d.id)))} />
    </Shell>
  );
}
