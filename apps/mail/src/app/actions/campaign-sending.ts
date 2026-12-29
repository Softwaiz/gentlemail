"use server";

import { requestInfo, serverAction } from "rwsdk/worker";
import { type ActionResult, campaignsOnly, fail, ok } from "@/app/actions/guards";
import { cancelSending, pauseSending, resumeSending, sendTest, startSending } from "@/lib/campaigns/sender";
import { senderNotYours } from "@/app/actions/campaign-sending-errors";
import { valuesError } from "@/app/actions/test-values-errors";
import { type TestValues, checkValues } from "@/lib/campaigns/test-values";
import { sendProblems } from "@/lib/campaigns";
import { CampaignQuery } from "@/data/campaigns/query";
import { SenderQuery } from "@/data/senders/query";
import { normalizeEmail } from "@/lib/lists";
import { isEmail } from "@/lib/util";
import { plural, t } from "@lingui/core/macro";

/*
 * Sending campaigns: test sends, start (now or at a time), pause, resume, cancel. Every function checks the Campaigns
 * right (campaignsOnly), then lib/campaigns/sender.ts does it. Campaigns go through Amazon SES only, never Cloudflare
 * Email Service.
 */

const gone = () => fail(t({ id: "campaigns.gone", message: "This campaign no longer exists." }));
const changed = () => fail(t({ id: "campaigns.state_changed", message: "This campaign changed meanwhile. Reload the page." }));

/** At most 5 addresses for a test. */
const TEST_MAX = 5;

export const testSendAction = serverAction([
  campaignsOnly,
  /** `test`: send it with one of the campaign's test value sets, or with values being typed (PRD 37), checked here again. */
  async (id: string, addresses: string, test?: { set?: string; values?: unknown }): Promise<ActionResult> => {
    const c = await CampaignQuery.get(id);
    if (!c) return gone();
    let values: TestValues | undefined;
    if (test?.set) {
      const set = await CampaignQuery.testSet(id, String(test.set));
      if (!set) return fail(t({ id: "builder.test_values.set_gone", message: "This set no longer exists." }));
      values = set.values;
    } else if (test?.values !== undefined) {
      const checked = checkValues(test.values);
      if (!checked.ok) return fail(valuesError(checked.error));
      values = checked.values;
    }
    if (c.sender_id && !(await SenderQuery.maySendFrom(requestInfo.ctx.user!, c.sender_id))) return fail(senderNotYours());
    const to = [...new Set(String(addresses ?? "").split(/[\s,;]+/).map(normalizeEmail).filter(Boolean))];
    if (!to.length || to.some((a) => !isEmail(a))) return fail(t({ id: "campaigns.test_invalid", message: "Enter one or more valid email addresses." }));
    if (to.length > TEST_MAX) return fail(t({ id: "campaigns.test_too_many", message: `A test goes to ${TEST_MAX} addresses at most.` }));
    const r = await sendTest(id, to, values);
    if (!r.ok)
      return fail(
        r.reason === "no_sender"
          ? t({ id: "campaigns.problem_sender", message: "Choose who it's from: a sender verified in Amazon SES." })
          : t({ id: "campaigns.problem_content", message: "Write the message of every language version." }),
      );
    const failed = r.results.find((x) => !x.ok);
    if (failed && !failed.ok) {
      return fail(
        failed.kind === "not_connected"
          ? t({ id: "campaigns.test_not_connected", message: "Amazon SES isn't ready to send yet: an admin connects it and verifies a sender in Campaigns → Settings." })
          : t({ id: "campaigns.test_failed", message: `Amazon SES didn't send it: ${failed.message}` }),
      );
    }
    return ok(t({ id: "campaigns.test_sent", message: plural(to.length, { one: "Test sent to # address.", other: "Test sent to # addresses." }) }));
  },
]);

/** Starts a draft now, or at `at` (milliseconds). Refused while anything it needs is missing. */
export const startCampaignAction = serverAction([
  campaignsOnly,
  async (id: string, at: number | null): Promise<ActionResult> => {
    const c = await CampaignQuery.get(id);
    if (!c) return gone();
    if (c.status !== "draft") return changed();
    if (c.sender_id && !(await SenderQuery.maySendFrom(requestInfo.ctx.user!, c.sender_id))) return fail(senderNotYours());
    const { problems } = await sendProblems(c);
    if (problems.length) return fail(t({ id: "campaigns.not_ready", message: "This campaign isn't ready to send: see what's missing above the editor." }));
    const now = Date.now();
    const when = typeof at === "number" && Number.isFinite(at) && at > now ? Math.min(at, now + 365 * 86_400_000) : now;
    const r = await startSending(id, when, now);
    if (!r.ok) return r.reason === "no_recipients" ? fail(t({ id: "campaigns.problem_recipients", message: "Nobody on these lists can receive it yet." })) : changed();
    return ok(
      r.status === "scheduled"
        ? t({ id: "campaigns.scheduled_toast", message: "Scheduled. It starts at the time you chose." })
        : t({ id: "campaigns.started_toast", message: "Sending has started." }),
    );
  },
]);

export const pauseCampaignAction = serverAction([
  campaignsOnly,
  async (id: string): Promise<ActionResult> => {
    if (!(await CampaignQuery.get(id))) return gone();
    if (!(await pauseSending(id))) return changed();
    return ok(t({ id: "campaigns.paused_toast", message: "Paused. Nobody else gets it until you resume." }));
  },
]);

export const resumeCampaignAction = serverAction([
  campaignsOnly,
  async (id: string): Promise<ActionResult> => {
    const c = await CampaignQuery.get(id);
    if (!c) return gone();
    if (c.sender_id && !(await SenderQuery.maySendFrom(requestInfo.ctx.user!, c.sender_id))) return fail(senderNotYours());
    const now = Date.now();
    const next = await resumeSending(id, now);
    if (next === null) return changed();
    return ok(
      next > now
        ? t({ id: "campaigns.resumed_scheduled_toast", message: "Resumed. It starts at the time you chose." })
        : t({ id: "campaigns.resumed_toast", message: "Resumed." }),
    );
  },
]);

export const cancelCampaignAction = serverAction([
  campaignsOnly,
  async (id: string): Promise<ActionResult> => {
    if (!(await CampaignQuery.get(id))) return gone();
    if (!(await cancelSending(id))) return changed();
    return ok(t({ id: "campaigns.cancelled_toast", message: "Cancelled. Those still waiting won't get it." }));
  },
]);
