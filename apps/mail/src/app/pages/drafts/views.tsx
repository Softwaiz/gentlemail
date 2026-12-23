import { EmptyState } from "@/app/components/empty-state";
import { FolderArt } from "@/app/components/folder-art";
import { Pane } from "@/app/components/pane";
import { DraftsList, ThreadDraft } from "@/app/components/drafts-list";
import { t, plural } from "@lingui/core/macro";

export type DraftItem = {
  id: string;
  /** Who it's to, as typed; empty if nobody yet. */
  to: string;
  subject: string;
  snippet: string;
  mode: "reply" | "forward" | null;
  /** A reply's conversation, where it opens. */
  threadId: string | null;
  files: number;
  /** Already formatted for the reader. */
  date: string;
};

/** The Drafts folder: this person's drafts in one mailbox, newest first. Only draws its props. */
export function DraftsView({ mailboxId, address, items }: { mailboxId: string; address: string; items: DraftItem[] }) {
  return (
    <Pane
      open
      fab
      top={
      <div className="px-4 pt-3 pb-3 md:px-1.5 md:pt-4 md:pb-4">
        <h1 className="text-2xl leading-tight font-bold tracking-[-0.025em]">{t({ id: "folder.drafts", message: "Drafts" })}</h1>
        <p className="text-[13px] text-muted-foreground">
          {items.length
            ? t({ id: "drafts.count", message: plural(items.length, { one: "# draft, only you see it", other: "# drafts, only you see them" }) })
            : address}
        </p>
      </div>
      }
    >
      {items.length === 0 ? (
        <EmptyState
          page
          art={<FolderArt scene="drafts" />}
          title={t({ id: "drafts.empty", message: "No drafts" })}
          hint={t({ id: "drafts.empty_hint", message: "What you write is saved here as you write it, until you send it. Only you see your drafts." })}
        />
      ) : (
        <DraftsList mailboxId={mailboxId} items={items} />
      )}
    </Pane>
  );
}

export { ThreadDraft };
