"use client";

import { Check } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useState } from "react";
import { navigate } from "rwsdk/client";
import { getSwitcherGroups } from "@/app/actions/queries";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/app/components/ui/command";
import { CountBadge } from "@/app/components/ui/count-badge";
import { Initials } from "@/app/components/ui/initials";
import { MenuButton } from "@/app/components/ui/menu-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/app/components/ui/popover";
import type { SwitcherGroup } from "@/lib/db";
import { initials } from "@/lib/util";
import { cn } from "@/lib/utils";
import { plural, t } from "@lingui/core/macro";

type Current = { id: string; address: string; name: string };

const FOLDERS = ["inbox", "sent", "archive", "spam", "trash", "drafts", "contacts", "settings"];
/** What cmdk matches a search on, and knows a row by. */
const valueOf = (m: { address: string; name: string }) => `${m.address} ${m.name}`.toLowerCase();

/**
 * The open mailbox, at the top of the sidebar and of the phone's bar; opens the list of all of them.
 * Each has its circle (lime when it has unread mail), its name and its address. Domains get a heading
 * only when there are several.
 */
export function MailboxSwitcher({
  current,
  groups: initial,
  folder,
  bar,
}: {
  current: Current | null;
  groups: SwitcherGroup[];
  folder?: string;
  /** In the phone's top bar: as wide as its words. */
  bar?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState(initial);
  useEffect(() => setGroups(initial), [initial]);
  // The one just picked shows at once, while its page loads.
  const [picked, setPicked] = useState<Current | null>(null);
  useEffect(() => setPicked(null), [current?.id]);
  const shown = picked ?? current;
  const [at, setAt] = useState("");
  const total = groups.reduce((n, g) => n + g.mailboxes.length, 0);

  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (!o) return;
    setAt(current ? valueOf(current) : "");
    // Refresh unread counts without re-rendering the page (serverQuery).
    getSwitcherGroups().then((g) => Array.isArray(g) && setGroups(g)).catch(() => {});
  };

  const go = (m: Current) => {
    setOpen(false);
    if (m.id === current?.id) return;
    setPicked(m);
    navigate(`/mb/${m.id}/${folder && FOLDERS.includes(folder) ? folder : "inbox"}`).catch(() => setPicked(null));
  };

  let row = 0;
  return (
    <MotionConfig reducedMotion="user">
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
        <MenuButton className={bar ? "max-w-full" : "flex-1"} aria-label={t({ id: "switcher.label", message: "Switch mailbox" })}>
          {/* From one mailbox to another: the old one leaves upwards, the new one comes from below. */}
          <span className="grid min-w-0 flex-1 overflow-hidden">
            <AnimatePresence initial={false}>
              <motion.span
                key={shown?.id ?? "none"}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="flex min-w-0 items-center gap-2.5 [grid-area:1/1]"
              >
                {shown && <Initials letters={initials(shown.name || shown.address)} tone="me" className="size-8 rounded-lg" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm leading-5 font-semibold text-sidebar-foreground">
                    {shown ? shown.name || shown.address : t({ id: "switcher.choose", message: "Choose a mailbox" })}
                  </span>
                  <span className="block truncate text-xs text-sidebar-muted">
                    {shown ? shown.address : t({ id: "switcher.available", message: plural(total, { one: "# available", other: "# available" }) })}
                  </span>
                </span>
              </motion.span>
            </AnimatePresence>
          </span>
        </MenuButton>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="w-[320px] max-w-[calc(100vw-1.5rem)] overflow-hidden p-0"
        >
          <Command
            value={at}
            onValueChange={setAt}
            // Match on the address and the sender name.
            filter={(value, search) => (value.toLowerCase().includes(search.toLowerCase()) ? 1 : 0)}
            className="bg-transparent"
          >
            {total > 6 && <CommandInput placeholder={t({ id: "switcher.find", message: "Find a mailbox…" })} />}
            <CommandList className="scrollbar-thin max-h-[min(420px,60dvh)] p-1.5">
              <CommandEmpty>{t({ id: "switcher.none", message: "No mailbox matches." })}</CommandEmpty>
              {groups.map((g) => (
                <CommandGroup key={g.domain} heading={groups.length > 1 ? g.domain : undefined} className="p-0 not-first:mt-2">
                  {g.mailboxes.map((m) => {
                    const isCurrent = m.id === current?.id;
                    const value = valueOf(m);
                    return (
                      <CommandItem
                        key={m.id}
                        value={value}
                        onSelect={() => go(m)}
                        aria-current={isCurrent || undefined}
                        className="cursor-pointer rounded-xl p-0 data-[selected=true]:bg-transparent"
                      >
                        {/* One highlight, which slides to the row under the pointer or the arrow keys. */}
                        {at === value && (
                          <motion.span layoutId="switcher-row" className="absolute inset-0 rounded-xl bg-foreground/8" transition={{ type: "spring", duration: 0.28, bounce: 0.12 }} />
                        )}
                        <motion.span
                          initial={{ opacity: 0, y: -8 }}
                          animate={{ opacity: m.active ? 1 : 0.6, y: 0 }}
                          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1], delay: Math.min(row++, 8) * 0.03 }}
                          className="relative flex min-w-0 flex-1 items-center gap-3 p-2"
                        >
                          <Initials letters={initials(m.name || m.address)} tone={isCurrent ? "me" : m.unread > 0 ? "unread" : "quiet"} className="rounded-lg" />
                          <span className="min-w-0 flex-1">
                            <span className={cn("block truncate text-sm leading-5", isCurrent || m.unread > 0 ? "font-semibold" : "font-medium")}>{m.name || m.address}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {m.active ? m.address : t({ id: "switcher.off", message: `${m.address}, turned off` })}
                            </span>
                          </span>
                          <CountBadge strong count={m.unread} />
                          {isCurrent && <Check className="size-4 text-foreground" strokeWidth={2.5} />}
                        </motion.span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </MotionConfig>
  );
}
