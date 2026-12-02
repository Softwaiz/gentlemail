import type { RequestInfo } from "rwsdk/worker";
import { Shell } from "@/app/components/shell";
import { listMailboxAddressesForUser } from "@/lib/db";
import { DEFAULT_RULE, getPrefs, getRules, listDevices } from "@/lib/notifications";
import { formatDate } from "@/lib/util";
import { NotificationsView } from "./notifications-views";

/* ---------- /account/notifications: the signed-in person's devices and what they're told about ---------- */

export async function NotificationsPage({ ctx, request }: RequestInfo) {
  const user = ctx.user!;
  const [devices, prefs, rules, mailboxes] = await Promise.all([listDevices(user.id), getPrefs(user.id), getRules(user.id), listMailboxAddressesForUser(user)]);
  // Opened from a mailbox's settings: that mailbox's card comes first.
  const first = new URL(request.url).searchParams.get("mailbox");
  const ordered = [...mailboxes].sort((a, b) => Number(b.id === first) - Number(a.id === first));
  return (
    <Shell user={user} folder="notifications">
      <NotificationsView
        email={user.email}
        devices={devices.map((d) => ({
          id: d.id,
          label: d.label,
          active: !!d.active,
          lastSentAt: d.last_sent_at ? formatDate(d.last_sent_at) : null,
          lastError: d.last_error,
          createdAt: formatDate(d.created_at),
        }))}
        prefs={prefs}
        mailboxes={ordered.map((m) => ({ id: m.id, address: m.address, rule: rules.get(m.id) ?? DEFAULT_RULE }))}
      />
    </Shell>
  );
}
