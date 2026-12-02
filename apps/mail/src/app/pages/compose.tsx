import { env } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { removeSenderRule, saveMailboxSettings } from "@/app/actions/mail";
import { ActionButton, ActionForm } from "@/app/components/action-form";
import { Composer } from "@/app/components/composer";
import { ToPanelButton } from "@/app/components/compose-dock";
import { Field, Section } from "@/app/components/section";
import { SignatureFields } from "@/app/components/signature-fields";
import { PageHeader, Shell } from "@/app/components/shell";
import { Input } from "@/app/components/ui/input";
import { Button } from "@/app/components/ui/button";
import { Bell } from "lucide-react";
import { missing } from "@/app/pages/errors";
import { redirect } from "@/app/http";
import type { SenderRule } from "@/lib/spam";
import { getMailboxForUser } from "@/lib/db";
import { loadComposer } from "@/lib/composer";
import { logoUrl, signatureLook } from "@/lib/signature";
import { formatDate } from "@/lib/util";
import { t } from "@lingui/core/macro";

export async function ComposePage(ri: RequestInfo) {
  const { params, ctx, request } = ri;
  const user = ctx.user!;
  const mailbox = await getMailboxForUser(user, params.mailboxId);
  if (!mailbox) return missing(ri, "mailbox");
  const url = new URL(request.url);
  const q = (k: string) => url.searchParams.get(k);
  const draftId = q("draft");
  const load = await loadComposer(user, mailbox, { draftId, reply: q("reply"), forward: q("forward"), all: q("all") === "1", to: q("to") });
  // Sent or discarded since the link was made. Not while the page is drawn again after Send, which
  // deleted it: the action's own redirect (to Sent, or the conversation) comes next.
  if (!load.ok) return ri.isAction ? <Shell user={user} mailboxId={mailbox.id}>{null}</Shell> : redirect(`/mb/${mailbox.id}/${draftId ? "drafts" : "inbox"}`);
  const data = load.data;
  // Reply opens the reply already being written in this conversation, rather than a second one.
  if (!draftId && data.draft.id) return redirect(`/mb/${mailbox.id}/compose?draft=${data.draft.id}`);

  return (
    <Shell user={user} mailboxId={mailbox.id}>
      <PageHeader
        title={
          data.mode === "reply"
            ? t({ id: "composer.title_reply", message: "Reply" })
            : data.mode === "forward"
              ? t({ id: "composer.title_forward", message: "Forward" })
              : t({ id: "composer.title_new", message: "New message" })
        }
      >
        <ToPanelButton mailboxId={mailbox.id} />
      </PageHeader>
      <div className="w-full max-w-5xl">
        <Composer data={data} userId={user.id} />
      </div>
    </Shell>
  );
}

/* ---------- Mailbox settings (signature, display name) ---------- */

export async function SettingsPage(ri: RequestInfo) {
  const { params, ctx } = ri;
  const user = ctx.user!;
  const mailbox = await getMailboxForUser(user, params.mailboxId);
  if (!mailbox) return missing(ri, "mailbox");
  const { results: rules } = await env.DB.prepare("SELECT * FROM sender_rules WHERE mailbox_id = ? ORDER BY created_at DESC")
    .bind(mailbox.id)
    .all<SenderRule>();
  const lists = [
    {
      kind: "block",
      title: t({ id: "settings.blocked", message: "Blocked senders" }),
      description: t({ id: "settings.blocked_body", message: "Their mail goes straight to spam. Added when you mark a conversation as spam." }),
      empty: t({ id: "settings.blocked_none", message: "Nobody blocked." }),
    },
    {
      kind: "allow",
      title: t({ id: "settings.trusted", message: "Trusted senders" }),
      description: t({ id: "settings.trusted_body", message: "Their mail always reaches the inbox. Added when you mark a conversation as not spam." }),
      empty: t({ id: "settings.trusted_none", message: "Nobody trusted yet." }),
    },
  ] as const;

  return (
    <Shell user={user} mailboxId={mailbox.id} folder="settings">
      <PageHeader title={t({ id: "settings.title", message: "Mailbox settings" })} sub={mailbox.address}>
        <Button variant="outline" size="sm" asChild>
          <a href={`/account/notifications?mailbox=${mailbox.id}`}>
            <Bell /> {t({ id: "settings.notifications", message: "Notifications" })}
          </a>
        </Button>
      </PageHeader>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title={t({ id: "settings.name_signature", message: "Name and signature" })}>
          <ActionForm action={saveMailboxSettings} submitLabel={t({ id: "common.save", message: "Save" })}>
            <input type="hidden" name="mailbox_id" value={mailbox.id} />
            <Field label={t({ id: "settings.sender_name", message: "Sender name" })} hint={t({ id: "settings.sender_name_hint", message: "Recipients see this next to the address." })}>
              <Input name="display_name" defaultValue={mailbox.display_name} required />
            </Field>
            <SignatureFields look={signatureLook(mailbox, logoUrl(mailbox))} />
          </ActionForm>
        </Section>

        <div className="grid content-start gap-6">
          {lists.map((l) => {
            const items = rules.filter((r) => r.kind === l.kind);
            return (
              <Section key={l.kind} title={l.title} description={l.description}>
                {items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{l.empty}</p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {items.map((r) => (
                      <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0 flex-1 truncate font-medium">{r.sender}</span>
                        <span className="text-xs text-muted-foreground">{formatDate(r.created_at)}</span>
                        <ActionButton variant="ghost" size="sm" className="h-7" action={removeSenderRule} args={[mailbox.id, r.id]}>
                          {t({ id: "common.remove", message: "Remove" })}
                        </ActionButton>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            );
          })}
        </div>
      </div>
    </Shell>
  );
}
