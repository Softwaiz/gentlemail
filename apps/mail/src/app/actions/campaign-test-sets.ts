"use server";

import { requestInfo, serverQuery } from "rwsdk/worker";
import { t } from "@lingui/core/macro";
import { campaignsOnly } from "@/app/actions/guards";
import { CampaignMutation } from "@/data/campaigns/mutation";
import { CampaignQuery } from "@/data/campaigns/query";
import { MAX_TEST_SETS, type TestSet, checkValues, setName } from "@/lib/campaigns/test-values";
import { valuesError } from "@/app/actions/test-values-errors";

/*
 * Test value sets (PRD 37, amendment 2): named values a campaign's email is tried with in the builder and in Send a
 * test. Every function checks the Campaigns right (campaignsOnly) and that the set is the campaign's, whatever page
 * it's called from; the values are checked again here (an object, 64 KB, 8 levels). Called while someone works in the
 * builder, so as queries (POST): the page isn't drawn again after each.
 */

export type TestSetSaved = { ok: true; set: TestSet } | { ok: false; error: string };

/** Keeps a set: a new one without `id`, else changes that set of this campaign. */
export const saveTestSetQuery = serverQuery(
  [
    campaignsOnly,
    async (input: { campaignId: string; id?: string; name: string; values: unknown }): Promise<TestSetSaved> => {
      const campaignId = String(input?.campaignId ?? "");
      if (!(await CampaignQuery.exists(campaignId))) return { ok: false, error: t({ id: "campaigns.gone", message: "This campaign no longer exists." }) };
      const name = setName(input?.name);
      if (!name) return { ok: false, error: t({ id: "builder.test_values.name_missing", message: "Give the set a name." }) };
      const c = checkValues(input?.values);
      if (!c.ok) return { ok: false, error: valuesError(c.error) };
      const data = JSON.stringify(c.values);
      if (input.id) {
        const id = String(input.id);
        if (!(await CampaignMutation.updateTestSet(campaignId, id, { name, data })))
          return { ok: false, error: t({ id: "builder.test_values.set_gone", message: "This set no longer exists." }) };
        return { ok: true, set: { id, name, values: c.values } };
      }
      const id = await CampaignMutation.addTestSet({ campaignId, name, data, userId: requestInfo.ctx.user!.id });
      if (!id) return { ok: false, error: t({ id: "builder.test_values.too_many", message: `A campaign keeps ${MAX_TEST_SETS} sets at most: delete one first.` }) };
      return { ok: true, set: { id, name, values: c.values } };
    },
  ],
  { method: "POST" },
);

/** Deletes one of a campaign's sets. */
export const deleteTestSetQuery = serverQuery(
  [
    campaignsOnly,
    async (input: { campaignId: string; id: string }): Promise<{ ok: boolean }> => ({
      ok: await CampaignMutation.deleteTestSet(String(input?.campaignId ?? ""), String(input?.id ?? "")),
    }),
  ],
  { method: "POST" },
);
