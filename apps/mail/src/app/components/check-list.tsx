import { Checkbox } from "@/app/components/ui/checkbox";

/** A list of checkboxes, e.g. which users can open a mailbox. */
export function CheckList({
  name,
  items,
  checked,
  empty,
}: {
  name: string;
  items: { value: string; label: string; sub?: string; locked?: boolean }[];
  checked: Set<string>;
  empty: string;
}) {
  if (!items.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="grid max-h-60 gap-1 overflow-y-auto rounded-md border p-1">
      {items.map((i) => (
        <label key={i.value} className="flex cursor-pointer items-center gap-3 rounded-sm px-2 py-2 hover:bg-accent/60">
          <Checkbox name={name} value={i.value} defaultChecked={checked.has(i.value) || i.locked} disabled={i.locked} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{i.label}</span>
            {i.sub && <span className="block truncate text-xs text-muted-foreground">{i.sub}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}
