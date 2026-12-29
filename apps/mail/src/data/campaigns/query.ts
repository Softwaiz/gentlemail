import { env } from "cloudflare:workers";
import type { CampaignRow, VersionRow } from "@/lib/campaigns";
import { type Condition, conditionsOf } from "@/lib/campaigns/conditions";
import { paceOf } from "@/lib/campaigns/engine";
import { campaignImageOf, openedCount } from "@/lib/campaigns/opens";
import type { Pace } from "@/lib/campaigns/pace";
import { countRecipients, someRecipients } from "@/lib/campaigns/recipients";
import { type TestSet, type TestValues, checkValues } from "@/lib/campaigns/test-values";
import { exists, rows } from "../rows";

const readValues = (data: string): TestValues => {
  try {
    const c = checkValues(JSON.parse(data));
    return c.ok ? c.values : {};
  } catch {
    return {};
  }
};

/*
 * Campaigns: what's written, who they reach and how far they got. Writes are in mutation.ts. Sending them is one piece
 * of work, in lib/campaigns/. The engine, and what it shares with the pages (conditions, recipients, pace, opens), read
 * from the database they're given, so their tests can run them on their own: the methods here call those.
 *
 * Nothing here checks access: callers do, before calling (campaignsOnly, and which mailboxes a person can open). So
 * never add "use server" to this file: browsers could then call these directly.
 */

const PAGE_SIZE = 25;

export type CampaignListItem = CampaignRow & { subject: string; lists: string; sent: number; total: number };
/** What a campaign can start from. */
export type CampaignTemplate = { subject: string; preview: string; html: string; text: string; button_label: string; button_url: string; header_image: string; document?: string | null };
/** A row or block saved to drop into any campaign (PRD 36): `item` is its JSON. */
export type SavedBlock = { id: string; name: string; item: string };
export type CampaignReply = {
  id: string;
  mailbox_id: string;
  thread_id: string;
  folder: string;
  subject: string;
  date: number;
  from_addr: string;
  from_name: string;
  first_name: string | null;
  last_name: string | null;
};
type PreviewSubscriber = { email: string; first_name: string; last_name: string; language: string | null; fields: string };

export type Progress = {
  total: number;
  waiting: number;
  sent: number;
  failed: number;
  skipped: number;
  unknown: number;
  cancelled: number;
  /** People who left the list they got it from after it started. */
  unsubscribed: number;
  /** Per version: how many were sent, of how many it goes to. */
  languages: { language: string; sent: number; total: number }[];
};

export class CampaignQuery {
  /** A page of campaigns, the latest changed first, with their default subject, list names and how many were sent. */
  static async list(page: number): Promise<{ rows: CampaignListItem[]; total: number; page: number; pages: number }> {
    const total = (await env.DB.prepare("SELECT COUNT(*) AS n FROM campaigns").first<{ n: number }>())?.n ?? 0;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const at = Math.min(Math.max(1, Math.floor(page) || 1), pages);
    const { results } = await env.DB.prepare(
      `SELECT c.*,
         COALESCE((SELECT v.subject FROM campaign_versions v WHERE v.campaign_id = c.id AND v.language = c.default_language), '') AS subject,
         COALESCE((SELECT group_concat(l.name, ', ') FROM campaign_lists cl JOIN lists l ON l.id = cl.list_id WHERE cl.campaign_id = c.id), '') AS lists,
         (SELECT COUNT(*) FROM campaign_sends s WHERE s.campaign_id = c.id AND s.status = 'sent') AS sent,
         (SELECT COUNT(*) FROM campaign_sends s WHERE s.campaign_id = c.id) AS total
       FROM campaigns c ORDER BY c.updated_at DESC, c.number DESC LIMIT ? OFFSET ?`,
    )
      .bind(PAGE_SIZE, (at - 1) * PAGE_SIZE)
      .all<CampaignListItem>();
    return { rows: results, total, page: at, pages };
  }

  static async any(): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM campaigns LIMIT 1"));
  }

  static async exists(id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM campaigns WHERE id = ?").bind(id));
  }

  static async get(id: string): Promise<CampaignRow | null> {
    return env.DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first<CampaignRow>();
  }

  /** What it says, in each language it's written in. */
  static async versions(id: string): Promise<VersionRow[]> {
    return rows(env.DB.prepare("SELECT * FROM campaign_versions WHERE campaign_id = ? ORDER BY language").bind(id));
  }

  /** The lists it goes to. */
  static async listIds(id: string): Promise<string[]> {
    const found = await rows<{ list_id: string }>(env.DB.prepare("SELECT list_id FROM campaign_lists WHERE campaign_id = ?").bind(id));
    return found.map((r) => r.list_id);
  }

  /** Only people matching all of these get it. */
  static async conditions(id: string): Promise<Condition[]> {
    return conditionsOf(env.DB, id);
  }

  /** Its header image, for the address its emails load it from. */
  static async headerImage(id: string): Promise<{ id: string; header_image: string } | null> {
    return campaignImageOf(env.DB, id);
  }

  /** How many people a campaign to these lists would reach. */
  static async countRecipients(listIds: string[], conditions: Condition[] = []): Promise<number> {
    return countRecipients(env.DB, listIds, conditions);
  }

  /** A few of the people a campaign to these lists would reach, to preview it as. */
  static async someRecipients(listIds: string[], conditions: Condition[] = []): ReturnType<typeof someRecipients> {
    return someRecipients(env.DB, listIds, 20, conditions);
  }

  /** Someone to preview a campaign as: only if they're on one of its lists. */
  static async previewPerson(campaignId: string, subscriberId: string): Promise<PreviewSubscriber | null> {
    return env.DB.prepare(
      `SELECT s.email, s.first_name, s.last_name, s.language, s.fields FROM subscribers s
       WHERE s.id = ? AND EXISTS (SELECT 1 FROM list_members lm JOIN campaign_lists cl ON cl.list_id = lm.list_id AND cl.campaign_id = ? WHERE lm.subscriber_id = s.id)`,
    )
      .bind(subscriberId, campaignId)
      .first<PreviewSubscriber>();
  }

  /** The templates people saved, by name. GentleMail's own are in lib/campaigns/templates.ts. */
  static async templates(): Promise<{ id: string; name: string }[]> {
    return rows(env.DB.prepare("SELECT id, name FROM campaign_templates ORDER BY name COLLATE NOCASE"));
  }

  static async template(id: string): Promise<CampaignTemplate | null> {
    return env.DB.prepare("SELECT * FROM campaign_templates WHERE id = ?").bind(id).first<CampaignTemplate>();
  }

  /** The rows and blocks people saved, newest first. */
  static async blocks(): Promise<SavedBlock[]> {
    return rows(env.DB.prepare("SELECT id, name, item FROM campaign_blocks ORDER BY created_at DESC, id LIMIT 200"));
  }

  static async block(id: string): Promise<SavedBlock | null> {
    return env.DB.prepare("SELECT id, name, item FROM campaign_blocks WHERE id = ?").bind(id).first<SavedBlock>();
  }

  /** A campaign's test value sets (PRD 37), oldest first; a set whose data can't be read comes with none. */
  static async testSets(campaignId: string): Promise<TestSet[]> {
    const list = await rows<{ id: string; name: string; data: string }>(
      env.DB.prepare("SELECT id, name, data FROM campaign_test_sets WHERE campaign_id = ? ORDER BY created_at, id LIMIT 50").bind(campaignId),
    );
    return list.map((r) => ({ id: r.id, name: r.name, values: readValues(r.data) }));
  }

  /** One of a campaign's sets, null if it has none by that id. */
  static async testSet(campaignId: string, id: string): Promise<TestSet | null> {
    const r = await env.DB.prepare("SELECT id, name, data FROM campaign_test_sets WHERE campaign_id = ? AND id = ?").bind(campaignId, id).first<{ id: string; name: string; data: string }>();
    return r ? { id: r.id, name: r.name, values: readValues(r.data) } : null;
  }

  /** How fast it goes: its own pace within the admins' limits, or theirs. */
  static async pace(c: Pick<CampaignRow, "batch_size" | "interval_minutes">): Promise<Pace> {
    return paceOf(env.DB, c);
  }

  /** Where a campaign stands: who got it, who didn't and why, by language. Three queries, whatever its size. */
  static async progress(c: CampaignRow): Promise<Progress> {
    const versions = JSON.stringify((await CampaignQuery.versions(c.id)).map((v) => v.language));
    const [byStatus, byLanguage, left] = await env.DB.batch([
      env.DB.prepare("SELECT status, COUNT(*) AS n FROM campaign_sends WHERE campaign_id = ? GROUP BY status").bind(c.id),
      // The version each person gets: theirs if it was written, the default otherwise (or the one they were sent).
      env.DB.prepare(
        `SELECT COALESCE(cs.language, CASE WHEN s.language IN (SELECT value FROM json_each(?)) THEN s.language ELSE ? END) AS language,
           SUM(cs.status = 'sent') AS sent, COUNT(*) AS total
         FROM campaign_sends cs JOIN subscribers s ON s.id = cs.subscriber_id
         WHERE cs.campaign_id = ? AND cs.status NOT IN ('skipped', 'cancelled') GROUP BY 1 ORDER BY 1`,
      ).bind(versions, c.default_language, c.id),
      env.DB.prepare(
        `SELECT COUNT(*) AS n FROM campaign_sends cs JOIN list_members lm ON lm.subscriber_id = cs.subscriber_id AND lm.list_id = cs.list_id
         WHERE cs.campaign_id = ? AND lm.status = 'unsubscribed' AND lm.left_at >= ?`,
      ).bind(c.id, c.started_at ?? 0),
    ]);
    const n = (s: string) => (byStatus.results as { status: string; n: number }[]).find((r) => r.status === s)?.n ?? 0;
    const statuses = ["waiting", "sending", "sent", "failed", "skipped", "unknown", "cancelled"];
    return {
      total: statuses.reduce((a, s) => a + n(s), 0),
      waiting: n("waiting") + n("sending"),
      sent: n("sent"),
      failed: n("failed"),
      skipped: n("skipped"),
      unknown: n("unknown"),
      cancelled: n("cancelled"),
      unsubscribed: (left.results[0] as { n: number } | undefined)?.n ?? 0,
      languages: (byLanguage.results as { language: string; sent: number; total: number }[]).map((r) => ({ language: r.language, sent: r.sent ?? 0, total: r.total })),
    };
  }

  /** How many people opened it at least once. */
  static async opened(id: string): Promise<number> {
    return openedCount(env.DB, id);
  }

  /** The latest replies to a campaign, in the mailboxes this person can open. */
  static async replies(campaignId: string, mailboxIds: string[], limit = 10): Promise<CampaignReply[]> {
    if (!mailboxIds.length) return [];
    const { results } = await env.DB.prepare(
      `SELECT m.id, m.mailbox_id, m.thread_id, m.folder, m.subject, m.date, m.from_addr, m.from_name, s.first_name, s.last_name
       FROM messages m LEFT JOIN subscribers s ON s.id = m.campaign_subscriber_id
       WHERE m.campaign_id = ? AND m.mailbox_id IN (SELECT value FROM json_each(?)) AND m.folder != 'trash'
       ORDER BY m.date DESC LIMIT ?`,
    )
      .bind(campaignId, JSON.stringify(mailboxIds), limit)
      .all<CampaignReply>();
    return results;
  }
}
