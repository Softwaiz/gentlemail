"use client"

import { MotionConfig, motion } from "motion/react"
import type * as React from "react"
import { cn } from "@/lib/utils"
import { Hint } from "./tooltip"

/**
 * A button that is only an icon: a circle, named by its tooltip. Its hover is a tint of the text
 * colour, so it works on any surface (the sheet, a row, the frame). With `href` it's a link.
 */
export function IconButton({
  label,
  href,
  onClick,
  danger,
  current,
  size = "default",
  hint = true,
  className,
  children,
  ...rest
}: {
  /** What it does: its tooltip, and its name for screen readers. */
  label: string
  href?: string
  onClick?: () => void
  /** Turns red under the pointer: Trash, Delete forever. */
  danger?: boolean
  /** The page it leads to is the open one. */
  current?: boolean
  size?: "sm" | "default"
  /** No tooltip where one would be in the way (the phone's menu button). */
  hint?: boolean
  className?: string
  children: React.ReactNode
  /** Whatever a menu's trigger passes on (`asChild`). */
} & Omit<React.ComponentProps<typeof motion.button>, "onClick" | "children" | "className">) {
  const look = cn(
    "grid shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-violet [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4",
    size === "sm" ? "size-8" : "size-9",
    danger && "hover:bg-destructive/12 hover:text-destructive",
    current && "bg-card text-foreground",
    className
  )
  const button = href ? (
    <motion.a href={href} aria-label={label} aria-current={current ? "page" : undefined} whileTap={{ scale: 0.88 }} className={look} {...(rest as React.ComponentProps<typeof motion.a>)}>
      {children}
    </motion.a>
  ) : (
    <motion.button type="button" onClick={onClick} aria-label={label} whileTap={{ scale: 0.88 }} className={look} {...rest}>
      {children}
    </motion.button>
  )
  return <MotionConfig reducedMotion="user">{hint ? <Hint label={label}>{button}</Hint> : button}</MotionConfig>
}
