"use client";

import { Archive, Bell, BellOff, Inbox, Mail, OctagonAlert, ShieldCheck, Star, Trash2 } from "lucide-react";
import { useEffect, useTransition } from "react";
import { navigate } from "rwsdk/client";
import { toast } from "sonner";
import { type MailAction, markThreadRead, updateMessages } from "@/app/actions/mail";
import { muteThread } from "@/app/actions/notifications";
import { Button } from "@/app/components/ui/button";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

function useMailAction(mailboxId: string) {
  const [pending, start] = useTransition();
  const run = (input: { ids: string[]; scope: "thread" | "message"; folder?: string; action: MailAction }, then?: string) =>
    start(async () => {
      try {
        const r = await updateMessages({ mailboxId, ...input });
        if (r && !r.ok) return void toast.error(r.error);
        if (r?.message) toast.success(r.message);
        if (then) await navigate(then);
      } catch {
        toast.error(t({ id: "common.failed_connection", message: "That didn't work. Check your connection and try again." }));
      }
    });
  return { run, pending };
}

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
 * Mutes or unmutes notifications for this conversation, for the person signed in only. The action's
 * re-render brings the new state back.
 */
export function MuteButton({ mailboxId, threadId, muted, className }: { mailboxId: string; threadId: string; muted: boolean; className?: string }) {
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
    <Button variant="ghost" size="sm" className={className} disabled={pending} aria-pressed={muted} onClick={toggle}>
      {muted ? <BellOff /> : <Bell />}
      {muted ? t({ id: "action.unmute", message: "Unmute" }) : t({ id: "action.mute", message: "Mute" })}
    </Button>
  );
}

/** Actions above a conversation. Moving it away returns to the folder. `muted` shows the Mute button (not in Sent, Spam or Trash). */
export function ThreadToolbar({ mailboxId, threadId, folder, muted }: { mailboxId: string; threadId: string; folder: string; muted?: boolean }) {
  const { run, pending } = useMailAction(mailboxId);
  const back = `/mb/${mailboxId}/${folder}`;
  const act = (action: MailAction, leave = true) => run({ ids: [threadId], scope: "thread", folder, action }, leave ? back : undefined);
  const btn = "h-8 text-[13px] text-muted-foreground";
  return (
    <div className={cn("flex flex-wrap items-center gap-1", pending && "pointer-events-none opacity-60")}>
      {folder === "spam" ? (
        <Button variant="ghost" size="sm" className={btn} onClick={() => act("inbox")}>
          <ShieldCheck /> {t({ id: "action.not_spam", message: "Not spam" })}
        </Button>
      ) : (
        folder !== "inbox" &&
        folder !== "sent" && (
          <Button variant="ghost" size="sm" className={btn} onClick={() => act("inbox")}>
            <Inbox /> {t({ id: "action.to_inbox", message: "Move to inbox" })}
          </Button>
        )
      )}
      {folder !== "archive" && folder !== "sent" && folder !== "spam" && folder !== "trash" && (
        <Button variant="ghost" size="sm" className={btn} onClick={() => act("archive")}>
          <Archive /> {t({ id: "action.archive", message: "Archive" })}
        </Button>
      )}
      {muted !== undefined && (folder === "inbox" || folder === "archive") && (
        <MuteButton mailboxId={mailboxId} threadId={threadId} muted={muted} className={btn} />
      )}
      <Button variant="ghost" size="sm" className={btn} onClick={() => act("unread")}>
        <Mail /> {t({ id: "action.mark_unread", message: "Mark unread" })}
      </Button>
      {(folder === "inbox" || folder === "archive") && (
        <Button variant="ghost" size="sm" className={btn} onClick={() => act("spam")}>
          <OctagonAlert /> {t({ id: "action.spam", message: "Spam" })}
        </Button>
      )}
      {folder === "trash" || folder === "spam" ? (
        <Button variant="ghost" size="sm" className={cn(btn, "text-destructive hover:text-destructive")} onClick={() => act("delete")}>
          <Trash2 /> {t({ id: "action.delete_forever", message: "Delete forever" })}
        </Button>
      ) : (
        <Button variant="ghost" size="sm" className={cn(btn, "text-destructive hover:text-destructive")} onClick={() => act("trash")}>
          <Trash2 /> {t({ id: "action.trash", message: "Trash" })}
        </Button>
      )}
    </div>
  );
}

export function StarButton({ mailboxId, messageId, starred }: { mailboxId: string; messageId: string; starred: boolean }) {
  const { run, pending } = useMailAction(mailboxId);
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      className="text-muted-foreground"
      onClick={() => run({ ids: [messageId], scope: "message", action: starred ? "unstar" : "star" })}
    >
      <Star className={cn(starred && "fill-violet text-violet")} /> {starred ? t({ id: "action.starred", message: "Starred" }) : t({ id: "action.star", message: "Star" })}
    </Button>
  );
}
