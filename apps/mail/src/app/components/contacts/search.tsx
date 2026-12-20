"use client";

import { ArrowLeft, Loader2, Search } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { searchEditableContacts } from "@/app/actions/contacts";
import { FormError } from "@/app/components/action-form";
import { Command, CommandItem, CommandList } from "@/app/components/ui/command";
import { IconButton } from "@/app/components/ui/icon-button";
import { Initials } from "@/app/components/ui/initials";
import { Input } from "@/app/components/ui/input";
import { PeopleSkeleton } from "@/app/components/ui/skeleton";
import { initials } from "@/lib/util";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

export type Match = { id: string; name: string; emails: string };

const EASE = [0.22, 1, 0.36, 1] as const;

/** Finds one of a mailbox's contacts, in a popover or a sheet, with the keyboard or a tap. */
export function ContactSearch({
  mailboxId,
  first,
  without,
  title,
  hint,
  empty,
  onBack,
  onPick,
  busy = null,
  error = null,
}: {
  mailboxId: string;
  /** Those with this name come first, before anything is typed. */
  first: string;
  /** Not this one. */
  without?: string;
  title: string;
  hint: string;
  /** Said when the mailbox has nobody to find. */
  empty: string;
  onBack?: () => void;
  onPick: (c: Match) => void;
  /** The one being saved. */
  busy?: string | null;
  error?: string | null;
}) {
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<Match[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState("");
  const [answered, setAnswered] = useState<string | null>(null);
  const searching = answered !== typed && !failed;

  // What's already listed stays while the next answer comes; an answer that arrives late is dropped.
  useEffect(() => {
    let here = true;
    const wait = setTimeout(
      async () => {
        try {
          // Before anything is typed: those with this person's name, then the others.
          const asked = typed || !first ? [typed] : [first, ""];
          const answers = await Promise.all(asked.map((q) => searchEditableContacts(mailboxId, q)));
          const r: Match[] = [...new Map(answers.flatMap((a) => a ?? []).map((c: Match) => [c.id, c])).values()].filter((c) => c.id !== without).slice(0, 8);
          if (here) {
            setFound(r);
            setAnswered(typed);
            setFailed(false);
            setAt(r[0]?.id ?? "");
          }
        } catch {
          if (here) setFailed(true);
        }
      },
      typed ? 120 : 0,
    );
    return () => {
      here = false;
      clearTimeout(wait);
    };
  }, [mailboxId, typed, first, without]);

  return (
    <Command value={at} onValueChange={setAt} shouldFilter={false} label={title} className="h-auto bg-transparent">
      <div className="flex items-center gap-1 px-2 pt-1 pb-2 md:pt-2.5">
        {onBack && (
          <IconButton label={t({ id: "contacts.back", message: "Back" })} hint={false} onClick={onBack}>
            <ArrowLeft />
          </IconButton>
        )}
        <div className={cn("min-w-0", !onBack && "px-2 pt-1")}>
          <h2 className="truncate font-semibold">{title}</h2>
          <p className="truncate text-xs text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="relative px-4 pb-2">
        <Search className="pointer-events-none absolute top-3.5 left-7 size-4 text-muted-foreground" aria-hidden="true" />
        <Input
          variant="inset"
          autoFocus={typeof window !== "undefined" && matchMedia("(pointer: fine)").matches}
          value={typed}
          onChange={(e) => setTyped(e.currentTarget.value)}
          placeholder={t({ id: "contacts.find", message: "Find a contact…" })}
          aria-label={t({ id: "contacts.find", message: "Find a contact…" })}
          autoComplete="off"
          className="pr-9 pl-9 max-md:text-base"
        />
        {/* Those listed stay meanwhile. Only said once it takes a moment. */}
        {searching && !!found?.length && (
          <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.2, duration: 0.15 }} className="absolute top-3.5 right-7 text-muted-foreground">
            <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
          </motion.span>
        )}
      </div>
      {/* The height stays put while typing: the list changes inside it. */}
      <CommandList className="scrollbar-thin h-56 max-h-none px-2 pb-2">
        {searching && !found?.length && <PeopleSkeleton rows={3} />}
        {found?.map((c, i) => (
          <CommandItem
            key={c.id}
            value={c.id}
            disabled={!!busy}
            onSelect={() => onPick(c)}
            className="cursor-pointer rounded-xl p-0 data-[selected=true]:bg-transparent"
          >
            {at === c.id && <motion.span layoutId="join-row" className="absolute inset-0 rounded-xl bg-foreground/8" transition={{ type: "spring", duration: 0.28, bounce: 0.12 }} />}
            <motion.span
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, ease: EASE, delay: i * 0.03 }}
              className="relative flex min-w-0 flex-1 items-center gap-3 p-2"
            >
              <Initials letters={initials(c.name)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{c.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{c.emails}</span>
              </span>
              {busy === c.id && <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
            </motion.span>
          </CommandItem>
        ))}
        {(failed || (found?.length === 0 && !searching)) && (
          <p role="status" className="px-6 py-8 text-center text-sm text-muted-foreground">
            {failed
              ? t({ id: "contacts.find_failed", message: "Couldn't load your contacts. Check your connection and type again." })
              : typed
                ? t({ id: "contacts.no_match", message: "No contact matches." })
                : empty}
          </p>
        )}
      </CommandList>
      {error && (
        <div className="p-4 pt-0">
          <FormError error={error} />
        </div>
      )}
    </Command>
  );
}
