import type { LayoutProps } from "rwsdk/router";
import type { RequestInfo } from "rwsdk/worker";
import { ContactBar, ContactBook } from "@/app/components/contacts/book";
import { Pane } from "@/app/components/pane";
import { Shell } from "@/app/components/shell";
import { ContactView } from "@/app/pages/contacts/views";
import { missing } from "@/app/pages/errors";
import { ContactQuery } from "@/data/contacts/query";
import { CONTACTS_STEP, EXCHANGES_STEP } from "@/lib/contacts";
import { formatDate } from "@/lib/util";
import { MailboxQuery } from "@/data/mailboxes/query";

/**
 * Around a mailbox's contacts and the open one: the app's frame and the list, which stays while contacts open beside it.
 * The routes' guards have checked the mailbox before this runs.
 */
export async function ContactsLayout({ children, requestInfo }: LayoutProps) {
  const { params, ctx } = requestInfo!;
  const user = ctx.user!;
  const mailbox = await MailboxQuery.getFor(user, params.mailboxId);
  if (!mailbox) return null;
  const saved = await ContactQuery.list(user, mailbox.id, "", CONTACTS_STEP);
  return (
    <Shell user={user} mailboxId={mailbox.id} folder="contacts" bleed>
      <ContactBook key={mailbox.id} mailboxId={mailbox.id} address={mailbox.address} saved={saved} openId={params.contactId ?? null}>
        {children}
      </ContactBook>
    </Shell>
  );
}

/** The list with nobody open: the layout draws it. */
export const ContactsPage = () => <></>;

/** The open contact, in the pane the layout keeps for it. */
export async function ContactPage(ri: RequestInfo) {
  const { params, ctx, request } = ri;
  const user = ctx.user!;
  const contact = await ContactQuery.editableContact(user, params.contactId);
  if (!contact || contact.mailbox_id !== params.mailboxId) {
    // Just deleted from here: the list is on its way.
    if (ri.isAction) return <Pane open top={<ContactBar />}>{null}</Pane>;
    return missing(ri, "contact");
  }
  const shown = Math.min(Math.max(EXCHANGES_STEP, Math.trunc(Number(new URL(request.url).searchParams.get("emails"))) || 0), 1000);
  const [emails, found] = await Promise.all([ContactQuery.addresses(user, contact.id), ContactQuery.exchanged(user, contact.id, shown + 1)]);
  return (
    <ContactView
      mailboxId={contact.mailbox_id}
      contact={{ id: contact.id, name: contact.name, emails, phone: contact.phone, company: contact.company, note: contact.note }}
      by={{ name: contact.created_by_name, date: formatDate(contact.created_at) }}
      exchanges={found.slice(0, shown).map((m) => ({
        mailboxId: m.mailbox_id,
        elsewhere: m.mailbox_id === contact.mailbox_id ? null : m.mailbox_address,
        threadId: m.thread_id,
        folder: m.folder,
        sent: m.direction === "out",
        subject: m.subject,
        snippet: m.snippet,
        date: formatDate(m.date),
        unread: m.direction === "in" && !m.is_read,
        attachments: !!m.has_attachments,
      }))}
      more={found.length > shown}
    />
  );
}
