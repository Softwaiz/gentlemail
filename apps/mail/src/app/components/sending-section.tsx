import { CircleAlert, ExternalLink, RefreshCw } from "lucide-react";
import { connectSesAction, disconnectSesAction, refreshSesAction } from "@/app/actions/sending";
import { ActionButton, ConfirmAction, FormDialog } from "@/app/components/action-form";
import { CopyButton } from "@/app/components/copy-button";
import { FormSelect } from "@/app/components/form-select";
import { PasswordInput } from "@/app/components/password-input";
import { Field, Section } from "@/app/components/section";
import { Alert, AlertDescription, AlertTitle } from "@/app/components/ui/alert";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import type { SesAccount } from "@/lib/ses";
import { SES_IAM_POLICY_JSON, SES_KEYS_DOCS } from "@/lib/ses-policy";
import { cn } from "@/lib/utils";
import { dateLocale, formatDate } from "@/lib/util";
import { plural, t } from "@lingui/core/macro";

const PRODUCTION_ACCESS = "https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html";

/**
 * How to make the keys, in the dialogs that ask for them: the IAM steps and the policy to paste, with Copy. The same
 * policy as in the docs (a test checks), so an error saying "give the keys the policy" points at something here.
 */
export function SesKeysHelp() {
  const step = "grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 text-sm leading-relaxed";
  const n = "flex size-5 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums text-muted-foreground";
  return (
    <section className="grid gap-3" aria-labelledby="ses-keys-help">
      <h3 id="ses-keys-help" className="text-sm font-semibold">{t({ id: "ses.help_title", message: "How to create the keys" })}</h3>
      <ol className="grid gap-2.5">
        <li className={step}>
          <span className={n} aria-hidden="true">1</span>
          <span>{t({ id: "ses.help_user", message: "In the AWS console, open IAM → Users → Create user. Name it gentlemail, without console access." })}</span>
        </li>
        <li className={step}>
          <span className={n} aria-hidden="true">2</span>
          <div className="grid min-w-0 gap-2">
            <span>{t({ id: "ses.help_policy", message: "On the user, Add permissions → Create inline policy → JSON, and paste this policy. It has everything GentleMail uses, nothing more." })}</span>
            <div className="relative min-w-0">
              <pre className="max-h-44 overflow-auto rounded-md border bg-muted/40 p-3 pr-20 font-mono text-xs leading-relaxed" data-testid="ses-policy">{SES_IAM_POLICY_JSON}</pre>
              <CopyButton text={SES_IAM_POLICY_JSON} className="absolute top-1.5 right-1.5 h-7 w-auto gap-1.5 bg-background px-2 text-xs" />
            </div>
          </div>
        </li>
        <li className={step}>
          <span className={n} aria-hidden="true">3</span>
          <span>{t({ id: "ses.help_key", message: "Then Security credentials → Create access key, for an application running outside AWS. Copy both keys: AWS shows the secret only once." })}</span>
        </li>
        <li className={step}>
          <span className={n} aria-hidden="true">4</span>
          <span>{t({ id: "ses.help_region", message: "Below, choose the region your SES is set up in: the AWS console shows it at the top right. Keys that work are refused in another region." })}</span>
        </li>
      </ol>
      <a href={SES_KEYS_DOCS} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 justify-self-start text-sm font-medium underline underline-offset-4 transition-colors hover:text-foreground/80">
        {t({ id: "ses.help_docs", message: "Every step, in the docs" })} <ExternalLink className="size-3.5" aria-hidden="true" />
      </a>
    </section>
  );
}

/** The keys' form, for connecting and for replacing them. The secret is never shown again once saved. */
function keyFields(regions: readonly string[], account: SesAccount | null) {
  return (
    <>
      <SesKeysHelp />
      <Field label={t({ id: "ses.region", message: "Region" })} hint={t({ id: "ses.region_hint", message: "Where your SES account is, as in the AWS console (eu-west-1, us-east-1…)." })}>
        <FormSelect name="region" options={regions.map((r) => ({ value: r, label: r }))} defaultValue={account?.region ?? "eu-west-1"} aria-label={t({ id: "ses.region", message: "Region" })} />
      </Field>
      <Field label={t({ id: "ses.access_key_id", message: "Access key ID" })}>
        <Input name="access_key_id" required autoComplete="off" spellCheck={false} className="font-mono" placeholder="AKIA…" />
      </Field>
      <Field label={t({ id: "ses.secret_access_key", message: "Secret access key" })} hint={t({ id: "ses.secret_hint_2", message: "Stored encrypted. Use keys made for GentleMail only, with the policy above." })}>
        <PasswordInput name="secret_access_key" required autoComplete="off" />
      </Field>
    </>
  );
}

/**
 * On Campaigns → Settings: the Amazon SES account campaigns are sent through. Props only, for stories.
 * `canConnect` is false when the Worker has no SETTINGS_KEY to encrypt the keys with.
 */
export function SendingSection({
  account,
  canConnect,
  regions,
  mailboxSends = 0,
}: {
  account: SesAccount | null;
  canConnect: boolean;
  regions: readonly string[];
  /** Messages mailboxes sent through SES this month, campaigns aside. */
  mailboxSends?: number;
}) {
  const num = (n: number) => n.toLocaleString(dateLocale());
  const connect = (
    <FormDialog
      trigger={<Button disabled={!canConnect}>{t({ id: "ses.connect", message: "Connect Amazon SES" })}</Button>}
      title={t({ id: "ses.connect", message: "Connect Amazon SES" })}
      description={t({ id: "ses.connect_hint", message: "GentleMail checks the keys with SES before saving them." })}
      action={connectSesAction}
      submitLabel={t({ id: "ses.connect_submit", message: "Check and connect" })}
    >
      {keyFields(regions, account)}
    </FormDialog>
  );
  return (
    <Section
      raised
      id="sending"
      title={t({ id: "ses.title", message: "Amazon SES" })}
      description={t({ id: "ses.description", message: "Campaigns and confirmation emails go out through your Amazon SES account, never through Cloudflare. So does the mail of mailboxes set to it, in Admin → Mailboxes." })}
      action={!account && connect}
    >
      <div className="grid gap-4">
        {!canConnect && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>{t({ id: "ses.no_key_title", message: "A secret is missing" })}</AlertTitle>
            <AlertDescription>
              {t({ id: "ses.no_key_body", message: "SES keys are stored encrypted with the SETTINGS_KEY secret, which this GentleMail doesn't have. Whoever runs it adds one, then SES can be connected." })}
            </AlertDescription>
          </Alert>
        )}

        {!account ? (
          canConnect && <p className="text-sm text-muted-foreground">{t({ id: "ses.not_connected_body", message: "Not connected. You'll need an AWS account with SES, an access key for GentleMail, and its region." })}</p>
        ) : (
          <>
            {!account.sendingEnabled ? (
              <Alert variant="destructive">
                <CircleAlert />
                <AlertTitle>{t({ id: "ses.paused_title", message: "AWS paused sending on this account" })}</AlertTitle>
                <AlertDescription>{t({ id: "ses.paused_body", message: "Usually after too many bounces or complaints. Nothing can be sent until it's resumed in the AWS console." })}</AlertDescription>
              </Alert>
            ) : (
              !account.production && (
                <Alert>
                  <CircleAlert />
                  <AlertTitle>{t({ id: "ses.sandbox_title", message: "In the SES sandbox" })}</AlertTitle>
                  <AlertDescription>
                    <p>{t({ id: "ses.sandbox_body", message: "New SES accounts only deliver to addresses verified in AWS, 200 a day. Ask AWS for production access before sending campaigns; it's usually granted quickly." })}</p>
                    <a href={PRODUCTION_ACCESS} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4">
                      {t({ id: "ses.sandbox_link", message: "Request production access" })}
                      <ExternalLink className="size-3.5" />
                    </a>
                  </AlertDescription>
                </Alert>
              )
            )}

            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
              {[
                [t({ id: "ses.region", message: "Region" }), <span className="font-mono">{account.region}</span>],
                [t({ id: "ses.access_key", message: "Access key" }), <span className="font-mono">{`…${account.keyEnd}`}</span>],
                [
                  t({ id: "ses.status", message: "Status" }),
                  <span className={cn("inline-flex items-center gap-1.5 font-medium", !account.sendingEnabled && "text-destructive")}>
                    <span className={cn("size-1.5 rounded-full", account.sendingEnabled && account.production ? "bg-unread" : account.sendingEnabled ? "bg-muted-foreground/60" : "bg-destructive")} />
                    {!account.sendingEnabled
                      ? t({ id: "ses.status_paused", message: "Paused by AWS" })
                      : account.production
                        ? t({ id: "ses.status_production", message: "Production" })
                        : t({ id: "ses.status_sandbox", message: "Sandbox" })}
                  </span>,
                ],
                [
                  t({ id: "ses.quota", message: "Limits" }),
                  <span className="tabular-nums">
                    {t({ id: "ses.quota_value", message: `${num(account.max24h)} a day · ${num(account.maxPerSecond)} a second` })}
                  </span>,
                ],
              ].map(([label, value], i) => (
                <div key={i} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="mt-0.5 truncate">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t({ id: "ses.sent_checked", message: `${num(account.sent24h)} sent in the last 24 hours · checked ${formatDate(account.checkedAt, true)}` })}
            </p>
            {mailboxSends > 0 && (
              <p className="-mt-3 text-xs text-muted-foreground tabular-nums">
                {t({ id: "ses.mailbox_sends", message: plural(mailboxSends, { one: "# message from mailboxes this month", other: "# messages from mailboxes this month" }) })}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <ActionButton action={refreshSesAction} args={[]} variant="outline" size="sm" disabled={!canConnect}>
                <RefreshCw /> {t({ id: "ses.check_again", message: "Check again" })}
              </ActionButton>
              <FormDialog
                trigger={
                  <Button variant="outline" size="sm" disabled={!canConnect}>
                    {t({ id: "ses.change_keys", message: "Change keys" })}
                  </Button>
                }
                title={t({ id: "ses.change_keys", message: "Change keys" })}
                description={t({ id: "ses.change_keys_hint", message: "The new keys are checked with SES before they replace the saved ones." })}
                action={connectSesAction}
                submitLabel={t({ id: "ses.connect_submit", message: "Check and connect" })}
              >
                {keyFields(regions, account)}
              </FormDialog>
              <ConfirmAction
                trigger={
                  <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
                    {t({ id: "ses.disconnect", message: "Disconnect" })}
                  </Button>
                }
                title={t({ id: "ses.disconnect_title", message: "Disconnect Amazon SES?" })}
                description={t({ id: "ses.disconnect_body", message: "GentleMail deletes the keys and can't send campaigns or confirmation emails until SES is connected again. Mailboxes set to SES send through Cloudflare meanwhile. Nothing changes at AWS: delete the keys there too if you won't use them." })}
                confirmLabel={t({ id: "ses.disconnect", message: "Disconnect" })}
                action={disconnectSesAction}
                args={[]}
              />
            </div>
          </>
        )}
      </div>
    </Section>
  );
}
