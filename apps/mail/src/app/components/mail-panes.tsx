"use client";

import { t } from "@lingui/core/macro";
import { useMail } from "./mail-context";
import { Pane, threadTitle } from "./pane";
import { SideBySide } from "./side-by-side";

/** The list and the open email. */
export function MailPanes({ top, list, children }: { top: React.ReactNode; list: React.ReactNode; children: React.ReactNode }) {
  const { activeId, items, loading, close, selected } = useMail();
  return (
    <SideBySide top={top} list={list} label={t({ id: "mail.list", message: "Conversations" })} activeId={activeId} close={close} escape={!selected.size}>
      {loading ? <Opening subject={items.find((i) => i.threadId === activeId)?.subject} /> : children}
    </SideBySide>
  );
}

/** An email on its way: its subject, which the list already knows, and the shape of the rest. */
function Opening({ subject }: { subject?: string }) {
  return (
    <Pane open top={<div className="h-14" />} label={t({ id: "mail.email", message: "Email" })}>
      <div className="px-1 md:px-0.5" aria-busy="true">
        <h1 className={threadTitle}>{subject || t({ id: "common.no_subject", message: "(no subject)" })}</h1>
        <div className="mt-5 rounded-2xl bg-card p-4">
          <div aria-hidden="true" className="flex gap-3 motion-safe:animate-pulse">
            <div className="size-9 rounded-full bg-muted" />
            <div className="grid flex-1 content-start gap-3 pb-6">
              <div className="h-3.5 w-40 rounded bg-muted" />
              <div className="mt-4 h-3.5 w-full max-w-xl rounded bg-muted" />
              <div className="h-3.5 w-4/5 max-w-lg rounded bg-muted" />
              <div className="h-3.5 w-3/5 max-w-md rounded bg-muted" />
            </div>
          </div>
        </div>
      </div>
    </Pane>
  );
}
