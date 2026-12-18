"use client";

import { PartyPopper } from "lucide-react";
import { MotionConfig, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { FormDialog } from "@/app/components/action-form";
import { Button } from "@/app/components/ui/button";
import { Confetti } from "@/app/components/ui/confetti";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/app/components/ui/dialog";
import { floating } from "@/app/components/ui/floating";
import { StepNumber } from "@/app/components/ui/step-number";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

const EASE = [0.22, 1, 0.36, 1] as const;

export type FirstTimeProps = {
  /** The page was opened by creating it (`?first=1`, set by the action). */
  show: boolean;
  title: string;
  hint: string;
  /** The way from here, in order: the first is what was just done, the second is next. */
  steps: { title: string; hint: string }[];
  /** The main button. With `form`, it opens that form; with `href`, it goes there; otherwise it closes this and the page is the next step. */
  next: { label: string; href?: string; form?: Omit<React.ComponentProps<typeof FormDialog>, "trigger" | "open" | "onOpenChange"> };
};

/**
 * Congratulates someone on their first list or campaign, or on a new mailbox, with confetti, and says where to go from there.
 * Shown once: the mark is taken off the address, so reloading or coming back doesn't repeat it. Stays in the
 * page when `show` goes back to false, so the next step's form isn't lost when the server draws the page again.
 */
export function FirstTime({ show, title, hint, steps, next }: FirstTimeProps) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(false);
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!show) return;
    setOpen(true);
    const url = new URL(location.href);
    url.searchParams.delete("first");
    history.replaceState(history.state, "", url);
  }, [show]);

  return (
    <MotionConfig reducedMotion="user">
      {open && <Confetti />}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          // A dialog passes over links when it looks for what to focus: without this, Enter would mean Later.
          onOpenAutoFocus={(e) => {
            if (!link.current) return;
            e.preventDefault();
            link.current.focus();
          }}
          className={cn(floating, "gap-0 rounded-3xl border-0 p-6 sm:max-w-md sm:p-8")}
        >
          <motion.span
            initial={{ scale: 0, rotate: -30 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: "spring", duration: 0.7, bounce: 0.5, delay: 0.1 }}
            className="mb-5 grid size-14 place-items-center rounded-2xl border-2 border-lime-edge bg-lime text-lime-ink"
          >
            <PartyPopper className="size-7" aria-hidden="true" />
          </motion.span>
          <DialogTitle className="text-2xl leading-tight font-bold tracking-[-0.025em] text-balance">{title}</DialogTitle>
          <DialogDescription className="mt-2 text-[15px]">{hint}</DialogDescription>
          <ol className="mt-6 grid">
            {steps.map((s, i) => (
              <motion.li
                key={s.title}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: EASE, delay: 0.3 + i * 0.1 }}
                aria-current={i === 1 ? "step" : undefined}
                className={cn("flex gap-3 rounded-2xl p-3", i === 1 && "bg-foreground/6")}
              >
                <StepNumber n={i + 1} state={i === 0 ? "done" : i === 1 ? "now" : "later"} />
                <span className="min-w-0 pt-0.5">
                  <span className={cn("block text-[15px] leading-6", i === 1 ? "font-semibold" : "font-medium text-muted-foreground")}>{s.title}</span>
                  {i > 0 && <span className="block text-[13px] text-muted-foreground">{s.hint}</span>}
                </span>
              </motion.li>
            ))}
          </ol>
          <div className="mt-6 flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
            {next.href ? (
              <Button variant="raised" asChild className="h-11 px-5">
                <a ref={link} href={next.href} onClick={() => setOpen(false)}>
                  {next.label}
                </a>
              </Button>
            ) : (
              <Button
                variant="raised"
                autoFocus
                className="h-11 px-5"
                onClick={() => {
                  setOpen(false);
                  if (next.form) setForm(true);
                }}
              >
                {next.label}
              </Button>
            )}
            {(next.form || next.href) && (
              <Button variant="ghost" className="h-11" onClick={() => setOpen(false)}>
                {t({ id: "first.later", message: "Later" })}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {next.form && <FormDialog {...next.form} open={form} onOpenChange={setForm} />}
    </MotionConfig>
  );
}
