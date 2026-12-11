import { cn } from "@/lib/utils"

/**
 * A row of a list as its own surface, lying on the frame (the inbox, Drafts). `picked`: selected, a thin edge;
 * `active`: the open one, a full edge in the text colour. `--row` is its colour now, for buttons that cover its text.
 */
export function RowCard({ picked, active, className, ...props }: React.ComponentProps<"div"> & { picked?: boolean; active?: boolean }) {
  return (
    <div
      className={cn(
        "group relative flex items-center gap-3 rounded-xl bg-card pr-2 pl-3 shadow-[0_1px_2px_light-dark(#080b1012,#00000000)] transition-[background-color,box-shadow] duration-150 @2xl:pl-4",
        "[--row:var(--row-hover)] hover:bg-row-hover hover:shadow-[0_2px_5px_light-dark(#080b1029,#00000000)] has-[a:focus-visible]:bg-row-hover",
        (picked || active) && "bg-row-picked inset-ring-2 [--row:var(--row-picked)] hover:bg-row-picked",
        active ? "inset-ring-foreground" : picked && "inset-ring-foreground/25",
        className
      )}
      {...props}
    />
  )
}
