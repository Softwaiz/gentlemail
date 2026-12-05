import { env } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { Shell } from "@/app/components/shell";
import { missing } from "@/app/pages/errors";
import { someRecipients } from "@/lib/campaign-recipients";
import { headerImageUrl } from "@/lib/campaign-render";
import { READY_TEMPLATES } from "@/lib/campaign-templates";
import { campaignSettings, getCampaign, isEditable, listCampaigns, listIdsOf, sendProblems, verifiedSenders, versionsOf } from "@/lib/campaigns";
import { listMailboxAddressesForUser } from "@/lib/db";
import { LOCALES, LOCALE_NAMES, i18n } from "@/lib/i18n";
import { listLists } from "@/lib/lists";
import { formatDate } from "@/lib/util";
import { t } from "@lingui/core/macro";
import { CampaignView, CampaignsView } from "./campaigns-views";

/** Campaigns: admins, and people an admin gave the Campaigns right (the route checks). */
export async function CampaignsPage({ ctx, request }: RequestInfo) {
  const asked = Number(new URL(request.url).searchParams.get("page")) || 1;
  const [{ rows, page, pages }, { results: saved }] = await Promise.all([
    listCampaigns(asked),
    env.DB.prepare("SELECT id, name FROM campaign_templates ORDER BY name COLLATE NOCASE").all<{ id: string; name: string }>(),
  ]);
  return (
    <Shell user={ctx.user!} folder="campaigns">
      <CampaignsView
        campaigns={rows.map((c) => ({ id: c.id, name: c.name, subject: c.subject, status: c.status, lists: c.lists, sent: c.sent, total: c.total, date: formatDate(c.updated_at) }))}
        templates={[
          ...READY_TEMPLATES.map((tpl) => ({ id: tpl.id, name: i18n._(tpl.name), description: i18n._(tpl.description) })),
          ...saved.map((s) => ({ id: s.id, name: s.name, description: "" })),
        ]}
        page={page}
        pages={pages}
      />
    </Shell>
  );
}

export async function CampaignPage(ri: RequestInfo) {
  const { ctx, params } = ri;
  const user = ctx.user!;
  const c = await getCampaign(params.id);
  if (!c) return missing(ri, "campaign");
  const settings = await campaignSettings();
  const [versions, chosen, lists, senders, mailboxes, check] = await Promise.all([
    versionsOf(c.id),
    listIdsOf(c.id),
    listLists(),
    verifiedSenders(),
    listMailboxAddressesForUser(user),
    sendProblems(c, settings),
  ]);
  // The mailbox already chosen stays offered, even to someone who can't open it (they may keep it, not pick it).
  if (c.reply_mailbox_id && !mailboxes.some((m) => m.id === c.reply_mailbox_id)) {
    const chosenBox = await env.DB.prepare("SELECT id, address FROM mailboxes WHERE id = ?").bind(c.reply_mailbox_id).first<{ id: string; address: string }>();
    if (chosenBox) mailboxes.push(chosenBox);
  }
  const [people, fieldRows] = await Promise.all([
    someRecipients(env.DB, chosen),
    env.DB.prepare("SELECT DISTINCT key, label FROM list_fields ORDER BY key").all<{ key: string; label: string }>(),
  ]);
  const fields = [...new Map(fieldRows.results.map((f) => [f.key, f])).values()];
  const sender = senders.find((s) => s.id === c.sender_id);
  // The sender already chosen stays offered when it's no longer verified, marked so (the send checks flag it too).
  const chosenSender =
    c.sender_id && !sender ? await env.DB.prepare("SELECT id, email, name FROM senders WHERE id = ?").bind(c.sender_id).first<{ id: string; email: string; name: string }>() : null;
  const none = { value: "none", label: t({ id: "campaigns.none", message: "None" }) };
  const firstList = lists.find((l) => chosen.includes(l.id));
  return (
    <Shell user={user} folder="campaigns">
      <CampaignView
        status={c.status}
        problems={check.problems}
        editor={{
          campaign: {
            id: c.id,
            name: c.name,
            senderId: c.sender_id,
            replyMailboxId: c.reply_mailbox_id,
            defaultLanguage: c.default_language,
            headerImage: c.header_image,
            headerImageSrc: headerImageUrl("", c.id, c.header_image),
            batchSize: c.batch_size,
            intervalMinutes: c.interval_minutes,
          },
          versions: versions.map((v) => ({ language: v.language, subject: v.subject, preview: v.preview, html: v.html, buttonLabel: v.button_label, buttonUrl: v.button_url })),
          lists: lists.map((l) => ({ id: l.id, name: l.name, subscribed: l.counts.subscribed })),
          chosen,
          senders: [
            none,
            ...senders.map((s) => ({ value: s.id, label: s.name ? `${s.name} <${s.email}>` : s.email })),
            ...(chosenSender
              ? [{ value: chosenSender.id, label: t({ id: "campaigns.sender_not_verified", message: `${chosenSender.email} (not verified)` }) }]
              : []),
          ],
          mailboxes: [none, ...mailboxes.map((m) => ({ value: m.id, label: m.address }))],
          languages: LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] })),
          fields,
          recipients: check.recipients,
          people: people.map((s) => ({ value: s.id, label: [s.first_name, s.last_name].filter(Boolean).join(" ") ? `${[s.first_name, s.last_name].filter(Boolean).join(" ")} <${s.email}>` : s.email })),
          pace: { ...settings.pace.pace, ...settings.pace.limits },
          listName: firstList?.name ?? "",
          senderName: sender?.name || sender?.email || "",
          editable: isEditable(c.status),
        }}
      />
    </Shell>
  );
}

