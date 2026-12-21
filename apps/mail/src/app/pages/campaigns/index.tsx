import { env } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { FirstTime } from "@/app/components/first-time";
import { Shell } from "@/app/components/shell";
import { missing } from "@/app/pages/errors";
import { conditionsOf } from "@/lib/campaigns/conditions";
import { countRecipients, personOption, someRecipients } from "@/lib/campaigns/recipients";
import { openedCount } from "@/lib/campaigns/opens";
import { headerImageUrl } from "@/lib/campaigns/render";
import { READY_TEMPLATES } from "@/lib/campaigns/templates";
import { expectedEnd } from "@/lib/campaigns/pace";
import { paceOf } from "@/lib/campaigns/engine";
import { campaignProgress, getCampaign, isEditable, latestReplies, listCampaigns, listIdsOf, sendProblems, verifiedSenders, versionsOf } from "@/lib/campaigns";
import { listMailboxAddressesForUser } from "@/lib/db";
import { LOCALES, LOCALE_NAMES, i18n, isLocale } from "@/lib/i18n";
import { listLists } from "@/lib/lists";
import { formatDate } from "@/lib/util";
import type { CampaignProgressProps } from "./views";
import { t } from "@lingui/core/macro";
import { CampaignView, CampaignsView } from "./views";
import { SettingQuery } from "@/data/settings/query";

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
  const settings = await SettingQuery.campaignSettings();
  const [versions, chosen, lists, senders, mailboxes, check] = await Promise.all([
    versionsOf(c.id),
    listIdsOf(c.id),
    listLists(),
    verifiedSenders(user),
    listMailboxAddressesForUser(user),
    sendProblems(c, settings),
  ]);
  // Replies are shown only from mailboxes this person can open.
  const openable = mailboxes.map((m) => m.id);
  // The mailbox already chosen stays offered, even to someone who can't open it (they may keep it, not pick it).
  if (c.reply_mailbox_id && !mailboxes.some((m) => m.id === c.reply_mailbox_id)) {
    const chosenBox = await env.DB.prepare("SELECT id, address FROM mailboxes WHERE id = ?").bind(c.reply_mailbox_id).first<{ id: string; address: string }>();
    if (chosenBox) mailboxes.push(chosenBox);
  }
  const conditions = await conditionsOf(env.DB, c.id);
  const [people, fieldRows, onLists] = await Promise.all([
    someRecipients(env.DB, chosen, 20, conditions),
    env.DB.prepare("SELECT list_id, key, label, type FROM list_fields ORDER BY position, key").all<{ list_id: string; key: string; label: string; type: "text" | "number" | "date" }>(),
    conditions.length ? countRecipients(env.DB, chosen) : null,
  ]);
  const listFields: Record<string, { key: string; label: string; type: "text" | "number" | "date" }[]> = {};
  for (const f of fieldRows.results) (listFields[f.list_id] ??= []).push({ key: f.key, label: f.label, type: f.type });
  const fields = [...new Map(fieldRows.results.map((f) => [f.key, f])).values()];
  const pace = await paceOf(env.DB, c);
  let progress: CampaignProgressProps | undefined;
  if (c.status !== "draft") {
    const [p, replies, opened] = await Promise.all([
      campaignProgress(c),
      latestReplies(c, openable),
      c.track_opens ? openedCount(env.DB, c.id) : null,
    ]);
    const from = Math.max(c.next_batch_at ?? Date.now(), Date.now());
    progress = {
      ...p,
      replies: c.replies,
      opened,
      languages: p.languages.map((l) => ({ ...l, label: isLocale(l.language) ? LOCALE_NAMES[l.language] : l.language })),
      nextBatch: c.next_batch_at ? formatDate(c.next_batch_at, true) : null,
      expectedEnd: p.waiting ? formatDate(expectedEnd(p.waiting, pace, from), true) : null,
      startsAt: c.scheduled_at ? formatDate(c.scheduled_at, true) : null,
      pace,
      stopped: c.stopped_reason,
      latestReplies: replies.map((r) => ({
        id: r.id,
        href: `/mb/${r.mailbox_id}/thread/${r.thread_id}?f=${r.folder}`,
        who: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.from_name || r.from_addr,
        subject: r.subject,
        date: formatDate(r.date),
      })),
    };
  }
  const sender = senders.find((s) => s.id === c.sender_id);
  // The sender already chosen stays offered when it's no longer verified, marked so (the send checks flag it too), or is a mailbox this person can't open.
  const chosenSender =
    c.sender_id && !sender ? await env.DB.prepare("SELECT id, email, name, status FROM senders WHERE id = ?").bind(c.sender_id).first<{ id: string; email: string; name: string; status: string }>() : null;
  const none = { value: "none", label: t({ id: "campaigns.none", message: "None" }) };
  const firstList = lists.find((l) => chosen.includes(l.id));
  return (
    <Shell user={user} folder="campaigns">
      <FirstTime
        show={new URL(ri.request.url).searchParams.get("first") === "1"}
        title={t({ id: "first.campaign_title", message: "You created your first campaign!" })}
        hint={t({ id: "first.campaign_hint", message: `${c.name} is a draft: nothing goes out until you send it.` })}
        steps={[
          { title: t({ id: "first.step_create", message: "Create a campaign" }), hint: "" },
          { title: t({ id: "first.step_write", message: "Write it" }), hint: t({ id: "first.step_write_hint", message: "The subject, the message, and a button if you want one." }) },
          { title: t({ id: "first.step_send", message: "Choose who gets it, then send" }), hint: t({ id: "first.step_send_hint", message: "Pick one or more lists. You can send yourself a test first." }) },
        ]}
        next={{ label: t({ id: "first.write", message: "Start writing" }) }}
      />
      <CampaignView
        status={c.status}
        problems={check.problems}
        progress={progress}
        send={{ campaignId: c.id, recipients: check.recipients, pace, email: user.email }}
        editor={{
          campaign: {
            id: c.id,
            name: c.name,
            senderId: c.sender_id,
            replyMailboxId: c.reply_mailbox_id,
            defaultLanguage: c.default_language,
            headerImage: c.header_image,
            headerImageSrc: headerImageUrl("", c.id, c.header_image),
            trackOpens: !!c.track_opens,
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
              ? [{ value: chosenSender.id, label: chosenSender.status === "verified" ? chosenSender.email : t({ id: "campaigns.sender_not_verified", message: `${chosenSender.email} (not verified)` }) }]
              : []),
          ],
          mailboxes: [none, ...mailboxes.map((m) => ({ value: m.id, label: m.address }))],
          languages: LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] })),
          fields,
          recipients: check.recipients,
          onLists: onLists ?? check.recipients,
          listFields,
          conditions,
          people: people.map(personOption),
          pace: { ...settings.pace.pace, ...settings.pace.limits },
          listName: firstList?.name ?? "",
          senderName: sender?.name || sender?.email || "",
          editable: isEditable(c.status),
        }}
      />
    </Shell>
  );
}

