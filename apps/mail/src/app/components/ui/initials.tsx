import { cn } from "@/lib/utils"

const tones = {
  /** Someone else, nothing waiting. */
  quiet: "bg-secondary text-muted-foreground dark:bg-[#25303c] dark:text-[#b9c2cc]",
  /** They wrote and it's unread. Lime is kept for this and the main button. */
  unread: "bg-lime text-lime-ink",
  /** The person signed in. */
  me: "bg-foreground text-background",
}

/** A person as a circle with their initials (`initials()` in lib/util.ts). The name is always next to it, so it's hidden from screen readers. */
export function Initials({ letters, tone = "quiet", className }: { letters: string; tone?: keyof typeof tones; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold select-none", tones[tone], className)}>
      {letters}
    </span>
  )
}
