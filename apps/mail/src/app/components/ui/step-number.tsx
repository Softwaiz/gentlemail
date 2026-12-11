import { Check } from "lucide-react"
import { cn } from "@/lib/utils"
import { t } from "@lingui/core/macro"

/** The number of a step, in a circle: done (a lime check), the one to do now, or a later one. */
export function StepNumber({ n, state }: { n: number; state: "done" | "now" | "later" }) {
  return (
    <span
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold tabular-nums",
        state === "done" ? "bg-lime text-lime-ink" : state === "now" ? "bg-foreground text-background" : "bg-foreground/8 text-muted-foreground"
      )}
    >
      {state === "done" ? <Check className="size-4" strokeWidth={3} aria-label={t({ id: "first.done", message: "Done" })} /> : n}
    </span>
  )
}
