import { Check } from "lucide-react"
import { cn } from "@/lib/utils"

/** One of a few answers, only one of which counts: a radio button with room for a line about it. `group` names the field it posts. */
export function Choice<V extends string>({
  group,
  value,
  picked,
  onPick,
  disabled,
  name,
  hint,
}: {
  group: string
  value: V
  picked: boolean
  onPick: (v: V) => void
  disabled?: boolean
  name: string
  hint?: string
}) {
  return (
    <label
      className={cn(
        "relative flex items-start gap-3 rounded-xl bg-foreground/4 p-3.5 text-sm transition-[background-color,box-shadow] duration-150 has-focus-visible:ring-2 has-focus-visible:ring-violet",
        picked && "bg-foreground/8 shadow-[inset_0_0_0_2px_var(--color-foreground)]",
        disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer hover:bg-foreground/8",
      )}
    >
      <input type="radio" name={group} value={value} checked={picked} disabled={disabled} onChange={() => onPick(value)} className="sr-only" aria-label={name} />
      <span aria-hidden="true" className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full transition-colors duration-150", picked ? "bg-lime text-lime-ink" : "bg-foreground/12")}>
        {picked && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className="block font-semibold [overflow-wrap:anywhere]">{name}</span>
        {hint && <span className="mt-0.5 block text-[13px] text-muted-foreground">{hint}</span>}
      </span>
    </label>
  )
}
