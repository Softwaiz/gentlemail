"use client"

import { MotionConfig, motion } from "motion/react"
import { useId, useRef } from "react"
import { cn } from "@/lib/utils"
import { Hint } from "./tooltip"

export type SegmentedOption<V extends string> = {
  value: V
  /** Its name: shown, or with `iconOnly` its tooltip and its name for screen readers. */
  label: string
  icon?: React.ReactNode
}

/**
 * Two to four choices side by side, one of which is on (Computer / Phone, Blocks / Layers, S M L): the chosen one sits
 * on a raised pill that slides to the next with a short spring. Arrow keys move along it, as a radio group's do.
 */
export function Segmented<V extends string>({
  label,
  value,
  onChange,
  options,
  iconOnly,
  size = "default",
  className,
}: {
  /** What it chooses, for screen readers. */
  label: string
  value: V
  onChange: (value: V) => void
  options: SegmentedOption<V>[]
  iconOnly?: boolean
  size?: "sm" | "default"
  className?: string
}) {
  const pill = useId()
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const move = (by: number) => {
    const at = options.findIndex((o) => o.value === value)
    const next = (at + by + options.length) % options.length
    onChange(options[next].value)
    buttons.current[next]?.focus()
  }
  return (
    <MotionConfig reducedMotion="user">
      <div
        role="radiogroup"
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowDown") (e.preventDefault(), move(1))
          if (e.key === "ArrowLeft" || e.key === "ArrowUp") (e.preventDefault(), move(-1))
        }}
        className={cn("inline-flex shrink-0 rounded-full bg-foreground/[0.07] p-0.5", className)}
      >
        {options.map((o, i) => {
          const on = o.value === value
          const button = (
            <button
              key={o.value}
              ref={(el) => {
                buttons.current[i] = el
              }}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={iconOnly ? o.label : undefined}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(o.value)}
              className={cn(
                "relative inline-flex items-center justify-center gap-1.5 rounded-full font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-violet [&_svg]:size-4 [&_svg]:shrink-0",
                size === "sm" ? "h-7 text-xs" : "h-8 text-sm",
                iconOnly ? (size === "sm" ? "w-8" : "w-9") : "px-3",
                on ? "text-foreground" : "text-muted-foreground hover:text-foreground active:scale-[0.96]",
              )}
            >
              {on && (
                <motion.span
                  layoutId={pill}
                  aria-hidden
                  className="absolute inset-0 rounded-full bg-card shadow-[0_1px_2px_light-dark(#080b1026,#00000066)]"
                  transition={{ type: "spring", duration: 0.32, bounce: 0.12 }}
                />
              )}
              <span className="relative inline-flex items-center gap-1.5">
                {o.icon}
                {!iconOnly && o.label}
              </span>
            </button>
          )
          return iconOnly ? (
            <Hint key={o.value} label={o.label}>
              {button}
            </Hint>
          ) : (
            button
          )
        })}
      </div>
    </MotionConfig>
  )
}
