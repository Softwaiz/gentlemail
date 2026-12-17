"use client";

import { useState, useTransition } from "react";
import { navigate } from "rwsdk/client";
import { toast } from "sonner";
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
  AlertDialogTrigger,
} from "@/app/components/ui/alert-dialog";
import { Button } from "@/app/components/ui/button";
import { Checkbox } from "@/app/components/ui/checkbox";
import { Switch } from "@/app/components/ui/switch";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/app/components/ui/dialog";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

type Action<A extends unknown[], T> = (...args: A) => Promise<ActionResult<T>>;

/**
 * Runs a server action and handles its result the same way everywhere:
 * error → kept for the form, success → toast, then optional redirect.
 * The page itself re-renders with fresh data (that's what serverAction does).
 */
export function useServerAction<A extends unknown[], T>(
  action: Action<A, T>,
  opts: {
    onSuccess?: (r: Extract<ActionResult<T>, { ok: true }>) => void;
    /** Show errors as a toast instead of keeping them for a form. */
    toastErrors?: boolean;
  } = {},
) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (...args: A) =>
    start(async () => {
      setError(null);
      let r: ActionResult<T> | undefined;
      try {
        r = await action(...args);
      } catch {
        r = { ok: false, error: t({ id: "common.failed_connection_generic", message: "Something went wrong. Check your connection and try again." }) };
      }
      if (!r) return;
      if (!r.ok) {
        if (opts.toastErrors) toast.error(r.error);
        else setError(r.error);
        return;
      }
      if (r.message) toast.success(r.message);
      opts.onSuccess?.(r);
      if (r.redirect) await navigate(r.redirect);
    });
  return { run, pending, error, setError };
}

export function FormError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-2.5 text-sm font-medium text-destructive">
      {error}
    </p>
  );
}

/** A form that posts its FormData to a server action. Inputs keep their values when the action fails. */
export function ActionForm({
  action,
  children,
  className,
  submitLabel,
  footer,
}: {
  action: Action<[FormData], unknown>;
  children: React.ReactNode;
  className?: string;
  submitLabel?: string;
  footer?: React.ReactNode;
}) {
  const { run, pending, error } = useServerAction(action);
  return (
    <form
      className={cn("grid gap-5", className)}
      onSubmit={(e) => {
        e.preventDefault();
        run(new FormData(e.currentTarget));
      }}
    >
      {children}
      <FormError error={error} />
      {(submitLabel || footer) && (
        <div className="flex items-center gap-2">
          {submitLabel && (
            <Button type="submit" disabled={pending}>
              {pending ? t({ id: "common.saving", message: "Saving…" }) : submitLabel}
            </Button>
          )}
          {footer}
        </div>
      )}
    </form>
  );
}

/** Button that opens a dialog with a form; the form posts to a server action and the dialog closes on success. */
export function FormDialog({
  trigger,
  title,
  description,
  action,
  submitLabel,
  children,
  wide,
  open: openProp,
  onOpenChange,
}: {
  /** Leave it out when something else opens the dialog (a menu item): then pass `open` and `onOpenChange`. */
  trigger?: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  action: Action<[FormData], unknown>;
  submitLabel: string;
  children: React.ReactNode;
  wide?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (o: boolean) => {
    setOpenState(o);
    onOpenChange?.(o);
  };
  const { run, pending, error, setError } = useServerAction(action, { onSuccess: () => setOpen(false) });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
    >
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className={cn(wide && "sm:max-w-xl")}>
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            run(new FormData(e.currentTarget));
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {children}
          <FormError error={error} />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t({ id: "common.cancel", message: "Cancel" })}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? t({ id: "common.saving", message: "Saving…" }) : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Runs a server action with fixed arguments, e.g. "Send test event". */
export function ActionButton<A extends unknown[]>({
  action,
  args,
  children,
  ...props
}: {
  action: Action<A, unknown>;
  args: A;
  children: React.ReactNode;
} & Omit<React.ComponentProps<typeof Button>, "onClick" | "children">) {
  const { run, pending } = useServerAction(action, { toastErrors: true });
  return (
    <Button type="button" {...props} disabled={pending || props.disabled} onClick={() => run(...args)}>
      {children}
    </Button>
  );
}

/** "Type [name] to confirm", with the exact text in a box of its own, so it's clear where it starts and ends. A click selects all of it. */
function TypeToConfirm({ text }: { text: string }) {
  // The sentence in the reader's language, cut where the name goes.
  const confirmText = "\u0000";
  const [before, after = ""] = t({ id: "common.type_to_confirm", message: `Type ${confirmText} to confirm` }).split(confirmText);
  return (
    <span className="leading-7 font-normal">
      {before}
      <span className="rounded-md bg-foreground/10 box-decoration-clone px-1.5 py-0.5 font-semibold break-words text-foreground select-all">{text}</span>
      {after}
    </span>
  );
}

/** Asks for confirmation before running a destructive server action. */
export function ConfirmAction({
  trigger,
  title,
  description,
  confirmLabel,
  action,
  args,
  confirmText,
  option,
  onDone,
}: {
  trigger: React.ReactNode;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  // Loosely typed: with confirmText the typed text is appended to args.
  action: Action<any[], unknown>;
  args: unknown[];
  /** When set, the user must type this exact text to enable the button; it's passed as the last argument. */
  confirmText?: string;
  /** Something more the action can do, ticked or not: passed after everything else. */
  option?: { label: string; hint?: React.ReactNode; defaultChecked: boolean };
  /** Called once the action succeeded, for state the page keeps itself. */
  onDone?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [ticked, setTicked] = useState(!!option?.defaultChecked);
  const { run, pending, error } = useServerAction(action, {
    onSuccess: () => {
      setOpen(false);
      onDone?.();
    },
  });
  const blocked = confirmText !== undefined && typed.trim().toLowerCase() !== confirmText.toLowerCase();
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div>{description}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {confirmText !== undefined && (
          <label className="grid gap-1.5 text-sm font-medium">
            <TypeToConfirm text={confirmText} />
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </label>
        )}
        {option && (
          <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-foreground/4 p-3.5 text-sm transition-colors hover:bg-foreground/8">
            <Checkbox checked={ticked} onCheckedChange={(c) => setTicked(c === true)} className="mt-0.5" />
            <span>
              <span className="block font-medium">{option.label}</span>
              {option.hint && <span className="mt-0.5 block text-[13px] text-muted-foreground">{option.hint}</span>}
            </span>
          </label>
        )}
        <FormError error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t({ id: "common.cancel", message: "Cancel" })}</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending || blocked}
            variant="destructive"
            onClick={(e) => {
              e.preventDefault(); // keep it open until the action finishes
              run(...args, ...(confirmText !== undefined ? [typed] : []), ...(option ? [ticked] : []));
            }}
          >
            {pending ? t({ id: "common.working", message: "Working…" }) : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A switch that saves immediately through a server action called with (id, checked). */
export function ActionSwitch({
  action,
  id,
  checked,
  label,
}: {
  action: Action<[string, boolean], unknown>;
  id: string;
  checked: boolean;
  label: string;
}) {
  const { run, pending } = useServerAction(action, { toastErrors: true });
  return <Switch checked={checked} disabled={pending} aria-label={label} onCheckedChange={(v) => run(id, v)} />;
}
