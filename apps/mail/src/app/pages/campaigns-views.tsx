import { CircleAlert, CircleCheck, Plus } from "lucide-react";
import { createCampaignAction } from "@/app/actions/campaigns";
import { FormDialog } from "@/app/components/action-form";
import { BottomBar, tableCard } from "@/app/components/bottom-bar";
import { CampaignEditor, type CampaignEditorProps, EDITOR_FORM } from "@/app/components/campaign-editor";
import { CampaignMenu } from "@/app/components/campaign-menu";
import { EmptyState, NoCampaignArt } from "@/app/components/empty-state";
import { Pager } from "@/app/components/pager";
import { Field } from "@/app/components/section";
import { PageHeader } from "@/app/components/shell-view";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/components/ui/table";
import type { CampaignStatus, SendProblem } from "@/lib/campaigns";
import { cn } from "@/lib/utils";
import { dateLocale } from "@/lib/util";
import { t } from "@lingui/core/macro";

/*
 * Campaigns, drawn from what they're given (pages/campaigns.tsx loads it; stories pass made-up data).
 */

export type CampaignItem = {
  id: string;
  name: string;
  subject: string;
  status: CampaignStatus;
  lists: string;
  sent: number;
  total: number;
  /** When it last changed, already formatted. */
  date: string;
};

/** A template to start from: GentleMail's own, then the ones people saved. */
export type TemplateOption = { id: string; name: string; description: string };

const num = (n: number) => n.toLocaleString(dateLocale());

/** Called while rendering, so the words are in the reader's language. */
export const statusName = (s: CampaignStatus) =>
  ({
    draft: t({ id: "campaigns.status_draft", message: "Draft" }),
    scheduled: t({ id: "campaigns.status_scheduled", message: "Scheduled" }),
    sending: t({ id: "campaigns.status_sending", message: "Sending" }),
    paused: t({ id: "campaigns.status_paused", message: "Paused" }),
    done: t({ id: "campaigns.status_done", message: "Sent" }),
    cancelled: t({ id: "campaigns.status_cancelled", message: "Cancelled" }),
  })[s];

export function CampaignStatusPill({ status }: { status: CampaignStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        status === "draft" && "bg-muted text-muted-foreground",
        (status === "scheduled" || status === "paused") && "bg-violet/15 text-foreground",
        status === "sending" && "bg-lime/25 text-foreground dark:bg-lime/15 dark:text-lime",
        status === "done" && "bg-lime/25 text-foreground dark:bg-lime/15 dark:text-lime",
        status === "cancelled" && "bg-destructive/10 text-destructive",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          status === "draft" && "bg-muted-foreground/50",
          (status === "scheduled" || status === "paused") && "bg-violet",
          status === "sending" && "bg-unread motion-safe:animate-pulse",
          status === "done" && "bg-unread",
          status === "cancelled" && "bg-destructive",
        )}
      />
      {statusName(status)}
    </span>
  );
}

function NewCampaignDialog({ templates, big }: { templates: TemplateOption[]; big?: boolean }) {
  return (
    <FormDialog
      trigger={
        <Button size={big ? "default" : undefined} className="max-md:w-full">
          <Plus /> {t({ id: "campaigns.new", message: "New campaign" })}
        </Button>
      }
      title={t({ id: "campaigns.new", message: "New campaign" })}
      description={t({ id: "campaigns.new_hint", message: "Name it, and choose what to start from. You'll write it next." })}
      action={createCampaignAction}
      submitLabel={t({ id: "campaigns.create", message: "Create and write" })}
      wide
    >
      <Field label={t({ id: "campaigns.name", message: "Name" })} hint={t({ id: "campaigns.name_hint", message: "For your team only: subscribers never see it." })}>
        <Input name="name" required autoFocus maxLength={120} placeholder={t({ id: "campaigns.name_placeholder", message: "December newsletter" })} />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-sm font-medium">{t({ id: "campaigns.start_from", message: "Start from" })}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {[{ id: "blank", name: t({ id: "campaigns.template_blank", message: "Blank" }), description: t({ id: "campaigns.template_blank_hint", message: "An empty page." }) }, ...templates].map((tpl, i) => (
            <label
              key={tpl.id}
              className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm transition-colors hover:bg-accent/40 has-[:checked]:border-foreground/40 has-[:checked]:bg-accent/50"
            >
              <input type="radio" name="template" value={tpl.id} defaultChecked={i === 0} className="mt-1 accent-[var(--color-foreground)]" />
              <span className="grid gap-0.5">
                <span className="font-medium">{tpl.name}</span>
                <span className="text-xs text-muted-foreground">{tpl.description}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </FormDialog>
  );
}

export type CampaignsViewProps = { campaigns: CampaignItem[]; templates: TemplateOption[]; page: number; pages: number };

/** Every campaign, latest changed first. */
export function CampaignsView({ campaigns, templates, page, pages }: CampaignsViewProps) {
  return (
    <>
      <PageHeader
        title={t({ id: "campaigns.title", message: "Campaigns" })}
        sub={t({ id: "campaigns.sub", message: "Emails written once and sent to your lists, a few at a time. Replies come back to a mailbox you choose." })}
        actionsClassName="max-md:hidden"
      >
        {campaigns.length > 0 && <NewCampaignDialog templates={templates} />}
      </PageHeader>
      {campaigns.length === 0 ? (
        <div className="grid place-items-center rounded-lg border border-dashed">
          <EmptyState
            art={<NoCampaignArt />}
            title={t({ id: "campaigns.empty", message: "No campaigns yet." })}
            hint={t({ id: "campaigns.empty_hint", message: "Write one with New campaign, from a blank page or a ready template, then send it to one or more lists." })}
          />
          <div className="pb-12 max-md:hidden">
            <NewCampaignDialog templates={templates} big />
          </div>
        </div>
      ) : (
        <div id="campaigns" className="scroll-mt-4">
          <div className={tableCard}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t({ id: "campaigns.name", message: "Name" })}</TableHead>
                  <TableHead>{t({ id: "campaigns.status", message: "Status" })}</TableHead>
                  <TableHead>{t({ id: "campaigns.lists", message: "Lists" })}</TableHead>
                  <TableHead className="text-right">{t({ id: "campaigns.sent_column", message: "Sent" })}</TableHead>
                  <TableHead className="text-right">{t({ id: "campaigns.changed", message: "Changed" })}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {campaigns.map((c) => (
                  <TableRow key={c.id} className="relative">
                    <TableCell className="min-w-56 whitespace-normal">
                      <a href={`/campaigns/${c.id}`} className="font-medium after:absolute after:inset-0 hover:underline focus-visible:outline-2 focus-visible:outline-violet">
                        {c.name}
                      </a>
                      <div className="line-clamp-1 text-xs text-muted-foreground">{c.subject || t({ id: "campaigns.no_subject_yet", message: "(no subject yet)" })}</div>
                    </TableCell>
                    <TableCell>
                      <CampaignStatusPill status={c.status} />
                    </TableCell>
                    <TableCell className="min-w-40 whitespace-normal text-muted-foreground">{c.lists || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.total ? `${num(c.sent)} / ${num(c.total)}` : "—"}</TableCell>
                    <TableCell className="text-right whitespace-nowrap text-muted-foreground">{c.date}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager page={page} pages={pages} href={(n) => `/campaigns?page=${n}`} section="campaigns" className="mt-4" />
        </div>
      )}
      <BottomBar className="*:w-full">
        <NewCampaignDialog templates={templates} />
      </BottomBar>
    </>
  );
}

/** What stops a campaign from going, as people read it. */
export const problemText = (p: SendProblem) =>
  ({
    no_lists: t({ id: "campaigns.problem_lists", message: "Choose at least one list." }),
    no_recipients: t({ id: "campaigns.problem_recipients", message: "Nobody on these lists can receive it yet." }),
    no_sender: t({ id: "campaigns.problem_sender", message: "Choose who it's from: a sender verified in Amazon SES." }),
    no_reply: t({ id: "campaigns.problem_reply", message: "Choose the mailbox replies go to." }),
    no_subject: t({ id: "campaigns.problem_subject", message: "Give every language version a subject." }),
    no_content: t({ id: "campaigns.problem_content", message: "Write the message of every language version." }),
    no_postal_address: t({ id: "campaigns.problem_address", message: "An admin adds your postal address in Campaigns → Settings → Sending: every campaign shows it." }),
  })[p];

export type CampaignViewProps = {
  status: CampaignStatus;
  problems: SendProblem[];
  editor: CampaignEditorProps;
};

/** One campaign: what's left before it can go, and the editor. */
export function CampaignView({ status, problems, editor }: CampaignViewProps) {
  const save = (
    <Button type="submit" form={EDITOR_FORM} className="max-md:w-full">
      {t({ id: "campaigns.save", message: "Save" })}
    </Button>
  );
  return (
    <>
      <PageHeader
        back={{ href: "/campaigns", label: t({ id: "campaigns.title", message: "Campaigns" }) }}
        title={
          <span className="inline-flex flex-wrap items-center gap-3">
            {editor.campaign.name}
            <CampaignStatusPill status={status} />
          </span>
        }
      >
        {editor.editable && <span className="max-md:hidden">{save}</span>}
        <CampaignMenu id={editor.campaign.id} name={editor.campaign.name} canDelete={status !== "sending" && status !== "scheduled" && status !== "paused"} />
      </PageHeader>
      {editor.editable && (
        <div
          role="status"
          className={cn("mb-6 rounded-lg border px-4 py-3 text-sm", problems.length ? "border-violet/30 bg-violet/5" : "border-lime-500/30 bg-lime/10")}
        >
          {problems.length ? (
            <>
              <p className="flex items-center gap-2 font-medium">
                <CircleAlert className="size-4 text-violet" aria-hidden="true" /> {t({ id: "campaigns.before_sending", message: "Before it can be sent" })}
              </p>
              <ul className="mt-1.5 grid gap-1 pl-6 text-muted-foreground">
                {problems.map((p) => (
                  <li key={p} className="list-disc">
                    {problemText(p)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="flex items-center gap-2 font-medium">
              <CircleCheck className="size-4" aria-hidden="true" /> {t({ id: "campaigns.ready", message: "Ready to send." })}
            </p>
          )}
        </div>
      )}
      <CampaignEditor {...editor} />
      {editor.editable && <BottomBar className="*:w-full">{save}</BottomBar>}
    </>
  );
}
