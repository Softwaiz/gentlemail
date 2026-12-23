import { cn } from "@/lib/utils"

/** A grey shape with light passing over it, where something being loaded will be (styles.css). Give it a size. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("skeleton block rounded-full", className)} />
}

const WIDTHS = [
  ["w-28", "w-44"],
  ["w-36", "w-36"],
  ["w-24", "w-40"],
]

/** People being looked for: rows the size of the ones to come, so nothing jumps when they arrive. */
export function PeopleSkeleton({ rows = 2, className }: { rows?: number; className?: string }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn("flex items-center gap-3 p-2", className)}>
          <Skeleton className="size-9 shrink-0" />
          <span className="grid min-w-0 flex-1 gap-2">
            <Skeleton className={cn("h-3", WIDTHS[i % 3][0])} />
            <Skeleton className={cn("h-2.5", WIDTHS[i % 3][1])} />
          </span>
        </div>
      ))}
    </div>
  )
}
