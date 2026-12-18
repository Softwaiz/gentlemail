"use client";

import { Check, Info, RefreshCw } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { checkMailboxSending, setMailboxRoute } from "@/app/actions/admin";
import { FormError, useServerAction } from "@/app/components/action-form";
import { DnsRecords } from "@/app/components/dns-records";
import { Alert, AlertDescription, AlertTitle } from "@/app/components/ui/alert";
import { Button } from "@/app/components/ui/button";
import type { MailboxSending } from "@/lib/route";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

type Via = MailboxSending["send_via"];

const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1);

/** The ways out to choose from, as a form field (`send_via`). Without Amazon SES connected, it says the mail takes Cloudflare. */
export function RouteChoice({
  via,
  onPick,
  domain,
  connected,
  ready,
  saved,
}: {
  via: Via;
  onPick: (v: Via) => void;
  domain: string;
  connected: boolean;
  /** SES may already send for the domain. */
  ready: boolean;
  /** The way the mailbox already has: it can stay picked whatever happens. */
  saved?: Via;
}) {
  return (
    <div className="grid gap-4">
      {!connected && (
        <Alert>
          <Info />
          <AlertTitle className="line-clamp-none">{t({ id: "route.no_ses_title", message: "This mailbox's mail goes out through Cloudflare" })}</AlertTitle>
          <AlertDescription>
            <p>
              {t({ id: "route.no_ses", message: "Amazon SES isn't set up on this GentleMail. You can connect it at any time, then switch on the mailbox's Sending tab." })}{" "}
              <a href="/campaigns/settings" className="font-medium text-foreground underline underline-offset-4 transition-colors hover:text-foreground/80">
                {t({ id: "route.open_ses", message: "Connect Amazon SES" })}
              </a>
            </p>
          </AlertDescription>
        </Alert>
      )}
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1.5 text-sm font-medium">{t({ id: "route.sends_through", message: "Sends through" })}</legend>
        <Choice
          value="ses"
          picked={via === "ses"}
          onPick={onPick}
          disabled={!connected && saved !== "ses"}
          name="Amazon SES"
          hint={
            !connected
              ? t({ id: "route.ses_off", message: "Not connected. From $0.10 per 1,000 emails." })
              : ready
                ? t({ id: "route.ses_ready", message: `${domain} is verified: ready to use. From $0.10 per 1,000 emails.` })
                : t({ id: "route.ses_new", message: `Adds this address as a sender, with DNS records for ${domain}. From $0.10 per 1,000 emails.` })
          }
        />
        <Choice
          value="cloudflare"
          picked={via === "cloudflare"}
          onPick={onPick}
          name="Cloudflare"
          hint={t({ id: "route.cloudflare_hint", message: "Nothing to set up with Amazon. 3,000 emails a month included in Workers Paid, then $0.35 per 1,000." })}
        />
      </fieldset>
      {connected && (
        <p className="text-xs text-muted-foreground">
          {t({ id: "route.hint", message: "When SES can't send, Cloudflare does, so the mail still leaves. A message SES refuses isn't sent." })}
        </p>
      )}
    </div>
  );
}

/** Whether SES still waits for the DNS records of a mailbox's domain. */
export const needsDns = (s: MailboxSending) => s.send_via === "ses" && s.connected && s.status !== "verified";

/** The DNS records SES waits for, with Copy and Check again. */
function SendingRecords({ sending }: { sending: MailboxSending }) {
  const check = useServerAction(checkMailboxSending);
  const ref = useRef<HTMLElement>(null);
  // Opened from "Set up DNS records": the records, not the top of the page.
  useEffect(() => {
    if (location.hash !== "#dns") return;
    const at = setTimeout(() => ref.current?.scrollIntoView({ block: "start" }), 50);
    return () => clearTimeout(at);
  }, []);
  const domain = domainOf(sending.address);
  return (
    <section ref={ref} id="dns" aria-label={t({ id: "route.dns_title", message: `DNS records for ${domain}` })} className="grid min-w-0 scroll-mt-6 gap-3">
      <div>
        <h3 className="font-semibold">{t({ id: "route.dns_title", message: `DNS records for ${domain}` })}</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {t({
            id: "route.dns_hint",
            message: "Add these where your domain's DNS is. In Cloudflare, set the CNAMEs to DNS only. Keep the MX records you already have: they receive your mail. If your domain already has a DMARC record (_dmarc), keep it and skip the one here: with two, neither counts.",
          })}
        </p>
      </div>
      <DnsRecords records={sending.records} />
      <p className="text-sm text-muted-foreground">
        {t({ id: "route.dns_later", message: "You don't have to wait: Cloudflare sends this mailbox's mail until Amazon finds the records, then SES takes over by itself." })}
      </p>
      <FormError error={check.error} />
      <div>
        <Button type="button" variant="secondary" disabled={check.pending} onClick={() => check.run(sending.id)}>
          <RefreshCw className={cn(check.pending && "motion-safe:animate-spin")} /> {t({ id: "senders.check_again", message: "Check again" })}
        </Button>
      </div>
    </section>
  );
}

/** On the mailbox's Sending tab: its way out, then the DNS records its domain still needs. */
export function SendingSetup({ sending }: { sending: MailboxSending }) {
  const [via, setVia] = useState<Via>(sending.send_via);
  const still = useReducedMotion();
  const save = useServerAction(setMailboxRoute);

  return (
    <div className="grid min-w-0 gap-5">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.run(new FormData(e.currentTarget));
        }}
      >
        <input type="hidden" name="id" value={sending.id} />
        <RouteChoice via={via} onPick={setVia} domain={domainOf(sending.address)} connected={sending.connected} ready={sending.status === "verified"} saved={sending.send_via} />
        <FormError error={save.error} />
        <div>
          <Button type="submit" disabled={save.pending || via === sending.send_via}>
            {save.pending ? t({ id: "common.saving", message: "Saving…" }) : t({ id: "route.save", message: "Save route" })}
          </Button>
        </div>
      </form>

      <AnimatePresence initial={false}>
        {needsDns(sending) && (
          <motion.div
            initial={still ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="min-w-0"
          >
            <SendingRecords sending={sending} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Choice({ value, picked, onPick, disabled, name, hint }: { value: Via; picked: boolean; onPick: (v: Via) => void; disabled?: boolean; name: string; hint: string }) {
  return (
    <label
      className={cn(
        "relative flex items-start gap-3 rounded-xl bg-foreground/4 p-3.5 text-sm transition-[background-color,box-shadow] duration-150 has-focus-visible:ring-2 has-focus-visible:ring-violet",
        picked && "bg-foreground/8 shadow-[inset_0_0_0_2px_var(--color-foreground)]",
        disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer hover:bg-foreground/8",
      )}
    >
      <input type="radio" name="send_via" value={value} checked={picked} disabled={disabled} onChange={() => onPick(value)} className="sr-only" aria-label={name} />
      <span aria-hidden="true" className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full transition-colors duration-150", picked ? "bg-lime text-lime-ink" : "bg-foreground/12")}>
        {picked && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className="block font-semibold">{name}</span>
        <span className="mt-0.5 block text-[13px] text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}
