import { env } from "cloudflare:workers";
import { and, eq, notInArray, type SQL, sql } from "drizzle-orm";
import type { Condition } from "@/lib/campaigns/conditions";
import { recordOpen } from "@/lib/campaigns/opens";
import type { Pace } from "@/lib/campaigns/pace";
import type { OpenClaim } from "@/lib/lists/links";
import { MAX_TEST_SETS } from "@/lib/campaigns/test-values";
import { newId, now } from "@/lib/util";
import { batch, db } from "../db";
import { campaignBlocks, campaignTemplates, campaignTestSets, campaignVersions, campaigns, messages } from "../schema";
import type { CampaignTemplate } from "./query";

/*
 * Changes to campaigns. Reads are in query.ts. Starting, pausing and sending them is one piece of work, in
 * lib/campaigns/ (engine.ts and sender.ts), and so is choosing what a new one starts from and copying its header image
 * (lib/campaigns/index.ts).
 *
 * Only a draft changes, and the SQL says so itself: a campaign can start between a caller's check and the write. Those
 * writes ("only if it's still a draft", "insert only if", copies of rows) are SQL through sql``: the query builder would
 * hide the condition each one carries. recordOpen is given env.DB, as its tests give it a database of their own.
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
function designStatements(id: string, design: SavedDesign, defaultLanguage: string, t: number): SQL[] {
  return [
    sql`UPDATE campaigns SET document = ${design.document}, updated_at = ${t} WHERE id = ${id} AND status = 'draft' AND default_language = ${defaultLanguage}`,
    ...Object.entries(design.words).map(
      ([language, w]) =>
        sql`UPDATE campaign_versions SET words = ${w}, updated_at = ${t} WHERE campaign_id = ${id} AND language = ${language}
            AND (SELECT status = 'draft' AND default_language = ${defaultLanguage} FROM campaigns WHERE id = ${id})`,
    ),
  ];
}

export class CampaignMutation {
  /** Adds a draft with its first version. Returns its id. */
  static async add(c: { name: string; userId: string | null; language: string; content: CampaignTemplate }): Promise<string> {
    const id = newId();
    const t = now();
    const v = c.content;
    await batch([
      // The next number, in the same statement: two drafts made at once don't get the same.
      sql`INSERT INTO campaigns (id, number, name, default_language, header_image, created_by, created_at, updated_at)
          SELECT ${id}, COALESCE(MAX(number), 0) + 1, ${c.name}, ${c.language}, ${v.header_image}, ${c.userId}, ${t}, ${t} FROM campaigns`,
      db.insert(campaignVersions).values({
        campaign_id: id,
        language: c.language,
        subject: v.subject,
        preview: v.preview,
        html: v.html,
        text: v.text,
        button_label: v.button_label,
        button_url: v.button_url,
        updated_at: t,
      }),
    ]);
    return id;
  }

  /** Keeps a campaign's content as a template to start others from, with its design (images already copied). */
  static async addTemplate(t: { id: string; name: string; userId: string; content: CampaignTemplate }): Promise<void> {
    const at = now();
    const c = t.content;
    await db.insert(campaignTemplates).values({
      id: t.id,
      name: t.name,
      subject: c.subject,
      preview: c.preview,
      html: c.html,
      text: c.text,
      button_label: c.button_label,
      button_url: c.button_url,
      header_image: c.header_image,
      document: c.document ?? null,
      created_by: t.userId,
      created_at: at,
      updated_at: at,
    });
  }

  /** False if there was none. */
  static async deleteTemplate(id: string): Promise<boolean> {
    return (await db.delete(campaignTemplates).where(eq(campaignTemplates.id, id))).meta.changes > 0;
  }

  /** Keeps a row or block to drop into any campaign (its images already copied). */
  static async addBlock(b: { id: string; name: string; item: string; userId: string }): Promise<void> {
    await db.insert(campaignBlocks).values({ id: b.id, name: b.name, item: b.item, created_by: b.userId, created_at: now() });
  }

  /** False if there was none. */
  static async deleteBlock(id: string): Promise<boolean> {
    return (await db.delete(campaignBlocks).where(eq(campaignBlocks.id, id))).meta.changes > 0;
  }

  /**
   * Adds a test value set to a campaign, unless it has 20 already or is gone: its id, or null. `data`: checked JSON.
   */
  static async addTestSet(t: { campaignId: string; name: string; data: string; userId: string }): Promise<string | null> {
    const id = newId();
    const at = now();
    const r = await db.run(
      sql`INSERT INTO campaign_test_sets (id, campaign_id, name, data, created_by, created_at, updated_at)
          SELECT ${id}, id, ${t.name}, ${t.data}, ${t.userId}, ${at}, ${at} FROM campaigns
          WHERE id = ${t.campaignId} AND (SELECT COUNT(*) FROM campaign_test_sets WHERE campaign_id = ${t.campaignId}) < ${MAX_TEST_SETS}`,
    );
    return r.meta.changes > 0 ? id : null;
  }

  /** Changes one of a campaign's sets. False if it has none by that id. */
  static async updateTestSet(campaignId: string, id: string, t: { name: string; data: string }): Promise<boolean> {
    const r = await db
      .update(campaignTestSets)
      .set({ name: t.name, data: t.data, updated_at: now() })
      .where(and(eq(campaignTestSets.campaign_id, campaignId), eq(campaignTestSets.id, id)));
    return r.meta.changes > 0;
  }

  /** False if the campaign had none by that id. */
  static async deleteTestSet(campaignId: string, id: string): Promise<boolean> {
    return (await db.delete(campaignTestSets).where(and(eq(campaignTestSets.campaign_id, campaignId), eq(campaignTestSets.id, id)))).meta.changes > 0;
  }

  /**
   * Adds draft `copy` with the same content, lists and settings as campaign `id`, and its own header image (copied by
   * duplicateCampaign). False if the campaign was deleted meanwhile.
   */
  static async duplicate(id: string, copy: string, c: { userId: string; name: string; headerImage: string; document: string | null }): Promise<boolean> {
    const t = now();
    const copied = sql`EXISTS (SELECT 1 FROM campaigns WHERE id = ${copy})`;
    const [made] = await batch([
      sql`INSERT INTO campaigns (id, number, name, sender_id, reply_mailbox_id, default_language, header_image, track_opens, batch_size, interval_minutes, created_by, created_at, updated_at, document)
          SELECT ${copy}, (SELECT COALESCE(MAX(number), 0) + 1 FROM campaigns), ${c.name}, sender_id, reply_mailbox_id, default_language, ${c.headerImage}, track_opens,
            batch_size, interval_minutes, ${c.userId}, ${t}, ${t}, ${c.document}
          FROM campaigns WHERE id = ${id}`,
      sql`INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at, words)
          SELECT ${copy}, language, subject, preview, html, text, button_label, button_url, ${t}, words FROM campaign_versions
          WHERE campaign_id = ${id} AND ${copied}`,
      sql`INSERT INTO campaign_lists (campaign_id, list_id) SELECT ${copy}, list_id FROM campaign_lists WHERE campaign_id = ${id} AND ${copied}`,
      sql`INSERT INTO campaign_conditions (campaign_id, position, field, operator, value)
          SELECT ${copy}, position, field, operator, value FROM campaign_conditions WHERE campaign_id = ${id} AND ${copied}`,
      // Its test value sets, with ids of their own, in the same order.
      sql`INSERT INTO campaign_test_sets (id, campaign_id, name, data, created_by, created_at, updated_at)
          SELECT lower(hex(randomblob(16))), ${copy}, name, data, ${c.userId}, created_at, ${t} FROM campaign_test_sets WHERE campaign_id = ${id} AND ${copied}`,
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
    // The rest only if the first statement changed the draft: its updated_at is now this save's.
    const saved = sql`(SELECT status = 'draft' AND updated_at = ${t} FROM campaigns WHERE id = ${id})`;
    const r = await batch([
      sql`UPDATE campaigns SET name = ${c.name}, sender_id = ${c.senderId}, reply_mailbox_id = ${c.replyMailboxId}, default_language = ${c.defaultLanguage},
            track_opens = ${c.trackOpens ? 1 : 0}, batch_size = ${c.pace?.batchSize ?? null}, interval_minutes = ${c.pace?.intervalMinutes ?? null}, updated_at = ${t}
          WHERE id = ${id} AND status = 'draft' AND (${c.readDefault ?? null} IS NULL OR default_language = ${c.readDefault ?? null})`,
      sql`DELETE FROM campaign_lists WHERE campaign_id = ${id} AND ${saved}`,
      sql`INSERT INTO campaign_lists (campaign_id, list_id) SELECT ${id}, l.id FROM lists l
          WHERE l.id IN (SELECT value FROM json_each(${JSON.stringify(c.listIds)})) AND ${saved}`,
      sql`DELETE FROM campaign_conditions WHERE campaign_id = ${id} AND ${saved}`,
      ...c.conditions.map(
        (k, i) =>
          sql`INSERT INTO campaign_conditions (campaign_id, position, field, operator, value)
              SELECT ${id}, ${i}, ${k.field}, ${k.op}, ${JSON.stringify(k.value)} WHERE ${saved}`,
      ),
      sql`DELETE FROM campaign_versions WHERE campaign_id = ${id} AND language NOT IN (SELECT value FROM json_each(${langs})) AND ${saved}`,
      ...c.versions.map(
        (v) =>
          sql`INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at)
              SELECT ${id}, ${v.language}, ${v.subject}, ${v.preview}, ${v.html}, ${v.text}, ${v.buttonLabel}, ${v.buttonUrl}, ${t} WHERE ${saved}
              ON CONFLICT (campaign_id, language) DO UPDATE SET subject = excluded.subject, preview = excluded.preview, html = excluded.html,
                text = excluded.text, button_label = excluded.button_label, button_url = excluded.button_url, updated_at = excluded.updated_at`,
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
    const r = await batch(designStatements(id, design, defaultLanguage, now()));
    return r[0].meta.changes > 0;
  }

  /**
   * Records a draft's new header image (an uploaded image's id, or '' for none), if the image is still the one the
   * caller saw. False when the campaign started meanwhile or someone else changed its image.
   */
  static async setHeaderImage(id: string, from: string, to: string): Promise<boolean> {
    const r = await db
      .update(campaigns)
      .set({ header_image: to, updated_at: now() })
      .where(and(eq(campaigns.id, id), eq(campaigns.status, "draft"), eq(campaigns.header_image, from)));
    return r.meta.changes > 0;
  }

  /** Deletes a campaign that isn't going out. Replies already received stay in their mailbox, unlabelled. */
  static async remove(id: string): Promise<boolean> {
    const r = await db.batch([
      db
        .update(messages)
        .set({ campaign_id: null, campaign_subscriber_id: null })
        .where(and(eq(messages.campaign_id, id), sql`(SELECT status FROM campaigns WHERE id = ${id}) NOT IN ('sending', 'scheduled', 'paused')`)),
      db.delete(campaigns).where(and(eq(campaigns.id, id), notInArray(campaigns.status, ["sending", "scheduled", "paused"]))),
    ]);
    return r[1].meta.changes > 0;
  }

  /** Records that someone's email loaded its image, if the campaign records opens. */
  static async recordOpen(open: OpenClaim): Promise<void> {
    await recordOpen(env.DB, open, now());
  }
}
