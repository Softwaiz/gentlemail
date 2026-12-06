"use client";

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/app/components/ui/select";
import { cn } from "@/lib/utils";

export type Option = { value: string; label: string; hint?: string };

/** shadcn Select that submits with its form (Radix renders a hidden native select for `name`). */
export function FormSelect({
  name,
  options,
  groups,
  defaultValue,
  placeholder,
  disabled,
  className,
  id,
  required = true,
  onValueChange,
  "aria-label": ariaLabel,
}: {
  name: string;
  options?: Option[];
  /** Grouped options, e.g. mailboxes per domain. */
  groups?: { label: string; options: Option[] }[];
  defaultValue?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  /** False when it may be left unchosen (a draft saved before its mailbox is picked). */
  required?: boolean;
  onValueChange?: (value: string) => void;
  "aria-label"?: string;
}) {
  const item = (o: Option) => (
    <SelectItem key={o.value} value={o.value}>
      {o.label}
      {o.hint && <span className="text-muted-foreground">{o.hint}</span>}
    </SelectItem>
  );
  return (
    <Select name={name} defaultValue={defaultValue} disabled={disabled} required={required} onValueChange={onValueChange}>
      <SelectTrigger id={id} aria-label={ariaLabel} className={cn("w-full min-w-0 *:data-[slot=select-value]:block! *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate", className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options?.map(item)}
        {groups?.map((g) => (
          <SelectGroup key={g.label}>
            <SelectLabel>{g.label}</SelectLabel>
            {g.options.map(item)}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
