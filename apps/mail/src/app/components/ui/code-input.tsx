import { cn } from "@/lib/utils"
import { Input } from "./input"

/** Where a 6-digit code from an authenticator app is typed. Recovery codes fit too; `recovery` gives phones the full keyboard for them. */
export function CodeInput({ recovery, className, ...props }: Omit<React.ComponentProps<typeof Input>, "variant" | "type"> & { recovery?: boolean }) {
  return (
    <Input
      name="code"
      required
      autoComplete="one-time-code"
      inputMode={recovery ? "text" : "numeric"}
      maxLength={20}
      placeholder="123456"
      variant="inset"
      className={cn("h-13 text-center font-mono text-xl font-semibold tracking-[0.3em] placeholder:font-normal placeholder:text-muted-foreground/50", className)}
      {...props}
    />
  )
}
