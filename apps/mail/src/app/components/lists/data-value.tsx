"use client";

import { ChevronDown } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useId, useState } from "react";
import { Button } from "@/app/components/ui/button";
import type { DataPreview } from "@/lib/lists";
import { dateLocale } from "@/lib/util";
import { t } from "@lingui/core/macro";

/** 1240000 → "1.2 MB" ("1,2 Mo" in French). */
function size(bytes: number) {
  if (bytes >= 1_000_000) {
    const mb = (bytes / 1_000_000).toLocaleString(dateLocale(), { maximumFractionDigits: 1 });
    return t({ id: "lists.size_mb", message: `${mb} MB` });
  }
  const kb = Math.ceil(bytes / 1000).toLocaleString(dateLocale());
  return t({ id: "lists.size_kb", message: `${kb} KB` });
}

/** Lines shown before "Show all": enough for a few orders, not a wall of JSON. */
const SHORT_LINES = 8;
const LINE = 18; // px, text-xs with leading-[18px]
const OPEN_MAX = 400;

/**
 * A Data field's value (PRD 37), read-only: set through the API, never typed here. Pretty-printed JSON in a
 * read-only box in the form; a long one opens and closes with "Show all", its height following (reduced motion: at once).
 */
export function DataValue({ preview }: { preview?: DataPreview }) {
  const id = useId();
  const still = useReducedMotion();
  const [open, setOpen] = useState(false);
  const json = preview?.json ?? "";
  const lines = json ? json.split("\n").length : 0;
  const long = lines > SHORT_LINES;
  // Short, it's as tall as it is (with room for a sideways scrollbar when a line is wider than the box). Open, it
  // grows to its lines, up to a screenful; past that it scrolls inside.
  const height = !long ? "auto" : Math.min(open ? lines * LINE + 16 : SHORT_LINES * LINE + 16, OPEN_MAX);

  if (!json)
    return <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{t({ id: "lists.data_none", message: "Nothing yet. Set through the API." })}</p>;
  return (
    <div>
      <motion.div
        id={id}
        initial={false}
        animate={{ height }}
        transition={still ? { duration: 0 } : { duration: open ? 0.3 : 0.2, ease: [0.22, 1, 0.36, 1] }}
        // As wide as the form, never as its longest line: a line wider than that scrolls inside.
        className="relative overflow-hidden rounded-md border border-input bg-muted [contain:inline-size]"
      >
        <pre className={`h-full p-2 font-mono text-xs leading-[18px] ${open || !long ? "overflow-auto" : "overflow-hidden"}`}>{json}</pre>
        {long && !open && <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-muted to-transparent" />}
      </motion.div>
      {long && (
        <Button type="button" variant="ghost" size="sm" className="mt-1 -ml-2 h-7 text-xs" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <motion.span animate={{ rotate: open ? 180 : 0 }} transition={still ? { duration: 0 } : { type: "spring", duration: 0.3, bounce: 0.1 }} className="inline-flex">
            <ChevronDown />
          </motion.span>
          {open ? t({ id: "lists.data_less", message: "Show less" }) : t({ id: "lists.data_all", message: `Show all ${lines} lines` })}
        </Button>
      )}
      {preview?.cut && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t({ id: "lists.data_cut", message: `The beginning of ${size(preview.bytes)} of data. The API gives all of it.` })}
        </p>
      )}
    </div>
  );
}
