import { BuilderPreview } from "@/app/components/campaigns/builder";
import { t } from "@lingui/core/macro";

/**
 * The email builder's interface on a made-up newsletter (PRD 36, phase 2a), to try it before it's wired to campaigns.
 * Reads nothing and writes nothing; behind the Campaigns right like the rest of campaigns.
 */
export function BuilderPreviewPage() {
  return <BuilderPreview name={t({ id: "builder.sample_name", message: "December newsletter" })} back="/campaigns" />;
}
