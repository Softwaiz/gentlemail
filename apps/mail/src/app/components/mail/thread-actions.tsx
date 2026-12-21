"use client";

import { Archive, ArrowLeft, Bell, BellOff, Inbox, Mail, OctagonAlert, ShieldCheck, Trash2, X } from "lucide-react";
import { useEffect, useTransition } from "react";
import { toast } from "sonner";
import { type MailAction, markThreadRead } from "@/app/actions/mail";
import { muteThread } from "@/app/actions/notifications";
import { useMail } from "@/app/components/mail/context";
import { movesFor } from "@/app/components/mail/message-list";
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
/**
 * Mutes or unmutes notifications for this conversation, for the person signed in only. The action's
 * re-render brings the new state back.
 */
export function MuteButton({ mailboxId, threadId, muted }: { mailboxId: string; threadId: string; muted: boolean }) {
  const [pending, start] = useTransition();
  const toggle = () =>
    start(async () => {
      try {
        const r = await muteThread({ mailboxId, threadId, muted: !muted });
        if (r && !r.ok) return void toast.error(r.error);
        if (r?.message) toast.success(r.message);
      } catch {
        toast.error(t({ id: "common.failed_connection", message: "That didn't work. Check your connection and try again." }));
      }
    });
  return (
    <IconButton label={muted ? t({ id: "action.unmute", message: "Unmute" }) : t({ id: "action.mute", message: "Mute" })} aria-pressed={muted} disabled={pending} onClick={toggle}>
      {muted ? <BellOff /> : <Bell />}
    </IconButton>
  );
}

/**
 * Above the open email: back to the list (an arrow where the email covers it, a cross where it's beside
 * it), and what can be done with the conversation. Without a folder, only the way back. `mute` shows
 * Mute (only in Inbox and Archive).
 */
export function ThreadBar({ folder, mute }: { folder?: string; mute?: { mailboxId: string; threadId: string; muted: boolean } }) {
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
          {mute && (folder === "inbox" || folder === "archive") && <MuteButton {...mute} />}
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
