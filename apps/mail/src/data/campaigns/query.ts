import { env } from "cloudflare:workers";
import { and, count, desc, eq, gte, ne, notInArray, sql } from "drizzle-orm";
import type { CampaignRow, VersionRow } from "@/lib/campaigns";
import { type Condition, conditionsOf } from "@/lib/campaigns/conditions";
import { paceOf } from "@/lib/campaigns/engine";
import { campaignImageOf, openedCount } from "@/lib/campaigns/opens";
import type { Pace } from "@/lib/campaigns/pace";
import { countRecipients, someRecipients } from "@/lib/campaigns/recipients";
import { type TestSet, type TestValues, checkValues } from "@/lib/campaigns/test-values";
import { db } from "../db";
import { campaignBlocks, campaignLists, campaignSends, campaignTemplates, campaignTestSets, campaignVersions, campaigns, listMembers, messages, subscribers } from "../schema";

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
 *
 * Those lib/campaigns/ functions are given env.DB, as their tests give them a database of their own: they move with
 * src/lib/ (PRD 41, step 3).
 */

const PAGE_SIZE = 25;
const blockColumns = { id: campaignBlocks.id, name: campaignBlocks.name, item: campaignBlocks.item };
const setColumns = { id: campaignTestSets.id, name: campaignTestSets.name, data: campaignTestSets.data };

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
    const total = await db.$count(campaigns);
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const at = Math.min(Math.max(1, Math.floor(page) || 1), pages);
    // SQL: four subqueries about each campaign read better written out.
    const results = await db.all<CampaignListItem>(
      sql`SELECT c.*,
            COALESCE((SELECT v.subject FROM campaign_versions v WHERE v.campaign_id = c.id AND v.language = c.default_language), '') AS subject,
            COALESCE((SELECT group_concat(l.name, ', ') FROM campaign_lists cl JOIN lists l ON l.id = cl.list_id WHERE cl.campaign_id = c.id), '') AS lists,
            (SELECT COUNT(*) FROM campaign_sends s WHERE s.campaign_id = c.id AND s.status = 'sent') AS sent,
            (SELECT COUNT(*) FROM campaign_sends s WHERE s.campaign_id = c.id) AS total
          FROM campaigns c ORDER BY c.updated_at DESC, c.number DESC LIMIT ${PAGE_SIZE} OFFSET ${(at - 1) * PAGE_SIZE}`,
    );
    return { rows: results, total, page: at, pages };
  }

  static async any(): Promise<boolean> {
    return !!(await db.select({ id: campaigns.id }).from(campaigns).limit(1).get());
  }

  static async exists(id: string): Promise<boolean> {
    return !!(await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, id)).get());
  }

  static async get(id: string): Promise<CampaignRow | null> {
    return (await db.select().from(campaigns).where(eq(campaigns.id, id)).get()) ?? null;
  }

  /** What it says, in each language it's written in. */
  static async versions(id: string): Promise<VersionRow[]> {
    return db.select().from(campaignVersions).where(eq(campaignVersions.campaign_id, id)).orderBy(campaignVersions.language);
  }

  /** The lists it goes to. */
  static async listIds(id: string): Promise<string[]> {
    const found = await db.select({ list_id: campaignLists.list_id }).from(campaignLists).where(eq(campaignLists.campaign_id, id));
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
    const row = await db
      .select({ email: subscribers.email, first_name: subscribers.first_name, last_name: subscribers.last_name, language: subscribers.language, fields: subscribers.fields })
      .from(subscribers)
      .where(
        and(
          eq(subscribers.id, subscriberId),
          sql`EXISTS (SELECT 1 FROM list_members lm JOIN campaign_lists cl ON cl.list_id = lm.list_id AND cl.campaign_id = ${campaignId} WHERE lm.subscriber_id = ${subscribers.id})`,
        ),
      )
      .get();
    return row ?? null;
  }

  /** The templates people saved, by name. GentleMail's own are in lib/campaigns/templates.ts. */
  static async templates(): Promise<{ id: string; name: string }[]> {
    return db.select({ id: campaignTemplates.id, name: campaignTemplates.name }).from(campaignTemplates).orderBy(sql`${campaignTemplates.name} COLLATE NOCASE`);
  }

  static async template(id: string): Promise<CampaignTemplate | null> {
    return (await db.select().from(campaignTemplates).where(eq(campaignTemplates.id, id)).get()) ?? null;
  }

  /** The rows and blocks people saved, newest first. */
  static async blocks(): Promise<SavedBlock[]> {
    return db.select(blockColumns).from(campaignBlocks).orderBy(desc(campaignBlocks.created_at), campaignBlocks.id).limit(200);
  }

  static async block(id: string): Promise<SavedBlock | null> {
    return (await db.select(blockColumns).from(campaignBlocks).where(eq(campaignBlocks.id, id)).get()) ?? null;
  }

  /** A campaign's test value sets (PRD 37), oldest first; a set whose data can't be read comes with none. */
  static async testSets(campaignId: string): Promise<TestSet[]> {
    const list = await db.select(setColumns).from(campaignTestSets).where(eq(campaignTestSets.campaign_id, campaignId)).orderBy(campaignTestSets.created_at, campaignTestSets.id).limit(50);
    return list.map((r) => ({ id: r.id, name: r.name, values: readValues(r.data) }));
  }

  /** One of a campaign's sets, null if it has none by that id. */
  static async testSet(campaignId: string, id: string): Promise<TestSet | null> {
    const r = await db.select(setColumns).from(campaignTestSets).where(and(eq(campaignTestSets.campaign_id, campaignId), eq(campaignTestSets.id, id))).get();
    return r ? { id: r.id, name: r.name, values: readValues(r.data) } : null;
  }

  /** How fast it goes: its own pace within the admins' limits, or theirs. */
  static async pace(c: Pick<CampaignRow, "batch_size" | "interval_minutes">): Promise<Pace> {
    return paceOf(env.DB, c);
  }

  /** Where a campaign stands: who got it, who didn't and why, by language. Three queries, whatever its size. */
  static async progress(c: CampaignRow): Promise<Progress> {
    const versions = JSON.stringify((await CampaignQuery.versions(c.id)).map((v) => v.language));
    const [byStatus, byLanguage, left] = await db.batch([
      db.select({ status: campaignSends.status, n: count() }).from(campaignSends).where(eq(campaignSends.campaign_id, c.id)).groupBy(campaignSends.status),
      // The version each person gets: theirs if it was written, the default otherwise (or the one they were sent).
      db
        .select({
          language: sql<string>`COALESCE(${campaignSends.language}, CASE WHEN ${subscribers.language} IN (SELECT value FROM json_each(${versions})) THEN ${subscribers.language} ELSE ${c.default_language} END)`,
          sent: sql<number | null>`SUM(${campaignSends.status} = 'sent')`,
          total: count(),
        })
        .from(campaignSends)
        .innerJoin(subscribers, eq(subscribers.id, campaignSends.subscriber_id))
        .where(and(eq(campaignSends.campaign_id, c.id), notInArray(campaignSends.status, ["skipped", "cancelled"])))
        .groupBy(sql`1`)
        .orderBy(sql`1`),
      db
        .select({ n: count() })
        .from(campaignSends)
        .innerJoin(listMembers, and(eq(listMembers.subscriber_id, campaignSends.subscriber_id), eq(listMembers.list_id, campaignSends.list_id)))
        .where(and(eq(campaignSends.campaign_id, c.id), eq(listMembers.status, "unsubscribed"), gte(listMembers.left_at, c.started_at ?? 0))),
    ]);
    const n = (s: string) => byStatus.find((r) => r.status === s)?.n ?? 0;
    const statuses = ["waiting", "sending", "sent", "failed", "skipped", "unknown", "cancelled"];
    return {
      total: statuses.reduce((a, s) => a + n(s), 0),
      waiting: n("waiting") + n("sending"),
      sent: n("sent"),
      failed: n("failed"),
      skipped: n("skipped"),
      unknown: n("unknown"),
      cancelled: n("cancelled"),
      unsubscribed: left[0]?.n ?? 0,
      languages: byLanguage.map((r) => ({ language: r.language, sent: r.sent ?? 0, total: r.total })),
    };
  }

  /** How many people opened it at least once. */
  static async opened(id: string): Promise<number> {
    return openedCount(env.DB, id);
  }

  /** The latest replies to a campaign, in the mailboxes this person can open. */
  static async replies(campaignId: string, mailboxIds: string[], limit = 10): Promise<CampaignReply[]> {
    if (!mailboxIds.length) return [];
    return db
      .select({
        id: messages.id,
        mailbox_id: messages.mailbox_id,
        thread_id: messages.thread_id,
        folder: messages.folder,
        subject: messages.subject,
        date: messages.date,
        from_addr: messages.from_addr,
        from_name: messages.from_name,
        first_name: subscribers.first_name,
        last_name: subscribers.last_name,
      })
      .from(messages)
      .leftJoin(subscribers, eq(subscribers.id, messages.campaign_subscriber_id))
      .where(
        and(
          eq(messages.campaign_id, campaignId),
          sql`${messages.mailbox_id} IN (SELECT value FROM json_each(${JSON.stringify(mailboxIds)}))`,
          ne(messages.folder, "trash"),
        ),
      )
      .orderBy(desc(messages.date))
      .limit(limit);
  }
}
