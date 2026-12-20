"use client";

import { Hint } from "@/app/components/ui/tooltip";
import { Check, CloudOff, Loader2, Paperclip, Send, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { navigate } from "rwsdk/client";
import { toast } from "sonner";
import { sendMessage } from "@/app/actions/mail";
import { type DraftFields, type DraftResult, addDraftFiles, discardDraft, removeDraftFile, restoreDrafts, saveDraft } from "@/app/actions/drafts";
import { FormError } from "@/app/components/action-form";
import type { ActionResult } from "@/app/actions/guards";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/app/components/ui/alert-dialog";
import { offerToSave } from "@/app/components/contacts/save-recipients";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import type { DraftFile } from "@/lib/drafts";
import { type Addr, formatBytes } from "@/lib/util";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/** Where the composer's draft lives. Without it (stories of the form alone), nothing is saved. */
export type DraftPlace = {
  userId: string;
  mailboxId: string;
  /** null until the first save. */
  id: string | null;
  version: number | null;
  files: DraftFile[];
  mode: "reply" | "forward" | null;
  originalId: string | null;
  /** Several new messages can be written at once (panels): each keeps its own copy in the browser. */
  slot?: string;
};

export type SaveState = "idle" | "saving" | "saved" | "failed" | "conflict" | "deleted";

/** Where the composer is drawn: its own page, a panel docked at the bottom right, or inside a conversation. */
export type ComposerVariant = "page" | "panel" | "inline";

/** What a panel or conversation can ask of the composer it holds. */
export type ComposerApi = {
  /** Saves what isn't saved yet; the draft's id, or null if there's nothing worth keeping. */
  flush: () => Promise<string | null>;
};

/** Who a message went to and isn't in its mailbox's contacts. */
export type Unsaved = { mailboxId: string; people: Addr[] };

export type ComposeEvents = {
  /** Send was pressed: the panel steps aside while it goes. */
  onSending?: () => void;
  /** Sent: the result's message and where the sent message can be seen. */
  onSent?: (r: { message?: string; redirect?: string; unsaved?: Unsaved }) => void;
  onSendFailed?: (error: string) => void;
  onDiscarded?: () => void;
  onState?: (state: SaveState) => void;
  /** The draft has an id (first save) or no longer has one. */
  onDraftId?: (id: string | null) => void;
};

/** A pause in typing this long saves the draft. */
const SAVE_AFTER_MS = 1500;
/** Copies kept in the browser are forgotten after a week. */
const LOCAL_DAYS = 7;
const FILES_LIMIT = 25 * 1024 * 1024;

type Local = { fields: DraftFields; base: number | null; at: number };

const localKey = (p: DraftPlace, id: string | null) =>
  `gentlemail:draft:${p.userId}:${p.mailboxId}:${id ?? `new:${p.mode ?? "message"}:${p.originalId ?? ""}${p.slot ? `:${p.slot}` : ""}`}`;

function readLocal(key: string): Local | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null") as Local | null;
    if (!v || Date.now() - v.at > LOCAL_DAYS * 86_400_000) return null;
    return v;
  } catch {
    return null;
  }
}
function writeLocal(key: string, v: Local | null) {
  try {
    if (v) localStorage.setItem(key, JSON.stringify(v));
    else localStorage.removeItem(key);
  } catch {
    // Private browsing or a full storage: the server copy is what counts.
  }
}

/** What the form holds, as the draft keeps it. Gathering the data fills in the editor's HTML. */
function fieldsOf(form: HTMLFormElement): DraftFields {
  const data = new FormData(form);
  const s = (k: string) => String(data.get(k) ?? "");
  const hasSignature = !!form.querySelector('[name="signature"]');
  return { to: s("to"), cc: s("cc"), bcc: s("bcc"), subject: s("subject"), html: s("html"), body: s("body"), signature: hasSignature ? data.get("signature") === "on" : true };
}

/** Puts fields back into the form: inputs by name, the editor through its own event. */
function fillForm(form: HTMLFormElement, f: DraftFields) {
  for (const name of ["to", "cc", "bcc", "subject"] as const) {
    const el = form.elements.namedItem(name);
    if (el instanceof HTMLInputElement) el.value = f[name];
  }
  const sig = form.querySelector<HTMLButtonElement>('button[role="checkbox"]');
  if (sig && (sig.getAttribute("aria-checked") === "true") !== f.signature) sig.click();
  const html = form.querySelector<HTMLInputElement>('input[type="hidden"][name="html"]');
  if (html) html.dispatchEvent(new CustomEvent("composer:set-html", { detail: f.html || plainToHtml(f.body) }));
  const body = form.elements.namedItem("body");
  if (body instanceof HTMLTextAreaElement) body.value = f.body;
}

const plainToHtml = (text: string) =>
  text
    .split("\n")
    .map((l) => `<p>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;") || "<br>"}</p>`)
    .join("");

const same = (a: DraftFields | null, b: DraftFields | null) => JSON.stringify(a) === JSON.stringify(b);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wraps the compose fields; saves them as a draft while they change, and posts them to sendMessage. */
export function ComposeForm({
  children,
  discardHref,
  draft: place,
  variant = "page",
  api,
  events = {},
}: {
  children: React.ReactNode;
  discardHref: string;
  draft?: DraftPlace;
  variant?: ComposerVariant;
  api?: React.RefObject<ComposerApi | null>;
  events?: ComposeEvents;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [draftId, setDraftId] = useState(place?.id ?? null);
  const [files, setFiles] = useState<DraftFile[]>(place?.files ?? []);
  const [state, setState] = useState<SaveState>("idle");
  const [theirs, setTheirs] = useState<(DraftFields & { version: number }) | null>(null);
  const [uploading, setUploading] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mod, setMod] = useState("Ctrl+");
  useEffect(() => setMod(/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl+"), []);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [discarding, setDiscarding] = useState(false);

  // Mutable state the timers and page events read.
  // busy: a save or an upload is on its way; the next one waits for it, so both use the same draft.
  // latest: what the form held at the last change, still readable once the form is gone.
  const live = useRef({
    id: place?.id ?? null,
    version: place?.version ?? null,
    saved: null as DraftFields | null,
    latest: null as DraftFields | null,
    busy: false,
    again: false,
    sending: false,
    retry: 0,
  });
  /** Waits for the save or upload on its way, if any. */
  const settle = async () => {
    while (live.current.busy) await pause(50);
  };
  /** Waits its turn, then holds it: checked and taken in one step, so two uploads never both start. */
  const claim = async () => {
    while (live.current.busy) await pause(50);
    live.current.busy = true;
  };
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const ready = useRef(false);

  const [pending, startSend] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const on = useRef(events);
  on.current = events;

  const send = (data: FormData) =>
    startSend(async () => {
      setError(null);
      on.current.onSending?.();
      let r: ActionResult<Unsaved>;
      try {
        r = await sendMessage(data);
      } catch {
        r = { ok: false, error: t({ id: "common.failed_connection_generic", message: "Something went wrong. Check your connection and try again." }) };
      }
      if (!r.ok) {
        // A send that failed leaves the draft as it was: saving goes on.
        live.current.sending = false;
        setError(r.error);
        on.current.onSendFailed?.(r.error);
        return;
      }
      if (place) writeLocal(localKey(place, live.current.id), null);
      if (variant === "page") {
        if (r.message) toast.success(r.message, offerToSave(r.data));
        if (r.redirect) await navigate(r.redirect);
      } else on.current.onSent?.({ message: r.message, redirect: r.redirect, unsaved: r.data });
    });

  const adopt = useCallback(
    (id: string | null, version: number | null) => {
      if (!place) return;
      const was = live.current.id;
      live.current.id = id;
      live.current.version = version;
      setDraftId(id);
      if (id !== was) on.current.onDraftId?.(id);
      if (id !== was && variant !== "page") writeLocal(localKey(place, was), null);
      else if (id !== was) {
        // The address is the draft's from now on: a reload or a shared tab opens it.
        const url = new URL(location.href);
        for (const k of ["reply", "forward", "all", "to"]) url.searchParams.delete(k);
        if (id) url.searchParams.set("draft", id);
        else url.searchParams.delete("draft");
        history.replaceState(history.state, "", url);
        writeLocal(localKey(place, was), null);
      }
    },
    [place, variant],
  );

  const save = useCallback(
    async (force = false) => {
      const el = form.current;
      if (!place || !el || live.current.sending) return;
      if (live.current.busy) {
        live.current.again = true;
        return;
      }
      clearTimeout(timer.current);
      const fields = fieldsOf(el);
      if (!force && same(fields, live.current.saved)) return setState((s) => (s === "saving" ? "saved" : s));
      live.current.busy = true;
      setState("saving");
      let r: DraftResult;
      try {
        r = await saveDraft({ mailboxId: place.mailboxId, id: live.current.id, version: live.current.version, mode: place.mode, originalId: place.originalId, fields, force });
      } catch {
        r = { status: "error", error: "" };
      }
      live.current.busy = false;
      if (r.status === "saved") {
        live.current.saved = fields;
        live.current.retry = 0;
        adopt(r.id, r.version);
        writeLocal(localKey(place, r.id), null);
        setTheirs(null);
        setState("saved");
      } else if (r.status === "conflict") {
        setTheirs(r.theirs);
        setState("conflict");
        return;
      } else if (r.status === "deleted") {
        // Deleted from the Drafts list: nothing is saved until the writer says to keep it.
        setState("deleted");
        return;
      } else if (r.status === "gone") {
        // Sent or discarded in another window: what's here becomes a new draft.
        adopt(null, null);
        live.current.saved = null;
        live.current.again = true;
      } else {
        setState("failed");
        // The browser keeps its copy meanwhile; try again, less often each time.
        const wait = Math.min(30_000, 2000 * 2 ** live.current.retry++);
        timer.current = setTimeout(() => save(), wait);
        return;
      }
      if (live.current.again) {
        live.current.again = false;
        save();
      }
    },
    [place, adopt],
  );

  const changed = useCallback(() => {
    const el = form.current;
    // Before the page has settled (the editor filling itself in), nothing has changed yet.
    if (!place || !el || !ready.current || live.current.sending) return;
    const fields = fieldsOf(el);
    live.current.latest = fields;
    if (same(fields, live.current.saved)) return;
    writeLocal(localKey(place, live.current.id), { fields, base: live.current.version, at: Date.now() });
    if (state !== "conflict" && state !== "deleted") {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => save(), SAVE_AFTER_MS);
    }
  }, [place, save, state]);

  useEffect(() => {
    on.current.onState?.(state);
  }, [state]);

  // What the page opened with counts as saved: opening and closing a reply keeps no draft.
  useEffect(() => {
    const el = form.current;
    if (!place || !el) return;
    const initial = fieldsOf(el);
    live.current.saved = initial;
    ready.current = true;
    // A copy the browser kept that the server doesn't have yet (closed tab, lost connection, signed out).
    const local = readLocal(localKey(place, place.id));
    if (local && local.base === place.version && !same(local.fields, initial)) {
      fillForm(el, local.fields);
      timer.current = setTimeout(() => save(), 50);
    } else if (local) writeLocal(localKey(place, place.id), null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Leaving the page: save what's left, and warn while something isn't saved.
  useEffect(() => {
    if (!place) return;
    const unsaved = () => {
      const el = form.current;
      return !!el && !live.current.sending && !same(fieldsOf(el), live.current.saved);
    };
    const hide = () => {
      if (document.visibilityState === "hidden" && unsaved()) save();
    };
    const leave = (e: BeforeUnloadEvent) => {
      if (unsaved() || live.current.busy) e.preventDefault();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("beforeunload", leave);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("beforeunload", leave);
      clearTimeout(timer.current);
    };
  }, [place, save]);

  // Gone from the screen without Close (another page, a panel closed to make room, a new one on a
  // phone): what was typed since the last save is saved, as the composer promises.
  useEffect(() => {
    const at = live.current;
    return () => {
      if (!place || at.sending) return;
      void (async () => {
        await settle();
        const fields = at.latest;
        if (!fields || same(fields, at.saved)) return;
        try {
          const r = await saveDraft({ mailboxId: place.mailboxId, id: at.id, version: at.version, mode: place.mode, originalId: place.originalId, fields });
          if (r.status === "saved") writeLocal(localKey(place, at.id), null);
        } catch {
          // The browser keeps its copy.
        }
      })();
    };
    // Once, when the composer goes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (api)
    api.current = {
      flush: async () => {
        clearTimeout(timer.current);
        if (!place || live.current.sending) return live.current.id;
        await settle();
        await save();
        await settle();
        return live.current.id;
      },
    };

  const addFiles = async (list: File[]) => {
    if (!place || !list.length) return;
    setFileError(null);
    const total = [...files, ...list].reduce((n, f) => n + f.size, 0);
    if (total > FILES_LIMIT) return setFileError(t({ id: "errors.attachments_limit", message: "Attachments are limited to 25 MB in total." }));
    setUploading((n) => n + list.length);
    // The save on its way may be creating the draft: the files go on that one, not on a second.
    await claim();
    const data = new FormData();
    data.set("mailbox_id", place.mailboxId);
    data.set("draft_id", live.current.id ?? "");
    data.set("mode", place.mode ?? "");
    data.set("original", place.originalId ?? "");
    for (const f of list) data.append("files", f);
    let r: DraftResult;
    try {
      r = await addDraftFiles(data);
    } catch {
      r = { status: "error", error: t({ id: "drafts.upload_failed", message: "The file couldn't be added. Check your connection and try again." }) };
    }
    live.current.busy = false;
    setUploading((n) => n - list.length);
    if (r.status === "saved") {
      if (!live.current.id) adopt(r.id, r.version);
      setFiles(r.files ?? []);
    } else if (r.status === "error") setFileError(r.error);
    else if (r.status === "deleted") setState("deleted");
    else if (r.status === "gone") setFileError(t({ id: "drafts.gone", message: "This draft was sent or discarded in another window." }));
    // What was typed during the upload, and the files' draft, are saved now.
    live.current.again = false;
    if (r.status === "saved") save();
  };

  const removeFile = async (fileId: string) => {
    if (!place || !live.current.id) return;
    setFiles((fs) => fs.filter((f) => f.id !== fileId));
    try {
      const r = await removeDraftFile({ mailboxId: place.mailboxId, id: live.current.id, fileId });
      if (r.status === "saved") setFiles(r.files ?? []);
    } catch {
      setFileError(t({ id: "drafts.remove_failed", message: "The file couldn't be removed. Try again." }));
    }
  };

  const discard = async () => {
    if (!place) return void (location.href = discardHref);
    clearTimeout(timer.current);
    live.current.sending = true; // nothing more is saved
    setDiscarding(true);
    try {
      if (live.current.id) await discardDraft({ mailboxId: place.mailboxId, id: live.current.id });
    } catch {
      live.current.sending = false;
      setDiscarding(false);
      setConfirmDiscard(false);
      return setFileError(t({ id: "drafts.discard_failed", message: "The draft couldn't be discarded. Check your connection and try again." }));
    }
    writeLocal(localKey(place, live.current.id), null);
    writeLocal(localKey(place, null), null);
    if (variant === "page") await navigate(discardHref);
    else {
      setDiscarding(false);
      setConfirmDiscard(false);
      on.current.onDiscarded?.();
    }
  };

  const hasContent = () => {
    const el = form.current;
    if (!el) return false;
    const f = fieldsOf(el);
    return files.length > 0 || [f.to, f.cc, f.bcc, f.subject, f.body].some((v) => v.trim()) || /\S/.test(f.html.replace(/<[^>]*>/g, ""));
  };

  const total = files.reduce((n, f) => n + f.size, 0);
  return (
    <form
      ref={form}
      className={cn(variant === "panel" ? "flex min-h-0 flex-1 flex-col" : variant === "page" ? "overflow-hidden rounded-2xl bg-card shadow-[0_1px_2px_light-dark(#080b1012,#00000000)]" : "")}
      onSubmit={async (e) => {
        e.preventDefault();
        clearTimeout(timer.current);
        live.current.sending = true;
        const data = new FormData(e.currentTarget);
        // A first save on its way gives the draft its id: sending then deletes it, instead of leaving a copy.
        await settle();
        if (place) data.set("draft_id", live.current.id ?? "");
        send(data);
      }}
      onInput={changed}
      onChange={changed}
      onClick={(e) => {
        // The signature checkbox is a button: it changes on click.
        if (e.target instanceof Element && e.target.closest('button[role="checkbox"]')) setTimeout(changed, 0);
      }}
      // Enter in a field (To, Subject…) must not send the message: only the Send button does.
      onKeyDown={(e) => {
        // Ctrl+Enter (⌘+Enter on a Mac) sends, from anywhere in the message.
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          if (!pending && uploading === 0) e.currentTarget.requestSubmit();
          return;
        }
        if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type !== "file") e.preventDefault();
      }}
    >
      {place && <input type="hidden" name="draft_id" value={draftId ?? ""} />}
      <div className={cn(variant === "panel" && "min-h-0 flex-1 overflow-y-auto overscroll-contain")}>
      {state === "conflict" && theirs && (
        <div role="alert" className="flex flex-wrap items-center gap-3 border-b bg-amber-500/10 px-5 py-3 text-sm motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1">
          <span className="min-w-0 flex-1">
            {t({ id: "drafts.conflict", message: "This draft was changed in another window. Which version do you keep?" })}
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => save(true)}>
            {t({ id: "drafts.keep_mine", message: "This one" })}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const el = form.current;
              if (!el || !place) return;
              fillForm(el, theirs);
              live.current.version = theirs.version;
              live.current.saved = fieldsOf(el);
              writeLocal(localKey(place, live.current.id), null);
              setTheirs(null);
              setState("saved");
            }}
          >
            {t({ id: "drafts.keep_theirs", message: "The other one" })}
          </Button>
        </div>
      )}
      {state === "deleted" && (
        <div role="alert" className="flex flex-wrap items-center gap-3 border-b bg-amber-500/10 px-5 py-3 text-sm motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1">
          <span className="min-w-0 flex-1">{t({ id: "drafts.deleted_here", message: "This draft was deleted from Drafts. Nothing is saved until you keep it." })}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={async () => {
              if (!place || !live.current.id) return;
              try {
                await restoreDrafts({ mailboxId: place.mailboxId, ids: [live.current.id] });
              } catch {
                return setState("failed");
              }
              setState("saving");
              save(true);
            }}
          >
            {t({ id: "drafts.keep_it", message: "Keep it" })}
          </Button>
        </div>
      )}
      {children}
      {(files.length > 0 || uploading > 0) && (
        <ul className="mx-5 mb-4 flex flex-wrap gap-2" aria-label={t({ id: "drafts.files", message: "Attached files" })}>
          {files.map((f) => (
            <li key={f.id} className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95">
              <Badge variant="secondary" className="gap-1.5 pr-1 font-normal">
                <Paperclip className="size-3" /> {f.filename} ({formatBytes(f.size)})
                <button
                  type="button"
                  onClick={() => removeFile(f.id)}
                  aria-label={t({ id: "drafts.remove_file", message: `Remove ${f.filename}` })}
                  className="grid size-5 place-items-center rounded-sm transition-colors hover:bg-destructive/15 hover:text-destructive focus-visible:outline-2 focus-visible:outline-destructive"
                >
                  <X className="size-3" />
                </button>
              </Badge>
            </li>
          ))}
          {uploading > 0 && (
            <li>
              <Badge variant="outline" className="gap-1.5 font-normal">
                <Loader2 className="size-3 motion-safe:animate-spin" /> {t({ id: "drafts.uploading", message: "Adding…" })}
              </Badge>
            </li>
          )}
        </ul>
      )}
      {(error || fileError) && (
        <div className="grid gap-2 px-5 pb-4">
          <FormError error={error} />
          <FormError error={fileError} />
        </div>
      )}
      </div>
      <div className={cn("flex flex-wrap items-center gap-2 pt-2 pb-3", variant === "panel" ? "px-3" : "px-4")}>
        <Hint label={t({ id: "composer.attach", message: "Attach files" })}>
        <label
          className={cn(
            "inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-3 text-sm font-medium text-muted-foreground transition-[color,background-color,scale] hover:bg-foreground/8 hover:text-foreground focus-within:ring-2 focus-within:ring-ring/50 active:scale-95",
            // Only the icon in a panel: a circle, like the other icon buttons.
            variant === "panel" && "size-9 justify-center rounded-full p-0",
          )}
        >
          <Paperclip className="size-4" />
          <span className={cn(variant === "panel" && "sr-only")}>{t({ id: "composer.attach", message: "Attach files" })}</span>
          <input
            type="file"
            // Without a draft (the form alone), files go with the message as before.
            name={place ? undefined : "files"}
            multiple
            className="sr-only"
            onChange={(e) => {
              if (!place) return;
              const list = [...(e.target.files ?? [])];
              e.target.value = "";
              addFiles(list);
            }}
          />
        </label>
        </Hint>
        <span className={cn("min-w-0 truncate text-xs text-muted-foreground", variant === "panel" && "hidden")}>
          {files.length
            ? t({ id: "drafts.files_total", message: `${formatBytes(total)} of 25 MB` })
            : t({ id: "composer.files_limit", message: "Up to 25 MB in total" })}
        </span>
        <span className="flex-1" />
        {place && <SaveStatus state={state} />}
        <Hint label={t({ id: "composer.discard", message: "Discard" })}>
        <Button
          type="button"
          variant="ghost"
          disabled={discarding}
          onClick={() => (hasContent() ? setConfirmDiscard(true) : discard())}
          aria-label={t({ id: "composer.discard", message: "Discard" })}
          className={cn("rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive", variant === "panel" && "size-9 px-0")}
        >
          {variant === "panel" ? <Trash2 /> : t({ id: "composer.discard", message: "Discard" })}
        </Button>
        </Hint>
        <Hint label={t({ id: "composer.send", message: "Send" })} keys={`${mod}Enter`}>
          <Button type="submit" variant="raised" className="h-10 min-w-26 px-5" disabled={pending || uploading > 0}>
            <Send /> {pending ? t({ id: "composer.sending", message: "Sending…" }) : t({ id: "composer.send", message: "Send" })}
          </Button>
        </Hint>
      </div>
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t({ id: "drafts.discard_title", message: "Discard this message?" })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t({ id: "drafts.discard_body", message: "What you wrote and the files you added are deleted. This can't be undone." })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t({ id: "common.cancel", message: "Cancel" })}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={discarding}
              onClick={(e) => {
                e.preventDefault();
                discard();
              }}
            >
              {t({ id: "composer.discard", message: "Discard" })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

/** "Saved" or "Not saved, trying again", next to Send. Announced to screen readers when it changes. */
export function SaveStatus({ state }: { state: SaveState }) {
  const label =
    state === "saving"
      ? t({ id: "drafts.saving", message: "Saving…" })
      : state === "saved"
        ? t({ id: "drafts.saved", message: "Saved" })
        : state === "failed"
          ? t({ id: "drafts.not_saved", message: "Not saved, trying again" })
          : state === "conflict" || state === "deleted"
            ? t({ id: "drafts.not_saved_conflict", message: "Not saved" })
            : "";
  const Icon = state === "saving" ? Loader2 : state === "saved" ? Check : state === "idle" ? null : CloudOff;
  return (
    <span role="status" className={cn("inline-flex items-center gap-1.5 text-xs transition-colors", state === "failed" || state === "conflict" || state === "deleted" ? "text-destructive" : "text-muted-foreground")}>
      {Icon && <Icon className={cn("size-3.5", state === "saving" && "motion-safe:animate-spin", state === "saved" && "motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:fade-in-0")} aria-hidden="true" />}
      {label}
    </span>
  );
}
