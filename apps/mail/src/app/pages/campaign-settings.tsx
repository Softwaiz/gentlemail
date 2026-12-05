import type { RequestInfo } from "rwsdk/worker";
import { SendingSection } from "@/app/components/sending-section";
import { PageHeader, Shell } from "@/app/components/shell";
import { hasSettingsKey, sesAccount, SES_REGIONS } from "@/lib/ses";
import { t } from "@lingui/core/macro";

/** Campaigns → Settings: how campaigns are sent. Admins only (the route checks). Amazon SES for now; senders next. */
export async function CampaignSettingsPage({ ctx }: RequestInfo) {
  const account = await sesAccount();
  return (
    <Shell user={ctx.user!} folder="campaign-settings">
      <PageHeader
        title={t({ id: "campaign_settings.title", message: "Campaign settings" })}
        sub={t({ id: "campaign_settings.sub", message: "How campaigns and confirmation emails are sent. Only admins see this page." })}
      />
      <div className="flex flex-col gap-6">
        <SendingSection account={account} canConnect={hasSettingsKey()} regions={SES_REGIONS} />
      </div>
    </Shell>
  );
}
