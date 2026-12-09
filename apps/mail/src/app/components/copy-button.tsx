"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Button } from "@/app/components/ui/button";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/**
 * Copies `text`, then says Copied for two seconds. The icon turns into a check and the word rolls over to the next,
 * the way the password field swaps its eye; both words share one cell, so the button keeps its width. With reduced
 * motion asked for, only the fades are kept (MotionConfig "user").
 */
export function CopyButton({ text, className, variant = "outline" }: { text: string; className?: string; variant?: "outline" | "default" }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(id);
  }, [copied]);
  const copy = t({ id: "common.copy", message: "Copy" });
  const done = t({ id: "common.copied", message: "Copied" });
  const spring = { type: "spring", duration: 0.35, bounce: 0.2 } as const;
  return (
    <>
    <Button
      type="button"
      variant={variant}
      data-copied={copied || undefined}
      className={cn("transition-[color,background-color,border-color,box-shadow] duration-300", variant === "outline" && "data-copied:border-unread/60 data-copied:text-unread", className)}
      onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))}
    >
      <MotionConfig reducedMotion="user">
        <span className="grid size-4 place-items-center" aria-hidden="true">
          <AnimatePresence initial={false}>
            <motion.span
              key={copied ? "check" : "copy"}
              className="[grid-area:1/1]"
              initial={{ opacity: 0, rotate: -45, scale: 0.4 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, rotate: 45, scale: 0.4 }}
              transition={spring}
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            </motion.span>
          </AnimatePresence>
        </span>
        <span className="grid overflow-hidden">
          {/* Both words take the cell, so the width doesn't jump; only one shows. */}
          <span className="invisible [grid-area:1/1]">{copy}</span>
          <span className="invisible [grid-area:1/1]">{done}</span>
          <AnimatePresence initial={false}>
            <motion.span
              key={copied ? "done" : "copy"}
              className="[grid-area:1/1] text-left"
              initial={{ opacity: 0, y: "70%" }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: "-70%" }}
              transition={spring}
            >
              {copied ? done : copy}
            </motion.span>
          </AnimatePresence>
        </span>
      </MotionConfig>
    </Button>
    {/* Said once by screen readers, outside the button so its name stays one word. */}
    <span className="sr-only" aria-live="polite">
      {copied ? done : ""}
    </span>
    </>
  );
}
