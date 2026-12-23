"use client";

import { motion, useReducedMotion } from "motion/react";
import { Initials } from "@/app/components/ui/initials";
import { initials } from "@/lib/util";

/** An app on the left, this mail server on the right, and a dot that goes across a few times: one asks the other for access. */
export function ConnectArt({ from, to }: { from: string; to: string }) {
  const still = useReducedMotion();
  const tile = "size-13 rounded-2xl text-base";
  return (
    <div aria-hidden="true" className="flex items-center gap-2">
      <Initials letters={initials(from)} className={tile} />
      <span className="relative h-2.5 w-20">
        <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-[radial-gradient(circle,currentColor_1px,transparent_1.2px)] bg-size-[8px_2px] text-muted-foreground" />
        {!still && (
          <motion.span
            initial={{ left: "0%", opacity: 0 }}
            animate={{ left: ["0%", "88%"], opacity: [0, 1, 1, 0] }}
            transition={{ duration: 1.1, ease: "easeInOut", repeat: 2, repeatDelay: 0.25, delay: 0.4 }}
            className="absolute top-0 size-2.5 rounded-full border-2 border-lime-edge bg-lime"
          />
        )}
      </span>
      <Initials letters={initials(to)} tone="me" className={tile} />
    </div>
  );
}
