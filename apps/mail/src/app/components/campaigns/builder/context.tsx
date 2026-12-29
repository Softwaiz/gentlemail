"use client";

import { type ReactNode, createContext, use, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { t } from "@lingui/core/macro";
import { toast } from "sonner";
import { templateProblems } from "@/lib/campaigns/problems";
import { type Autosave, createAutosave } from "./autosave";
import { type BuilderState, type BuilderStore, type DesignState, createBuilderStore } from "./store";
import type { BuilderProps } from "./types";

/*
 * How the builder's parts reach what they share. BuilderProvider makes one store for the email open in it; a part reads
 * with useBuilder, which draws it again only when what it picked changes, and changes things with useBuilderActions.
 * What the builder was given (how to save, the lists' fields…) comes from useBuilderProps.
 */

type Shared = { store: BuilderStore; autosave: Autosave };
type Given = BuilderProps & { languages: string[]; defaultLanguage: string; draw: (html: string) => string };

const SharedContext = createContext<Shared | null>(null);
const GivenContext = createContext<Given | null>(null);

const asIs = (html: string) => html;

export function BuilderProvider({ children, ...props }: BuilderProps & { children: ReactNode }) {
  const defaultLanguage = props.defaultLanguage ?? "en";
  const given: Given = { ...props, defaultLanguage, languages: props.languages?.length ? props.languages : [defaultLanguage], draw: props.draw ?? asIs };
  const latest = useRef(given);
  latest.current = given;

  const [shared] = useState<Shared>(() => {
    // Mistakes in the Liquid of what was last saved (PRD 37): every language, against the lists' fields.
    const problemsIn = ({ doc, words }: DesignState) => {
      const p = latest.current;
      return templateProblems({
        document: doc,
        versions: p.languages.map((l) => ({ language: l, subject: "", preview: "", words: l === p.defaultLanguage || !words[l] ? null : JSON.stringify(words[l]) })),
        defaultLanguage: p.defaultLanguage,
        fields: p.fields.map((f) => f.key),
      });
    };
    const design = { doc: props.document, words: props.words ?? {} };
    const store = createBuilderStore({
      ...design,
      defaultLanguage,
      selected: props.initialSelected,
      device: props.initialDevice,
      sets: props.testSets,
      kept: props.savedBlocks,
      problems: problemsIn(design),
    });
    const autosave = createAutosave(store, {
      save: (state) => latest.current.save(state),
      problemsIn,
      offline: () => t({ id: "builder.save_offline", message: "The design couldn't be saved: check the connection." }),
      onError: (error) => toast.error(error),
    });
    return { store, autosave };
  });
  useEffect(() => shared.autosave.start(), [shared]);

  return (
    <SharedContext value={shared}>
      <GivenContext value={given}>{children}</GivenContext>
    </SharedContext>
  );
}

function useShared(): Shared {
  const shared = use(SharedContext);
  if (!shared) throw new Error("The builder's parts need a BuilderProvider around them");
  return shared;
}

/** The store itself, for the jobs in hooks/ that work after an answer comes back. Parts use the hooks below. */
export const useBuilderStore = () => useShared().store;
export const useAutosave = () => useShared().autosave;

/** Something of the shared state. `pick` returns a part of it as it is (or a plain value), never an object made on the spot. */
export function useBuilder<T>(pick: (state: BuilderState) => T): T {
  const { store } = useShared();
  const get = () => pick(store.get());
  return useSyncExternalStore(store.subscribe, get, get);
}

/** What changes the shared state. Always the same functions, so reading them never draws a part again. */
export const useBuilderActions = () => useShared().store.actions;

/** What the builder was given, its defaults filled in. */
export function useBuilderProps(): Given {
  const given = use(GivenContext);
  if (!given) throw new Error("The builder's parts need a BuilderProvider around them");
  return given;
}
