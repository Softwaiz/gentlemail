"use client";

import { Popover as PopoverPrimitive } from "radix-ui";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { suggestRecipients } from "@/app/actions/contacts";
import { floating } from "@/app/components/ui/floating";
import { Initials } from "@/app/components/ui/initials";
import { PeopleSkeleton, Skeleton } from "@/app/components/ui/skeleton";
import { foldName } from "@/lib/contacts";
import { initials, isEmail, parseAddressList } from "@/lib/util";
import { cn } from "@/lib/utils";
import { plural, t } from "@lingui/core/macro";

type Suggested = { name: string; email: string; contactId: string | null };

const EASE = [0.22, 1, 0.36, 1] as const;
/** As many as the server gives: fewer than this, and there are no others to ask for. */
const MOST = 8;

/** The recipient being typed: what's between the separators around the cursor. */
function partAt(value: string, cursor: number) {
  const start = Math.max(...[",", ";"].map((c) => value.lastIndexOf(c, cursor - 1))) + 1;
  const ends = [",", ";"].map((c) => value.indexOf(c, cursor)).filter((i) => i >= 0);
  return { start, end: ends.length ? Math.min(...ends) : value.length };
}

/** Whether the server would still find them for what's typed now (ContactQuery.suggestions). */
const matches = (s: Suggested, typed: string) => s.email.toLowerCase().startsWith(typed.toLowerCase()) || ` ${foldName(s.name)}`.includes(` ${foldName(typed)}`);

/** As it's written in the field: a name can't hold what separates recipients. */
const written = (s: Suggested) => {
  const name = s.name.replace(/[,;<>"\n]+/g, " ").replace(/\s+/g, " ").trim();
  return name && name.toLowerCase() !== s.email.toLowerCase() ? `${name} <${s.email}>` : s.email;
};

/**
 * To, Cc or Bcc: a plain field, which suggests who is being typed: saved contacts, then people written to before. The
 * arrows, Enter and Tab choose; a click or a tap too. A full address is never replaced. The list opens with the first
 * letter, and says when it's still looking, when nobody matches and when it couldn't look.
 */
export function RecipientField({ name, label, defaultValue, className, ...input }: { name: string; label: string; defaultValue?: string; className?: string; placeholder?: string; autoFocus?: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const [typed, setTyped] = useState("");
  const [answers, setAnswers] = useState<{ typed: string; found: Suggested[] } | null>(null);
  const [at, setAt] = useState(0);
  // Stays until an answer comes: what each letter retries isn't shown as a new search.
  const [failed, setFailed] = useState(false);

  // What the last answer holds is searched here while the next one comes, and is enough when it held everybody.
  const whole = !!answers && answers.found.length < MOST && foldName(typed).startsWith(foldName(answers.typed)) && answers.typed !== "";
  useEffect(() => {
    if (!typed || whole) return;
    let current = true;
    const wait = setTimeout(
      () =>
        suggestRecipients(typed)
          .then((found) => {
            if (!current) return;
            setFailed(!found);
            if (found) setAnswers({ typed, found });
          })
          // Without suggestions the field still works as it is.
          .catch(() => current && setFailed(true)),
      80,
    );
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [typed, whole]);

  const here = new Set(
    typed && field.current?.form
      ? ["to", "cc", "bcc"].flatMap((n) => {
          const el = field.current!.form!.elements.namedItem(n);
          if (!(el instanceof HTMLInputElement)) return [];
          // The one being typed doesn't count as already there.
          const part = el === field.current ? partAt(el.value, el.selectionStart ?? el.value.length) : null;
          const others = part ? `${el.value.slice(0, part.start)},${el.value.slice(part.end)}` : el.value;
          return parseAddressList(others).map((a) => a.address.toLowerCase());
        })
      : [],
  );
  const known = typed && answers ? answers.found.filter((s) => matches(s, typed)) : [];
  const found = known.filter((s) => !here.has(s.email.toLowerCase()));
  const searching = !!typed && !whole && answers?.typed !== typed && !failed;
  const shows = found.length ? "people" : searching ? "searching" : failed ? "failed" : known.length ? "already" : "nobody";
  // An address typed in full, and nobody else to propose: nothing to say.
  const open = !!typed && !(isEmail(typed) && found.every((s) => s.email.toLowerCase() === typed.toLowerCase()));
  const listed = open && shows === "people";
  const says = {
    people: () => t({ id: "composer.suggestions", message: plural(found.length, { one: "# suggestion", other: "# suggestions" }) }),
    searching: () => t({ id: "composer.searching", message: "Searching your contacts…" }),
    failed: () => t({ id: "composer.suggestions_failed", message: "Couldn't search your contacts. You can still type the full address." }),
    already: () => t({ id: "composer.already_added", message: "Already in this message." }),
    nobody: () => t({ id: "composer.no_suggestion", message: "No contact matches. Type the full address." }),
  }[shows];
  // A full address stands: Enter and Tab leave it unless the arrows choose another.
  const active = Math.min(at, found.length - 1);

  const read = () => {
    const el = field.current!;
    const { start, end } = partAt(el.value, el.selectionStart ?? el.value.length);
    const next = el.value.slice(start, end).trim();
    if (next === typed) return;
    // Already written as "Name <address>".
    const asked = /[<>]/.test(next) ? "" : next.slice(0, 100);
    setTyped(asked);
    setAt(isEmail(asked) ? -1 : 0);
    if (!asked) setFailed(false);
  };
  const pick = (s: Suggested) => {
    const el = field.current!;
    const { start, end } = partAt(el.value, el.selectionStart ?? el.value.length);
    const before = `${el.value.slice(0, start)}${start ? " " : ""}${written(s)}, `;
    el.value = before + el.value.slice(end).replace(/^[,;\s]+/, "");
    el.focus();
    el.setSelectionRange(before.length, before.length);
    // Saves the draft, as typing does.
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.scrollLeft = el.scrollWidth;
    setTyped("");
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={(o) => !o && setTyped("")}>
      <PopoverPrimitive.Anchor asChild>
        <input
          ref={field}
          name={name}
          defaultValue={defaultValue}
          className={className}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listed}
          aria-controls={listed ? `${id}-list` : undefined}
          aria-activedescendant={listed && active >= 0 ? `${id}-${active}` : undefined}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onInput={read}
          onClick={read}
          onBlur={() => setTyped("")}
          onKeyDown={(e) => {
            if (!open || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
            if (listed && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setAt(e.key === "ArrowDown" ? (active + 1) % found.length : active <= 0 ? found.length - 1 : active - 1);
            } else if ((e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) && listed && active >= 0) {
              e.preventDefault();
              e.stopPropagation();
              pick(found[active]);
            } else if (e.key === "Escape") {
              // Closes the suggestions, not the message around them.
              e.preventDefault();
              e.stopPropagation();
              e.nativeEvent.stopImmediatePropagation();
              setTyped("");
            }
          }}
          {...input}
        />
      </PopoverPrimitive.Anchor>
      <span role="status" className="sr-only">
        {open && says()}
      </span>
      <MotionConfig reducedMotion="user">
        <AnimatePresence>
          {open && (
            <PopoverPrimitive.Portal forceMount>
              <PopoverPrimitive.Content
                asChild
                forceMount
                align="start"
                sideOffset={6}
                collisionPadding={8}
                onOpenAutoFocus={(e) => e.preventDefault()}
                onCloseAutoFocus={(e) => e.preventDefault()}
                onInteractOutside={(e) => e.target === field.current && e.preventDefault()}
              >
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.1 } }}
                  transition={{ duration: 0.2, ease: EASE }}
                  // The field keeps the focus, and the phone its keyboard.
                  onMouseDown={(e) => e.preventDefault()}
                  className={cn("z-50 w-[min(22rem,calc(100vw-1rem))] origin-(--radix-popover-content-transform-origin) overflow-hidden outline-none", floating)}
                >
                  <Gliding>
                    {shows === "people" ? (
                      <motion.div
                        key="people"
                        role="listbox"
                        id={`${id}-list`}
                        aria-label={t({ id: "composer.suggestions_for", message: `Suggestions for ${label}` })}
                        aria-busy={searching}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.16 }}
                      >
                        {found.map((s, i) => (
                          <Suggestion key={s.email} id={`${id}-${i}`} suggestion={s} active={i === active} group={id} onHover={() => setAt(i)} onPick={() => pick(s)} />
                        ))}
                        {/* Those found are there at once; others may still come. Only said once it takes a moment. */}
                        {searching && (
                          <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25, duration: 0.15 }} className="absolute inset-x-0 top-0">
                            <Skeleton className="h-0.5 rounded-none" />
                          </motion.span>
                        )}
                      </motion.div>
                    ) : shows === "searching" ? (
                      <PeopleSkeleton className="min-h-12 px-2 py-1.5 md:min-h-11" />
                    ) : (
                      <motion.p key={shows} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }} className="px-2.5 py-2 text-sm text-muted-foreground">
                        {says()}
                      </motion.p>
                    )}
                  </Gliding>
                </motion.div>
              </PopoverPrimitive.Content>
            </PopoverPrimitive.Portal>
          )}
        </AnimatePresence>
      </MotionConfig>
    </PopoverPrimitive.Root>
  );
}

/** The list, whose height glides from what it shows to the next: the shimmer to the people found, or to a line. */
function Gliding({ children }: { children: React.ReactNode }) {
  const still = useReducedMotion();
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  useEffect(() => {
    const ro = new ResizeObserver(() => inner.current && setHeight(inner.current.offsetHeight));
    ro.observe(inner.current!);
    return () => ro.disconnect();
  }, []);
  return (
    <motion.div initial={false} animate={{ height }} transition={{ duration: still ? 0 : 0.2, ease: EASE }} className="relative overflow-hidden">
      <div ref={inner} className="scrollbar-thin max-h-[min(20rem,var(--radix-popover-content-available-height))] overflow-y-auto overscroll-contain p-1.5">
        {children}
      </div>
    </motion.div>
  );
}

function Suggestion({ id, suggestion: s, active, group, onHover, onPick }: { id: string; suggestion: Suggested; active: boolean; group: string; onHover: () => void; onPick: () => void }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <div
      ref={row}
      id={id}
      role="option"
      aria-selected={active}
      onPointerMove={(e) => e.pointerType === "mouse" && !active && onHover()}
      onClick={onPick}
      className="relative flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 active:bg-foreground/10 md:min-h-11"
    >
      {active && <motion.span layoutId={`${group}-row`} className="absolute inset-0 rounded-xl bg-foreground/8" transition={{ type: "spring", duration: 0.28, bounce: 0.12 }} />}
      <Initials letters={initials(s.name || s.email)} tone={s.contactId ? "me" : "quiet"} className="relative" />
      <span className="relative min-w-0 flex-1">
        <span className={cn("block truncate text-sm", s.name && "font-medium")}>{s.name || s.email}</span>
        {s.name && s.name !== s.email && <span className="block truncate text-xs text-muted-foreground">{s.email}</span>}
      </span>
    </div>
  );
}
