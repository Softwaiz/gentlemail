import { and, asc, count, desc, eq, getTableColumns, gt, inArray, isNotNull, ne, notInArray, or, type SQL, sql } from "drizzle-orm";
import type { User } from "@/lib/auth";
import type { AttachmentRow, Folder, MessageRow } from "@/lib/db";
import { chunks } from "@/lib/util";
import { db } from "../db";
import { MailboxQuery } from "../mailboxes/query";
import { type Mailboxes, fragment, likeEscaped, likeText } from "../rows";
import { attachments, campaigns, mailboxes, messages, subscribers } from "../schema";

/*
 * Messages and their attachments, as the webmail, the API and assistants read them. Writes are in mutation.ts. Receiving
 * and sending mail are pieces of work of their own (lib/inbound.ts, lib/outbound.ts); bodies kept in R2 are read by
 * getHtmlBody in lib/db.ts.
 *
 * Who may read a message is who may read its mailbox. Reads across mailboxes take those mailboxes (`Mailboxes`): for a
 * person, MailboxQuery.openableBy; for an API key or an assistant, mailboxesWith(auth, "read") in lib/apikeys.ts. Reads of
 * one mailbox take its id, once the caller has checked it may open it.
 *
 * Nothing else here checks access: callers do, before calling. So never add "use server" to this file: browsers could
 * then call these directly.
 */

/** A message with its mailbox's address. */
export type MessageIn = MessageRow & { mailbox_address: string };
/** A line of a folder's list: the latest message of a conversation, or a message found. */
export type ListRow = MessageRow & { thread_count: number; thread_unread: number; thread_starred: number; campaign_name: string | null };
/** A reply to a campaign: which campaign, and the subscriber who wrote it. */
export type CampaignReply = { id: string; campaign_id: string; name: string; email: string | null; first_name: string | null; last_name: string | null };

/** What to find across mailboxes, for the API and assistants. */
export type MessageFilter = {
  /** One mailbox's id, already checked, or the mailboxes the caller may read. */
  mailboxes: string | Mailboxes;
  /** A folder, or every folder; `skipJunk` leaves out spam and trash then. */
  folder: Folder | "all";
  skipJunk?: boolean;
  unread?: boolean;
  /** Words to find, as the webmail's search finds them. */
  search?: string;
  /** Received after, in epoch milliseconds. */
  since?: number;
  limit: number;
};

/**
 * SQL condition for a search, for the webmail and the API: the words anywhere in the subject, sender, To, Cc or text of
 * a message. % and _ match themselves.
 */
export function searchSql(term: string): SQL {
  const like = `%${likeText(term)}%`;
  const columns = [messages.subject, messages.from_addr, messages.from_name, messages.to_json, messages.cc_json, messages.text_body];
  return sql`(${or(...columns.map((c) => likeEscaped(c, like)))})`;
}

/** A message with its mailbox's address, from messages joined to their mailbox. */
const withAddress = { ...getTableColumns(messages), mailbox_address: mailboxes.address };
const joinedToMailbox = () => db.select(withAddress).from(messages).innerJoin(mailboxes, eq(mailboxes.id, messages.mailbox_id));

/** The campaign a message answers, by name: a column of the list's queries. Written out with its table: see found(). */
const CAMPAIGN_NAME = sql<string | null>`(SELECT c.name FROM campaigns c WHERE c.id = messages.campaign_id)`;

export class MessageQuery {
  /** A message with its mailbox's address, whoever may see it: the caller checks (can() for API keys). */
  static async withMailbox(id: string): Promise<MessageIn | null> {
    return (await joinedToMailbox().where(eq(messages.id, id)).get()) ?? null;
  }

  /** The message and its mailbox, if this person may open that mailbox. */
  static async getFor(user: User, messageId: string) {
    const msg: MessageRow | undefined = await db.select().from(messages).where(eq(messages.id, messageId)).get();
    if (!msg) return null;
    const mailbox = await MailboxQuery.getFor(user, msg.mailbox_id);
    if (!mailbox) return null;
    return { msg, mailbox };
  }

  /** A message of this mailbox. */
  static async in(mailboxId: string, id: string): Promise<MessageRow | null> {
    return (await db.select().from(messages).where(and(eq(messages.id, id), eq(messages.mailbox_id, mailboxId))).get()) ?? null;
  }

  /** A message of this mailbox, with its conversation. */
  static async threadOf(mailboxId: string, id: string): Promise<Pick<MessageRow, "id" | "thread_id"> | null> {
    const row = await db
      .select({ id: messages.id, thread_id: messages.thread_id })
      .from(messages)
      .where(and(eq(messages.id, id), eq(messages.mailbox_id, mailboxId)))
      .get();
    return row ?? null;
  }

  /** Whether this mailbox has a message of this conversation, in any folder. */
  static async hasThread(mailboxId: string, threadId: string): Promise<boolean> {
    const row = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.mailbox_id, mailboxId), eq(messages.thread_id, threadId)))
      .limit(1)
      .get();
    return !!row;
  }

  /** Where a message just sent went: its conversation and the way it took. */
  static async sent(id: string): Promise<{ thread_id: string; sent_via: string } | null> {
    const row = await db.select({ thread_id: messages.thread_id, sent_via: messages.sent_via }).from(messages).where(eq(messages.id, id)).get();
    return (row as { thread_id: string; sent_via: string } | undefined) ?? null;
  }

  /**
   * The messages of this mailbox that a selection names: messages by id, or whole conversations by thread id (only
   * their messages in `folder`, when given). Any number of ids.
   */
  static async selected(mailboxId: string, ids: string[], by: "message" | "thread", folder?: Folder): Promise<MessageRow[]> {
    const col = by === "message" ? messages.id : messages.thread_id;
    const msgs: MessageRow[] = [];
    for (const part of chunks(ids)) {
      msgs.push(
        ...(await db
          .select()
          .from(messages)
          .where(and(eq(messages.mailbox_id, mailboxId), inArray(col, part), folder ? eq(messages.folder, folder) : undefined))),
      );
    }
    return msgs;
  }

  /** A conversation of this mailbox, oldest first; what's in Trash only with `withTrash`. */
  static async thread(mailboxId: string, threadId: string, withTrash: boolean): Promise<MessageRow[]> {
    return db
      .select()
      .from(messages)
      .where(and(eq(messages.mailbox_id, mailboxId), eq(messages.thread_id, threadId), withTrash ? undefined : ne(messages.folder, "trash")))
      .orderBy(asc(messages.date));
  }

  /** The replies to campaigns in a conversation of this mailbox. */
  static async campaignReplies(mailboxId: string, threadId: string): Promise<CampaignReply[]> {
    return db
      .select({
        id: messages.id,
        campaign_id: campaigns.id,
        name: campaigns.name,
        email: subscribers.email,
        first_name: subscribers.first_name,
        last_name: subscribers.last_name,
      })
      .from(messages)
      .innerJoin(campaigns, eq(campaigns.id, messages.campaign_id))
      .leftJoin(subscribers, eq(subscribers.id, messages.campaign_subscriber_id))
      .where(and(eq(messages.mailbox_id, mailboxId), eq(messages.thread_id, threadId), isNotNull(messages.campaign_id)));
  }

  /**
   * A folder of this mailbox, one line per conversation (its latest message), newest first. SQL: a join on a grouped
   * subquery, then grouped again, reads better written out.
   */
  static async conversations(mailboxId: string, folder: Folder, limit: number, offset: number): Promise<ListRow[]> {
    return db.all<ListRow>(
      sql`SELECT m.*, s.thread_count, s.thread_unread, s.thread_starred,
                 (SELECT c.name FROM campaigns c WHERE c.id = m.campaign_id) AS campaign_name
          FROM messages m
          JOIN (
            SELECT thread_id, MAX(date) AS last, COUNT(*) AS thread_count, SUM(1 - is_read) AS thread_unread,
              MAX(is_starred) AS thread_starred
            FROM messages WHERE mailbox_id = ${mailboxId} AND folder = ${folder} GROUP BY thread_id
          ) s ON s.thread_id = m.thread_id AND s.last = m.date
          WHERE m.mailbox_id = ${mailboxId} AND m.folder = ${folder}
          GROUP BY m.thread_id
          ORDER BY m.date DESC LIMIT ${limit} OFFSET ${offset}`,
    );
  }

  /** The webmail's search in this mailbox: the messages found outside Trash, newest first, as lines of a list. */
  static async found(mailboxId: string, q: string, limit: number, offset: number): Promise<ListRow[]> {
    // In a select from one table Drizzle writes columns without their table, so a subquery among the columns names its
    // own (CAMPAIGN_NAME): written with ${messages.campaign_id}, it would read the campaign's own id.
    return db
      .select({
        ...getTableColumns(messages),
        thread_count: sql<number>`1`,
        thread_unread: sql<number>`(1 - messages.is_read)`,
        thread_starred: sql<number>`messages.is_starred`,
        campaign_name: CAMPAIGN_NAME,
      })
      .from(messages)
      .where(and(eq(messages.mailbox_id, mailboxId), ne(messages.folder, "trash"), searchSql(q)))
      .orderBy(desc(messages.date))
      .limit(limit)
      .offset(offset);
  }

  /** Messages across the mailboxes given, newest first, with their mailbox's address: the API's list and search. */
  static async find(f: MessageFilter): Promise<MessageIn[]> {
    return joinedToMailbox()
      .where(
        and(
          // Worked out in SQL: no limit on how many.
          typeof f.mailboxes === "string" ? eq(messages.mailbox_id, f.mailboxes) : sql`${messages.mailbox_id} IN (${fragment(f.mailboxes)})`,
          f.folder !== "all" ? eq(messages.folder, f.folder) : f.skipJunk ? notInArray(messages.folder, ["spam", "trash"]) : undefined,
          f.unread ? eq(messages.is_read, 0) : undefined,
          f.search ? searchSql(f.search) : undefined,
          f.since != null ? gt(messages.date, f.since) : undefined,
        ),
      )
      .orderBy(desc(messages.date))
      .limit(f.limit);
  }

  /**
   * A conversation across the mailboxes given, for an assistant: its first message, its `newest` latest ones (newest
   * first) and how many it has.
   */
  static async threadIn(open: Mailboxes, threadId: string, newest: number): Promise<{ first: MessageIn | undefined; newest: MessageIn[]; count: number }> {
    const where = and(eq(messages.thread_id, threadId), sql`${messages.mailbox_id} IN (${fragment(open)})`);
    const [first, latest, counted] = await db.batch([
      joinedToMailbox().where(where).orderBy(asc(messages.date), asc(messages.id)).limit(1),
      joinedToMailbox().where(where).orderBy(desc(messages.date), desc(messages.id)).limit(newest),
      db.select({ n: count() }).from(messages).innerJoin(mailboxes, eq(mailboxes.id, messages.mailbox_id)).where(where),
    ]);
    return { first: first[0], newest: latest, count: counted[0].n };
  }

  /** Unread messages per folder of one mailbox. */
  static async unreadByFolder(mailboxId: string): Promise<Partial<Record<Folder, number>>> {
    const results = await db
      .select({ folder: messages.folder, n: count() })
      .from(messages)
      .where(and(eq(messages.mailbox_id, mailboxId), eq(messages.is_read, 0)))
      .groupBy(messages.folder);
    return Object.fromEntries(results.map((r) => [r.folder, r.n]));
  }

  /** The attachments of these messages, oldest first. Any number of ids. */
  static async attachments(messageIds: string[]): Promise<AttachmentRow[]> {
    const out: AttachmentRow[] = [];
    for (const part of chunks(messageIds)) out.push(...(await db.select().from(attachments).where(inArray(attachments.message_id, part)).orderBy(attachments.created_at)));
    return out;
  }

  /** An attachment, whoever may see it: the caller checks its message (getFor). */
  static async attachment(id: string): Promise<AttachmentRow | null> {
    return (await db.select().from(attachments).where(eq(attachments.id, id)).get()) ?? null;
  }

  /** An attachment with its message's mailbox, whoever may see it: the caller checks (can() for API keys). */
  static async attachmentWithMailbox(id: string) {
    const row = await db
      .select({ ...getTableColumns(attachments), mailbox_id: messages.mailbox_id, mailbox_address: mailboxes.address })
      .from(attachments)
      .innerJoin(messages, eq(messages.id, attachments.message_id))
      .innerJoin(mailboxes, eq(mailboxes.id, messages.mailbox_id))
      .where(eq(attachments.id, id))
      .get();
    return row ?? null;
  }
}
