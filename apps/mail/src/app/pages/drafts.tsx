import { env } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { Shell } from "@/app/components/shell";
import { missing } from "@/app/pages/errors";
import { getMailboxForUser } from "@/lib/db";
import { type DraftRow, draftSnippet, listDrafts } from "@/lib/drafts";
import { chunks, formatDate } from "@/lib/util";
import { type DraftItem, DraftsView } from "./drafts-views";

/** How many files each draft holds. */
async function fileCounts(ids: string[]) {
  const counts = new Map<string, number>();
  for (const part of chunks(ids)) {
    const { results } = await env.DB.prepare(
      `SELECT draft_id, COUNT(*) AS n FROM draft_files WHERE draft_id IN (${part.map(() => "?").join(",")}) GROUP BY draft_id`,
    )
      .bind(...part)
      .all<{ draft_id: string; n: number }>();
    for (const r of results) counts.set(r.draft_id, r.n);
  }
  return counts;
}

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
  const mailbox = await getMailboxForUser(user, params.mailboxId);
  if (!mailbox) return missing(ri, "mailbox");
  const drafts = await listDrafts(user, mailbox.id);
  const files = await fileCounts(drafts.map((d) => d.id));
  return (
    <Shell user={user} mailboxId={mailbox.id} folder="drafts" bleed fab>
      <DraftsView mailboxId={mailbox.id} address={mailbox.address} items={drafts.map((d) => draftItem(d, files.get(d.id)))} />
    </Shell>
  );
}
