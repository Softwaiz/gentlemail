"use client";

import { Paperclip } from "lucide-react";
import { useMemo, useState } from "react";
import { type ComposeEvents, ComposeForm, type ComposerApi, type ComposerVariant } from "@/app/components/compose/form";
import { RecipientField } from "@/app/components/compose/recipient-field";
import { RichEditor } from "@/app/components/editor";
import { Badge } from "@/app/components/ui/badge";
import { Checkbox } from "@/app/components/ui/checkbox";
import type { ComposerData } from "@/lib/composer";
import { formatBytes } from "@/lib/util";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/** Where Discard goes from the full page: the conversation replied to, or the inbox. */
export const discardHrefOf = (d: ComposerData) => (d.original ? `/mb/${d.mailboxId}/thread/${d.original.threadId}?f=${d.original.folder}` : `/mb/${d.mailboxId}/inbox`);

/**
 * A message being written, with its draft: From, recipients, subject, text, signature and what it
 * replies to or forwards. The same everywhere; a panel and a conversation show Cc and Bcc on demand.
 */
export function Composer({
  data,
  userId,
  variant = "page",
  api,
  events,
  onSubject,
  slot,
}: {
  data: ComposerData;
  userId: string;
  variant?: ComposerVariant;
  api?: React.RefObject<ComposerApi | null>;
  events?: ComposeEvents;
  /** The subject as it's typed (a panel shows it in its header). */
  onSubject?: (subject: string) => void;
  /** A panel's own key: its unsaved text is kept apart from other new messages'. */
  slot?: string;
}) {
  const compact = variant !== "page";
  const [copies, setCopies] = useState(!compact || !!(data.cc || data.bcc));
  // The same object from one render to the next: the form's timers and page events hang on it.
  const place = useMemo(
    () => ({
      userId,
      mailboxId: data.mailboxId,
      id: data.draft.id,
      version: data.draft.version,
      files: data.draft.files,
      mode: data.mode,
      originalId: data.original?.id ?? null,
      slot,
    }),
    [userId, data, slot],
  );
  return (
    <ComposeForm
      discardHref={discardHrefOf(data)}
      variant={variant}
      api={api}
      events={events}
      draft={place}
    >
      <input type="hidden" name="mailbox_id" value={data.mailboxId} />
      {data.original && <input type="hidden" name="original" value={data.original.id} />}
      {data.mode && <input type="hidden" name="mode" value={data.mode} />}

      {!(variant === "inline" && data.mode === "reply") && (
        <div className={cn("flex h-10 items-center gap-3 text-sm", compact ? "mx-4" : "mx-5")}>
          <span className="w-14 shrink-0 text-muted-foreground">{t({ id: "composer.from", message: "From" })}</span>
          <span className="min-w-0 truncate">
            <span className="font-medium">{data.from.name}</span> <span className="text-muted-foreground">{data.from.address}</span>
          </span>
        </div>
      )}
      <ComposeRow label={t({ id: "composer.to", message: "To" })} compact={compact}>
        <RecipientField
          name="to"
          label={t({ id: "composer.to", message: "To" })}
          defaultValue={data.to}
          placeholder={t({ id: "composer.to_placeholder", message: "name@example.com, …" })}
          autoFocus={!data.to}
          className={fieldCls(compact)}
        />
        {!copies && (
          <button
            type="button"
            onClick={() => setCopies(true)}
            className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-violet active:scale-95"
          >
            {t({ id: "composer.cc_bcc", message: "Cc Bcc" })}
          </button>
        )}
      </ComposeRow>
      {/* Hidden, not removed: what's in them is still saved and sent. */}
      <div className={cn(!copies && "hidden", copies && compact && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1")}>
        <ComposeRow label={t({ id: "composer.cc", message: "Cc" })} compact={compact}>
          <RecipientField name="cc" label={t({ id: "composer.cc", message: "Cc" })} defaultValue={data.cc} className={fieldCls(compact)} />
        </ComposeRow>
        <ComposeRow label={t({ id: "composer.bcc", message: "Bcc" })} compact={compact}>
          <RecipientField name="bcc" label={t({ id: "composer.bcc", message: "Bcc" })} defaultValue={data.bcc} className={fieldCls(compact)} />
        </ComposeRow>
      </div>
      <ComposeRow label={t({ id: "composer.subject", message: "Subject" })} compact={compact}>
        <input name="subject" defaultValue={data.subject} onInput={(e) => onSubject?.(e.currentTarget.value)} className={cn(fieldCls(compact), "text-[15px] font-semibold")} />
      </ComposeRow>

      <RichEditor autoFocus={!!data.to} initialHtml={data.html || undefined} bodyClassName={variant === "panel" ? "min-h-48" : variant === "inline" ? "min-h-40" : undefined} />

      {data.signature && (
        // Left out, the signature stays in sight, faded: one click puts it back.
        <div className={cn("group/sig pt-1 pb-4", compact ? "px-4" : "px-5")}>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full py-1 pr-2.5 pl-1 text-[13px] text-muted-foreground transition-colors hover:bg-foreground/6 hover:text-foreground">
            <Checkbox name="signature" defaultChecked={data.signature.on} /> {t({ id: "composer.add_signature", message: "Add signature" })}
          </label>
          <div
            className="signature-view mt-2 overflow-x-auto transition-opacity duration-300 group-has-[button[data-state=unchecked]]/sig:opacity-35"
            dangerouslySetInnerHTML={{ __html: data.signature.html }}
          />
        </div>
      )}

      {data.quote && (
        <div className={cn("scrollbar-thin mb-4 max-h-56 overflow-auto rounded-xl bg-foreground/4 px-4 py-3", compact ? "mx-4" : "mx-5")}>
          <div className="text-xs text-muted-foreground">
            {data.mode === "reply" ? (
              <span lang="en">{data.quote.intro}</span>
            ) : (
              t({ id: "composer.quote_forward", message: `Forwarded message from ${data.quote.from}, added below your text` })
            )}
          </div>
          <pre className="mt-1.5 font-sans text-sm whitespace-pre-wrap text-muted-foreground">{data.quote.text}</pre>
        </div>
      )}

      {data.forwardFiles.length > 0 && (
        <div className={cn("mb-4 flex flex-wrap gap-2", compact ? "mx-4" : "mx-5")}>
          {data.forwardFiles.map((a) => (
            <Badge key={a.id} variant="secondary" className="gap-1.5 font-normal">
              <Paperclip className="size-3" /> {a.filename} ({formatBytes(a.size)})
            </Badge>
          ))}
        </div>
      )}
    </ComposeForm>
  );
}

const fieldCls = (compact: boolean) => cn("w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground", compact ? "h-10" : "h-11");

function ComposeRow({ label, compact, children }: { label: string; compact: boolean; children: React.ReactNode }) {
  return (
    <label className={cn("flex items-center gap-3 border-b border-foreground/8 transition-colors duration-200 focus-within:border-foreground/40", compact ? "mx-4" : "mx-5")}>
      <span className="w-14 shrink-0 text-sm text-muted-foreground transition-colors in-focus-within:text-foreground">{label}</span>
      {children}
    </label>
  );
}
