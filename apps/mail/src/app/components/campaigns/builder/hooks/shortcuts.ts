import { useEffect } from "react";
import { useBuilder, useBuilderStore } from "../context";
import { selectedItem } from "../store";

/** Shortcuts: Escape lets go, Delete removes, ⌘/Ctrl+Z and ⇧ undo and redo, ⌘/Ctrl+D duplicates. Not while typing. */
export function useShortcuts() {
  const store = useBuilderStore();
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (document.querySelector("[role=dialog]")) return;
      const { actions } = store;
      const id = selectedItem(store.get())?.props.id;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z") (e.preventDefault(), e.shiftKey ? actions.redo() : actions.undo());
      else if (mod && key === "y") (e.preventDefault(), actions.redo());
      else if (mod && key === "d" && id) (e.preventDefault(), actions.duplicate(id));
      else if ((e.key === "Delete" || e.key === "Backspace") && id) (e.preventDefault(), actions.remove(id));
      else if (e.key === "Escape") actions.select(null);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [store]);
}

/** Leaving with a change not saved yet: the browser asks first. */
export function useLeaveWarning() {
  const saved = useBuilder((s) => s.saved === "saved");
  useEffect(() => {
    if (saved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saved]);
}
