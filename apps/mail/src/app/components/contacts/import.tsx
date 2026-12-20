"use client";

import { Info, Loader2, Upload } from "lucide-react";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import { type ImportOutcome, importContacts, importContactsDone, previewImport } from "@/app/actions/contacts";
import { FormError } from "@/app/components/action-form";
import { Button } from "@/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/app/components/ui/dialog";
import { Initials } from "@/app/components/ui/initials";
import { CONTACT_FILE_BATCH, CONTACT_FILE_MAX, ContactFileError, type FilePerson, readContactFile } from "@/lib/contacts/files";
import { CONTACT_EMAILS_MAX } from "@/lib/contacts";
import { initials } from "@/lib/util";
import { cn } from "@/lib/utils";
import { plural, t } from "@lingui/core/macro";

const EASE = [0.22, 1, 0.36, 1] as const;
/** How many of the file's people are listed before importing: enough to see it was read well. */
const SHOWN = 50;

type State =
  | { at: "file"; busy: boolean }
  | { at: "review"; people: FilePerson[]; outcomes: ImportOutcome[] }
  | { at: "saving"; people: FilePerson[]; outcomes: ImportOutcome[]; done: number }
  | { at: "done"; outcomes: ImportOutcome[] };

const failed = () => t({ id: "common.failed_connection_generic", message: "Something went wrong. Check your connection and try again." });

/** Why a file couldn't be read, and what to do about it. */
function problem(e: unknown): string {
  switch (e instanceof ContactFileError ? e.kind : "unreadable") {
    case "empty":
      return t({ id: "contacts.import_empty", message: "There's nobody in this file." });
    case "columns":
      return t({ id: "contacts.import_columns", message: "This CSV has no column for names or email addresses. Its first row must name them, as Gmail and Outlook do." });
    case "big":
      return t({ id: "contacts.import_big", message: "This file is too big: at most 10,000 people. Split it into several files." });
    default:
      return t({ id: "contacts.import_unreadable", message: "This file can't be read. Choose a CSV or vCard (.vcf) file exported from your address book." });
  }
}

/** Brings people from another address book: choose the file, see what it would do, import. Nothing is saved before that. */
export function ImportContacts({ mailboxId, open, onOpenChange }: { mailboxId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [state, setState] = useState<State>({ at: "file", busy: false });
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const still = useReducedMotion();
  // A dialog closed while a file is being read: what it finds is dropped.
  const round = useRef(0);
  const saving = state.at === "saving" && !error;

  const change = (o: boolean) => {
    if (saving) return;
    onOpenChange(o);
    if (o) return;
    round.current++;
    // Stopped halfway: those saved already show in the list.
    if (state.at === "saving" && state.done) void importContactsDone().catch(() => {});
    // Once it's out of sight.
    setTimeout(() => {
      setState({ at: "file", busy: false });
      setError(null);
    }, 200);
  };

  const read = async (file: File | undefined) => {
    if (!file || (state.at === "file" && state.busy)) return;
    const mine = ++round.current;
    setError(null);
    setState({ at: "file", busy: true });
    const stop = (message: string) => {
      if (mine !== round.current) return;
      setError(message);
      setState({ at: "file", busy: false });
    };
    if (file.size > CONTACT_FILE_MAX) return stop(t({ id: "contacts.import_heavy", message: "This file is too big: at most 50 MB." }));
    let people: FilePerson[];
    try {
      people = readContactFile(await file.arrayBuffer());
    } catch (e) {
      return stop(problem(e));
    }
    const outcomes: ImportOutcome[] = [];
    try {
      for (let i = 0; i < people.length; i += CONTACT_FILE_BATCH) {
        const r = await previewImport(mailboxId, people.slice(i, i + CONTACT_FILE_BATCH));
        if (mine !== round.current) return;
        if (!r?.ok || !r.data) return stop(r && !r.ok ? r.error : failed());
        outcomes.push(...r.data);
      }
    } catch {
      return stop(failed());
    }
    setState({ at: "review", people, outcomes });
  };

  const save = async (people: FilePerson[], already: ImportOutcome[], from: number) => {
    setError(null);
    const outcomes = [...already];
    let done = from;
    setState({ at: "saving", people, outcomes, done });
    try {
      while (done < people.length) {
        const batch = people.slice(done, done + CONTACT_FILE_BATCH);
        const r = await importContacts(mailboxId, batch);
        if (!r?.ok || !r.data) return setError(r && !r.ok ? r.error : failed());
        // What was really done, which a teammate may have changed since the review.
        outcomes.splice(done, batch.length, ...r.data);
        done += batch.length;
        setState({ at: "saving", people, outcomes: [...outcomes], done });
      }
    } catch {
      return setError(failed());
    }
    setState({ at: "done", outcomes });
    await importContactsDone().catch(() => {});
  };

  const outcomes = state.at === "file" ? [] : state.outcomes;
  const count = (...of: ImportOutcome[]) => outcomes.filter((x) => of.includes(x)).length;
  const toSave = count("new", "completed", "partly");
  const noRoom = count("partly", "full");
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent showCloseButton={!saving} className="gap-0" onEscapeKeyDown={(e) => saving && e.preventDefault()} onInteractOutside={(e) => saving && e.preventDefault()}>
        <DialogHeader className="pb-5">
          <DialogTitle>{t({ id: "contacts.import", message: "Import contacts" })}</DialogTitle>
          <DialogDescription>
            {t({ id: "contacts.import_hint", message: "From Gmail, Outlook, a phone or another address book. People already here aren't added twice, and what you wrote about them stays." })}
          </DialogDescription>
        </DialogHeader>
        <MotionConfig reducedMotion="user">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={state.at === "file" ? "file" : "people"}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.24, ease: EASE }}
              className="grid min-w-0 gap-4"
            >
              {state.at === "file" ? (
                <label
                  className={cn(
                    "grid min-h-44 cursor-pointer place-content-center justify-items-center gap-1.5 rounded-2xl bg-foreground/4 px-6 text-center text-sm transition-colors hover:bg-foreground/8 has-focus-visible:outline-2 has-focus-visible:outline-violet active:bg-foreground/10",
                    dragging && "bg-foreground/10",
                    state.busy && "pointer-events-none",
                  )}
                  aria-busy={state.busy}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    void read(e.dataTransfer.files[0]);
                  }}
                >
                  <motion.span animate={{ y: dragging ? -4 : 0 }} transition={{ type: "spring", duration: 0.3, bounce: 0.2 }} className="mb-1 text-muted-foreground">
                    {state.busy ? <Loader2 className="size-6 motion-safe:animate-spin" aria-hidden="true" /> : <Upload className="size-6" aria-hidden="true" />}
                  </motion.span>
                  <span className="font-medium">
                    {state.busy ? t({ id: "contacts.import_reading", message: "Reading the file…" }) : t({ id: "contacts.import_choose", message: "Choose a file, or drop it here" })}
                  </span>
                  <span className="text-xs text-muted-foreground">{t({ id: "contacts.import_kinds", message: "CSV or vCard (.vcf)" })}</span>
                  <input
                    type="file"
                    accept=".csv,.vcf,.vcard,text/csv,text/vcard,text/x-vcard"
                    className="sr-only"
                    disabled={state.busy}
                    onChange={(e) => {
                      void read(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              ) : (
                <>
                  <ul className="grid grid-cols-3 gap-2" aria-label={t({ id: "contacts.import_summary", message: "What the import does" })}>
                    <Count n={count("new")} label={t({ id: "contacts.import_new", message: "New" })} />
                    <Count n={count("completed", "partly")} label={t({ id: "contacts.import_completed", message: "Completed" })} />
                    <Count n={count("same", "full")} label={t({ id: "contacts.import_same", message: "Already here" })} />
                  </ul>
                  {noRoom > 0 && (
                    <p className="flex items-start gap-2.5 rounded-xl bg-foreground/4 px-3 py-2.5 text-[13px] leading-relaxed">
                      <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      {t({
                        id: "contacts.import_no_room",
                        message: plural(noRoom, {
                          one: `# person has more addresses than their contact can hold (${CONTACT_EMAILS_MAX}). The extra ones are left out.`,
                          other: `# people have more addresses than their contact can hold (${CONTACT_EMAILS_MAX}). The extra ones are left out.`,
                        }),
                      })}
                    </p>
                  )}
                  {state.at === "review" && (
                    <ul className="scrollbar-thin -mx-2 max-h-64 overflow-y-auto overscroll-contain">
                      {state.people.slice(0, SHOWN).map((p, i) => (
                        <li key={i} className="flex min-h-12 items-center gap-3 px-2 py-1">
                          <Initials letters={initials(p.name)} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{p.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">{p.emails.join(", ") || p.phone}</span>
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">{outcomeText(state.outcomes[i])}</span>
                        </li>
                      ))}
                      {state.people.length > SHOWN && (
                        <li className="px-2 py-2 text-xs text-muted-foreground">
                          {t({ id: "contacts.import_rest", message: plural(state.people.length - SHOWN, { one: "And # more", other: "And # more" }) })}
                        </li>
                      )}
                    </ul>
                  )}
                  {(state.at === "saving" || state.at === "done") && (
                    <div role="status" className="grid gap-2 text-sm">
                      <span>
                        {state.at === "done"
                          ? t({ id: "contacts.import_finished", message: "Done. They're in your contacts." })
                          : t({ id: "contacts.import_progress", message: `${state.done} of ${state.people.length}` })}
                      </span>
                      <span className="h-2 overflow-hidden rounded-full bg-foreground/10" aria-hidden="true">
                        <motion.span
                          className="block h-full origin-left rounded-full bg-lime"
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: state.at === "done" ? 1 : state.done / state.people.length }}
                          transition={{ duration: still ? 0 : 0.3, ease: EASE }}
                        />
                      </span>
                    </div>
                  )}
                </>
              )}
              <FormError error={error} />
            </motion.div>
          </AnimatePresence>
        </MotionConfig>
        {state.at !== "file" && (
          <DialogFooter className="mt-5">
            {state.at === "done" ? (
              <Button variant="raised" onClick={() => change(false)}>
                {t({ id: "contacts.import_close", message: "Close" })}
              </Button>
            ) : (
              <>
                {state.at === "review" && (
                  <Button variant="outline" onClick={() => setState({ at: "file", busy: false })}>
                    {t({ id: "contacts.import_other", message: "Another file" })}
                  </Button>
                )}
                <Button
                  variant="raised"
                  aria-busy={saving}
                  disabled={state.at === "review" && !toSave}
                  onClick={() => !saving && void save(state.people, state.outcomes, state.at === "saving" ? state.done : 0)}
                >
                  {saving && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}
                  {state.at === "saving" && error
                    ? t({ id: "contacts.import_retry", message: "Continue" })
                    : toSave
                      ? t({ id: "contacts.import_start", message: plural(toSave, { one: "Import # person", other: "Import # people" }) })
                      : t({ id: "contacts.import_nothing", message: "Nothing new" })}
                </Button>
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function outcomeText(o: ImportOutcome) {
  if (o === "new") return t({ id: "contacts.import_new", message: "New" });
  if (o === "partly" || o === "full") return t({ id: "contacts.import_full", message: "Contact full" });
  return o === "completed" ? t({ id: "contacts.import_completed", message: "Completed" }) : t({ id: "contacts.import_same", message: "Already here" });
}

function Count({ n, label }: { n: number; label: string }) {
  return (
    <li className="rounded-xl bg-foreground/4 px-3 py-2.5">
      <span className="block text-xl leading-tight font-bold tabular-nums">{n}</span>
      <span className="block text-xs text-muted-foreground">{label}</span>
    </li>
  );
}
