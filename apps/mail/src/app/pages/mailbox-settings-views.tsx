import { removeSenderRule, saveMailboxSettings } from "@/app/actions/mail";
import { ActionButton, ActionForm } from "@/app/components/action-form";
import { PageTabs } from "@/app/components/page-tabs";
import { Field, Section } from "@/app/components/section";
import { SignatureFields } from "@/app/components/signature-fields";
import { Input } from "@/app/components/ui/input";
import { formatDate } from "@/lib/util";
import { t } from "@lingui/core/macro";

/* Mailbox settings, for the people who use the mailbox: its tabs. Props only, for stories. */

/** Each its own address: /mb/:id/settings, then /blocked and /trusted. */
export type MailboxSettingsTab = "signature" | "blocked" | "trusted";

export function MailboxSettingsTabs({ id, tab, blocked, trusted }: { id: string; tab: MailboxSettingsTab; blocked: number; trusted: number }) {
  const base = `/mb/${id}/settings`;
  return (
    <PageTabs
      className="mb-6"
      label={t({ id: "settings.sections", message: "Mailbox settings sections" })}
      tabs={[
        { href: base, label: t({ id: "settings.name_signature", message: "Name and signature" }), active: tab === "signature" },
        { href: `${base}/blocked`, label: t({ id: "settings.blocked", message: "Blocked senders" }), count: blocked, active: tab === "blocked" },
        { href: `${base}/trusted`, label: t({ id: "settings.trusted", message: "Trusted senders" }), count: trusted, active: tab === "trusted" },
      ]}
    />
  );
}

export function NameSignatureView({ id, name, look }: { id: string; name: string; look: React.ComponentProps<typeof SignatureFields>["look"] }) {
  return (
    <Section raised title={t({ id: "settings.name_signature", message: "Name and signature" })}>
      <ActionForm action={saveMailboxSettings} submitLabel={t({ id: "common.save", message: "Save" })}>
        <input type="hidden" name="mailbox_id" value={id} />
        <Field label={t({ id: "settings.sender_name", message: "Sender name" })} hint={t({ id: "settings.sender_name_hint", message: "Recipients see this next to the address." })}>
          <Input name="display_name" defaultValue={name} required />
        </Field>
        <SignatureFields look={look} />
      </ActionForm>
    </Section>
  );
}

export function SenderRulesView({ id, kind, rules }: { id: string; kind: "blocked" | "trusted"; rules: { id: string; sender: string; created_at: number }[] }) {
  const words =
    kind === "blocked"
      ? {
          title: t({ id: "settings.blocked", message: "Blocked senders" }),
          description: t({ id: "settings.blocked_body", message: "Their mail goes straight to spam. Added when you mark a conversation as spam." }),
          empty: t({ id: "settings.blocked_none", message: "Nobody blocked." }),
        }
      : {
          title: t({ id: "settings.trusted", message: "Trusted senders" }),
          description: t({ id: "settings.trusted_body", message: "Their mail always reaches the inbox. Added when you mark a conversation as not spam." }),
          empty: t({ id: "settings.trusted_none", message: "Nobody trusted yet." }),
        };
  return (
    <Section raised title={words.title} description={words.description}>
      {rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">{words.empty}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{r.sender}</span>
              <span className="text-xs text-muted-foreground">{formatDate(r.created_at)}</span>
              <ActionButton variant="ghost" size="sm" className="h-7" action={removeSenderRule} args={[id, r.id]}>
                {t({ id: "common.remove", message: "Remove" })}
              </ActionButton>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
