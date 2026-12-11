"use client";

import { Archive, ArrowLeft, Inbox, Mail, OctagonAlert, ShieldCheck, Trash2, X } from "lucide-react";
import { useEffect } from "react";
import { type MailAction, markThreadRead } from "@/app/actions/mail";
import { useMail } from "@/app/components/mail-context";
import { movesFor } from "@/app/components/message-list";
import { DropdownMenuItem } from "@/app/components/ui/dropdown-menu";
import { IconButton } from "@/app/components/ui/icon-button";
import { MoreMenu } from "@/app/components/ui/more-menu";
import { t } from "@lingui/core/macro";

/**
 * Marks the conversation read once it's on screen, through a server action
 * (the page render itself doesn't write). The action's re-render refreshes the
 * unread counts. Renders nothing.
 */
export function MarkThreadRead({ mailboxId, threadId, folder }: { mailboxId: string; threadId: string; folder: string }) {
  useEffect(() => {
    markThreadRead({ mailboxId, threadId, folder }).catch(() => {
      // Not worth interrupting reading for; it stays unread and is retried next time it's opened.
    });
  }, [mailboxId, threadId, folder]);
  return null;
}

/**
 * Above the open email: back to the list (an arrow where the email covers it, a cross where it's beside
 * it), and what can be done with the conversation. Without a folder, only the way back.
 */
export function ThreadBar({ folder }: { folder?: string }) {
  const { close, runOnOpen } = useMail();
  const m = folder ? movesFor(folder) : null;
  const act = (action: MailAction) => () => runOnOpen(action, folder!);
  return (
    <div className="flex h-14 items-center gap-1 px-2 md:px-4">
      <IconButton label={t({ id: "thread.back", message: "Back to the list" })} onClick={close} className="xl:hidden">
        <ArrowLeft className="size-5" />
      </IconButton>
      <IconButton label={t({ id: "thread.close", message: "Close" })} onClick={close} className="max-xl:hidden">
        <X className="size-5" />
      </IconButton>
      <span className="flex-1" />
      {m && (
        <>
          {m.notSpam && <IconButton label={t({ id: "action.not_spam", message: "Not spam" })} onClick={act("inbox")}><ShieldCheck /></IconButton>}
          {m.inbox && <IconButton label={t({ id: "action.to_inbox", message: "Move to inbox" })} onClick={act("inbox")}><Inbox /></IconButton>}
          {m.archive && <IconButton label={t({ id: "action.archive", message: "Archive" })} onClick={act("archive")}><Archive /></IconButton>}
          {m.forever ? (
            <IconButton danger label={t({ id: "action.delete_forever", message: "Delete forever" })} onClick={act("delete")}><Trash2 /></IconButton>
          ) : (
            <IconButton danger label={t({ id: "action.trash", message: "Trash" })} onClick={act("trash")}><Trash2 /></IconButton>
          )}
          <MoreMenu label={t({ id: "thread.more", message: "More" })}>
            <DropdownMenuItem onSelect={act("unread")}><Mail /> {t({ id: "action.mark_unread", message: "Mark unread" })}</DropdownMenuItem>
            {m.spam && <DropdownMenuItem onSelect={act("spam")}><OctagonAlert /> {t({ id: "action.spam", message: "Spam" })}</DropdownMenuItem>}
          </MoreMenu>
        </>
      )}
    </div>
  );
}
