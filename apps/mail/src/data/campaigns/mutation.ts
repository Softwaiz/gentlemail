import { env } from "cloudflare:workers";
import type { Condition } from "@/lib/campaigns/conditions";
import { recordOpen } from "@/lib/campaigns/opens";
import type { Pace } from "@/lib/campaigns/pace";
import type { OpenClaim } from "@/lib/lists/links";
import { newId, now } from "@/lib/util";
import type { CampaignTemplate } from "./query";

/*
 * Changes to campaigns. Reads are in query.ts. Starting, pausing and sending them is one piece of work, in
 * lib/campaigns/ (engine.ts and sender.ts), and so is choosing what a new one starts from and copying its header image
 * (lib/campaigns/index.ts).
 *
 * Only a draft changes, and the SQL says so itself: a campaign can start between a caller's check and the write.
 *
 * Nothing here checks access: callers do, before calling (campaignsOnly). So never add "use server" to this file:
 * browsers could then call these directly.
 */

export type VersionInput = { language: string; subject: string; preview: string; html: string; text: string; buttonLabel: string; buttonUrl: string };

export type CampaignInput = {
  name: string;
  senderId: string | null;
  replyMailboxId: string | null;
  defaultLanguage: string;
  trackOpens: boolean;
  pace: Partial<Pace> | null;
  listIds: string[];
  /** Only people matching all of these (PRD 19). */
  conditions: Condition[];
  versions: VersionInput[];
};

export class CampaignMutation {
  /** Adds a draft with its first version. Returns its id. */
  static async add(c: { name: string; userId: string; language: string; content: CampaignTemplate }): Promise<string> {
    const id = newId();
    const t = now();
    const v = c.content;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO campaigns (id, number, name, default_language, header_image, created_by, created_at, updated_at)
         SELECT ?, COALESCE(MAX(number), 0) + 1, ?, ?, ?, ?, ?, ? FROM campaigns`,
      ).bind(id, c.name, c.language, v.header_image, c.userId, t, t),
      env.DB.prepare(
        "INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(id, c.language, v.subject, v.preview, v.html, v.text, v.button_label, v.button_url, t),
    ]);
    return id;
  }

  /**
   * Adds a draft with the same content, lists and settings as this campaign. Returns its id, or null if the campaign was
   * deleted meanwhile. Its header image is still the original's: duplicateCampaign gives it its own.
   */
  static async duplicate(id: string, userId: string, name: string): Promise<string | null> {
    const copy = newId();
    const t = now();
    const [made] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO campaigns (id, number, name, sender_id, reply_mailbox_id, default_language, header_image, track_opens, batch_size, interval_minutes, created_by, created_at, updated_at)
         SELECT ?, (SELECT COALESCE(MAX(number), 0) + 1 FROM campaigns), ?, sender_id, reply_mailbox_id, default_language, header_image, track_opens, batch_size, interval_minutes, ?, ?, ?
         FROM campaigns WHERE id = ?`,
      ).bind(copy, name, userId, t, t, id),
      env.DB.prepare(
        `INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at)
         SELECT ?, language, subject, preview, html, text, button_label, button_url, ? FROM campaign_versions
         WHERE campaign_id = ? AND EXISTS (SELECT 1 FROM campaigns WHERE id = ?)`,
      ).bind(copy, t, id, copy),
      env.DB.prepare("INSERT INTO campaign_lists (campaign_id, list_id) SELECT ?, list_id FROM campaign_lists WHERE campaign_id = ? AND EXISTS (SELECT 1 FROM campaigns WHERE id = ?)").bind(
        copy,
        id,
        copy,
      ),
      env.DB.prepare(
        "INSERT INTO campaign_conditions (campaign_id, position, field, operator, value) SELECT ?, position, field, operator, value FROM campaign_conditions WHERE campaign_id = ? AND EXISTS (SELECT 1 FROM campaigns WHERE id = ?)",
      ).bind(copy, id, copy),
    ]);
    return made.meta.changes ? copy : null;
  }

  /**
   * Saves a draft as a whole: its settings, lists and versions (a language left out is removed). Only drafts change.
   * The header image isn't part of it: it's uploaded and removed on its own (setHeaderImage).
   */
  static async save(id: string, c: CampaignInput): Promise<boolean> {
    const t = now();
    const langs = JSON.stringify(c.versions.map((v) => v.language));
    const r = await env.DB.batch([
      env.DB.prepare(
        `UPDATE campaigns SET name = ?, sender_id = ?, reply_mailbox_id = ?, default_language = ?, track_opens = ?, batch_size = ?, interval_minutes = ?, updated_at = ?
         WHERE id = ? AND status = 'draft'`,
      ).bind(c.name, c.senderId, c.replyMailboxId, c.defaultLanguage, c.trackOpens ? 1 : 0, c.pace?.batchSize ?? null, c.pace?.intervalMinutes ?? null, t, id),
      // The rest only if that draft is still a draft (the first statement changed it).
      env.DB.prepare("DELETE FROM campaign_lists WHERE campaign_id = ? AND (SELECT status FROM campaigns WHERE id = ?) = 'draft'").bind(id, id),
      env.DB.prepare(
        `INSERT INTO campaign_lists (campaign_id, list_id) SELECT ?, l.id FROM lists l
         WHERE l.id IN (SELECT value FROM json_each(?)) AND (SELECT status FROM campaigns WHERE id = ?) = 'draft'`,
      ).bind(id, JSON.stringify(c.listIds), id),
      env.DB.prepare("DELETE FROM campaign_conditions WHERE campaign_id = ? AND (SELECT status FROM campaigns WHERE id = ?) = 'draft'").bind(id, id),
      ...c.conditions.map((k, i) =>
        env.DB.prepare(
          "INSERT INTO campaign_conditions (campaign_id, position, field, operator, value) SELECT ?, ?, ?, ?, ? WHERE (SELECT status FROM campaigns WHERE id = ?) = 'draft'",
        ).bind(id, i, k.field, k.op, JSON.stringify(k.value), id),
      ),
      env.DB.prepare(
        "DELETE FROM campaign_versions WHERE campaign_id = ? AND language NOT IN (SELECT value FROM json_each(?)) AND (SELECT status FROM campaigns WHERE id = ?) = 'draft'",
      ).bind(id, langs, id),
      ...c.versions.map((v) =>
        env.DB.prepare(
          `INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT status FROM campaigns WHERE id = ?) = 'draft'
           ON CONFLICT (campaign_id, language) DO UPDATE SET subject = excluded.subject, preview = excluded.preview, html = excluded.html,
             text = excluded.text, button_label = excluded.button_label, button_url = excluded.button_url, updated_at = excluded.updated_at`,
        ).bind(id, v.language, v.subject, v.preview, v.html, v.text, v.buttonLabel, v.buttonUrl, t, id),
      ),
    ]);
    return r[0].meta.changes > 0;
  }

  /**
   * Records a draft's new header image (an uploaded image's id, or '' for none), if the image is still the one the
   * caller saw. False when the campaign started meanwhile or someone else changed its image.
   */
  static async setHeaderImage(id: string, from: string, to: string): Promise<boolean> {
    const r = await env.DB.prepare("UPDATE campaigns SET header_image = ?, updated_at = ? WHERE id = ? AND status = 'draft' AND header_image = ?").bind(to, now(), id, from).run();
    return r.meta.changes > 0;
  }

  /** Deletes a campaign that isn't going out. Replies already received stay in their mailbox, unlabelled. */
  static async remove(id: string): Promise<boolean> {
    const r = await env.DB.batch([
      env.DB.prepare("UPDATE messages SET campaign_id = NULL, campaign_subscriber_id = NULL WHERE campaign_id = ? AND (SELECT status FROM campaigns WHERE id = ?) NOT IN ('sending', 'scheduled', 'paused')").bind(id, id),
      env.DB.prepare("DELETE FROM campaigns WHERE id = ? AND status NOT IN ('sending', 'scheduled', 'paused')").bind(id),
    ]);
    return r[1].meta.changes > 0;
  }

  /** Records that someone's email loaded its image, if the campaign records opens. */
  static async recordOpen(open: OpenClaim): Promise<void> {
    await recordOpen(env.DB, open, now());
  }
}
