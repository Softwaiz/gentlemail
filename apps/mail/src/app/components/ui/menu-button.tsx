import { ChevronsUpDown } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Who or what is current, as a button that opens a menu about it: the mailbox at the top of the sidebar, the
 * person at the bottom. The arrows say there is more; they and the background answer the pointer.
 * Goes inside a menu's trigger (`asChild`).
 */
export function MenuButton({ className, children, ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "group/menu flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-violet data-[state=open]:bg-sidebar-accent",
        className
      )}
      {...props}
    >
      {children}
      <ChevronsUpDown
        aria-hidden
        className="mr-0.5 size-4 shrink-0 text-sidebar-muted transition-colors group-hover/menu:text-sidebar-foreground group-data-[state=open]/menu:text-sidebar-foreground"
      />
    </button>
  )
}
