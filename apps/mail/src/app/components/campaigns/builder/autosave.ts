import type { TemplateProblem } from "@/lib/campaigns/problems";
import type { BuilderStore, DesignState } from "./store";

/*
 * Saving a design a moment after its last change. One save at a time: the next waits for the answer to the one before,
 * then sends the design as it is by then, so an older design can never land after a newer one and replace it. A late
 * answer never marks a newer change saved; a save that failed is tried again, and why is said once, not at every try.
 * Pure, no React: hooks/autosave.ts starts it with the builder.
 */

export type SaveResult = { ok: true } | { ok: false; error: string };
export type Autosave = ReturnType<typeof createAutosave>;

/** How long after the last change it's saved, and how long before a save that failed is tried again. */
export const SAVE_AFTER = 800;
export const RETRY_AFTER = 4000;

export function createAutosave(store: BuilderStore, how: { save: (state: DesignState) => Promise<SaveResult>; problemsIn: (state: DesignState) => TemplateProblem[]; offline: () => string; onError: (error: string) => void }) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let round = 0;
  let told = "";
  /** The saves on their way, which the next one waits for; null when none is. */
  let queue: Promise<unknown> | null = null;

  const flush = (): Promise<boolean> => {
    // Nothing on its way: sent at once. Otherwise after the answer to the last one.
    const run = queue ? queue.then(send) : send();
    const mine = run.catch(() => {}).then(() => {
      if (queue === mine) queue = null;
    });
    queue = mine;
    return run;
  };

  const send = async (): Promise<boolean> => {
    const mine = ++round;
    const design = store.get().now;
    store.set({ saved: "saving" });
    let r: SaveResult;
    try {
      r = await how.save(design);
    } catch {
      r = { ok: false, error: how.offline() };
    }
    if (mine !== round) return r.ok;
    if (r.ok) {
      told = "";
      store.set({ problems: how.problemsIn(design), saved: store.get().now === design ? "saved" : "unsaved" });
      return true;
    }
    store.set({ saved: "failed" });
    if (told !== r.error) how.onError(r.error);
    told = r.error;
    clearTimeout(timer);
    timer = setTimeout(flush, RETRY_AFTER);
    return false;
  };

  return {
    /** Watches the design until stopped. */
    start() {
      let seen = store.get().now;
      const stop = store.subscribe(() => {
        const { now } = store.get();
        if (now === seen) return;
        seen = now;
        clearTimeout(timer);
        timer = setTimeout(flush, SAVE_AFTER);
        store.set({ saved: "unsaved" });
      });
      return () => {
        stop();
        clearTimeout(timer);
      };
    },
    /** Saves what's on screen now; true once it's saved. */
    saveNow() {
      clearTimeout(timer);
      return flush();
    },
  };
}
