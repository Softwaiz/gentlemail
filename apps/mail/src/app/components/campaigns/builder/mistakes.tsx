"use client";

import { CircleAlert } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { AnyProblem, TemplateProblem } from "@/lib/campaigns/problems";
import { plural, t } from "@lingui/core/macro";

/*
 * Mistakes in a design's Liquid and logic blocks (PRD 37), once it's saved: a count in the top bar that goes to the first,
 * a red outline on each block in the canvas, and what's wrong in the selected block's settings. Each appears with
 * what it's about and leaves once fixed.
 */

/** What's wrong, as people read it. The tag, filter or field it's about is written as it was. */
export function problemText(p: AnyProblem): string {
  const what = p.detail;
  switch (p.code) {
    case "unclosed":
      return t({ id: "builder.liquid_unclosed", message: `“${what}” is opened but never closed (end${what}).` });
    case "unexpected":
      return t({ id: "builder.liquid_unexpected", message: `“${what}” is here without what it belongs to.` });
    case "unknown_tag":
      return t({ id: "builder.liquid_unknown_tag", message: `“${what}” isn't a tag emails can use.` });
    case "unknown_filter":
      return t({ id: "builder.liquid_unknown_filter", message: `“${what}” isn't a filter emails can use.` });
    case "bad_expression":
      return t({ id: "builder.liquid_bad_expression", message: `This can't be read: “${what}”.` });
    case "unknown_field":
      return t({ id: "builder.liquid_unknown_field", message: `Nobody on these lists has “${what}”: this condition would always be false.` });
    case "incomplete_condition":
      return t({ id: "builder.logic_incomplete", message: "A condition isn't finished: pick a field and give it a value. Until then nobody gets what it holds." });
    case "duplicate_case":
      return t({ id: "builder.logic_duplicate_case", message: `“${what}” is in two cases: only the first one would ever be used.` });
  }
}

/** The count in the top bar: goes to the first block with a mistake. */
export function MistakesButton({ count, onGo }: { count: number; onGo: () => void }) {
  return (
    <AnimatePresence initial={false}>
      {count > 0 && (
        <motion.button
          type="button"
          onClick={onGo}
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          whileTap={{ scale: 0.96 }}
          className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-destructive/15 px-2 text-xs font-medium text-destructive outline-none transition-colors hover:bg-destructive/25 focus-visible:ring-2 focus-visible:ring-destructive"
        >
          <CircleAlert className="size-3" />
          {t({ id: "builder.mistakes", message: plural(count, { one: "# mistake", other: "# mistakes" }) })}
        </motion.button>
      )}
    </AnimatePresence>
  );
}

/** In a block's settings: what's wrong in its words, in which language. */
export function MistakesNote({ problems, languages }: { problems: TemplateProblem[]; languages: number }) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {problems.length > 0 && (
        <motion.div
          role="alert"
          initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0, transition: { duration: 0.15 } }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="overflow-hidden"
        >
          <div className="mx-4 mt-3 grid gap-1.5 rounded-lg bg-destructive/10 px-3 py-2.5 text-xs text-destructive">
            {problems.map((p, i) => (
              <p key={i} className="flex gap-1.5">
                <CircleAlert className="mt-px size-3.5 shrink-0" />
                <span>
                  {languages > 1 && <span className="font-semibold">{p.language.toUpperCase()} · </span>}
                  {problemText(p.problem)}
                </span>
              </p>
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
