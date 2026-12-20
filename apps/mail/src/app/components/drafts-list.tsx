"use client";

import { Forward, Paperclip, Reply, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { type DeleteResult, deleteDrafts, restoreDrafts } from "@/app/actions/drafts";
import { dock } from "@/app/components/compose/dock";
import { threadReply, useInlineDraftId } from "@/app/components/mail/thread-reply";
import { Checkbox } from "@/app/components/ui/checkbox";
import { RowCard } from "@/app/components/ui/row-card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/app/components/ui/tooltip";
import type { DraftItem } from "@/app/pages/drafts/views";
import { cn } from "@/lib/utils";
import { plural, t } from "@lingui/core/macro";

/** How long the "Draft deleted · Undo" notice stays. The server keeps deleted drafts longer than this. */
const UNDO_MS = 6000;

const failed = () => t({ id: "common.failed_connection", message: "That didn't work. Check your connection and try again." });

/**
 * Deletes drafts at once and offers Undo for a few seconds. Both are actions: the page is drawn again
 * from the server after each (the sidebar's count follows). `hide` and `show` move the rows
 * out of and back into the list; the server already hides deleted drafts everywhere else.
 */
export function useDeleteDrafts(mailboxId: string, hide: (ids: string[]) => void, show: (ids: string[]) => void) {
  return async (ids: string[]) => {
    if (!ids.length) return;
    hide(ids);
    let r: DeleteResult;
    try {
      r = await deleteDrafts({ mailboxId, ids });
    } catch {
      r = { ok: false, error: failed() };
    }
    if (!r.ok) {
      show(ids);
      return void toast.error(r.error);
    }
    const done = r.ids;
    toast(t({ id: "drafts.deleted", message: plural(done.length, { one: "Draft deleted", other: "# drafts deleted" }) }), {
      duration: UNDO_MS,
      action: {
        label: t({ id: "common.undo", message: "Undo" }),
        onClick: async () => {
          try {
            const back = await restoreDrafts({ mailboxId, ids: done });
            if (!back.ok) return void toast.error(back.error);
            show(back.ids);
          } catch {
            toast.error(failed());
          }
        },
      },
    });
  };
}

/** Rows deleted on this page, until the server's list no longer has them (or Undo brings them back). */
function useHidden(items: DraftItem[]) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const hide = (ids: string[]) => setHidden((h) => new Set([...h, ...ids]));
  const show = (ids: string[]) =>
    setHidden((h) => {
      const n = new Set(h);
      for (const id of ids) n.delete(id);
      return n;
    });
  // Forget ids the server no longer sends, so a row brought back later isn't still hidden.
  useEffect(() => {
    const present = new Set(items.map((i) => i.id));
    setHidden((h) => {
      const kept = new Set([...h].filter((id) => present.has(id)));
      return kept.size === h.size ? h : kept;
    });
  }, [items]);
  return { hidden, hide, show };
}

/** The Drafts folder's list: open a draft, delete one, or select several and delete them. */
export function DraftsList({ mailboxId, items }: { mailboxId: string; items: DraftItem[] }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { hidden, hide, show } = useHidden(items);
  const remove = useDeleteDrafts(
    mailboxId,
    (ids) => {
      hide(ids);
      setSelected((s) => new Set([...s].filter((id) => !ids.includes(id))));
    },
    show,
  );

  const visible = items.filter((i) => !hidden.has(i.id));
  useEffect(() => {
    const present = new Set(visible.map((i) => i.id));
    setSelected((s) => {
      const kept = new Set([...s].filter((id) => present.has(id)));
      return kept.size === s.size ? s : kept;
    });
  }, [items, hidden]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = visible.length > 0 && selected.size === visible.length;
  const some = selected.size > 0 && !all;
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  return (
    <TooltipProvider delayDuration={400}>
      <div className="sticky top-0 z-10 flex h-12 items-center gap-1 bg-frame px-5 md:px-[22px]">
        <Checkbox
          checked={all ? true : some ? "indeterminate" : false}
          onCheckedChange={(v) => setSelected(v ? new Set(visible.map((i) => i.id)) : new Set())}
          aria-label={t({ id: "list.select_all", message: "Select all" })}
          className="mr-3"
          disabled={!visible.length}
        />
        {selected.size === 0 ? (
          <span className="text-[13px] text-muted-foreground">{t({ id: "drafts.select_hint", message: "Select drafts to delete several at once" })}</span>
        ) : (
          <div key="bar" className="flex items-center gap-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-left-1 motion-safe:duration-150">
            <span className="mr-2 text-[13px] font-medium tabular-nums">{t({ id: "list.selected", message: plural(selected.size, { one: "# selected", other: "# selected" }) })}</span>
            <button
              type="button"
              onClick={() => remove([...selected])}
              aria-label={t({ id: "drafts.delete_selected", message: "Delete" })}
              className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-destructive transition-colors hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-destructive active:bg-destructive/15"
            >
              <Trash2 className="size-3.5" />
              <span className="hidden sm:inline">{t({ id: "drafts.delete_selected", message: "Delete" })}</span>
            </button>
          </div>
        )}
      </div>

      <ul className="@container px-1 pb-2 md:px-0.5">
        {items.map((d) => {
          const gone = hidden.has(d.id);
          return (
            <li
              key={d.id}
              aria-hidden={gone || undefined}
              inert={gone || undefined}
              className={cn(
                "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
                gone ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100 motion-safe:animate-in motion-safe:fade-in-0",
              )}
            >
              {/* The gap under a card closes with it; the sides leave room for the shadow. */}
              <div className="min-h-0 overflow-hidden px-1">
                <RowCard className="mb-1.5" picked={selected.has(d.id)}>
                  <Checkbox
                    checked={selected.has(d.id)}
                    onCheckedChange={(v) => toggle(d.id, !!v)}
                    aria-label={(() => {
                      const name = d.subject || d.to;
                      return name ? t({ id: "drafts.select_one", message: `Select ${name}` }) : t({ id: "drafts.select_untitled", message: "Select draft" });
                    })()}
                  />
                  <a
                    href={d.threadId ? `/mb/${mailboxId}/thread/${d.threadId}?draft=${d.id}` : `/mb/${mailboxId}/compose?draft=${d.id}`}
                    // A new message opens in a panel: rwsdk's navigation leaves the click to the handler below.
                    data-reload={d.threadId ? undefined : true}
                    onClick={(e) => {
                      // A reply opens in its conversation (the link does that); anything else in a panel.
                      if (d.threadId || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      dock.open(mailboxId, { draftId: d.id });
                    }}
                    className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-3 pr-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-violet md:grid-cols-[minmax(140px,220px)_minmax(0,1fr)_auto] md:pr-0"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                      <span className="shrink-0 text-xs font-semibold text-destructive">{t({ id: "drafts.label", message: "Draft" })}</span>
                      <span className="truncate">{d.to || t({ id: "drafts.no_recipient", message: "(no recipient)" })}</span>
                    </span>
                    <span className="col-span-2 row-start-2 flex min-w-0 items-center gap-1.5 truncate md:col-span-1 md:row-start-auto">
                      {d.mode === "reply" && <Reply className="size-3.5 shrink-0 text-muted-foreground" aria-label={t({ id: "drafts.is_reply", message: "Reply" })} />}
                      {d.mode === "forward" && <Forward className="size-3.5 shrink-0 text-muted-foreground" aria-label={t({ id: "drafts.is_forward", message: "Forward" })} />}
                      <span className="truncate">
                        <span className="font-medium">{d.subject || t({ id: "common.no_subject", message: "(no subject)" })}</span>
                        {d.snippet && <span className="ml-2 text-muted-foreground">{d.snippet}</span>}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 justify-self-end text-xs whitespace-nowrap text-muted-foreground tabular-nums transition-opacity md:group-focus-within:opacity-0 md:group-hover:opacity-0">
                      {d.files > 0 && <Paperclip className="size-3.5" aria-label={t({ id: "list.has_attachments", message: "Has attachments" })} />}
                      <time>{d.date}</time>
                    </span>
                  </a>
                  {/* Always there on a phone; on a computer it replaces the date on hover or focus. */}
                  <div className="absolute top-1/2 right-2 -translate-y-1/2 transition-opacity md:right-4 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
                    <DeleteButton onClick={() => remove([d.id])} />
                  </div>
                </RowCard>
              </div>
            </li>
          );
        })}
      </ul>
    </TooltipProvider>
  );
}

function DeleteButton({ onClick, className }: { onClick: () => void; className?: string }) {
  const label = t({ id: "drafts.delete", message: "Delete draft" });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          aria-label={label}
          className={cn(
            "grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive focus-visible:outline-2 focus-visible:outline-destructive active:bg-destructive/15",
            className,
          )}
        >
          <Trash2 className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** A draft reply at the end of its conversation: continue writing it, or delete it (with Undo). */
export function ThreadDraft({ mailboxId, draft }: { mailboxId: string; draft: DraftItem }) {
  const [deleted, setGone] = useState(false);
  // Being written just below: the card steps aside.
  const inline = useInlineDraftId();
  const gone = deleted || inline === draft.id;
  const remove = useDeleteDrafts(mailboxId, () => setGone(true), () => setGone(false));
  return (
    <div
      aria-hidden={gone || undefined}
      inert={gone || undefined}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
        gone ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <TooltipProvider delayDuration={400}>
          <div className="group relative rounded-2xl bg-card shadow-[0_1px_2px_light-dark(#080b1012,#00000000)] transition-[background-color,box-shadow] hover:bg-row-hover hover:shadow-[0_2px_5px_light-dark(#080b1029,#00000000)]">
            <a
              href={`/mb/${mailboxId}/compose?draft=${draft.id}`}
              // Opens inline: rwsdk's navigation leaves the click to the handler below.
              data-reload
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                threadReply.open({ draftId: draft.id });
              }}
              className="block rounded-2xl px-4 py-4 pr-14 focus-visible:outline-2 focus-visible:outline-violet"
            >
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold text-destructive">{t({ id: "drafts.label", message: "Draft" })}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{draft.to}</span>
                <time className="text-xs text-muted-foreground tabular-nums">{draft.date}</time>
              </div>
              <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{draft.snippet || t({ id: "drafts.nothing_written", message: "Nothing written yet." })}</p>
              <p className="mt-2 text-sm font-medium">{t({ id: "drafts.continue", message: "Continue writing" })}</p>
            </a>
            <DeleteButton onClick={() => remove([draft.id])} className="absolute top-3 right-3" />
          </div>
        </TooltipProvider>
      </div>
    </div>
  );
}
