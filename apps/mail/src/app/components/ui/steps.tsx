"use client"

import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react"
import { useEffect, useRef, useState } from "react"

const EASE = [0.22, 1, 0.36, 1] as const

/**
 * A short task in two views, in a popover or a sheet: the next one comes from the right, going back returns it there, and
 * the height glides from one to the other. What unfolds inside a view has its own motion, which the height follows as it is.
 */
export function Steps({ step, forward, children }: { step: string; /** The view shown comes after the other. */ forward: boolean; children: React.ReactNode }) {
  const still = useReducedMotion()
  const inner = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | "auto">("auto")
  const shown = useRef({ step, at: 0 })
  if (shown.current.step !== step) shown.current = { step, at: Date.now() }
  useEffect(() => {
    const ro = new ResizeObserver(() => inner.current && setHeight(inner.current.offsetHeight))
    ro.observe(inner.current!)
    return () => ro.disconnect()
  }, [])
  const gliding = !still && Date.now() - shown.current.at < 250
  return (
    <MotionConfig reducedMotion="user">
      <motion.div className="relative overflow-hidden" initial={false} animate={{ height }} transition={{ duration: gliding ? 0.24 : 0, ease: EASE }}>
        <div ref={inner}>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.div
              key={step}
              initial={{ opacity: 0, x: still ? 0 : forward ? 28 : -28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.24, ease: EASE }}
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.div>
    </MotionConfig>
  )
}
