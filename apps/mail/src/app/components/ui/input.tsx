import * as React from "react"
import { cn } from "@/lib/utils"

/** `inset`: pressed into the card it's on, for screens with a raised button (sign-in). */
export type InputVariant = "default" | "inset"

function Input({ className, type, variant = "default", ...props }: React.ComponentProps<"input"> & { variant?: InputVariant }) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30",
        "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        variant === "inset" &&
          "h-11 border-[light-dark(#b4b9b1,#36414d)] bg-field shadow-[inset_0_2px_4px_light-dark(#080b1017,#00000080)] transition-[border-color,box-shadow] not-focus-visible:not-aria-invalid:hover:border-[light-dark(#7b827c,#5a6775)] dark:bg-field",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Input }
