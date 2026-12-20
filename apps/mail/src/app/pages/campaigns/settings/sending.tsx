import { CampaignDefaultsSection } from "@/app/components/campaigns/defaults";
import { AdminQuery } from "@/data/admin-query";
import { LOCALES, LOCALE_NAMES } from "@/lib/i18n";

/**
 * Campaigns → Settings → Sending (admins): the postal address every footer shows, new campaigns' language, and the
 * pace with its limits. The tab's body, so the settings page's tabs can show it.
 */
export async function CampaignSendingTab() {
  const settings = await AdminQuery.campaignSettings();
  return (
    <CampaignDefaultsSection
      value={{ postalAddress: settings.postalAddress, language: settings.language, ...settings.pace.pace, ...settings.pace.limits }}
      languages={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))}
    />
  );
}
