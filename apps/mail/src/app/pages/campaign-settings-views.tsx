import { CircleAlert, Plus, RefreshCw, Search, Send, Trash2 } from "lucide-react";
import { blockAddressAction, checkSenderAction, createSenderAction, removeSenderAction, sendTestAction, setUpEventsAction, unblockAddressAction } from "@/app/actions/senders";
import { ActionButton, ConfirmAction, FormDialog } from "@/app/components/action-form";
import { BottomBar, TabHeading, tableCard } from "@/app/components/bottom-bar";
import { CopyButton } from "@/app/components/copy-button";
import { EmptyState, NoBlockedArt, NoSenderArt } from "@/app/components/empty-state";
import { Pager } from "@/app/components/pager";
import { Field } from "@/app/components/section";
import { Alert, AlertDescription, AlertTitle } from "@/app/components/ui/alert";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/components/ui/table";
import { Hint } from "@/app/components/ui/tooltip";
import type { DoNotSendReason } from "@/lib/do-not-send";
import type { DnsRecord, Sender, SenderStatus, SesEvents } from "@/lib/senders";
import { formatDate } from "@/lib/util";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/*
 * Campaigns → Settings, the Senders and Do not send tabs, and the bounce reports' line on the Amazon SES tab.
 * Views only: they draw their props (campaign-settings.tsx loads them), so stories can show them.
 */

const badge = "inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-medium whitespace-nowrap";
const dot = "size-1.5 rounded-full";

function SenderBadge({ status }: { status: SenderStatus }) {
  if (status === "verified")
    return (
      <span className={cn(badge, "bg-lime/25 text-foreground dark:bg-lime/15 dark:text-lime")}>
        <span className={cn(dot, "bg-unread")} />
        {t({ id: "senders.status_verified", message: "Verified" })}
      </span>
    );
  if (status === "failed")
    return (
      <span className={cn(badge, "bg-destructive/10 text-destructive")}>
        <span className={cn(dot, "bg-destructive")} />
        {t({ id: "senders.status_failed", message: "Not found" })}
      </span>
    );
  return (
    <span className={cn(badge, "bg-amber-500/15 text-amber-700 dark:text-amber-300")}>
      <span className={cn(dot, "bg-amber-500")} />
      {t({ id: "senders.status_pending", message: "Waiting for DNS" })}
    </span>
  );
}

const recordStatus = (s: DnsRecord["status"]) =>
  s === "ok" ? (
    <span className="text-foreground">{t({ id: "senders.record_ok", message: "Found" })}</span>
  ) : s === "failed" ? (
    <span className="text-destructive">{t({ id: "senders.record_failed", message: "Not found" })}</span>
  ) : s === "recommended" ? (
    <span className="text-muted-foreground">{t({ id: "senders.record_recommended", message: "Recommended" })}</span>
  ) : (
    <span className="text-muted-foreground">{t({ id: "senders.record_pending", message: "Waiting" })}</span>
  );

const recordPurpose = (k: DnsRecord["kind"]) =>
  ({
    dkim: t({ id: "senders.purpose_dkim", message: "DKIM: signs the mail" }),
    mail_from_mx: t({ id: "senders.purpose_mx", message: "MAIL FROM: receives bounces" }),
    mail_from_spf: t({ id: "senders.purpose_spf", message: "SPF: allows SES to send" }),
    dmarc: t({ id: "senders.purpose_dmarc", message: "DMARC: asked for by Gmail and Yahoo" }),
  })[k];

/** A sender's DNS records, each with Copy for its name and value. A table on every screen; it scrolls sideways on phones. */
export function DnsRecords({ records }: { records: DnsRecord[] }) {
  const copy = "h-7 px-2 text-xs";
  return (
    <div className={tableCard}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t({ id: "senders.record_type", message: "Type" })}</TableHead>
            <TableHead>{t({ id: "senders.record_name", message: "Name" })}</TableHead>
            <TableHead>{t({ id: "senders.record_value", message: "Value" })}</TableHead>
            <TableHead>{t({ id: "senders.record_status", message: "Status" })}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((r) => (
            <TableRow key={`${r.kind}-${r.name}-${r.value}`}>
              <TableCell className="align-top">
                <div className="font-mono text-xs font-medium">{r.type}</div>
                <div className="mt-0.5 text-xs whitespace-nowrap text-muted-foreground">{recordPurpose(r.kind)}</div>
              </TableCell>
              <TableCell className="min-w-56 align-top whitespace-normal">
                <div className="flex items-start gap-2">
                  <code className="min-w-0 flex-1 font-mono text-xs [overflow-wrap:anywhere]">{r.name}</code>
                  <CopyButton text={r.name} className={copy} />
                </div>
              </TableCell>
              <TableCell className="min-w-56 align-top whitespace-normal">
                <div className="flex items-start gap-2">
                  <code className="min-w-0 flex-1 font-mono text-xs [overflow-wrap:anywhere]">{r.value}</code>
                  <CopyButton text={r.value} className={copy} />
                </div>
              </TableCell>
              <TableCell className="align-top text-xs">{recordStatus(r.status)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function NewSenderDialog({ disabled }: { disabled?: boolean }) {
  return (
    <FormDialog
      trigger={
        <Button disabled={disabled}>
          <Plus /> {t({ id: "senders.new", message: "New sender" })}
        </Button>
      }
      title={t({ id: "senders.new", message: "New sender" })}
      description={t({
        id: "senders.new_hint",
        message: "GentleMail adds the domain to Amazon SES and shows the DNS records to add. Use a subdomain, such as news.example.com: complaints about campaigns then don't touch your mailboxes' domain.",
      })}
      action={createSenderAction}
      submitLabel={t({ id: "senders.add", message: "Add sender" })}
    >
      <Field label={t({ id: "senders.email", message: "From address" })} hint={t({ id: "senders.email_hint", message: "Replies go to the mailbox each campaign names, not to this address." })}>
        <Input name="email" type="email" required autoFocus autoComplete="off" spellCheck={false} placeholder={t({ id: "senders.email_placeholder", message: "news@news.example.com" })} />
      </Field>
      <Field label={t({ id: "senders.name", message: "From name" })}>
        <Input name="name" maxLength={100} placeholder={t({ id: "senders.name_placeholder", message: "Example updates" })} />
      </Field>
    </FormDialog>
  );
}

export type SendersViewProps = {
  senders: Sender[];
  /** False until Amazon SES is connected: nothing can be added. */
  connected: boolean;
  /** Which senders' domains look like a whole domain rather than a subdomain (a gentle warning). */
  wholeDomains: string[];
};

/** Campaigns → Settings → Senders: the From addresses campaigns and confirmation emails can use. */
export function SendersView({ senders, connected, wholeDomains }: SendersViewProps) {
  const whole = new Set(wholeDomains);
  return (
    <>
      <div id="senders" className="min-w-0 scroll-mt-4">
        <TabHeading
          title={t({ id: "senders.title", message: "Senders" })}
          description={t({ id: "senders.description", message: "The From addresses campaigns and confirmation emails are sent from, on domains verified in Amazon SES." })}
          action={<NewSenderDialog disabled={!connected} />}
        />
        {!connected && (
          <Alert className="mb-4">
            <CircleAlert />
            <AlertTitle>{t({ id: "senders.connect_first_title", message: "Amazon SES isn't connected" })}</AlertTitle>
            <AlertDescription>{t({ id: "senders.ses_not_connected", message: "Connect Amazon SES first, on the Amazon SES tab." })}</AlertDescription>
          </Alert>
        )}
        {senders.length === 0 ? (
          <EmptyState
            art={<NoSenderArt />}
            title={t({ id: "senders.empty_title", message: "No senders yet." })}
            hint={t({ id: "senders.empty_hint", message: "Add one with New sender, on a subdomain such as news.example.com. You'll get the DNS records to add at your DNS provider." })}
          />
        ) : (
          <ul className="grid gap-4">
            {senders.map((s) => (
              <li key={s.id} className="rounded-lg border bg-card">
                <div className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 pt-3 pb-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium [overflow-wrap:anywhere]">{s.email}</span>
                      <SenderBadge status={s.status} />
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {s.name || t({ id: "senders.no_name", message: "No From name" })}
                      {s.checked_at ? ` · ${t({ id: "senders.checked_at", message: `checked ${formatDate(s.checked_at, true)}` })}` : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <ActionButton action={checkSenderAction} args={[s.id]} variant="outline" size="sm" disabled={!connected}>
                      <RefreshCw /> {t({ id: "senders.check_again", message: "Check again" })}
                    </ActionButton>
                    {s.status === "verified" && (
                      <ActionButton action={sendTestAction} args={[s.id]} variant="outline" size="sm" disabled={!connected}>
                        <Send /> {t({ id: "senders.send_test", message: "Send a test" })}
                      </ActionButton>
                    )}
                    <ConfirmAction
                      trigger={
                        <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
                          {t({ id: "senders.remove", message: "Remove" })}
                        </Button>
                      }
                      title={t({ id: "senders.remove_title", message: `Remove ${s.email}?` })}
                      description={t({
                        id: "senders.remove_body",
                        message: "Lists using it lose their sender until you choose another. If it's the last sender on its domain and GentleMail added the domain to SES, the domain is removed from SES too.",
                      })}
                      confirmLabel={t({ id: "senders.remove", message: "Remove" })}
                      action={removeSenderAction}
                      args={[s.id]}
                    />
                  </div>
                </div>
                <div className="grid gap-3 border-t px-4 pt-3 pb-4">
                  {s.status !== "verified" && (
                    <p className="text-sm text-muted-foreground">
                      {t({ id: "senders.add_records", message: `Add these records at the DNS provider of ${s.domain}, then check again. DNS changes can take a few minutes to a few hours.` })}
                    </p>
                  )}
                  {whole.has(s.domain) && (
                    <p className="text-sm text-muted-foreground">
                      {t({ id: "senders.whole_domain", message: "This is a whole domain. A subdomain such as news.example.com keeps complaints about campaigns away from your mailboxes' domain." })}
                    </p>
                  )}
                  <DnsRecords records={s.records} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <BottomBar className="*:w-full">
        <NewSenderDialog disabled={!connected} />
      </BottomBar>
    </>
  );
}

/** On the Amazon SES tab: whether bounces and complaints come back, and the button to set it up (again). */
export function SesReports({ events, connected }: { events: SesEvents | null; connected: boolean }) {
  if (!connected) return null;
  const state = !events ? "off" : events.confirmed ? "on" : "waiting";
  return (
    <section id="reports" className="min-w-0 scroll-mt-4 rounded-2xl bg-card px-4 pt-5 pb-5 shadow-[0_1px_2px_light-dark(#080b1012,#00000000)] sm:px-6 sm:pb-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold tracking-[-0.02em]">
            {t({ id: "ses_reports.title", message: "Bounce and complaint reports" })}
            <span
              className={cn(
                badge,
                state === "on" ? "bg-lime/25 text-foreground dark:bg-lime/15 dark:text-lime" : state === "waiting" ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-muted text-muted-foreground",
              )}
            >
              <span className={cn(dot, state === "on" ? "bg-unread" : state === "waiting" ? "bg-amber-500" : "bg-muted-foreground/50")} />
              {state === "on"
                ? t({ id: "ses_reports.on", message: "On" })
                : state === "waiting"
                  ? t({ id: "ses_reports.waiting", message: "Waiting for Amazon SNS" })
                  : t({ id: "ses_reports.off", message: "Not set up" })}
            </span>
          </h2>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            {state === "waiting"
              ? t({ id: "ses_reports.waiting_body", message: "Amazon SNS confirms the subscription within a minute or so. If it stays waiting, check that this GentleMail is reachable at its address, then set it up again." })
              : t({
                  id: "ses_reports.body",
                  message: "SES tells GentleMail about bounces and complaints through Amazon SNS. An address that bounces for good or complains goes on the do-not-send list and is marked bounced on every list.",
                })}
          </p>
          {events && (
            <p className="mt-2 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {events.configurationSet} → {events.endpoint}
            </p>
          )}
        </div>
        <ActionButton action={setUpEventsAction} args={[]} variant="outline" size="sm">
          <RefreshCw /> {events ? t({ id: "ses_reports.again", message: "Set up again" }) : t({ id: "ses_reports.set_up", message: "Set up" })}
        </ActionButton>
      </div>
    </section>
  );
}

export type BlockedRow = { email: string; reason: DoNotSendReason; detail: string; created_at: number };

export type DoNotSendViewProps = {
  rows: BlockedRow[];
  /** How many match the search, over every page. */
  total: number;
  q: string;
  page: number;
  pages: number;
};

const reasonLabel = (r: DoNotSendReason) =>
  ({
    bounce: t({ id: "do_not_send.reason_bounce", message: "Bounced" }),
    complaint: t({ id: "do_not_send.reason_complaint", message: "Complained" }),
    manual: t({ id: "do_not_send.reason_manual", message: "Added by hand" }),
  })[r];

function AddAddressDialog() {
  return (
    <FormDialog
      trigger={
        <Button>
          <Plus /> {t({ id: "do_not_send.new", message: "Add address" })}
        </Button>
      }
      title={t({ id: "do_not_send.new", message: "Add address" })}
      description={t({ id: "do_not_send.new_hint", message: "No campaign or confirmation email is sent to it, on any list." })}
      action={blockAddressAction}
      submitLabel={t({ id: "do_not_send.add", message: "Add to the list" })}
    >
      <Field label={t({ id: "do_not_send.email", message: "Email address" })}>
        <Input name="email" type="email" required autoFocus autoComplete="off" spellCheck={false} placeholder={t({ id: "do_not_send.email_placeholder", message: "someone@example.com" })} />
      </Field>
      <Field label={t({ id: "do_not_send.note", message: "Note" })} hint={t({ id: "do_not_send.note_hint", message: "Optional: why, for the other admins." })}>
        <Input name="detail" maxLength={500} />
      </Field>
    </FormDialog>
  );
}

/** Campaigns → Settings → Do not send: addresses nothing is sent to, searched and a page at a time. */
export function DoNotSendView({ rows, total, q, page, pages }: DoNotSendViewProps) {
  const href = (n: number) => `/campaigns/settings/do-not-send?${new URLSearchParams({ ...(q && { q }), page: String(n) })}`;
  return (
    <>
      <div id="do-not-send" className="min-w-0 scroll-mt-4">
        <TabHeading
          title={t({ id: "do_not_send.title", message: "Do not send" })}
          description={t({
            id: "do_not_send.description",
            message: "Addresses nothing is sent to, on any list: they bounced for good, complained, or an admin added them. Everything that sends skips them.",
          })}
          action={<AddAddressDialog />}
        />
        {(total > 0 || q) && (
          <form method="get" action="/campaigns/settings/do-not-send#do-not-send" role="search" className="relative mb-4 w-full sm:w-96">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              name="q"
              type="search"
              defaultValue={q}
              className="pl-9"
              aria-label={t({ id: "do_not_send.search", message: "Search addresses" })}
              placeholder={t({ id: "do_not_send.search_placeholder", message: "Search by address" })}
            />
          </form>
        )}
        {rows.length === 0 ? (
          q ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t({ id: "do_not_send.no_match", message: "No address matches this search." })}</p>
          ) : (
            <EmptyState
              art={<NoBlockedArt />}
              title={t({ id: "do_not_send.empty_title", message: "Nobody is on the list." })}
              hint={t({ id: "do_not_send.empty_hint", message: "Addresses that bounce for good or complain land here by themselves. You can add one by hand with Add address." })}
            />
          )
        ) : (
          <div className={tableCard}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t({ id: "do_not_send.address", message: "Address" })}</TableHead>
                  <TableHead>{t({ id: "do_not_send.reason", message: "Reason" })}</TableHead>
                  <TableHead>{t({ id: "do_not_send.when", message: "When" })}</TableHead>
                  <TableHead>{t({ id: "do_not_send.detail", message: "Detail" })}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.email}>
                    <TableCell className="font-medium">{r.email}</TableCell>
                    <TableCell className={cn(r.reason !== "manual" && "text-destructive")}>{reasonLabel(r.reason)}</TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">{formatDate(r.created_at, true)}</TableCell>
                    <TableCell className="max-w-80 min-w-48 truncate text-xs text-muted-foreground">{r.detail}</TableCell>
                    <TableCell className="text-right">
                      <Hint label={t({ id: "do_not_send.remove", message: "Remove from the list" })}>
                        <span className="inline-flex">
                          <ConfirmAction
                            trigger={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                aria-label={t({ id: "do_not_send.remove_address", message: `Remove ${r.email}` })}
                              >
                                <Trash2 />
                              </Button>
                            }
                            title={t({ id: "do_not_send.remove_title", message: `Send to ${r.email} again?` })}
                            description={t({
                              id: "do_not_send.remove_body",
                              message: "Campaigns and confirmation emails can reach it again. It stays bounced on the lists it was on: the person subscribes again to get back on one.",
                            })}
                            confirmLabel={t({ id: "do_not_send.remove", message: "Remove from the list" })}
                            action={unblockAddressAction}
                            args={[r.email]}
                          />
                        </span>
                      </Hint>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pager page={page} pages={pages} href={href} section="do-not-send" className="mt-4" />
      </div>
      <BottomBar className="*:w-full">
        <AddAddressDialog />
      </BottomBar>
    </>
  );
}
