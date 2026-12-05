"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

/*
 * Tables stay tables on every screen: on a phone they scroll sideways (the container does that). `pin` keeps one
 * column in place while the others scroll under it, so you always see whose row you're reading: `pin={1}` for the
 * first column, 2 or 3 for another. Leave it out when the column is long (an address) and would hide the rest.
 * The pinned cells take the card's background, tinted like the row on hover, so what scrolls under them doesn't show.
 */
const pinCell = (n: 1 | 2 | 3) =>
  ({
    1: "[&_tr>*:nth-child(1)]:sticky [&_tr>*:nth-child(1)]:z-10 [&_tr>*:nth-child(1)]:bg-card [&_tr>*:nth-child(1)]:left-[var(--pin-left,0px)] [&_tr:hover>*:nth-child(1)]:bg-[color-mix(in_oklab,var(--color-muted)_50%,var(--color-card))] max-lg:[&_tr>*:nth-child(1)]:shadow-[inset_-1px_0_0_var(--color-border)]",
    2: "[&_tr>*:nth-child(2)]:sticky [&_tr>*:nth-child(2)]:z-10 [&_tr>*:nth-child(2)]:bg-card [&_tr>*:nth-child(2)]:left-[var(--pin-left,0px)] [&_tr:hover>*:nth-child(2)]:bg-[color-mix(in_oklab,var(--color-muted)_50%,var(--color-card))] max-lg:[&_tr>*:nth-child(2)]:shadow-[inset_-1px_0_0_var(--color-border)]",
    3: "[&_tr>*:nth-child(3)]:sticky [&_tr>*:nth-child(3)]:z-10 [&_tr>*:nth-child(3)]:bg-card [&_tr>*:nth-child(3)]:left-[var(--pin-left,0px)] [&_tr:hover>*:nth-child(3)]:bg-[color-mix(in_oklab,var(--color-muted)_50%,var(--color-card))] max-lg:[&_tr>*:nth-child(3)]:shadow-[inset_-1px_0_0_var(--color-border)]",
  })[n]

/** A pinned column after the first stops where it starts: after the columns before it, measured as they resize. */
function usePinLeft(ref: React.RefObject<HTMLTableElement | null>, pin?: 1 | 2 | 3) {
  React.useEffect(() => {
    const table = ref.current
    if (!table || !pin || pin === 1) return
    const measure = () => {
      const cells = [...(table.rows[0]?.cells ?? [])].slice(0, pin - 1)
      table.style.setProperty("--pin-left", `${cells.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0)}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(table)
    return () => observer.disconnect()
  }, [ref, pin])
}

function Table({ className, pin, ...props }: React.ComponentProps<"table"> & { pin?: 1 | 2 | 3 }) {
  const ref = React.useRef<HTMLTableElement>(null)
  usePinLeft(ref, pin)
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        ref={ref}
        data-slot="table"
        data-pin={pin}
        className={cn("w-full caption-bottom text-sm", pin && pinCell(pin), className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
