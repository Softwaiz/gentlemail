import { startTransition, useDeferredValue, useEffect, useMemo, useState } from "react";
import { t } from "@lingui/core/macro";
import type { EmailDocument, Logic } from "@/lib/campaigns/document";
import { type EmailChecks, emailChecks } from "@/lib/campaigns/document/checks";
import { openFor } from "@/lib/campaigns/document/logic";
import { renderDocumentEmail } from "@/lib/campaigns/document/render";
import type { Person } from "@/lib/campaigns/render";
import { personOf } from "@/lib/campaigns/test-values";
import { useBuilder, useBuilderProps, useBuilderStore } from "../context";
import { branchLabel } from "../logic";
import { blockName } from "../panels";
import { logicOf } from "../store";

/* The email drawn from the design: on the canvas with the builder's marks, and as people get it. */

/** Who it's seen as: the person picked, or the test values. */
export function usePicked(): Person {
  const { people, person } = useBuilderProps();
  return people?.[useBuilder((s) => s.who)] ?? person;
}

/** The person the email is drawn for, a moment late: typing a test value never waits for the redraw. */
export function usePerson(): Person {
  const picked = usePicked();
  const test = useBuilder((s) => s.test);
  return useDeferredValue(useMemo(() => (test ? personOf(test.values, picked.email) : picked), [test, picked]));
}

/** The branch a logic block shows: the one opened by hand, else the one the person gets. */
export const openOf = (l: Logic, opened: Record<string, string>, person: Person) => (l.props.branches.some((b) => b.id === opened[l.props.id]) ? opened[l.props.id] : openFor(l, person).id);

/** What every drawing of the email starts from. */
function useDrawn() {
  const p = useBuilderProps();
  const language = useBuilder((s) => s.language);
  const footer = p.footers?.[language] ?? p.footer;
  return { imageUrl: p.imageUrl, draw: p.draw, subject: p.subject ?? "", preview: p.preview ?? "", language, footer };
}

/**
 * The design as the canvas draws it, a moment late: a key typed in a settings field shows in the field at once, and the
 * email follows when there's time, skipping the letters typed in between. Words typed on the canvas itself are on
 * screen already, in the editor (store.ts, `canvas`). Everything the canvas shows reads this, so a key never waits for it.
 */
export function useCanvasDoc(): EmailDocument {
  const store = useBuilderStore();
  const [doc, setDoc] = useState(() => store.get().canvas);
  // Taken as a transition, never inside the change that made it: reading it with useBuilder would draw the canvas
  // again inside each key, even to show the same email.
  useEffect(() => {
    const take = () => {
      const next = store.get().canvas;
      startTransition(() => setDoc(next));
    };
    take();
    return store.subscribe(take);
  }, [store]);
  return doc;
}

/**
 * The canvas's HTML: the email with a mark on each block, what's empty saying so, and logic blocks' tabs. From
 * useCanvasDoc: on a long email, putting the new email in the frame takes longer than a frame, and inside the key's own
 * work, typing stuttered.
 */
export function useCanvasHtml(): string {
  const { imageUrl, draw, subject, preview, language, footer } = useDrawn();
  const person = usePerson();
  const view = useCanvasDoc();
  const opened = useBuilder((s) => s.opened);
  const problems = useBuilder((s) => s.problems);
  const errors = useMemo(() => [...new Set(problems.flatMap((x) => (x.block ? [x.block] : [])))], [problems]);
  const logic = useMemo(() => {
    const tabs: Record<string, string> = {};
    const open: Record<string, string> = {};
    for (const l of logicOf(view)) {
      l.props.branches.forEach((b, i) => (tabs[b.id] = branchLabel(l, b, i)));
      open[l.props.id] = openOf(l, opened, person);
    }
    return {
      tabs,
      open,
      add: { If: t({ id: "builder.logic.add_else_if", message: "Else if" }), Switch: t({ id: "builder.logic.add_case", message: "Case" }) },
      addElse: { If: t({ id: "builder.logic.add_else", message: "Else" }), Switch: t({ id: "builder.logic.add_default", message: "Default" }) },
      gets: t({ id: "builder.logic.gets", message: `What ${person.first_name || person.email} gets` }),
    };
  }, [view, opened, person]);
  return useMemo(() => {
    const placeholders = {
      Text: t({ id: "builder.empty_text", message: "Empty text" }),
      Image: t({ id: "builder.empty_image", message: "No image yet" }),
      Button: t({ id: "builder.empty_button", message: "A button needs a label and a link" }),
      Divider: blockName("Divider"),
      Spacer: blockName("Spacer"),
      Video: t({ id: "builder.empty_video", message: "Paste a link to the video" }),
      Social: t({ id: "builder.empty_social", message: "Add icons and their links" }),
      Menu: t({ id: "builder.empty_menu", message: "Add links" }),
      Card: t({ id: "builder.empty_card", message: "Add an image, a heading or a text" }),
      Quote: t({ id: "builder.empty_quote", message: "Write what they said" }),
      Table: t({ id: "builder.empty_table", message: "Type in the cells" }),
      cell: t({ id: "builder.empty_cell", message: "Type here" }),
      Code: t({ id: "builder.empty_code", message: "Type the code" }),
      Event: t({ id: "builder.empty_event", message: "Give the event a title and a start" }),
      column: t({ id: "builder.empty_column", message: "Drop a block here" }),
      branch: t({ id: "builder.empty_branch", message: "Drop blocks here: they're shown only in this branch" }),
      email: t({ id: "builder.empty_email", message: "Your email is empty. Drag a block here, or pick one on the left." }),
    };
    return draw(renderDocumentEmail({ subject, preview, document: view, imageUrl, language, eventUrl: () => "#", marks: { placeholders, errors, logic } }, person, footer).html);
  }, [view, imageUrl, person, footer, subject, preview, draw, language, errors, logic]);
}

/** The email as people get it, without the builder's marks; drawn only while `on`. */
export function usePreviewHtml(on: boolean): string {
  const { imageUrl, draw, subject, preview, language, footer } = useDrawn();
  const person = usePerson();
  const view = useBuilder((s) => s.view);
  return useMemo(
    () => (on ? draw(renderDocumentEmail({ subject, preview, document: view, imageUrl, language, eventUrl: () => "#", viewUrl: "#" }, person, footer).html) : ""),
    [on, view, imageUrl, person, footer, subject, preview, draw, language],
  );
}

/** Before sending (phase 6): the email as it goes out, measured for Gmail's cut and its pictures' descriptions. Deferred, so typing never waits for it. */
export function useEmailChecks(): EmailChecks {
  const { imageUrl, subject, preview, language, footer } = useDrawn();
  const person = usePerson();
  const later = useDeferredValue(useBuilder((s) => s.view));
  return useMemo(
    () => emailChecks(later, renderDocumentEmail({ subject, preview, document: later, imageUrl, language, eventUrl: () => "#", viewUrl: "#" }, person, footer).html),
    [later, subject, preview, imageUrl, language, person, footer],
  );
}
