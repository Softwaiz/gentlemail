"use server";

import { requestInfo, serverQuery } from "rwsdk/worker";
import { signedIn } from "@/app/actions/guards";
import { type ComposerLoad, type ComposerOpen, loadComposer } from "@/lib/compose";
import { MailboxQuery } from "@/data/mailboxes/query";

/**
 * What a composer opens with, for a panel docked at the bottom right or a reply inside its
 * conversation (the full page loads the same on the server). Only the writer's own drafts, in a
 * mailbox they can open.
 */
export const openComposer = serverQuery([
  signedIn,
  async (input: ComposerOpen & { mailboxId: string }): Promise<ComposerLoad> => {
    const user = requestInfo.ctx.user!;
    const mailbox = await MailboxQuery.getFor(user, String(input.mailboxId));
    if (!mailbox) return { ok: false, reason: "missing" };
    const str = (v: unknown) => (typeof v === "string" && v ? v : null);
    return loadComposer(user, mailbox, { draftId: str(input.draftId), reply: str(input.reply), forward: str(input.forward), all: input.all === true, to: str(input.to) });
  },
]);
