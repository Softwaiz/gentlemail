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
    <>
      <div className="border-b px-4 py-4 md:px-6">
        <h1 className="text-xl leading-tight font-semibold tracking-[-0.02em]">{t({ id: "folder.drafts", message: "Drafts" })}</h1>
        <p className="text-[13px] text-muted-foreground">
          {items.length
            ? t({ id: "drafts.count", message: plural(items.length, { one: "# draft, only you see it", other: "# drafts, only you see them" }) })
            : address}
        </p>
      </div>
      {items.length === 0 ? (
        <div className="grid flex-1 place-items-center px-6 py-24 text-center">
          <div>
            <div className="text-lg font-semibold">{t({ id: "drafts.empty", message: "No drafts" })}</div>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {t({ id: "drafts.empty_hint", message: "What you write is saved here as you write it, until you send it. Only you see your drafts." })}
            </p>
          </div>
        </div>
      ) : (
        <DraftsList mailboxId={mailboxId} items={items} />
      )}
    </>
  );
}

export { ThreadDraft };
