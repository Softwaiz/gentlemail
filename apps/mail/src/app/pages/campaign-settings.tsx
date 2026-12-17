import { env } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { PageTabs, type PageTab } from "@/app/components/page-tabs";
import { CampaignSendingTab } from "@/app/pages/campaign-sending-settings";
import { FallbackNotice } from "@/app/components/mailbox-route";
import { SendingSection } from "@/app/components/sending-section";
import { PageHeader, Shell } from "@/app/components/shell";
import { type BlockedRow, DoNotSendView, SendersView, SesReports } from "@/app/pages/campaign-settings-views";
import { pageWindow } from "@/lib/pages";
import { isSubdomain, listSenders, readySesEvents } from "@/lib/senders";
import { sesFallbacks, sesMailboxSends } from "@/lib/route";
import { hasSettingsKey, sesAccount, SES_REGIONS } from "@/lib/ses";
import { t } from "@lingui/core/macro";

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
  const [account, counts] = await Promise.all([
    sesAccount(),
    env.DB.prepare("SELECT (SELECT COUNT(*) FROM senders) AS senders, (SELECT COUNT(*) FROM do_not_send) AS blocked").first<{ senders: number; blocked: number }>(),
  ]);
  const tabs: PageTab[] = [
    { href: HREF.ses, label: t({ id: "ses.title", message: "Amazon SES" }), active: tab === "ses" },
    { href: HREF.senders, label: t({ id: "senders.title", message: "Senders" }), count: counts!.senders, active: tab === "senders" },
    { href: HREF["do-not-send"], label: t({ id: "do_not_send.title", message: "Do not send" }), count: counts!.blocked, active: tab === "do-not-send" },
    { href: HREF.sending, label: t({ id: "campaign_settings.sending_tab", message: "Sending" }), active: tab === "sending" },
  ];

  let body: React.ReactNode;
  if (tab === "sending") {
    body = await CampaignSendingTab();
  } else if (tab === "senders") {
    const senders = await listSenders();
    body = <SendersView senders={senders} connected={!!account} wholeDomains={[...new Set(senders.map((s) => s.domain).filter((d) => !isSubdomain(d)))]} />;
  } else if (tab === "do-not-send") {
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
    const like = `%${q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
    const where = q ? "WHERE email LIKE ? ESCAPE '\\'" : "";
    const total = q
      ? ((await env.DB.prepare(`SELECT COUNT(*) AS n FROM do_not_send ${where}`).bind(like).first<{ n: number }>())?.n ?? 0)
      : counts!.blocked;
    const w = pageWindow(total, url.searchParams.get("page"));
    const stmt = env.DB.prepare(`SELECT email, reason, detail, created_at FROM do_not_send ${where} ORDER BY created_at DESC, email LIMIT ? OFFSET ?`);
    const { results } = await (q ? stmt.bind(like, w.size, w.offset) : stmt.bind(w.size, w.offset)).all<BlockedRow>();
    body = <DoNotSendView rows={results} total={total} q={q} page={w.page} pages={w.pages} />;
  } else {
    const [fallbacks, mailboxSends] = await Promise.all([sesFallbacks(), sesMailboxSends()]);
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
