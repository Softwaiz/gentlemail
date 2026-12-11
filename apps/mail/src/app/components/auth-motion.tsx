"use client";

import { MotionConfig, motion, useReducedMotion } from "motion/react";
import type * as React from "react";

/**
 * The sign-in card. When it comes back with an error, it gives a short shake so the
 * mistake is noticed. With reduced motion asked for, it stays still (MotionConfig "user"
 * drops movement). The card is visible either way: nothing here waits for JavaScript.
 */
export function ShakeCard({ error, className, children }: { error?: string | null; className?: string; children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        // A new error shakes again, even when it's the same message on a fresh page.
        key={error ?? "ok"}
        className={className}
        animate={error ? { x: [0, -7, 6, -4, 3, 0] } : undefined}
        transition={{ duration: 0.42, ease: "easeOut" }}
      >
        {children}
      </motion.div>
    </MotionConfig>
  );
}

/**
 * Two letters under the card, like mail waiting. On arrival they slide out from behind it, once.
 * Before JavaScript, or with reduced motion, they are already in place.
 */
export function LettersBehind() {
  const still = useReducedMotion();
  const letter = "absolute inset-0 -z-10 rounded-2xl";
  const out = (delay: number) => ({ type: "spring" as const, duration: 0.8, bounce: 0.25, delay });
  return (
    <div aria-hidden="true" className="contents">
      <motion.div
        className={`${letter} bg-[light-dark(#d9dccf,#151c24)] shadow-[0_18px_40px_light-dark(#080b101a,#00000080)]`}
        style={{ rotate: 5, x: 14, y: 10 }}
        animate={still ? undefined : { rotate: [0, 5], x: [0, 14], y: [0, 10] }}
        transition={out(0.2)}
      />
      <motion.div
        className={`${letter} border-2 border-lime-edge bg-lime`}
        style={{ rotate: -3, x: -8, y: 6 }}
        animate={still ? undefined : { rotate: [0, -3], x: [0, -8], y: [0, 6] }}
        transition={out(0.1)}
      />
    </div>
  );
}
