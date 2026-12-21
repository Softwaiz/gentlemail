import { ShieldAlert } from "lucide-react";
import { AccessEditor, type AccessTargets, ListAccessEditor } from "@/app/components/connections/key-dialog";
import { appName } from "@/app/components/brand";
import { ConnectArt } from "@/app/components/connections/connect-art";
import { Button } from "@/app/components/ui/button";
import { AuthCard } from "../auth/views";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";

/** Consent markup is props-only; the page loads and validates the OAuth request. */
export function AuthorizeView({ clientName, userEmail, targets, allowAll, lists, params, dest, err }: {
  clientName: string; userEmail: string; targets: AccessTargets; allowAll: boolean;
  lists: { id: string; name: string }[] | null; params: [string, string][];
  dest: { where: string; note: string; site: boolean }; err?: string | null;
}) {
  const shareableMail = allowAll || targets.domains.length > 0 || targets.mailboxes.length > 0;
  const shareable = shareableMail || !!lists;
  const strong = "font-medium text-foreground";
  return (
    <AuthCard wide art={<ConnectArt from={clientName} to={appName()} />} title={t({ id: "oauth.title", message: "Connect an assistant" })} err={err}>
      <p className="text-[15px] leading-relaxed text-muted-foreground">
        {shareableMail ? (
          <Trans id="oauth.intro">
            An app that calls itself <span className={strong}>“{clientName}”</span> wants to use mail as{" "}
            <span className={strong}>{userEmail}</span>. Choose what it may do in each mailbox. You can disconnect it at any time
            under Security.
          </Trans>
        ) : (
          <Trans id="oauth.intro_lists">
            An app that calls itself <span className={strong}>“{clientName}”</span> wants to use your lists as{" "}
            <span className={strong}>{userEmail}</span>. Choose which lists it may read and add people to. You can disconnect it at any
            time under Security.
          </Trans>
        )}
      </p>
      {/* Anyone can register an app under any name, so the address is what to check. */}
      <div className="mt-5 flex gap-3 rounded-xl bg-amber-500/12 p-4 text-sm">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
        <div className="min-w-0">
        <div className="text-[13px] text-muted-foreground">{t({ id: "oauth.given_to", message: "If you allow it, access is given to" })}</div>
        <div className="mt-0.5 font-mono text-lg font-semibold break-all text-foreground">{dest.where}</div>
        <div className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
          {dest.note}{" "}
          {dest.site
            ? t({
                id: "oauth.check_site",
                message: "The app picks its own name, so check this address instead: for Claude it is the website claude.ai. If you didn't just start connecting an assistant yourself, choose Cancel.",
              })
            : t({
                id: "oauth.check",
                message: "The app picks its own name, so check this address instead. If you didn't just start connecting an assistant yourself, choose Cancel.",
              })}
        </div>
        </div>
      </div>
      <form method="post" className="mt-6 grid gap-6">
        {params.map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        {shareableMail && <AccessEditor targets={targets} initial={{}} allowAll={allowAll} />}
        {lists && <ListAccessEditor lists={lists} initial={{}} />}
        {!shareable && (
          <p className="text-sm text-muted-foreground">{t({ id: "oauth.nothing", message: "You can't open any mailbox yet, so there is nothing to share. Ask an admin." })}</p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Button type="submit" name="decision" value="allow" variant="raised" className="h-11 text-[15px]" disabled={!shareable}>
            {t({ id: "oauth.allow", message: "Allow" })}
          </Button>
          <Button type="submit" name="decision" value="deny" variant="secondary" className="h-11 text-[15px]">
            {t({ id: "common.cancel", message: "Cancel" })}
          </Button>
        </div>
      </form>
    </AuthCard>
  );
}
