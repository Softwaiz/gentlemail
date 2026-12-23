import type { RequestInfo } from "rwsdk/worker";
import { PageTabs, type PageTab } from "@/app/components/page-tabs";
import { CampaignSendingTab } from "@/app/pages/campaigns/settings/sending";
import { FallbackNotice } from "@/app/components/mailboxes/route";
import { SendingSection } from "@/app/components/campaigns/sending-section";
import { PageHeader, Shell } from "@/app/components/shell";
import { DoNotSendView, SendersView, SesReports } from "@/app/pages/campaigns/settings/views";
import { pageWindow } from "@/lib/pages";
import { AdminQuery } from "@/data/admin/query";
import { DoNotSendQuery } from "@/data/do-not-send/query";
import { SenderQuery } from "@/data/senders/query";
import { isSubdomain, readySesEvents } from "@/lib/senders";
import { hasSettingsKey, SES_REGIONS, sesAccount } from "@/lib/ses";
import { t } from "@lingui/core/macro";
import { MailboxQuery } from "@/data/mailboxes/query";

/** Campaigns → Settings' tabs, each its own address: Amazon SES (/campaigns/settings), Senders, Do not send, Sending. */
export type CampaignSettingsTab = "ses" | "senders" | "do-not-send" | "sending";

const HREF: Record<CampaignSettingsTab, string> = {
  ses: "/campaigns/settings",
  senders: "/campaigns/settings/senders",
  "do-not-send": "/campaigns/settings/do-not-send",
  sending: "/campaigns/settings/sending",
};

/** Campaigns → Settings: how campaigns are sent. Admins only (the routes check; so does every action). */
export async function CampaignSettingsPage({ ctx, request }: RequestInfo, tab: CampaignSettingsTab) {
  const [account, senderCount, blockedCount] = await Promise.all([sesAccount(), SenderQuery.count(), DoNotSendQuery.count()]);
  const tabs: PageTab[] = [
    { href: HREF.ses, label: t({ id: "ses.title", message: "Amazon SES" }), active: tab === "ses" },
    { href: HREF.senders, label: t({ id: "senders.title", message: "Senders" }), count: senderCount, active: tab === "senders" },
    { href: HREF["do-not-send"], label: t({ id: "do_not_send.title", message: "Do not send" }), count: blockedCount, active: tab === "do-not-send" },
    { href: HREF.sending, label: t({ id: "campaign_settings.sending_tab", message: "Sending" }), active: tab === "sending" },
  ];

  let body: React.ReactNode;
  if (tab === "sending") {
    body = await CampaignSendingTab();
  } else if (tab === "senders") {
    const senders = await SenderQuery.list();
    body = <SendersView senders={senders} connected={!!account} wholeDomains={[...new Set(senders.map((s) => s.domain).filter((d) => !isSubdomain(d)))]} />;
  } else if (tab === "do-not-send") {
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
    const total = q ? await DoNotSendQuery.count(q) : blockedCount;
    const w = pageWindow(total, url.searchParams.get("page"));
    const blocked = await DoNotSendQuery.list(q, w);
    body = <DoNotSendView rows={blocked} total={total} q={q} page={w.page} pages={w.pages} />;
  } else {
    const [fallbacks, mailboxSends] = await Promise.all([MailboxQuery.sesFallbacks(), MailboxQuery.sesSends()]);
    body = (
      <div className="flex flex-col gap-6">
        <FallbackNotice fallbacks={fallbacks} />
        <SendingSection account={account} canConnect={hasSettingsKey()} regions={SES_REGIONS} mailboxSends={mailboxSends} />
        <SesReports events={await readySesEvents()} connected={!!account} />
      </div>
    );
  }

  return (
    <Shell user={ctx.user!} folder="campaign-settings">
      <PageHeader
        title={t({ id: "campaign_settings.title", message: "Campaign settings" })}
        sub={t({ id: "campaign_settings.sub", message: "How campaigns and confirmation emails are sent. Only admins see this page." })}
      />
      <PageTabs tabs={tabs} label={t({ id: "campaign_settings.sections", message: "Campaign settings sections" })} className="mb-6" />
      {body}
    </Shell>
  );
}
