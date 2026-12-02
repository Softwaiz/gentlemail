"use client";

import { Hint } from "@/app/components/ui/tooltip";
import { Forward, Reply, ReplyAll, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { navigate } from "rwsdk/client";
import { toast } from "sonner";
import { openComposer } from "@/app/actions/composer";
import type { ComposerApi } from "@/app/components/compose-form";
import { Composer } from "@/app/components/composer";
import { Button } from "@/app/components/ui/button";
import type { ComposerData, ComposerOpen } from "@/lib/composer";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/*
 * Replying inside a conversation: Reply, Reply all, Forward and "Continue writing" open the
 * composer under the last message, where you're reading, instead of another page.
 */

type Open = { seq: number; open: ComposerOpen } | null;
let current: Open = null;
/** The draft open inline, so its card at the end of the conversation steps aside. */
let openDraftId: string | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const threadReply = {
  open(open: ComposerOpen) {
    current = { seq: ++seq, open };
    openDraftId = open.draftId ?? null;
    emit();
  },
  close() {
    current = null;
    openDraftId = null;
    emit();
  },
};

/** The draft being written inline, if any (cards hide theirs). */
export const useInlineDraftId = () =>
  useSyncExternalStore(
    subscribe,
    () => openDraftId,
    () => null,
  );

const composeHref = (mailboxId: string, o: ComposerOpen) =>
  `/mb/${mailboxId}/compose?${o.draftId ? `draft=${o.draftId}` : o.reply ? `reply=${o.reply}${o.all ? "&all=1" : ""}` : `forward=${o.forward}`}`;

/** A Reply, Reply all or Forward link that opens inline. Ctrl/⌘-click still opens the full page in a new tab. */
export function ReplyLink({ mailboxId, open, ...rest }: React.ComponentProps<"a"> & { mailboxId: string; open: ComposerOpen }) {
  return (
    <a
      href={composeHref(mailboxId, open)}
      // rwsdk's navigation, which catches link clicks first, leaves this one to the handler below.
      data-reload
      {...rest}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        threadReply.open(open);
      }}
    />
  );
}

/**
 * The end of a conversation: the reply buttons, or the reply being written. `draftId` opens a
 * draft at once (from the Drafts folder).
 */
export function ThreadReply({ mailboxId, userId, replyTo, forward, draftId }: { mailboxId: string; userId: string; replyTo: string; forward: string; draftId?: string | null }) {
  const open = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
  const [data, setData] = useState<{ seq: number; data: ComposerData } | null>(null);
  const api = useRef<ComposerApi | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // A conversation opens with nothing being written, unless the link asks for a draft.
  useEffect(() => {
    if (draftId) {
      threadReply.open({ draftId });
      // Once open, the address is the conversation's again: a reload after sending shows it as it is.
      const u = new URL(location.href);
      u.searchParams.delete("draft");
      history.replaceState(history.state, "", u);
    } else threadReply.close();
    return () => threadReply.close();
  }, [draftId]);

  useEffect(() => {
    if (!open) return setData(null);
    let live = true;
    const run = async () => {
      // The one being written stays in Drafts when another opens.
      await api.current?.flush();
      const r = await openComposer({ mailboxId, ...open.open }).catch(() => null);
      if (!live) return;
      if (!r?.ok) {
        threadReply.close();
        toast.error(
          r ? t({ id: "drafts.gone", message: "This draft was sent or discarded in another window." }) : t({ id: "common.failed_connection", message: "That didn't work. Check your connection and try again." }),
        );
        return;
      }
      openDraftId = r.data.draft.id;
      emit();
      setData({ seq: open.seq, data: r.data });
      requestAnimationFrame(() => box.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }));
    };
    run();
    return () => {
      live = false;
    };
  }, [open, mailboxId]);

  const close = async () => {
    const id = await api.current?.flush();
    threadReply.close();
    if (id) toast(t({ id: "dock.kept", message: "Kept in Drafts" }));
    // The conversation shows the draft's card again, as saved.
    await navigate(location.pathname + location.search, { history: "replace", info: { scrollToTop: false } });
  };

  const shown = open && data?.seq === open.seq ? data.data : null;
  return (
    <>
      {open && (
        <div
          ref={box}
          className="mt-3 overflow-hidden rounded-lg border bg-card shadow-lg shadow-black/20 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-200"
        >
          <div className="flex h-10 items-center gap-2 border-b bg-muted/60 pr-1.5 pl-4 text-sm">
            {shown?.mode === "forward" ? <Forward className="size-4 text-muted-foreground" /> : <Reply className="size-4 text-muted-foreground" />}
            <span className="min-w-0 flex-1 truncate font-medium">
              {shown?.mode === "forward" ? t({ id: "composer.title_forward", message: "Forward" }) : t({ id: "composer.title_reply", message: "Reply" })}
            </span>
            <Hint label={t({ id: "dock.close", message: "Close (kept in Drafts)" })}>
            <button
              type="button"
              onClick={close}
              aria-label={t({ id: "dock.close", message: "Close (kept in Drafts)" })}
              className="grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-violet active:scale-95"
            >
              <X className="size-4" />
            </button>
            </Hint>
          </div>
          {shown ? (
            <Composer
              key={open.seq}
              data={shown}
              userId={userId}
              variant="inline"
              api={api}
              events={{
                onDraftId: (id) => {
                  openDraftId = id;
                  emit();
                },
                onSent: (r) => {
                  threadReply.close();
                  if (r.message) toast.success(r.message);
                },
                onDiscarded: () => threadReply.close(),
              }}
            />
          ) : (
            <div className="grid gap-3 p-4" aria-busy="true">
              <div className="h-4 w-1/2 rounded bg-muted motion-safe:animate-pulse" />
              <div className="h-32 rounded bg-muted/60 motion-safe:animate-pulse" />
            </div>
          )}
        </div>
      )}
      <div className={cn("mt-5 flex flex-wrap gap-2", open && "hidden")}>
        <Button asChild>
          <ReplyLink mailboxId={mailboxId} open={{ reply: replyTo }}>
            <Reply /> {t({ id: "thread.reply", message: "Reply" })}
          </ReplyLink>
        </Button>
        <Button variant="outline" asChild>
          <ReplyLink mailboxId={mailboxId} open={{ reply: replyTo, all: true }}>
            <ReplyAll /> {t({ id: "thread.reply_all", message: "Reply all" })}
          </ReplyLink>
        </Button>
        <Button variant="outline" asChild>
          <ReplyLink mailboxId={mailboxId} open={{ forward }}>
            <Forward /> {t({ id: "thread.forward", message: "Forward" })}
          </ReplyLink>
        </Button>
      </div>
    </>
  );
}
