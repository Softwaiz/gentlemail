import { DurableObject, env } from "cloudflare:workers";
import { type EngineDeps, runBatch } from "./campaign-engine";
import { campaignFooter } from "./campaign-footer";
import { openUrl, unsubscribeUrl } from "./list-links";
import { sendWithSes } from "./send";
import { sesAccount } from "./ses";
import { publicUrl } from "./webhooks";

/*
 * One Durable Object per campaign (PRD 16, item 23): it holds the campaign's alarm, runs one batch at a time, and
 * sets the next alarm when a batch is done. Pausing deletes the alarm. The batches themselves are in
 * campaign-engine.ts; this file only connects them to the Worker: the database, Amazon SES (never Cloudflare Email
 * Service), the signed unsubscribe links and the footer in each person's language. sendWithSes sends with the
 * instance's SES configuration set, so bounces and complaints come back.
 */

/** What the engine needs, in the Worker. */
export function engineDeps(): EngineDeps {
  return {
    db: env.DB,
    send: sendWithSes,
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    base: publicUrl(),
    openUrl: (c) => openUrl(publicUrl(), c),
    unsubscribeUrl: (c) => unsubscribeUrl(publicUrl(), c),
    footer: campaignFooter,
    ses: async () => {
      const a = await sesAccount();
      if (!a || !a.sendingEnabled) return null;
      // What's left of the 24-hour quota when SES was last asked (Max24HourSend of -1 means no limit).
      const remaining24h = a.max24h < 0 ? Number.MAX_SAFE_INTEGER : Math.max(0, a.max24h - a.sent24h);
      return { maxPerSecond: a.maxPerSecond || 1, remaining24h };
    },
  };
}

export class CampaignSender extends DurableObject<Env> {
  /** Starts (or resumes) sending at `at`: its first batch then. */
  async schedule(campaignId: string, at: number) {
    await this.ctx.storage.put("campaign", campaignId);
    await this.ctx.storage.setAlarm(at);
  }

  /** Pause or cancel: no next batch. A batch running now finishes its people, then sees the campaign stopped. */
  async stop() {
    await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    const id = await this.ctx.storage.get<string>("campaign");
    if (!id) return;
    // Throws on a database error: the alarm is retried, and the retry marks anyone left "sending" as unknown.
    try {
      const { next } = await runBatch(engineDeps(), id);
      if (next !== null) await this.ctx.storage.setAlarm(next);
    } catch (e) {
      console.error(`campaign ${id}: batch failed`, e);
      throw e;
    }
  }
}

/** The object of one campaign. */
export const senderOf = (campaignId: string) => env.CAMPAIGN_SENDER.get(env.CAMPAIGN_SENDER.idFromName(campaignId));
