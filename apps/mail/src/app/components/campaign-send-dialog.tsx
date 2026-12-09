"use client";

import { ArrowLeft, Send } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { startCampaignAction, testSendAction } from "@/app/actions/campaign-sending";
import { FormError, useServerAction } from "@/app/components/action-form";
import { Field } from "@/app/components/section";
import { Button } from "@/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/app/components/ui/dialog";
import { Input } from "@/app/components/ui/input";
import { cn } from "@/lib/utils";
import { plural, t } from "@lingui/core/macro";

/*
 * Sending a campaign, a step at a time in one dialog (PRD 16, items 21–23): a test to yourself first, then when, then
 * a last look at who and how fast before it starts. Props only, for stories.
 */

type Step = "test" | "when" | "confirm";

export type SendDialogProps = {
  campaignId: string;
  recipients: number;
  pace: { batchSize: number; intervalMinutes: number };
  /** The person's own address, to test with. */
  email: string;
  /** False while something it needs is missing: the button is off. */
  ready: boolean;
  /** Opened from the start (stories). */
  defaultOpen?: boolean;
};

const fmt = (ms: number) => new Date(ms).toLocaleString(typeof document !== "undefined" && document.documentElement.lang === "fr" ? "fr-FR" : "en-GB", { dateStyle: "medium", timeStyle: "short" });

/** "2026-12-05T09:30" for a datetime-local input, in the browser's time zone. */
const localInput = (ms: number) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};

export function SendDialog({ campaignId, recipients, pace, email, ready, defaultOpen }: SendDialogProps) {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(!!defaultOpen);
  const [step, setStep] = useState<Step>("test");
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState(() => localInput(Date.now() + 3600_000));
  const [testTo, setTestTo] = useState(email);
  const test = useServerAction(testSendAction, { toastErrors: false });
  const start = useServerAction(startCampaignAction, { onSuccess: () => setOpen(false) });
  const steps: [Step, string][] = [
    ["test", t({ id: "campaigns.step_test", message: "Test" })],
    ["when", t({ id: "campaigns.step_when", message: "When" })],
    ["confirm", t({ id: "campaigns.step_confirm", message: "Send" })],
  ];
  const at = steps.findIndex(([k]) => k === step);
  const startAt = later ? new Date(when).getTime() : Date.now();
  const batches = Math.max(1, Math.ceil(recipients / pace.batchSize));
  const end = startAt + (batches - 1) * pace.intervalMinutes * 60_000;
  const people = t({ id: "campaigns.recipients", message: plural(recipients, { one: "# person", other: "# people" }) });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setStep("test");
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={!ready} className="max-md:w-full">
          <Send /> {t({ id: "campaigns.send_button", message: "Send…" })}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t({ id: "campaigns.send_title", message: "Send this campaign" })}</DialogTitle>
          <DialogDescription>{t({ id: "campaigns.send_hint", message: `To ${people}, a few at a time.` })}</DialogDescription>
        </DialogHeader>
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-label={t({ id: "campaigns.steps", message: "Steps" })}>
          {steps.map(([key, label], i) => (
            <li key={key} className="flex items-center gap-2" aria-current={key === step ? "step" : undefined}>
              <span
                className={cn(
                  "grid size-5 place-items-center rounded-full border text-[11px] font-semibold tabular-nums transition-colors",
                  i < at && "border-foreground bg-foreground text-background",
                  i === at && "border-foreground",
                  i > at && "text-muted-foreground",
                )}
              >
                {i + 1}
              </span>
              <span className={cn(i === at ? "font-medium" : "text-muted-foreground")}>{label}</span>
              {i < steps.length - 1 && <span className="h-px w-6 bg-border" aria-hidden="true" />}
            </li>
          ))}
        </ol>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={step}
            className="grid gap-4"
            initial={reduce ? false : { opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduce ? undefined : { opacity: 0, x: -12 }}
            transition={{ duration: 0.16 }}
          >
            {step === "test" && (
              <>
                <p className="text-sm text-muted-foreground">
                  {t({ id: "campaigns.test_hint", message: "Send it to yourself or a few people first, to see it as subscribers will. Optional." })}
                </p>
                <Field label={t({ id: "campaigns.test_to", message: "Send a test to" })} hint={t({ id: "campaigns.test_to_hint", message: "Up to 5 addresses, separated by commas." })}>
                  <div className="flex gap-2">
                    <Input value={testTo} onChange={(e) => setTestTo(e.target.value)} autoComplete="off" />
                    <Button type="button" variant="outline" disabled={test.pending} onClick={() => test.run(campaignId, testTo)}>
                      {test.pending ? t({ id: "common.working", message: "Working…" }) : t({ id: "campaigns.test_send", message: "Send test" })}
                    </Button>
                  </div>
                </Field>
                <FormError error={test.error} />
              </>
            )}
            {step === "when" && (
              <fieldset className="grid gap-2">
                <legend className="sr-only">{t({ id: "campaigns.step_when", message: "When" })}</legend>
                <label className="flex cursor-pointer items-center gap-3 rounded-md border p-3 text-sm has-[:checked]:border-foreground/40 has-[:checked]:bg-accent/50">
                  <input type="radio" name="when" checked={!later} onChange={() => setLater(false)} className="accent-[var(--color-foreground)]" />
                  {t({ id: "campaigns.send_now", message: "Now" })}
                </label>
                <label className="flex cursor-pointer flex-wrap items-center gap-3 rounded-md border p-3 text-sm has-[:checked]:border-foreground/40 has-[:checked]:bg-accent/50">
                  <input type="radio" name="when" checked={later} onChange={() => setLater(true)} className="accent-[var(--color-foreground)]" />
                  {t({ id: "campaigns.send_later", message: "Later, on" })}
                  <Input
                    type="datetime-local"
                    value={when}
                    onChange={(e) => {
                      setWhen(e.target.value);
                      setLater(true);
                    }}
                    className="w-auto"
                    aria-label={t({ id: "campaigns.send_at", message: "Start date and time" })}
                  />
                </label>
              </fieldset>
            )}
            {step === "confirm" && (
              <div className="grid gap-2 rounded-md border bg-muted/40 p-4 text-sm">
                <p className="text-base font-semibold">{people}</p>
                <p className="text-muted-foreground">
                  {t({ id: "campaigns.confirm_pace", message: `${pace.batchSize} every ${pace.intervalMinutes} minutes, from ${fmt(startAt)}.` })}
                </p>
                <p className="text-muted-foreground">{t({ id: "campaigns.confirm_end", message: `The last ones around ${fmt(end)}.` })}</p>
                <p className="text-muted-foreground">{t({ id: "campaigns.confirm_locked", message: "Once it starts, it can't be changed: pause or cancel it instead." })}</p>
                <FormError error={start.error} />
              </div>
            )}
          </motion.div>
        </AnimatePresence>
        <DialogFooter className="gap-2 sm:justify-between">
          <div>
            {at > 0 && (
              <Button type="button" variant="ghost" onClick={() => setStep(steps[at - 1][0])}>
                <ArrowLeft /> {t({ id: "campaigns.back", message: "Back" })}
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t({ id: "common.cancel", message: "Cancel" })}
            </Button>
            {step !== "confirm" ? (
              <Button type="button" onClick={() => setStep(steps[at + 1][0])}>
                {t({ id: "campaigns.next", message: "Next" })}
              </Button>
            ) : (
              <Button type="button" disabled={start.pending || (later && !(startAt > Date.now()))} onClick={() => start.run(campaignId, later ? startAt : null)}>
                {start.pending
                  ? t({ id: "common.working", message: "Working…" })
                  : later
                    ? t({ id: "campaigns.schedule", message: "Schedule" })
                    : t({ id: "campaigns.send_to", message: plural(recipients, { one: "Send to # person", other: "Send to # people" }) })}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
