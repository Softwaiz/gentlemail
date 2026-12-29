"use client"

import { MotionConfig, AnimatePresence, motion, useDragControls } from "motion/react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { cn } from "@/lib/utils"
import { Popover, PopoverAnchor, PopoverContent } from "./popover"

const PHONE = "(max-width: 47.999rem)"
const onPhoneChange = (done: () => void) => {
  const query = matchMedia(PHONE)
  query.addEventListener("change", done)
  return () => query.removeEventListener("change", done)
}
/** Whether the screen is a phone's: where PopoverSheet is a sheet, and what sits next to it can be smaller. */
export const usePhone = () => useSyncExternalStore(onPhoneChange, () => matchMedia(PHONE).matches, () => false)

/** How much of the bottom of the screen the phone's keyboard covers: what's fixed to the bottom would be under it. */
function useKeyboard(on: boolean) {
  const [covered, setCovered] = useState(0)
  useEffect(() => {
    const view = window.visualViewport
    if (!on || !view) return
    const measure = () => setCovered(Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)))
    measure()
    view.addEventListener("resize", measure)
    view.addEventListener("scroll", measure)
    return () => {
      view.removeEventListener("resize", measure)
      view.removeEventListener("scroll", measure)
      setCovered(0)
    }
  }, [on])
  return covered
}

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Names it for screen readers; its content shows its own heading. */
  label: string
  /** What the popover grows from. Drawn in place, on a phone too. */
  anchor: React.ReactNode
  align?: "start" | "center" | "end"
  className?: string
  children: React.ReactNode
}

/**
 * A short task next to what it's about: a popover, or on a phone a sheet that comes up from the bottom, follows the
 * finger down and stays above the keyboard.
 */
export function PopoverSheet({ open, onOpenChange, label, anchor, align = "end", className, children }: Props) {
  const phone = usePhone()
  // Opened from outside (a button, a menu), it has no trigger of its own: the focus goes back to where it was.
  const from = useRef<HTMLElement | null>(null)
  const remember = () => {
    from.current = document.activeElement as HTMLElement | null
  }
  const giveBack = (e: Event) => {
    e.preventDefault()
    from.current?.focus()
  }
  if (phone)
    return (
      <>
        {anchor}
        <Sheet open={open} onOpenChange={onOpenChange} label={label} onOpened={remember} onCloseAutoFocus={giveBack}>
          {children}
        </Sheet>
      </>
    )
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>{anchor}</PopoverAnchor>
      <PopoverContent align={align} sideOffset={8} collisionPadding={12} aria-label={label} onOpenAutoFocus={remember} onCloseAutoFocus={giveBack} className={cn("w-[360px] overflow-hidden p-0", className)}>
        {children}
      </PopoverContent>
    </Popover>
  )
}

/**
 * A sheet that comes up from the bottom of a phone's screen, follows the finger down and stays above the keyboard.
 * PopoverSheet's phone half; on its own for what only phones have (the builder's panels).
 */
export function Sheet({
  open,
  onOpenChange,
  label,
  onOpened,
  onCloseAutoFocus,
  children,
}: Omit<Props, "anchor" | "align" | "className"> & { onOpened?: () => void; onCloseAutoFocus?: (e: Event) => void }) {
  const drag = useDragControls()
  const keyboard = useKeyboard(open)
  const sheet = useRef<HTMLDivElement>(null)
  return (
    <MotionConfig reducedMotion="user">
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <AnimatePresence>
          {open && (
            <DialogPrimitive.Portal forceMount>
              <DialogPrimitive.Overlay asChild forceMount>
                <motion.div className="fixed inset-0 z-50 bg-black/45" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
              </DialogPrimitive.Overlay>
              <DialogPrimitive.Content
                asChild
                forceMount
                aria-describedby={undefined}
                onCloseAutoFocus={onCloseAutoFocus}
                // The keyboard only comes up when a field is tapped, not by itself over the sheet.
                onOpenAutoFocus={(e) => {
                  e.preventDefault()
                  onOpened?.()
                  sheet.current?.focus()
                }}
              >
                <motion.div
                  ref={sheet}
                  initial={{ y: "100%" }}
                  animate={{ y: 0, bottom: keyboard }}
                  exit={{ y: "100%", transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } }}
                  transition={{ type: "spring", duration: 0.38, bounce: 0.08 }}
                  drag="y"
                  dragListener={false}
                  dragControls={drag}
                  dragConstraints={{ top: 0, bottom: 0 }}
                  dragElastic={{ top: 0, bottom: 1 }}
                  onDragEnd={(_, { offset, velocity }) => {
                    if (offset.y > 90 || velocity.y > 500) onOpenChange(false)
                  }}
                  className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-3xl bg-[light-dark(#ffffff,#1a222b)] text-popover-foreground shadow-[0_-12px_40px_light-dark(#080b1033,#000000aa)] outline-none after:absolute after:inset-x-0 after:top-full after:h-40 after:bg-inherit"
                >
                  <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
                  <div onPointerDown={(e) => drag.start(e)} className="grid shrink-0 cursor-grab touch-none place-items-center pt-2.5 pb-1.5 active:cursor-grabbing">
                    <span aria-hidden="true" className="h-1.5 w-10 rounded-full bg-foreground/20" />
                  </div>
                  <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">{children}</div>
                </motion.div>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          )}
        </AnimatePresence>
      </DialogPrimitive.Root>
    </MotionConfig>
  )
}
