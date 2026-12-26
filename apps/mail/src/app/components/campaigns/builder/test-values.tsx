"use client";

import { FlaskConical, LoaderCircle, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { t } from "@lingui/core/macro";
import { builtInVariables } from "@/app/components/campaigns/variable-picker";
import { Button } from "@/app/components/ui/button";
import { IconButton } from "@/app/components/ui/icon-button";
import { Input } from "@/app/components/ui/input";
import { PopoverSheet } from "@/app/components/ui/popover-sheet";
import { Segmented } from "@/app/components/ui/segmented";
import { Textarea } from "@/app/components/ui/textarea";
import { cn } from "@/lib/utils";
import { type Shape, type TestValues, blankOf, checkValues, valueAt, withValue } from "@/lib/campaigns/test-values";
import { useBuilder } from "./context";
import { useTestValues } from "./hooks/test-values";

/*
 * Test values (PRD 37, amendment 2): the values the email is drawn with, typed by hand. A form made from what the
 * email reads (lists get rows), or the same values as JSON; kept with the campaign as named sets. hooks/test-values.ts
 * says what they are and applies them (the email is redrawn a moment later, so typing never waits); the panel draws.
 */

const appear = { duration: 0.22, ease: [0.22, 1, 0.36, 1] } as const;

export type TestValuesProps = {
  shape: Shape & { kind: "group" };
  values: TestValues;
  /** Labels of the lists' fields, by key. */
  labels: Record<string, string>;
  /** The campaign's languages: two or more add a choice of the one the values are in. */
  languages: string[];
  /** The values are in use (typed, or a set chosen), rather than the person's own. */
  active: boolean;
  /** The set in use, if any, and whether the values differ from it. */
  set: { name: string } | null;
  dirty: boolean;
  onChange: (values: TestValues) => void;
  /** Back to where they started: the set's values, or the person's. */
  onReset: () => void;
  /** Back to the person picked in "See it as". */
  onStop: () => void;
  /** Without these three, sets can't be kept (stories). Each answers an error, or null once done. */
  onSave?: () => Promise<string | null>;
  onSaveAs?: (name: string) => Promise<string | null>;
  onDelete?: () => Promise<string | null>;
};

/** The top bar's button, and the panel it opens next to it (a sheet on a phone). Its own open state: the bar is drawn twice. */
export function TestValuesButton() {
  const [open, setOpen] = useState(false);
  const active = useBuilder((s) => !!s.test);
  const label = t({ id: "builder.test_values", message: "Test values" });
  return (
    <PopoverSheet
      open={open}
      onOpenChange={setOpen}
      label={label}
      align="center"
      className="w-[400px]"
      anchor={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-pressed={active}
          onClick={() => setOpen((o) => !o)}
          className={cn("h-7 gap-1", active && "bg-violet/15 text-violet hover:bg-violet/20 hover:text-violet")}
        >
          <FlaskConical /> <span className="max-md:sr-only">{label}</span>
        </Button>
      }
    >
      <TestValues />
    </PopoverSheet>
  );
}

/** Only while the panel is open: what the email reads isn't worked out before. */
const TestValues = () => <TestValuesPanel {...useTestValues()} />;

const ownLabels = () => ({
  ...Object.fromEntries(builtInVariables().map((v) => [v.key, v.label])),
  language: t({ id: "builder.test_values.language", message: "Language" }),
});

export function TestValuesPanel(p: TestValuesProps) {
  const [mode, setMode] = useState<"form" | "json">("form");
  const [naming, setNaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labels = { ...ownLabels(), ...p.labels };
  const keys = Object.keys(p.shape.keys);
  const run = async (f?: () => Promise<string | null>) => {
    if (!f) return;
    setBusy(true);
    setError(null);
    const e = await f();
    setBusy(false);
    setError(e);
    if (!e) setNaming(null);
  };
  return (
    <div className="grid gap-3 p-4">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t({ id: "builder.test_values", message: "Test values" })}</p>
          <p className="truncate text-xs text-muted-foreground">
            {p.set
              ? p.dirty
                ? t({ id: "builder.test_values.changed", message: `${p.set.name}, changed` })
                : p.set.name
              : p.active
                ? t({ id: "builder.test_values.typed", message: "Typed by hand, not kept yet" })
                : t({ id: "builder.test_values.hint", message: "Type values to see the email with them." })}
          </p>
        </div>
        <Segmented
          size="sm"
          label={t({ id: "builder.test_values.mode", message: "Edit as" })}
          value={mode}
          onChange={setMode}
          options={[
            { value: "form", label: t({ id: "builder.test_values.form", message: "Form" }) },
            { value: "json", label: "JSON" },
          ]}
        />
      </div>

      {p.languages.length > 1 && (
        <Segmented
          size="sm"
          label={labels.language}
          value={typeof p.values.language === "string" && p.languages.includes(p.values.language) ? p.values.language : p.languages[0]}
          onChange={(l) => p.onChange({ ...p.values, language: l })}
          options={p.languages.map((l) => ({ value: l, label: l.toUpperCase() }))}
        />
      )}

      <div className="scrollbar-thin -mx-4 max-h-[min(55vh,480px)] overflow-y-auto px-4">
        {mode === "json" ? (
          <JsonEditor values={p.values} onChange={p.onChange} />
        ) : keys.length ? (
          <GroupFields shape={p.shape} path={[]} values={p.values} labels={labels} onChange={(path, v) => p.onChange(withValue(p.values, path, v))} />
        ) : (
          <p className="py-2 text-sm text-muted-foreground">
            {t({ id: "builder.test_values.none", message: "This email doesn't use anyone's details yet. Add a variable, a condition or a Repeat, and it shows here." })}
          </p>
        )}
      </div>

      <AnimatePresence initial={false}>
        {naming !== null && (
          <motion.form
            key="name"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0, transition: { duration: 0.14 } }}
            transition={appear}
            className="flex items-center gap-2 overflow-hidden"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => p.onSaveAs!(naming));
            }}
          >
            <Input
              variant="inset"
              value={naming}
              onChange={(e) => setNaming(e.target.value)}
              placeholder={t({ id: "builder.test_values.name_placeholder", message: "Pro in Paris, No orders…" })}
              aria-label={t({ id: "builder.test_values.name", message: "Name of the set" })}
              maxLength={60}
              autoFocus
              className="h-8 flex-1"
            />
            <Button type="submit" size="sm" variant="raised" disabled={!naming.trim() || busy}>
              {busy ? <LoaderCircle className="animate-spin" /> : <Save />} {t({ id: "builder.test_values.keep", message: "Keep" })}
            </Button>
            <IconButton size="sm" label={t({ id: "common.cancel", message: "Cancel" })} onClick={() => setNaming(null)}>
              <X />
            </IconButton>
          </motion.form>
        )}
      </AnimatePresence>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {p.onSave && p.set && p.dirty && (
          <Button type="button" size="xs" variant="surface" disabled={busy} onClick={() => void run(p.onSave)}>
            <Save /> {t({ id: "builder.test_values.save", message: `Save ${p.set.name}` })}
          </Button>
        )}
        {p.onSaveAs && p.active && naming === null && (
          <Button type="button" size="xs" variant="surface" onClick={() => setNaming("")}>
            <Plus /> {t({ id: "builder.test_values.save_as", message: "Keep as a set" })}
          </Button>
        )}
        {p.active && (
          <Button type="button" size="xs" variant="ghost" onClick={p.onReset} disabled={!p.dirty && !!p.set}>
            <RotateCcw /> {t({ id: "builder.test_values.reset", message: "Reset" })}
          </Button>
        )}
        <span className="flex-1" />
        {p.onDelete && p.set && (
          <Button type="button" size="xs" variant="ghost-destructive" disabled={busy} onClick={() => void run(p.onDelete)}>
            <Trash2 /> {t({ id: "builder.test_values.delete", message: "Delete set" })}
          </Button>
        )}
        {p.active && (
          <Button type="button" size="xs" variant="ghost" onClick={p.onStop}>
            {t({ id: "builder.test_values.stop", message: "Stop" })}
          </Button>
        )}
      </div>
    </div>
  );
}

type Change = (path: (string | number)[], value: unknown) => void;

const shown = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** One input per value of a group, a box per group in it, rows per list. */
function GroupFields({ shape, path, values, labels, onChange }: { shape: Shape & { kind: "group" }; path: (string | number)[]; values: TestValues; labels: Record<string, string>; onChange: Change }) {
  return (
    <div className="grid gap-2.5">
      {Object.entries(shape.keys).map(([key, s]) => {
        const at = [...path, key];
        const label = (path.length === 0 && labels[key]) || key;
        if (s.kind === "value") return <ValueField key={key} label={label} code={key} value={valueAt(values, at)} onChange={(v) => onChange(at, v)} />;
        if (s.kind === "group")
          return (
            <fieldset key={key} className="grid gap-2 rounded-xl bg-foreground/[0.04] p-3">
              <legend className="float-left mb-1 text-xs font-medium text-muted-foreground">{label}</legend>
              <GroupFields shape={s} path={at} values={values} labels={labels} onChange={onChange} />
            </fieldset>
          );
        return <ListField key={key} label={label} item={s.item} path={at} values={values} labels={labels} onChange={onChange} />;
      })}
    </div>
  );
}

function ValueField({ label, code, value, onChange }: { label: string; code: string; value: unknown; onChange: (v: string) => void }) {
  const nested = value !== null && typeof value === "object";
  return (
    <label className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] items-center gap-2">
      <span className="truncate text-xs text-muted-foreground" title={code}>
        {label}
      </span>
      <Input variant="inset" className="h-8 text-sm" value={shown(value)} readOnly={nested} title={nested ? t({ id: "builder.test_values.nested", message: "Change it as JSON" }) : undefined} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** A list: its items as rows that slide in and out, a new one with blanks for what an item has. */
function ListField({ label, item, path, values, labels, onChange }: { label: string; item: Shape; path: (string | number)[]; values: TestValues; labels: Record<string, string>; onChange: Change }) {
  const reduced = useReducedMotion();
  const raw = valueAt(values, path);
  const rows = Array.isArray(raw) ? raw : [];
  return (
    <div className="grid gap-1.5">
      <p className="text-xs text-muted-foreground">
        {label} <span className="tabular-nums">· {rows.length}</span>
      </p>
      <AnimatePresence initial={false}>
        {rows.map((row, i) => (
          <motion.div
            key={i}
            layout={reduced ? false : "position"}
            initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0, transition: { duration: 0.15 } }}
            transition={appear}
            className="overflow-hidden"
          >
            <div className="flex items-start gap-1.5 rounded-xl bg-foreground/[0.04] p-2">
              <div className="min-w-0 flex-1">
                {item.kind === "group" ? (
                  <GroupFields shape={item} path={[...path, i]} values={values} labels={labels} onChange={onChange} />
                ) : item.kind === "value" ? (
                  <Input variant="inset" className="h-8 text-sm" aria-label={`${label} ${i + 1}`} value={shown(row)} onChange={(e) => onChange([...path, i], e.target.value)} />
                ) : (
                  <p className="py-1.5 text-xs text-muted-foreground">{t({ id: "builder.test_values.nested", message: "Change it as JSON" })}</p>
                )}
              </div>
              <IconButton size="sm" label={t({ id: "builder.test_values.remove_row", message: `Remove item ${i + 1}` })} onClick={() => onChange([...path, i], undefined)} className="hover:bg-destructive/10 hover:text-destructive">
                <X />
              </IconButton>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
      <Button type="button" size="xs" variant="ghost" className="justify-self-start" onClick={() => onChange([...path, rows.length], blankOf(item))}>
        <Plus /> {t({ id: "builder.test_values.add_row", message: "Item" })}
      </Button>
    </div>
  );
}

/** The values as JSON: what reads is used at once; a mistake is said in place, and the email keeps the last good values. */
function JsonEditor({ values, onChange }: { values: TestValues; onChange: (v: TestValues) => void }) {
  const [draft, setDraft] = useState(() => JSON.stringify(values, null, 2));
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid gap-1.5">
      <Textarea
        value={draft}
        spellCheck={false}
        aria-label={t({ id: "builder.test_values.json", message: "Test values as JSON" })}
        aria-invalid={!!error}
        className="min-h-56 font-mono text-xs"
        onChange={(e) => {
          setDraft(e.target.value);
          let parsed: unknown;
          try {
            parsed = JSON.parse(e.target.value);
          } catch {
            setError(t({ id: "builder.test_values.json_error", message: "This isn't JSON yet: the email shows the last values that were." }));
            return;
          }
          const c = checkValues(parsed);
          if (!c.ok) {
            setError(
              c.error === "too_big"
                ? t({ id: "builder.test_values.too_big", message: "Test values are kept up to 64 KB: remove some." })
                : c.error === "too_deep"
                  ? t({ id: "builder.test_values.too_deep", message: "Values can be nested 8 levels deep at most." })
                  : t({ id: "builder.test_values.not_object", message: "These values can't be read: they must be a JSON object." }),
            );
            return;
          }
          setError(null);
          onChange(c.values);
        }}
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
