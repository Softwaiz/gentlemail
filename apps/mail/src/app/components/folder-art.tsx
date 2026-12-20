"use client";

import { type Transition, MotionConfig, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

/*
 * The drawings of empty folders, in the style of empty-state.tsx: lines in the muted text colour and one
 * lime accent. Each plays its own short scene once, when the folder opens: what the folder is for, then
 * still. With reduced motion asked for, they are simply drawn.
 */

const EASE = [0.22, 1, 0.36, 1] as const;
const line = "stroke-current";
const spring = (delay: number, bounce = 0.35): Transition => ({ type: "spring", duration: 0.6, bounce, delay });

/** A line that draws itself. */
function Draw({ d, delay = 0, duration = 0.5, className = line, width = 2 }: { d: string; delay?: number; duration?: number; className?: string; width?: number }) {
  return (
    <motion.path
      d={d}
      className={className}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      variants={{ off: { pathLength: 0, opacity: 0 }, on: { pathLength: 1, opacity: 1, transition: { duration, delay, ease: EASE, opacity: { duration: 0.01, delay } } } }}
    />
  );
}

/** The lime accent: pops in last. */
function Check({ x, y, delay }: { x: number; y: number; delay: number }) {
  return (
    <motion.g variants={{ off: { scale: 0, opacity: 0 }, on: { scale: 1, opacity: 1, transition: spring(delay, 0.5) } }} style={{ transformBox: "fill-box", transformOrigin: "center" }}>
      <circle cx={x} cy={y} r="13" className="fill-lime stroke-lime-edge" strokeWidth="2" />
      <path d={`M${x - 5} ${y}l3.6 3.8 6.6-7.2`} className="stroke-lime-ink" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </motion.g>
  );
}

function Envelope() {
  return (
    <>
      <rect x="52" y="18" width="56" height="40" rx="6" className="fill-card stroke-current" strokeWidth="2" />
      <path d="M53 22l27 19 27-19" className={line} strokeWidth="2" strokeLinejoin="round" />
    </>
  );
}

const scenes = {
  /** The last envelope has dropped into the tray: nothing left to do. */
  inbox: (
    <>
      <motion.g variants={{ off: { y: -34, opacity: 0 }, on: { y: 0, opacity: 1, transition: { ...spring(0.15, 0.3), opacity: { duration: 0.2, delay: 0.15 } } } }}>
        <Envelope />
      </motion.g>
      <path d="M32 58h26l7 13h30l7-13h26v32a9 9 0 0 1-9 9H41a9 9 0 0 1-9-9z" className="fill-card stroke-current" strokeWidth="2" strokeLinejoin="round" />
      <Check x={122} y={97} delay={0.6} />
    </>
  ),
  /** A paper plane arrives at the end of the trail it leaves. */
  sent: (
    <>
      <Draw d="M18 98c20-2 28-16 22-26s-20-2-14 8 28 10 44-6" delay={0.1} duration={0.8} className="stroke-current opacity-50" />
      <motion.g variants={{ off: { x: -64, y: 40, opacity: 0 }, on: { x: 0, y: 0, opacity: 1, transition: { duration: 0.9, ease: EASE, delay: 0.15, opacity: { duration: 0.2, delay: 0.15 } } } }}>
        <path d="M134 18L72 50l22 9z" className="fill-card stroke-current" strokeWidth="2" strokeLinejoin="round" />
        <path d="M134 18L94 59l10 26z" className="fill-lime stroke-lime-edge" strokeWidth="2" strokeLinejoin="round" />
      </motion.g>
    </>
  ),
  /** An envelope goes down into the box, and the lid closes on it. */
  archive: (
    <>
      <motion.g variants={{ off: { y: -14, opacity: 1 }, on: { y: 34, opacity: 1, transition: { duration: 0.5, ease: "easeIn", delay: 0.25 } } }}>
        <Envelope />
      </motion.g>
      <path d="M38 52h84v40a8 8 0 0 1-8 8H46a8 8 0 0 1-8-8z" className="fill-card stroke-current" strokeWidth="2" strokeLinejoin="round" />
      <motion.rect
        x="31" y="34" width="98" height="20" rx="5" className="fill-card stroke-current" strokeWidth="2"
        variants={{ off: { y: -30, rotate: -14, opacity: 0 }, on: { y: 0, rotate: 0, opacity: 1, transition: { ...spring(0.65, 0.25), opacity: { duration: 0.15, delay: 0.65 } } } }}
      />
      <Draw d="M70 70h20" delay={1} duration={0.3} className="stroke-unread" width={4} />
    </>
  ),
  /** The shield goes up, and nothing gets past it. */
  spam: (
    <>
      <Draw d="M80 14l36 12v28c0 24-15 38-36 48-21-10-36-24-36-48V26z" duration={0.8} />
      {[34, 52, 70].map((y, n) => (
        <motion.path
          key={y} d={`M8 ${y}h${22 - n * 2}`} className="stroke-current opacity-50" strokeWidth="2" strokeLinecap="round"
          variants={{ off: { x: -14, opacity: 0 }, on: { x: [-14, 8, 0], opacity: [0, 0.5, 0.5], transition: { duration: 0.5, delay: 0.5 + n * 0.08, ease: "easeOut" } } }}
        />
      ))}
      <Check x={80} y={56} delay={0.75} />
    </>
  ),
  /** The lid lifts to look inside: empty. It drops back. */
  trash: (
    <>
      <path d="M50 42h60l-5 52a8 8 0 0 1-8 7H63a8 8 0 0 1-8-7z" className="fill-card stroke-current" strokeWidth="2" strokeLinejoin="round" />
      <Draw d="M70 56l2 30" delay={0.15} /><Draw d="M90 56l-2 30" delay={0.25} />
      <motion.g
        variants={{ off: { rotate: 0 }, on: { rotate: [0, 26, 26, 0], transition: { duration: 1.1, times: [0, 0.3, 0.62, 1], ease: "easeInOut", delay: 0.2 } } }}
        style={{ transformBox: "fill-box", transformOrigin: "100% 100%" }}
      >
        <path d="M68 32v-5a6 6 0 0 1 6-6h12a6 6 0 0 1 6 6v5" className={line} strokeWidth="2" strokeLinejoin="round" />
        <rect x="42" y="32" width="76" height="10" rx="5" className="fill-card stroke-current" strokeWidth="2" />
      </motion.g>
      <motion.path
        d="M132 12l3.2 8.8L144 24l-8.8 3.2L132 36l-3.2-8.8L120 24l8.8-3.2z" className="fill-lime stroke-lime-edge" strokeWidth="2" strokeLinejoin="round"
        variants={{ off: { scale: 0, rotate: -90 }, on: { scale: 1, rotate: 0, transition: spring(1.05, 0.5) } }}
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
      />
    </>
  ),
  /** The first line of something, being written. */
  drafts: (
    <>
      <rect x="44" y="12" width="66" height="88" rx="8" className="fill-card stroke-current" strokeWidth="2" />
      <Draw d="M57 32h24" delay={0.1} className="stroke-current opacity-50" />
      <Draw d="M57 50h38" delay={0.35} duration={0.7} className="stroke-unread" width={4} />
      <motion.path
        d="M99 48l22-22 8 8-22 22-11 3z" className="fill-card stroke-current" strokeWidth="2" strokeLinejoin="round"
        variants={{ off: { x: -40, opacity: 0 }, on: { x: 0, opacity: 1, transition: { duration: 0.7, ease: EASE, delay: 0.35, opacity: { duration: 0.15, delay: 0.25 } } } }}
      />
    </>
  ),
  /** A card comes out of the address book, with someone on it. */
  contacts: (
    <>
      <motion.g variants={{ off: { x: -26, rotate: 0, opacity: 0 }, on: { x: 0, rotate: 8, opacity: 1, transition: { ...spring(0.3, 0.25), opacity: { duration: 0.15, delay: 0.3 } } } }} style={{ transformBox: "fill-box", transformOrigin: "0% 100%" }}>
        <rect x="74" y="26" width="58" height="62" rx="7" className="fill-card stroke-current" strokeWidth="2" />
        <path d="M112 42h10M112 52h10" className="stroke-current opacity-50" strokeWidth="2" strokeLinecap="round" />
      </motion.g>
      <rect x="36" y="12" width="66" height="88" rx="8" className="fill-card stroke-current" strokeWidth="2" />
      <path d="M30 32h12M30 56h12M30 80h12" className={line} strokeWidth="2" strokeLinecap="round" />
      <circle cx="71" cy="46" r="10" className={line} strokeWidth="2" />
      <Draw d="M54 76c2-11 8-16 17-16s15 5 17 16" delay={0.15} />
      <Check x={122} y={92} delay={0.75} />
    </>
  ),
  /** The glass passes over every line and finds none of them. */
  search: (
    <>
      <Draw d="M26 30h86" className="stroke-current opacity-50" /><Draw d="M26 52h66" delay={0.08} className="stroke-current opacity-50" /><Draw d="M26 74h76" delay={0.16} className="stroke-current opacity-50" />
      <motion.g variants={{ off: { x: -62, y: -30, opacity: 0 }, on: { x: [-62, 4, -50, 0], y: [-30, -30, -4, 0], opacity: 1, transition: { duration: 1.3, times: [0, 0.35, 0.65, 1], ease: "easeInOut", delay: 0.2, opacity: { duration: 0.2, delay: 0.2 } } } }}>
        <circle cx="102" cy="62" r="21" className="fill-card stroke-current" strokeWidth="2.5" />
        <path d="M118 78l17 17" className="stroke-unread" strokeWidth="6" strokeLinecap="round" />
      </motion.g>
    </>
  ),
};

export function FolderArt({ scene, className }: { scene: keyof typeof scenes; className?: string }) {
  const still = useReducedMotion();
  return (
    <MotionConfig {...(still && { transition: { duration: 0 } })}>
      <motion.svg key={`${scene} ${still}`} viewBox="0 0 160 116" fill="none" aria-hidden="true" initial={still ? false : "off"} animate="on" className={cn("h-32 w-auto overflow-visible text-muted-foreground", className)}>
        {scenes[scene]}
      </motion.svg>
    </MotionConfig>
  );
}
