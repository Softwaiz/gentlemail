import type { RequestInfo } from "rwsdk/worker";
import { CampaignDefaultsSection } from "@/app/components/campaign-defaults";
import { PageHeader, Shell } from "@/app/components/shell";
import { campaignSettings } from "@/lib/campaigns";
import { LOCALES, LOCALE_NAMES } from "@/lib/i18n";
import { t } from "@lingui/core/macro";

/**
 * Campaigns → Settings → Sending (admins): the postal address every footer shows, new campaigns' language, and the
 * pace with its limits. The tab's body, so the settings page's tabs can show it.
 */
export async function CampaignSendingTab() {
  const settings = await campaignSettings();
  return (
    <CampaignDefaultsSection
      value={{ postalAddress: settings.postalAddress, language: settings.language, ...settings.pace.pace, ...settings.pace.limits }}
      languages={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))}
    />
  );
}

/** /campaigns/settings/sending on its own, until it joins the settings page's tabs. Admins only (the route checks). */
export async function CampaignSendingSettingsPage({ ctx }: RequestInfo) {
  return (
    <Shell user={ctx.user!} folder="campaign-settings">
      <PageHeader
        back={{ href: "/campaigns/settings", label: t({ id: "campaign_settings.title", message: "Campaign settings" }) }}
        title={t({ id: "campaign_settings.defaults_title", message: "Campaigns" })}
        sub={t({ id: "campaign_settings.sub", message: "How campaigns and confirmation emails are sent. Only admins see this page." })}
      />
      {await CampaignSendingTab()}
    </Shell>
  );
}
