import { saveNotificationPrefs, saveNotificationRule } from "@/app/actions/notifications";
import { ActionForm } from "@/app/components/action-form";
import { FormSelect } from "@/app/components/form-select";
import { type DeviceStory, type DeviceView, DevicesPanel, TimeZoneInput } from "@/app/components/push";
import { Field, Section } from "@/app/components/section";
import { PageHeader } from "@/app/components/shell-view";
import { Input } from "@/app/components/ui/input";
import { Switch } from "@/app/components/ui/switch";
import { Textarea } from "@/app/components/ui/textarea";
import type { NotificationPrefs, NotificationRule } from "@/lib/notifications";
import { t } from "@lingui/core/macro";

/*
 * The notifications page, drawn from what it's given (no database): stories pass made-up devices,
 * settings and mailboxes; NotificationsPage in notifications.tsx loads the real ones.
 */

export type NotificationsViewProps = {
  email: string;
  devices: DeviceView[];
  prefs: NotificationPrefs;
  mailboxes: { id: string; address: string; rule: NotificationRule }[];
  /** For stories: what the browser can do, instead of asking it. */
  story?: DeviceStory;
};

/** 1350 → "22:30". */
const hhmm = (m: number | null, fallback: string) =>
  m === null ? fallback : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function SwitchRow({ name, defaultChecked, title, hint }: { name: string; defaultChecked: boolean; title: string; hint: string }) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <Switch name={name} defaultChecked={defaultChecked} className="mt-0.5" />
      <span>
        <span className="font-medium">{title}</span>
        <span className="block text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

export function NotificationsView({ email, devices, prefs, mailboxes, story }: NotificationsViewProps) {
  const quiet = prefs.quietStart !== null && prefs.quietEnd !== null;
  const modes = [
    { value: "all", label: t({ id: "notify.mode_all", message: "Every new message" }) },
    { value: "important", label: t({ id: "notify.mode_important", message: "Only important messages" }) },
    { value: "none", label: t({ id: "notify.mode_none", message: "Nothing" }) },
  ];
  return (
    <>
      <PageHeader title={t({ id: "notify.title", message: "Notifications" })} sub={email} />
      <div className="grid gap-3">
        <Section
          raised
          title={t({ id: "notify.devices_title", message: "Devices" })}
          description={t({
            id: "notify.devices_body",
            message: "Turn notifications on from each phone or computer you use. Pause one here without losing it.",
          })}
        >
          <DevicesPanel devices={devices} story={story} />
        </Section>

        <Section
          raised
          title={t({ id: "notify.prefs_title", message: "On every device" })}
          description={t({ id: "notify.prefs_body", message: "What notifications show, and when they stay quiet." })}
        >
          <ActionForm action={saveNotificationPrefs} submitLabel={t({ id: "common.save", message: "Save" })}>
            <SwitchRow
              name="preview"
              defaultChecked={prefs.preview}
              title={t({ id: "notify.preview", message: "Show sender and subject" })}
              hint={t({
                id: "notify.preview_hint",
                message: "Off: notifications only say which mailbox has new mail, so nothing shows on a locked screen.",
              })}
            />
            <SwitchRow
              name="quiet"
              defaultChecked={quiet}
              title={t({ id: "notify.quiet", message: "Quiet hours" })}
              hint={t({ id: "notify.quiet_hint", message: "Only important messages notify during these hours, in your time zone." })}
            />
            <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
              <Field label={t({ id: "notify.quiet_from", message: "From" })}>
                <Input type="time" name="quiet_start" defaultValue={hhmm(prefs.quietStart, "22:00")} />
              </Field>
              <Field label={t({ id: "notify.quiet_to", message: "To" })}>
                <Input type="time" name="quiet_end" defaultValue={hhmm(prefs.quietEnd, "07:00")} />
              </Field>
            </div>
            <TimeZoneInput saved={prefs.timeZone} />
          </ActionForm>
        </Section>

        {mailboxes.map((m) => (
          <Section
          raised
            key={m.id}
            title={m.address}
            description={t({ id: "notify.mailbox_body", message: "What you're told about in this mailbox. Spam never notifies." })}
          >
            <ActionForm action={saveNotificationRule} submitLabel={t({ id: "common.save", message: "Save" })}>
              <input type="hidden" name="mailbox_id" value={m.id} />
              <Field label={t({ id: "notify.mode", message: "Notify me about" })}>
                <FormSelect name="mode" options={modes} defaultValue={m.rule.mode} className="sm:max-w-sm" />
              </Field>
              <Field
                label={t({ id: "notify.senders", message: "Important senders" })}
                hint={t({ id: "notify.senders_hint", message: "One per line: an address (jane@example.com) or a whole domain (@example.com)." })}
              >
                <Textarea name="senders" rows={3} defaultValue={m.rule.senders.join("\n")} />
              </Field>
              <Field
                label={t({ id: "notify.keywords", message: "Important words in the subject" })}
                hint={t({ id: "notify.keywords_hint", message: "One per line, such as invoice or urgent. Upper and lower case don't matter." })}
              >
                <Textarea name="keywords" rows={3} defaultValue={m.rule.keywords.join("\n")} />
              </Field>
              <SwitchRow
                name="replies"
                defaultChecked={m.rule.replies}
                title={t({ id: "notify.replies", message: "Replies are important" })}
                hint={t({ id: "notify.replies_hint", message: "A reply in a conversation this mailbox wrote in." })}
              />
            </ActionForm>
          </Section>
        ))}
      </div>
    </>
  );
}
