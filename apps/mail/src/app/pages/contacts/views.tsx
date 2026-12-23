"use client";

import { Building2, CornerUpLeft, Loader2, Mail, NotebookText, Paperclip, PenLine, Phone } from "lucide-react";
import { useTransition } from "react";
import { navigate } from "rwsdk/client";
import { dock } from "@/app/components/compose/dock";
import { ContactBar, type ContactDetails, ContactHeading } from "@/app/components/contacts/book";
import { Pane } from "@/app/components/pane";
import { Button } from "@/app/components/ui/button";
import { RowCard } from "@/app/components/ui/row-card";
import { EXCHANGES_STEP } from "@/lib/contacts";
import { t } from "@lingui/core/macro";

/** A conversation with the contact, dates already written for the reader. */
export type ExchangeItem = {
  mailboxId: string;
  /** The mailbox it's in, when it isn't the contact's. */
  elsewhere: string | null;
  threadId: string;
  folder: string;
  sent: boolean;
  subject: string;
  snippet: string;
  date: string;
  unread: boolean;
  attachments: boolean;
};

type Props = {
  mailboxId: string;
  contact: ContactDetails;
  /** Who saved it, and when. */
  by: { name: string; date: string };
  exchanges: ExchangeItem[];
  /** There are older conversations. */
  more: boolean;
};

/** A contact: how to reach them, what's noted about them, and the mail exchanged. */
export function ContactView({ mailboxId, contact, by, exchanges, more }: Props) {
  const write = (to: string) => (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    dock.open(mailboxId, { to });
  };
  const composeHref = (to: string) => `/mb/${mailboxId}/compose?to=${encodeURIComponent(to)}`;
  const [main] = contact.emails;
  const fact = "flex min-h-11 items-center gap-3 px-4 text-sm";
  const link = `${fact} transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet active:bg-foreground/8`;
  const icon = "size-4 shrink-0 text-muted-foreground";
  return (
    <Pane open key={contact.id} label={t({ id: "contacts.one", message: "Contact" })} top={<ContactBar mailboxId={mailboxId} contact={contact} />}>
      <div className="flex w-full flex-1 flex-col px-1 pb-6 md:px-0.5">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 md:pr-2">
          <div className="min-w-0 max-sm:basis-full">
            <ContactHeading name={contact.name} company={contact.company} />
          </div>
          {main && (
            <Button variant="raised" className="h-10 max-sm:mx-3 max-sm:h-11 max-sm:flex-1" asChild>
              {/* Opens in a panel: rwsdk's navigation leaves the click to the handler. */}
              <a href={composeHref(main)} data-reload onClick={write(main)}>
                <PenLine /> {t({ id: "contacts.write", message: "Write" })}
              </a>
            </Button>
          )}
        </div>

        {(contact.emails.length > 0 || contact.phone || contact.company || contact.note) && (
          <ul className="mt-5 overflow-hidden rounded-2xl bg-card py-1.5 shadow-[0_1px_2px_light-dark(#080b1012,#00000000)]">
            {contact.emails.map((e) => (
              <li key={e}>
                <a href={composeHref(e)} data-reload onClick={write(e)} title={t({ id: "contacts.write_to", message: `Write to ${e}` })} className={link}>
                  <Mail className={icon} aria-hidden="true" /> <span className="min-w-0 [overflow-wrap:anywhere]">{e}</span>
                </a>
              </li>
            ))}
            {contact.phone && (
              <li>
                <a href={`tel:${contact.phone.replace(/[^\d+*#,;]/g, "")}`} className={link}>
                  <Phone className={icon} aria-label={t({ id: "contacts.phone", message: "Phone" })} /> {contact.phone}
                </a>
              </li>
            )}
            {contact.company && (
              <li className={fact}>
                <Building2 className={icon} aria-label={t({ id: "contacts.company", message: "Company" })} /> <span className="min-w-0 [overflow-wrap:anywhere]">{contact.company}</span>
              </li>
            )}
            {contact.note && (
              <li className={`${fact} items-start py-3`}>
                <NotebookText className={`${icon} mt-0.5`} aria-label={t({ id: "contacts.note", message: "Note" })} />
                <span className="min-w-0 max-w-[75ch] whitespace-pre-wrap [overflow-wrap:anywhere]">{contact.note}</span>
              </li>
            )}
          </ul>
        )}

        <h2 className="mt-7 mb-2 px-3 font-semibold md:px-4">{t({ id: "contacts.emails", message: "Emails" })}</h2>
        {exchanges.length === 0 ? (
          <p className="px-3 text-sm text-muted-foreground md:px-4">{t({ id: "contacts.no_emails", message: "Nothing yet. What you send them, or get from them, shows up here." })}</p>
        ) : (
          <ul className="@container grid gap-1.5">
            {exchanges.map((x) => (
              <li key={`${x.mailboxId} ${x.threadId}`}>
                <Exchange item={x} />
              </li>
            ))}
          </ul>
        )}
        {more && <MoreExchanges href={`/mb/${mailboxId}/contacts/${contact.id}?emails=${exchanges.length + EXCHANGES_STEP}`} />}
        <p className="mt-auto px-3 pt-6 text-xs text-muted-foreground md:px-4">{t({ id: "contacts.saved_by", message: `Saved by ${by.name}, ${by.date}` })}</p>
      </div>
    </Pane>
  );
}

function Exchange({ item: x }: { item: ExchangeItem }) {
  return (
    <RowCard>
      <a
        href={`/mb/${x.mailboxId}/thread/${x.threadId}?f=${x.folder}`}
        className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-3 pr-2 outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-violet"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {x.sent && <CornerUpLeft className="size-3.5 shrink-0 text-muted-foreground" aria-label={t({ id: "contacts.you_wrote", message: "Sent from here" })} />}
          <span className={x.unread ? "truncate font-bold" : "truncate font-medium"}>{x.subject || t({ id: "common.no_subject", message: "(no subject)" })}</span>
        </span>
        <span className="flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {x.attachments && <Paperclip className="size-3.5" aria-label={t({ id: "list.has_attachments", message: "Has attachments" })} />}
          <time>{x.date}</time>
        </span>
        <span className="col-span-2 truncate text-[13px] text-muted-foreground">
          {x.elsewhere && <span className="mr-2 rounded-sm bg-secondary px-1.5 py-0.5 text-[11px]">{x.elsewhere}</span>}
          {x.snippet}
        </span>
      </a>
    </RowCard>
  );
}

/** Older conversations, added below without moving the page. */
function MoreExchanges({ href }: { href: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      className="mt-4 self-center"
      aria-busy={pending}
      onClick={() => {
        if (!pending) start(async () => navigate(href, { history: "replace", info: { scrollToTop: false } }));
      }}
    >
      {pending && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}
      {t({ id: "contacts.older_emails", message: "Older emails" })}
    </Button>
  );
}
