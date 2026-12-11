"use client"

import { Input } from "./input"

/** An input for a name: a space can't start it, and extra ones go when the field is left. The server cleans names the same way. */
export function NameInput({ onInput, onBlur, ...props }: React.ComponentProps<typeof Input>) {
  return (
    <Input
      {...props}
      onInput={(e) => {
        const el = e.currentTarget
        const lead = el.value.length - el.value.trimStart().length
        if (lead) {
          const at = Math.max(0, (el.selectionStart ?? lead) - lead)
          el.value = el.value.slice(lead)
          el.setSelectionRange(at, at)
        }
        onInput?.(e)
      }}
      onBlur={(e) => {
        const tidy = e.currentTarget.value.trim().replace(/\s+/g, " ")
        if (tidy !== e.currentTarget.value) e.currentTarget.value = tidy
        onBlur?.(e)
      }}
    />
  )
}
