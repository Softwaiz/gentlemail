"use client";

import { BuilderProvider } from "./context";
import { useImageJobs } from "./hooks/images";
import { useLeaveWarning, useShortcuts } from "./hooks/shortcuts";
import { EmailPreview } from "./preview";
import { BuilderShell } from "./shell";
import type { BuilderProps } from "./types";

/*
 * The email builder (PRD 36): a design and its words, changed in place, with undo and redo, saved a moment after each
 * change. It takes everything from its props (how to save, how to upload an image, where images load from), so the
 * campaign's page (campaign.tsx) and the made-up newsletter (demo.tsx, for stories) share it.
 *
 * How it's put together:
 * - store.ts: what the parts share, and every action that changes it. context.tsx: how they reach it.
 * - hooks/: the jobs, one each (drawing the email, images, saved blocks, test values, shortcuts); autosave.ts saves.
 * - The parts (top bar, panels, canvas, settings/) read what they show themselves; shell.tsx only places them.
 * - fields.tsx, logic.tsx and settings/blocks.tsx draw what they're given and say what changed, nothing else.
 *
 * Languages: one layout, the words per language. Writing in another language than the default changes only its words
 * (texts, button labels and links, alt text); everything else is shared, and changes for every language.
 */

export function Builder(props: BuilderProps) {
  return (
    <BuilderProvider {...props}>
      <Jobs />
      <BuilderShell />
      <EmailPreview />
    </BuilderProvider>
  );
}

/** What goes on whatever is shown. Here once: the settings can be drawn twice (the column, a phone's sheet). */
function Jobs() {
  useImageJobs();
  useShortcuts();
  useLeaveWarning();
  return null;
}
