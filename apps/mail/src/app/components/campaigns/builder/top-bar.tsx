"use client";

import { Check, ChevronLeft, Eye, FlaskConical, LoaderCircle, Monitor, Redo2, Send, Smartphone, Undo2, UserRound } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { t } from "@lingui/core/macro";
import { Button } from "@/app/components/ui/button";
import { DropdownMenuItem } from "@/app/components/ui/dropdown-menu";
import { IconButton } from "@/app/components/ui/icon-button";
import { MoreMenu } from "@/app/components/ui/more-menu";
import { Segmented } from "@/app/components/ui/segmented";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger } from "@/app/components/ui/select";
import { cn } from "@/lib/utils";
import { useAutosave, useBuilder, useBuilderActions, useBuilderProps, useBuilderStore } from "./context";
import { usePicked } from "./hooks/email";
import { chosenSet, testChoice, useApplyValues } from "./hooks/test-values";
import { MistakesButton } from "./mistakes";
import { TestValuesButton } from "./test-values";

/*
 * The builder's top bar: back to the campaign, whether it's saved, who it's seen as and in which language, undo and
 * redo, Preview, Send a test. "Seen as" is drawn twice, for a computer and a phone.
 */

export function TopBar() {
  const { name, back, onTestSend } = useBuilderProps();
  const { undo, redo, setDevice, setPreviewing } = useBuilderActions();
  const store = useBuilderStore();
  const { saveNow } = useAutosave();
  const device = useBuilder((s) => s.device);
  const canUndo = useBuilder((s) => s.past.length > 0);
  const canRedo = useBuilder((s) => s.next.length > 0);
  const onPreview = () => setPreviewing(true);
  const onTest = onTestSend && (() => onTestSend(saveNow, testChoice(store.get())));
  const devices = (
    <Segmented
      label={t({ id: "builder.device", message: "See it on" })}
      value={device}
      onChange={setDevice}
      iconOnly
      options={[
        { value: "computer", label: t({ id: "builder.computer", message: "Computer" }), icon: <Monitor /> },
        { value: "phone", label: t({ id: "builder.phone", message: "Phone" }), icon: <Smartphone /> },
      ]}
    />
  );
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 px-3 max-md:h-12 max-md:gap-1 max-md:px-1.5">
      <IconButton label={t({ id: "builder.back", message: "Back to the campaign" })} href={back}>
        <ChevronLeft />
      </IconButton>
      <div className="min-w-0 flex-1 md:flex-none md:max-w-[28ch]">
        <h1 className="truncate text-sm font-semibold">{name}</h1>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Saved />
          </div>
          <Mistakes />
        </div>
      </div>
      <div className="hidden flex-1 items-center justify-center gap-2 md:flex">
        {devices}
        <SeenAs />
      </div>
      <div className="md:hidden">
        <SeenAs />
      </div>
      <div className="flex items-center gap-0.5">
        <IconButton label={t({ id: "builder.undo", message: "Undo" })} onClick={undo} disabled={!canUndo} className="disabled:pointer-events-none disabled:opacity-35">
          <Undo2 />
        </IconButton>
        <IconButton label={t({ id: "builder.redo", message: "Redo" })} onClick={redo} disabled={!canRedo} className="disabled:pointer-events-none disabled:opacity-35">
          <Redo2 />
        </IconButton>
      </div>
      <div className="hidden items-center gap-2 md:flex">
        <Button variant="outline" size="sm" onClick={onPreview}>
          <Eye /> {t({ id: "builder.preview", message: "Preview" })}
        </Button>
        {onTest && (
          <Button variant="outline" size="sm" onClick={onTest}>
            <Send /> {t({ id: "builder.test_send", message: "Send a test" })}
          </Button>
        )}
      </div>
      <div className="md:hidden">
        <MoreMenu label={t({ id: "builder.more", message: "More" })}>
          <DropdownMenuItem onSelect={onPreview}>
            <Eye /> {t({ id: "builder.preview", message: "Preview" })}
          </DropdownMenuItem>
          {onTest && (
            <DropdownMenuItem onSelect={onTest}>
              <Send /> {t({ id: "builder.test_send", message: "Send a test" })}
            </DropdownMenuItem>
          )}
        </MoreMenu>
      </div>
      <Button asChild variant="raised" size="sm" className="ml-1">
        <a href={back}>{t({ id: "builder.done", message: "Done" })}</a>
      </Button>
    </header>
  );
}

/** Saved, Saving… or not saved yet, under the name: it changes in place, never moving what's around it. */
function Saved() {
  const state = useBuilder((s) => s.saved);
  const text = {
    saved: t({ id: "builder.saved", message: "Saved" }),
    saving: t({ id: "builder.saving", message: "Saving…" }),
    unsaved: t({ id: "builder.unsaved", message: "Not saved yet" }),
    failed: t({ id: "builder.save_failed", message: "Couldn't save: trying again" }),
  }[state];
  return (
    <p role="status" className="relative h-4 text-xs text-muted-foreground">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={state} className="absolute inset-0 flex items-center gap-1 whitespace-nowrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.18 }}>
          {state === "saving" ? (
            <LoaderCircle className="size-3 animate-spin" />
          ) : state === "saved" ? (
            <Check className="size-3" />
          ) : (
            <span className={cn("size-1.5 rounded-full", state === "failed" ? "bg-destructive" : "bg-amber-500")} />
          )}
          {text}
        </motion.span>
      </AnimatePresence>
    </p>
  );
}

/** The mistakes count, once saved. Its click: the first block with one, selected and in view, in the language it's in. */
function Mistakes() {
  const problems = useBuilder((s) => s.problems);
  const { languages } = useBuilderProps();
  const { select, setLanguage, setPhonePanel } = useBuilderActions();
  const go = () => {
    const first = problems.find((x) => x.block);
    if (!first?.block) return;
    if (languages.length > 1) setLanguage(first.language);
    select(first.block);
    // On a phone, the settings open in their sheet to say what's wrong.
    if (window.matchMedia("(max-width: 767px)").matches) setPhonePanel("settings");
  };
  return <MistakesButton count={problems.length} onGo={go} />;
}

/** Who the email is shown as, its test values, and the language being written. */
function SeenAs() {
  const { languages } = useBuilderProps();
  const language = useBuilder((s) => s.language);
  const { setLanguage } = useBuilderActions();
  return (
    <span className="flex items-center gap-2">
      <PersonPicker />
      <TestValuesButton />
      {languages.length > 1 && (
        <Segmented size="sm" label={t({ id: "builder.language", message: "Words in" })} value={language} onChange={setLanguage} options={languages.map((l) => ({ value: l, label: l.toUpperCase() }))} />
      )}
    </span>
  );
}

/** "See it as": the people it goes to, and the kept test values. Hidden with one person and no values. */
function PersonPicker() {
  const { people = [], languages } = useBuilderProps();
  const who = useBuilder((s) => s.who);
  const test = useBuilder((s) => s.test);
  const sets = useBuilder((s) => s.sets);
  const { seePerson } = useBuilderActions();
  const picked = usePicked();
  const apply = useApplyValues();
  const { set } = chosenSet({ test, sets });
  if (people.length <= 1 && !sets.length && !test) return null;
  return (
    <Select
      value={test ? (test.set ? `s:${test.set}` : "typed") : `p:${who}`}
      onValueChange={(v) => {
        if (v.startsWith("s:")) {
          const kept = sets.find((x) => x.id === v.slice(2));
          if (kept) apply(kept.values, kept.id);
          return;
        }
        if (!v.startsWith("p:")) return;
        const i = Number(v.slice(2));
        // As they get it: in their language, when the campaign is written in it.
        const theirs = people[i]?.language;
        seePerson(i, theirs && languages.includes(theirs) ? theirs : undefined);
      }}
    >
    <SelectTrigger size="sm" className={cn("h-7 max-w-44 gap-1 text-xs", test && "text-violet")} aria-label={t({ id: "builder.preview_as", message: "See it as" })}>
      {test ? <FlaskConical className="size-3.5 shrink-0" /> : <UserRound className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className="truncate">
        {test ? (set?.name ?? t({ id: "builder.test_values", message: "Test values" })) : picked.first_name || picked.email}
      </span>
    </SelectTrigger>
    <SelectContent position="popper" align="start">
      {people.length > 0 && (
        <SelectGroup>
          <SelectLabel>{t({ id: "builder.preview_people", message: "People it goes to" })}</SelectLabel>
          {people.map((x, i) => (
            <SelectItem key={i} value={`p:${i}`}>
              <span className="truncate">{[x.first_name, x.last_name].filter(Boolean).join(" ") || x.email}</span>
              {(x.first_name || x.last_name) && <span className="ml-1.5 text-xs text-muted-foreground">{x.email}</span>}
            </SelectItem>
          ))}
        </SelectGroup>
      )}
      {(sets.length > 0 || (test && !test.set)) && (
        <>
          {people.length > 0 && <SelectSeparator />}
          <SelectGroup>
            <SelectLabel>{t({ id: "builder.test_values", message: "Test values" })}</SelectLabel>
            {test && !test.set && <SelectItem value="typed">{t({ id: "builder.test_values.typed_short", message: "Typed by hand" })}</SelectItem>}
            {sets.map((x) => (
              <SelectItem key={x.id} value={`s:${x.id}`}>
                {x.name}
              </SelectItem>
            ))}
          </SelectGroup>
        </>
      )}
    </SelectContent>
    </Select>
  );
}
