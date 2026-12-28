import { env } from "cloudflare:workers";
import type { Condition } from "@/lib/campaigns/conditions";
import { recordOpen } from "@/lib/campaigns/opens";
import type { Pace } from "@/lib/campaigns/pace";
import type { OpenClaim } from "@/lib/lists/links";
import { MAX_TEST_SETS } from "@/lib/campaigns/test-values";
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
  /** A design saved in the same write (a new default language swaps its words into it): both land, or neither. */
  design?: SavedDesign;
  /**
   * The default language the caller read: the save lands only if it's still the campaign's, so a change of default
   * made meanwhile (which swapped the design's words) is never undone under a design in the other language.
   */
  readDefault?: string;
};

/** A design ready to be written: its document and each other language's words, as JSON. */
export type SavedDesign = { document: string; words: Record<string, string> };

/**
 * The statements that write a design, only while the campaign is a draft in `defaultLanguage`: a design made for one
 * default never lands on a campaign whose default changed meanwhile. The first one says whether it was written.
 */
function designStatements(id: string, design: SavedDesign, defaultLanguage: string, t: number): D1PreparedStatement[] {
  return [
    env.DB.prepare("UPDATE campaigns SET document = ?, updated_at = ? WHERE id = ? AND status = 'draft' AND default_language = ?").bind(design.document, t, id, defaultLanguage),
    ...Object.entries(design.words).map(([language, w]) =>
      env.DB.prepare(
        "UPDATE campaign_versions SET words = ?, updated_at = ? WHERE campaign_id = ? AND language = ? AND (SELECT status = 'draft' AND default_language = ? FROM campaigns WHERE id = ?)",
      ).bind(w, t, id, language, defaultLanguage, id),
    ),
  ];
}

export class CampaignMutation {
  /** Adds a draft with its first version. Returns its id. */
  static async add(c: { name: string; userId: string | null; language: string; content: CampaignTemplate }): Promise<string> {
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

  /** Keeps a campaign's content as a template to start others from, with its design (images already copied). */
  static async addTemplate(t: { id: string; name: string; userId: string; content: CampaignTemplate }): Promise<void> {
    const at = now();
    const c = t.content;
    await env.DB.prepare(
      `INSERT INTO campaign_templates (id, name, subject, preview, html, text, button_label, button_url, header_image, document, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(t.id, t.name, c.subject, c.preview, c.html, c.text, c.button_label, c.button_url, c.header_image, c.document ?? null, t.userId, at, at)
      .run();
  }

  /** False if there was none. */
  static async deleteTemplate(id: string): Promise<boolean> {
    return (await env.DB.prepare("DELETE FROM campaign_templates WHERE id = ?").bind(id).run()).meta.changes > 0;
  }

  /** Keeps a row or block to drop into any campaign (its images already copied). */
  static async addBlock(b: { id: string; name: string; item: string; userId: string }): Promise<void> {
    await env.DB.prepare("INSERT INTO campaign_blocks (id, name, item, created_by, created_at) VALUES (?, ?, ?, ?, ?)").bind(b.id, b.name, b.item, b.userId, now()).run();
  }

  /** False if there was none. */
  static async deleteBlock(id: string): Promise<boolean> {
    return (await env.DB.prepare("DELETE FROM campaign_blocks WHERE id = ?").bind(id).run()).meta.changes > 0;
  }

  /**
   * Adds a test value set to a campaign, unless it has 20 already or is gone: its id, or null. `data`: checked JSON.
   */
  static async addTestSet(t: { campaignId: string; name: string; data: string; userId: string }): Promise<string | null> {
    const id = newId();
    const at = now();
    const r = await env.DB.prepare(
      `INSERT INTO campaign_test_sets (id, campaign_id, name, data, created_by, created_at, updated_at)
       SELECT ?, id, ?, ?, ?, ?, ? FROM campaigns WHERE id = ? AND (SELECT COUNT(*) FROM campaign_test_sets WHERE campaign_id = ?) < ?`,
    )
      .bind(id, t.name, t.data, t.userId, at, at, t.campaignId, t.campaignId, MAX_TEST_SETS)
      .run();
    return r.meta.changes > 0 ? id : null;
  }

  /** Changes one of a campaign's sets. False if it has none by that id. */
  static async updateTestSet(campaignId: string, id: string, t: { name: string; data: string }): Promise<boolean> {
    return (
      (await env.DB.prepare("UPDATE campaign_test_sets SET name = ?, data = ?, updated_at = ? WHERE campaign_id = ? AND id = ?").bind(t.name, t.data, now(), campaignId, id).run()).meta
        .changes > 0
    );
  }

  /** False if the campaign had none by that id. */
  static async deleteTestSet(campaignId: string, id: string): Promise<boolean> {
    return (await env.DB.prepare("DELETE FROM campaign_test_sets WHERE campaign_id = ? AND id = ?").bind(campaignId, id).run()).meta.changes > 0;
  }

  /**
   * Adds draft `copy` with the same content, lists and settings as campaign `id`, and its own header image (copied by
   * duplicateCampaign). False if the campaign was deleted meanwhile.
   */
  static async duplicate(id: string, copy: string, c: { userId: string; name: string; headerImage: string; document: string | null }): Promise<boolean> {
    const t = now();
    const [made] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO campaigns (id, number, name, sender_id, reply_mailbox_id, default_language, header_image, track_opens, batch_size, interval_minutes, created_by, created_at, updated_at, document)
         SELECT ?, (SELECT COALESCE(MAX(number), 0) + 1 FROM campaigns), ?, sender_id, reply_mailbox_id, default_language, ?, track_opens, batch_size, interval_minutes, ?, ?, ?, ?
         FROM campaigns WHERE id = ?`,
      ).bind(copy, c.name, c.headerImage, c.userId, t, t, c.document, id),
      env.DB.prepare(
        `INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at, words)
         SELECT ?, language, subject, preview, html, text, button_label, button_url, ?, words FROM campaign_versions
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
      // Its test value sets, with ids of their own, in the same order.
      env.DB.prepare(
        `INSERT INTO campaign_test_sets (id, campaign_id, name, data, created_by, created_at, updated_at)
         SELECT lower(hex(randomblob(16))), ?, name, data, ?, created_at, ? FROM campaign_test_sets WHERE campaign_id = ? AND EXISTS (SELECT 1 FROM campaigns WHERE id = ?)`,
      ).bind(copy, c.userId, t, id, copy),
    ]);
    return made.meta.changes > 0;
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
         WHERE id = ? AND status = 'draft' AND (? IS NULL OR default_language = ?)`,
      ).bind(c.name, c.senderId, c.replyMailboxId, c.defaultLanguage, c.trackOpens ? 1 : 0, c.pace?.batchSize ?? null, c.pace?.intervalMinutes ?? null, t, id, c.readDefault ?? null, c.readDefault ?? null),
      // The rest only if the first statement changed the draft: its updated_at is now this save's.
      env.DB.prepare("DELETE FROM campaign_lists WHERE campaign_id = ? AND (SELECT status = 'draft' AND updated_at = ? FROM campaigns WHERE id = ?)").bind(id, t, id),
      env.DB.prepare(
        `INSERT INTO campaign_lists (campaign_id, list_id) SELECT ?, l.id FROM lists l
         WHERE l.id IN (SELECT value FROM json_each(?)) AND (SELECT status = 'draft' AND updated_at = ? FROM campaigns WHERE id = ?)`,
      ).bind(id, JSON.stringify(c.listIds), t, id),
      env.DB.prepare("DELETE FROM campaign_conditions WHERE campaign_id = ? AND (SELECT status = 'draft' AND updated_at = ? FROM campaigns WHERE id = ?)").bind(id, t, id),
      ...c.conditions.map((k, i) =>
        env.DB.prepare(
          "INSERT INTO campaign_conditions (campaign_id, position, field, operator, value) SELECT ?, ?, ?, ?, ? WHERE (SELECT status = 'draft' AND updated_at = ? FROM campaigns WHERE id = ?)",
        ).bind(id, i, k.field, k.op, JSON.stringify(k.value), t, id),
      ),
      env.DB.prepare(
        "DELETE FROM campaign_versions WHERE campaign_id = ? AND language NOT IN (SELECT value FROM json_each(?)) AND (SELECT status = 'draft' AND updated_at = ? FROM campaigns WHERE id = ?)",
      ).bind(id, langs, t, id),
      ...c.versions.map((v) =>
        env.DB.prepare(
          `INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT status = 'draft' AND updated_at = ? FROM campaigns WHERE id = ?)
           ON CONFLICT (campaign_id, language) DO UPDATE SET subject = excluded.subject, preview = excluded.preview, html = excluded.html,
             text = excluded.text, button_label = excluded.button_label, button_url = excluded.button_url, updated_at = excluded.updated_at`,
        ).bind(id, v.language, v.subject, v.preview, v.html, v.text, v.buttonLabel, v.buttonUrl, t, t, id),
      ),
      ...(c.design ? designStatements(id, c.design, c.defaultLanguage, t) : []),
    ]);
    return r[0].meta.changes > 0;
  }

  /**
   * Saves a draft's design (PRD 36): the document, with the default language's words, and each other language's own
   * words (a language the campaign isn't written in is ignored). Only a draft whose default language is still
   * `defaultLanguage` changes. False when it started, was deleted or changed its default meanwhile.
   */
  static async saveDesign(id: string, design: SavedDesign, defaultLanguage: string): Promise<boolean> {
    const r = await env.DB.batch(designStatements(id, design, defaultLanguage, now()));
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
