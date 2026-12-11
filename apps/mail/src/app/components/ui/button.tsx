import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/**
 * The main action: lime with a solid edge. It rises under the pointer and sinks into the edge when pressed.
 * The ::after keeps the target still while the button moves, so the hover doesn't flicker at the edges.
 */
const raised = cn(
  "relative border-2 border-lime-edge bg-lime font-semibold text-lime-ink shadow-[0_3px_0_var(--color-lime-edge),0_6px_12px_#080b101f] transition-[translate,box-shadow,background-color] duration-150 ease-out motion-reduce:transition-none",
  "after:absolute after:-inset-0.5 after:-bottom-[5px] hover:after:-bottom-[8px] active:after:-top-[6px]",
  "hover:-translate-y-0.5 hover:bg-[#f3ff6b] hover:shadow-[0_5px_0_var(--color-lime-edge),0_14px_22px_#080b1033]",
  "active:translate-y-[3px] active:bg-[#dcef00] active:shadow-[0_0_0_var(--color-lime-edge),0_1px_3px_#080b1033]",
  "focus-visible:border-lime-edge focus-visible:ring-violet/70",
)

/** A second action beside the main one (Cancel, Send a test): a soft tint, no outline, no lift. It gives a little when pressed. */
const soft = "bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.12] active:scale-[0.97] active:bg-foreground/[0.15] motion-reduce:active:scale-100"

/**
 * Three looks, by how much an action matters: the main one is raised (`default` or `raised`), a second one is
 * soft (`outline`, `secondary`), a quiet one is only text that tints under the pointer (`ghost`).
 */
const variants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-all outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: raised,
        raised,
        // Beside a raised one, on the frame: a small white (or dark) surface.
        surface:
          "bg-card shadow-[0_1px_2px_light-dark(#080b101f,#00000000)] hover:bg-row-hover hover:shadow-[0_2px_6px_light-dark(#080b1033,#00000000)] active:scale-[0.98]",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 active:scale-[0.97] focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40 motion-reduce:active:scale-100",
        outline: soft,
        secondary: soft,
        ghost: "text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground active:bg-foreground/[0.12]",
        "ghost-destructive":
          "text-destructive hover:bg-destructive/10 dark:hover:bg-destructive/20 focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9 rounded-full",
        "icon-xs": "size-6 rounded-full [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 rounded-full",
        "icon-lg": "size-10 rounded-full",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

/** The classes of a button, for a link that looks like one. `className` wins over the button's own (a `fixed` one, another height). */
const buttonVariants = (props?: Parameters<typeof variants>[0]) => cn(variants(props))

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof variants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={buttonVariants({ variant, size, className })}
      {...props}
    />
  )
}

export { Button, buttonVariants }
