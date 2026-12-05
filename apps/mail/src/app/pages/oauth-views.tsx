import { AccessEditor, type AccessTargets, ListAccessEditor } from "@/app/components/key-dialog";
import { Button } from "@/app/components/ui/button";
import { AuthCard } from "./auth-views";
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
    <AuthCard title={t({ id: "oauth.title", message: "Connect an assistant" })} err={err}>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {shareableMail ? (
          <Trans id="oauth.intro">
            An app that calls itself <span className={strong}>“{clientName}”</span> wants to use mail as{" "}
            <span className={strong}>{userEmail}</span>. Choose what it may read, organize and send. You can disconnect it at any time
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
      <div className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm">
        <div className="text-xs text-muted-foreground">{t({ id: "oauth.given_to", message: "If you allow it, access is given to" })}</div>
        <div className="mt-1 break-all font-mono text-base font-semibold text-foreground">{dest.where}</div>
        <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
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
      <form method="post" className="mt-4 grid gap-4">
        {params.map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        {shareableMail && <AccessEditor targets={targets} initial={{}} allowAll={allowAll} />}
        {lists && <ListAccessEditor lists={lists} initial={{}} />}
        {!shareable && (
          <p className="text-sm text-muted-foreground">{t({ id: "oauth.nothing", message: "You can't open any mailbox yet, so there is nothing to share. Ask an admin." })}</p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button type="submit" name="decision" value="allow" size="lg" disabled={!shareable}>
            {t({ id: "oauth.allow", message: "Allow" })}
          </Button>
          <Button type="submit" name="decision" value="deny" size="lg" variant="outline">
            {t({ id: "common.cancel", message: "Cancel" })}
          </Button>
        </div>
      </form>
    </AuthCard>
  );
}
