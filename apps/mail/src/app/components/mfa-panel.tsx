"use client";

import { Check, Copy, Download, KeyRound, ShieldCheck } from "lucide-react";
import { useState } from "react";
import {
  confirmMfaSetupAction,
  disableMfaAction,
  regenerateRecoveryCodesAction,
  startMfaSetupAction,
} from "@/app/actions/security";
import { FormDialog, FormError, useServerAction } from "@/app/components/action-form";
import { Button } from "@/app/components/ui/button";
import { CodeInput } from "@/app/components/ui/code-input";
import { Label } from "@/app/components/ui/label";
import { StepNumber } from "@/app/components/ui/step-number";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";

type Setup = { secret: string; qr: string; uri: string };

const CodeField = ({ id, recovery }: { id: string; recovery?: boolean }) => (
  <div className="grid gap-1.5">
    <Label htmlFor={id}>
      {recovery
        ? t({ id: "mfa.code_or_recovery", message: "Code from your app, or a recovery code" })
        : t({ id: "mfa.code", message: "Code from your app" })}
    </Label>
    <CodeInput id={id} recovery={recovery} className="max-w-72" />
  </div>
);

/**
 * Two-step verification for the signed-in person: set up (QR → first code →
 * recovery codes), new recovery codes, turn off. One component for every
 * state, so freshly made codes stay on screen while the page refreshes.
 */
export function MfaPanel({
  enabled,
  enabledAt,
  codesLeft,
  required,
  email,
  host,
  next,
}: {
  enabled: boolean;
  enabledAt: string | null;
  codesLeft: number;
  required: boolean;
  email: string;
  host: string;
  /** A page to go back to once the recovery codes are saved (two-step was required to open it). */
  next?: string;
}) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  const start = useServerAction(startMfaSetupAction, { onSuccess: (r) => r.data && setSetup(r.data) });
  const confirm = useServerAction(confirmMfaSetupAction, {
    onSuccess: (r) => {
      if (r.data) setCodes(r.data.codes);
      setSetup(null);
    },
  });

  if (codes) return <RecoveryCodes codes={codes} email={email} host={host} onDone={() => (next ? window.location.assign(next) : setCodes(null))} />;

  if (enabled) {
    return (
      <div className="grid gap-5">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-lime text-lime-ink">
            <ShieldCheck className="size-5" />
          </span>
          <div className="text-sm">
            <div className="text-[15px] font-semibold">
              {enabledAt ? t({ id: "mfa.on_since", message: `On since ${enabledAt}` }) : t({ id: "mfa.on", message: "On" })}
            </div>
            <div className="text-muted-foreground">
              {codesLeft <= 3
                ? t({ id: "mfa.on_body_low", message: `Signing in asks for a code from your authenticator app. ${codesLeft} of 10 recovery codes left: make new ones soon.` })
                : t({ id: "mfa.on_body", message: `Signing in asks for a code from your authenticator app. ${codesLeft} of 10 recovery codes left.` })}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <FormDialog
            trigger={
              <Button variant="secondary">
                <KeyRound /> {t({ id: "mfa.new_codes", message: "New recovery codes" })}
              </Button>
            }
            title={t({ id: "mfa.new_codes", message: "New recovery codes" })}
            description={t({ id: "mfa.new_codes_body", message: "Your current recovery codes stop working, and you get 10 new ones." })}
            action={async (form: FormData) => {
              const r = await regenerateRecoveryCodesAction(form);
              if (r?.ok && r.data) setCodes(r.data.codes);
              return r;
            }}
            submitLabel={t({ id: "mfa.make_codes", message: "Make new codes" })}
          >
            <CodeField id="regen-code" />
          </FormDialog>
          <FormDialog
            trigger={<Button variant="ghost-destructive">{t({ id: "mfa.turn_off", message: "Turn off" })}</Button>}
            title={t({ id: "mfa.turn_off_title", message: "Turn off two-step verification?" })}
            description={
              required
                ? t({
                    id: "mfa.turn_off_required",
                    message: "Your admin requires two-step verification, so you'll be asked to set it up again straight away. Use this to move it to a new phone.",
                  })
                : t({ id: "mfa.turn_off_body", message: "Signing in will only need your password." })
            }
            action={disableMfaAction}
            submitLabel={t({ id: "mfa.turn_off", message: "Turn off" })}
          >
            <CodeField id="off-code" recovery />
          </FormDialog>
        </div>
      </div>
    );
  }

  if (!setup) {
    return (
      <div className="grid gap-4">
        <p className="max-w-prose text-sm text-muted-foreground">
          {t({
            id: "mfa.intro",
            message:
              "After your password, signing in also asks for a 6-digit code from an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden or Authy. Someone who learns your password still can't get in.",
          })}
        </p>
        <div>
          <Button variant="raised" className="h-11 px-5" onClick={() => start.run()} disabled={start.pending}>
            <ShieldCheck /> {start.pending ? t({ id: "mfa.preparing", message: "Preparing…" }) : t({ id: "mfa.set_up", message: "Set up two-step verification" })}
          </Button>
        </div>
        <FormError error={start.error} />
      </div>
    );
  }

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        confirm.run(new FormData(e.currentTarget));
      }}
    >
      <ol className="grid gap-7 text-sm motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-300">
        <li className="flex gap-3">
          <StepNumber n={1} state="now" />
          <div className="grid min-w-0 flex-1 gap-4 pt-0.5">
            <span className="text-[15px] leading-6 font-semibold">{t({ id: "mfa.scan", message: "Scan this QR code with your authenticator app" })}</span>
            <div className="flex flex-wrap items-start gap-5">
              <img
                src={setup.qr}
                alt={t({ id: "mfa.qr_alt", message: "QR code for your authenticator app" })}
                width={180}
                height={180}
                className="rounded-2xl bg-white p-2 shadow-[0_0_0_1px_#080b1014,0_4px_12px_#080b1014]"
              />
              <div className="grid max-w-xs min-w-40 flex-1 gap-2 text-[13px] text-muted-foreground">
                <span>{t({ id: "mfa.no_scan", message: "Can't scan it? Choose “Enter a setup key” in the app and type:" })}</span>
                <code className="rounded-lg bg-foreground/6 px-2.5 py-1.5 font-mono break-all text-foreground select-all">{setup.secret}</code>
                <span>
                  <Trans id="mfa.key_hint">
                    Time-based, 6 digits. On a phone, you can also <a href={setup.uri} className="font-medium text-foreground underline underline-offset-4 hover:no-underline">open it in your app</a>.
                  </Trans>
                </span>
              </div>
            </div>
          </div>
        </li>
        <li className="flex gap-3">
          <StepNumber n={2} state="now" />
          <div className="grid min-w-0 flex-1 gap-3 pt-0.5">
            <label htmlFor="setup-code" className="text-[15px] leading-6 font-semibold">
              {t({ id: "mfa.enter", message: "Enter the 6-digit code the app shows" })}
            </label>
            <CodeInput id="setup-code" aria-invalid={confirm.error ? true : undefined} className="max-w-72" />
          </div>
        </li>
      </ol>
      <FormError error={confirm.error} />
      <div className="flex gap-2 pl-10">
        <Button type="submit" variant="raised" className="h-11 px-5" disabled={confirm.pending}>
          {confirm.pending ? t({ id: "mfa.checking", message: "Checking…" }) : t({ id: "mfa.turn_on", message: "Turn on" })}
        </Button>
        <Button type="button" variant="ghost" className="h-11" onClick={() => setSetup(null)}>
          {t({ id: "common.cancel", message: "Cancel" })}
        </Button>
      </div>
    </form>
  );
}

/** Shown once, right after they're made: download or copy, then confirm they're saved. */
function RecoveryCodes({ codes, email, host, onDone }: { codes: string[]; email: string; host: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const fileText = [
    t({ id: "mfa.file_title", message: `Recovery codes for ${email} on ${host}` }),
    t({ id: "mfa.file_made", message: `Made ${new Date().toISOString().slice(0, 10)}. Each code works once, in place of the code from your authenticator app.` }),
    "",
    ...codes,
    "",
  ].join("\n");

  const download = () => {
    const url = URL.createObjectURL(new Blob([fileText], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `recovery-codes-${host}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setSaved(true);
  };

  return (
    // data-codes: the page hides its own way out until they're saved.
    <div data-codes className="grid gap-5">
      <div>
        <div className="text-lg font-bold tracking-[-0.02em]">{t({ id: "mfa.save_codes", message: "Save your recovery codes" })}</div>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          {t({
            id: "mfa.save_codes_body",
            message:
              "If you lose your phone, each of these codes lets you sign in once. Keep them somewhere safe, like your password manager. This is the only time they're shown.",
          })}
        </p>
      </div>
      <ul className="grid max-w-md grid-cols-2 gap-x-6 gap-y-2 rounded-xl bg-field px-5 py-4 font-mono text-[15px] max-sm:px-4 max-sm:text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={saved ? "secondary" : "raised"} className="h-11" onClick={download}>
          <Download /> {t({ id: "mfa.download", message: "Download .txt" })}
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="h-11"
          onClick={() =>
            navigator.clipboard.writeText(codes.join("\n")).then(() => {
              setCopied(true);
              setSaved(true);
            })
          }
        >
          {copied ? <Check /> : <Copy />} {copied ? t({ id: "common.copied", message: "Copied" }) : t({ id: "common.copy", message: "Copy" })}
        </Button>
        <Button type="button" variant={saved ? "raised" : "ghost"} className="h-11" disabled={!saved} onClick={onDone} title={saved ? undefined : t({ id: "mfa.save_first", message: "Download or copy them first" })}>
          {t({ id: "mfa.saved", message: "I've saved them" })}
        </Button>
      </div>
    </div>
  );
}
