import { useDeferredValue, useMemo } from "react";
import { t } from "@lingui/core/macro";
import { shapeOf, valuesOf } from "@/lib/campaigns/test-values";
import { useBuilder, useBuilderProps, useBuilderStore } from "../context";
import type { BuilderState } from "../store";
import type { TestValuesProps } from "../test-values";
import type { TestChoice } from "../types";
import { usePicked } from "./email";

/* Test values (PRD 37, amendment 2): the values the email is seen with, typed by hand or a kept set, perhaps changed since. */

/** The kept set in use, and whether the values were changed since. */
export function chosenSet({ test, sets }: Pick<BuilderState, "test" | "sets">) {
  const set = test?.set ? (sets.find((x) => x.id === test.set) ?? null) : null;
  return { set, dirty: !!test && (!set || JSON.stringify(set.values) !== JSON.stringify(test.values)) };
}

/** What Send a test uses: the set when it's as kept, else the values; nothing when it's seen as a person. */
export function testChoice(s: BuilderState): TestChoice | undefined {
  if (!s.test) return undefined;
  const { set, dirty } = chosenSet(s);
  return set && !dirty ? { set: set.id, name: set.name } : { values: s.test.values, name: t({ id: "builder.test_values", message: "Test values" }) };
}

/** Sees the email with some values: in a language the campaign is written in, its words too, as a person's would. */
export function useApplyValues() {
  const { actions } = useBuilderStore();
  const { languages } = useBuilderProps();
  return (values: TestValuesProps["values"], set: string | null) => {
    const l = values.language;
    actions.seeTest(values, set, typeof l === "string" && languages.includes(l) ? l : undefined);
  };
}

/** Everything the test values' panel shows and does. */
export function useTestValues(): TestValuesProps {
  const store = useBuilderStore();
  const p = useBuilderProps();
  const picked = usePicked();
  const apply = useApplyValues();
  const test = useBuilder((s) => s.test);
  const sets = useBuilder((s) => s.sets);
  const language = useBuilder((s) => s.language);
  // What the email reads from a person: from the design a moment after it changes.
  const later = useDeferredValue(useBuilder((s) => s.view));
  const shape = useMemo(() => shapeOf(later, [{ language, subject: p.subject ?? "", preview: p.preview ?? "", words: null }], language), [later, language, p.subject, p.preview]);
  const { set, dirty } = chosenSet({ test, sets });
  const { saveTestSet, deleteTestSet } = p;
  return {
    shape,
    values: test?.values ?? valuesOf(picked),
    labels: Object.fromEntries(p.fields.map((f) => [f.key, f.label])),
    languages: p.languages,
    active: !!test,
    set,
    dirty,
    onChange: (values) => apply(values, test?.set ?? null),
    onReset: () => (set ? apply(set.values, set.id) : store.actions.stopTest()),
    onStop: () => store.actions.stopTest(),
    ...(saveTestSet &&
      test && {
        ...(set && {
          onSave: async () => {
            const r = await saveTestSet({ id: set.id, name: set.name, values: test.values });
            if (!r.ok) return r.error;
            store.set({ sets: store.get().sets.map((x) => (x.id === r.set.id ? r.set : x)) });
            return null;
          },
        }),
        onSaveAs: async (name: string) => {
          const r = await saveTestSet({ name, values: test.values });
          if (!r.ok) return r.error;
          store.set({ sets: [...store.get().sets, r.set] });
          store.actions.seeTest(r.set.values, r.set.id);
          return null;
        },
      }),
    ...(deleteTestSet &&
      set && {
        onDelete: async () => {
          const r = await deleteTestSet(set.id);
          if (!r.ok) return t({ id: "builder.test_values.set_gone", message: "This set no longer exists." });
          store.set({ sets: store.get().sets.filter((x) => x.id !== set.id) });
          store.actions.stopTest();
          return null;
        },
      }),
  };
}
