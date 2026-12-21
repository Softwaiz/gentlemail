"use client";

import { ArrowLeft, Plus } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { createMailbox } from "@/app/actions/admin";
import { FormError, useServerAction } from "@/app/components/action-form";
import { CheckList } from "@/app/components/check-list";
import { FirstTime } from "@/app/components/first-time";
import { FormSelect } from "@/app/components/form-select";
import { needsDns, RouteChoice } from "@/app/components/mailboxes/sending";
import { Field } from "@/app/components/section";
import { Button } from "@/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/app/components/ui/dialog";
import { Input } from "@/app/components/ui/input";
import { StepNumber } from "@/app/components/ui/step-number";
import type { MailboxSending } from "@/lib/route";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

const existsText = (address: string) => t({ id: "admin.mailbox_exists", message: `${address} already exists.` });

export type NewMailboxProps = {
  /** `ready`: Amazon SES may already send for it. */
  domains: { name: string; ready: boolean }[];
  members: { id: string; name: string; email: string }[];
  /** Addresses that are mailboxes already. */
  taken: string[];
  /** Amazon SES is connected. */
  connected: boolean;
  /** Just created (stories). */
  initial?: MailboxSending;
};

/**
 * New mailbox: the mailbox, then how it sends; only the last button creates it, all at once. Then a word of congratulations
 * and the way on: to its DNS records when Amazon still needs them (it gives them once the sender is made), or to the mailbox.
 */
export function NewMailbox({ domains, members, taken, connected, initial }: NewMailboxProps) {
  const first = connected ? "ses" : "cloudflare";
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [address, setAddress] = useState("");
  const [via, setVia] = useState<MailboxSending["send_via"]>(first);
  const [made, setMade] = useState<MailboxSending | null>(initial ?? null);
  const still = useReducedMotion();
  const { run, pending, error, setError } = useServerAction(createMailbox, {
    onSuccess: ({ data }) => {
      setOpen(false);
      if (data) setMade(data);
    },
  });

  const domain = domains.find((d) => d.name === address.slice(address.lastIndexOf("@") + 1));
  const steps = [t({ id: "admin.step_mailbox", message: "Mailbox" }), t({ id: "admin.sending", message: "Sending" })];
  // Each step slides in from the side it's on.
  const go = (to: number) => {
    setError(null);
    setStep(to);
  };
  const slide = (i: number) => ({
    hidden: step !== i,
    initial: false as const,
    animate: still || step === i ? { opacity: 1, x: 0 } : { opacity: 0, x: 12 * (i < step ? -1 : 1) },
    transition: { duration: step === i ? 0.18 : 0 },
  });

  return (
    <>
      {made && <Created key={made.id} made={made} />}
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) return;
          setStep(0);
          setVia(first);
          setError(null);
        }}
      >
        <DialogTrigger asChild>
          <Button disabled={!domains.length}>
            <Plus /> {t({ id: "admin.new_mailbox", message: "New mailbox" })}
          </Button>
        </DialogTrigger>
        {/* Past the first step, a click beside it doesn't close it and lose what was filled in. */}
        <DialogContent className={cn("grid-cols-[minmax(0,1fr)]", step ? "sm:max-w-2xl" : "sm:max-w-xl")} onInteractOutside={(e) => step && e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="[overflow-wrap:anywhere]">
              {step === 0
                ? t({ id: "admin.new_mailbox", message: "New mailbox" })
                : t({ id: "admin.how_it_sends", message: `How ${address} sends` })}
            </DialogTitle>
            <DialogDescription>
              {step === 0
                ? t({ id: "admin.mail_address_shows_up", message: "Mail to this address shows up here as soon as it's created." })
                : t({ id: "admin.how_it_sends_hint", message: "It receives mail through Cloudflare. Choose how the mail you send leaves it." })}
            </DialogDescription>
          </DialogHeader>
          <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label={t({ id: "campaigns.steps", message: "Steps" })}>
            {steps.map((label, i) => (
              <li key={i} className="flex items-center gap-2" aria-current={i === step ? "step" : undefined}>
                {i > 0 && <span className="h-px w-4 bg-border sm:w-6" aria-hidden="true" />}
                <StepNumber n={i + 1} state={i < step ? "done" : i === step ? "now" : "later"} />
                <span className={cn(i === step ? "font-medium" : "text-muted-foreground")}>{label}</span>
              </li>
            ))}
          </ol>
          {/* One form for both steps: the first stays in the page, hidden, so Back finds it as it was. */}
            <form
              className="grid min-w-0 gap-5"
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                if (step === 1) return run(form);
                const next = `${form.get("local")}@${form.get("domain")}`.trim().toLowerCase();
                if (taken.some((a) => a.toLowerCase() === next)) return setError(existsText(next));
                setAddress(next);
                go(1);
              }}
            >
              <motion.div {...slide(0)} className={cn("gap-5", step === 0 && "grid")}>
                <div className="grid gap-1.5">
                  <span className="text-sm font-medium">{t({ id: "admin.address", message: "Address" })}</span>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                    <Input name="local" placeholder={t({ id: "admin.hello", message: "hello" })} required pattern="[A-Za-z0-9._+\-]+" aria-label={t({ id: "admin.name_before", message: "Name before the @" })} autoFocus />
                    <span className="text-muted-foreground">@</span>
                    <FormSelect name="domain" aria-label={t({ id: "admin.domain", message: "Domain" })} options={domains.map((d) => ({ value: d.name, label: d.name }))} defaultValue={domains[0]?.name} />
                  </div>
                </div>
                <Field label={t({ id: "admin.sender_name", message: "Sender name" })} hint={t({ id: "admin.recipients_see_next_address", message: "Recipients see it next to the address." })}>
                  <Input name="display_name" placeholder={t({ id: "admin.acme_support", message: "Acme Support" })} required />
                </Field>
                <div className="grid gap-1.5">
                  <span className="text-sm font-medium">{t({ id: "admin.who_can_use", message: "Who can use it" })}</span>
                  <span className="-mt-1 text-xs text-muted-foreground">{t({ id: "admin.admins_always_can", message: "Admins always can." })}</span>
                  <CheckList
                    name="members"
                    items={members.map((u) => ({ value: u.id, label: u.name, sub: u.email }))}
                    checked={new Set()}
                    empty={t({ id: "admin.no_members_yet_only", message: "No members yet. Only admins will see it." })}
                  />
                </div>
              </motion.div>
              <motion.div {...slide(1)}>
                <RouteChoice via={via} onPick={setVia} domain={domain?.name ?? ""} connected={connected} ready={!!domain?.ready} />
              </motion.div>
              <FormError error={error} />
              <DialogFooter>
                {step === 0 ? (
                  <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                    {t({ id: "common.cancel", message: "Cancel" })}
                  </Button>
                ) : (
                  <Button type="button" variant="outline" disabled={pending} onClick={() => go(0)}>
                    <ArrowLeft /> {t({ id: "campaigns.back", message: "Back" })}
                  </Button>
                )}
                <Button type="submit" disabled={pending}>
                  {step === 0
                    ? t({ id: "campaigns.next", message: "Next" })
                    : pending
                      ? t({ id: "common.working", message: "Working…" })
                      : t({ id: "admin.create_mailbox", message: "Create mailbox" })}
                </Button>
              </DialogFooter>
            </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Once it's made. With DNS records left, the button goes straight to them, on the mailbox's Sending tab. */
function Created({ made }: { made: MailboxSending }) {
  const { address } = made;
  const domain = address.slice(address.lastIndexOf("@") + 1);
  const done = { title: t({ id: "admin.made_step", message: `Create ${address}` }), hint: "" };
  if (needsDns(made))
    return (
      <FirstTime
        show
        title={t({ id: "admin.made_title", message: "Well done, your mailbox is ready!" })}
        hint={t({ id: "admin.made_dns_hint", message: `${address} already receives mail. One thing left: the DNS records that let Amazon SES send for ${domain}.` })}
        steps={[
          done,
          {
            title: t({ id: "admin.made_dns_step", message: "Add its DNS records" }),
            hint: t({ id: "admin.made_dns_step_hint", message: "Copy them to where your domain's DNS is. Until Amazon finds them, Cloudflare sends this mailbox's mail." }),
          },
          {
            title: t({ id: "admin.made_takes_over", message: "Amazon SES takes over" }),
            hint: t({ id: "admin.made_takes_over_hint", message: "By itself, once it has found the records." }),
          },
        ]}
        next={{ label: t({ id: "admin.made_dns_button", message: "Set up DNS records" }), href: `/admin/mailboxes/${made.id}/sending#dns` }}
      />
    );
  const route = made.send_via === "ses" ? "Amazon SES" : "Cloudflare";
  return (
    <FirstTime
      show
      title={t({ id: "admin.made_title", message: "Well done, your mailbox is ready!" })}
      hint={t({ id: "admin.made_hint", message: `${address} receives mail, and sends through ${route}.` })}
      steps={[
        done,
        { title: t({ id: "admin.made_write_step", message: "Send its first email" }), hint: t({ id: "admin.made_write_hint", message: "To yourself, for example, then reply to it: you'll see mail go out and come in." }) },
      ]}
      next={{ label: t({ id: "admin.made_open", message: "Open the mailbox" }), href: `/mb/${made.id}/inbox` }}
    />
  );
}
