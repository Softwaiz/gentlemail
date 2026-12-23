import { env } from "cloudflare:workers";
import type { User } from "@/lib/auth";
import type { AttachmentRow, Folder, MessageRow } from "@/lib/db";
import { chunks } from "@/lib/util";
import { MailboxQuery } from "../mailboxes/query";
import { type Mailboxes, exists, rows } from "../rows";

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
 * SQL condition for a search, for the webmail and the API: the words anywhere in
 * the subject, sender, To, Cc or text of message `m`. % and _ match themselves.
 */
export function searchSql(term: string): { sql: string; binds: string[] } {
  const like = `%${term.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
  const columns = ["m.subject", "m.from_addr", "m.from_name", "m.to_json", "m.cc_json", "m.text_body"];
  return { sql: `(${columns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(" OR ")})`, binds: columns.map(() => like) };
}

/** The campaign a message answers, by name: a column of the list's queries. */
const CAMPAIGN_NAME = "(SELECT c.name FROM campaigns c WHERE c.id = m.campaign_id) AS campaign_name";

export class MessageQuery {
  /** A message with its mailbox's address, whoever may see it: the caller checks (can() for API keys). */
  static withMailbox(id: string): Promise<MessageIn | null> {
    return env.DB.prepare("SELECT m.*, b.address AS mailbox_address FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id WHERE m.id = ?")
      .bind(id)
      .first<MessageIn>();
  }

  /** The message and its mailbox, if this person may open that mailbox. */
  static async getFor(user: User, messageId: string) {
    const msg = await env.DB.prepare("SELECT * FROM messages WHERE id = ?")
      .bind(messageId)
      .first<MessageRow>();
    if (!msg) return null;
    const mailbox = await MailboxQuery.getFor(user, msg.mailbox_id);
    if (!mailbox) return null;
    return { msg, mailbox };
  }

  /** A message of this mailbox. */
  static in(mailboxId: string, id: string): Promise<MessageRow | null> {
    return env.DB.prepare("SELECT * FROM messages WHERE id = ? AND mailbox_id = ?").bind(id, mailboxId).first<MessageRow>();
  }

  /** A message of this mailbox, with its conversation. */
  static threadOf(mailboxId: string, id: string): Promise<Pick<MessageRow, "id" | "thread_id"> | null> {
    return env.DB.prepare("SELECT id, thread_id FROM messages WHERE id = ? AND mailbox_id = ?")
      .bind(id, mailboxId)
      .first<Pick<MessageRow, "id" | "thread_id">>();
  }

  /** Whether this mailbox has a message of this conversation, in any folder. */
  static hasThread(mailboxId: string, threadId: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM messages WHERE mailbox_id = ? AND thread_id = ? LIMIT 1").bind(mailboxId, threadId));
  }

  /** Where a message just sent went: its conversation and the way it took. */
  static sent(id: string): Promise<{ thread_id: string; sent_via: string } | null> {
    return env.DB.prepare("SELECT thread_id, sent_via FROM messages WHERE id = ?").bind(id).first<{ thread_id: string; sent_via: string }>();
  }

  /**
   * The messages of this mailbox that a selection names: messages by id, or whole conversations by thread id (only
   * their messages in `folder`, when given). Any number of ids.
   */
  static async selected(mailboxId: string, ids: string[], by: "message" | "thread", folder?: Folder): Promise<MessageRow[]> {
    const col = by === "message" ? "id" : "thread_id";
    const msgs: MessageRow[] = [];
    for (const part of chunks(ids)) {
      const { results } = await env.DB.prepare(
        `SELECT * FROM messages WHERE mailbox_id = ? AND ${col} IN (${part.map(() => "?").join(",")}) ${folder ? "AND folder = ?" : ""}`,
      )
        .bind(mailboxId, ...part, ...(folder ? [folder] : []))
        .all<MessageRow>();
      msgs.push(...results);
    }
    return msgs;
  }

  /** A conversation of this mailbox, oldest first; what's in Trash only with `withTrash`. */
  static thread(mailboxId: string, threadId: string, withTrash: boolean): Promise<MessageRow[]> {
    return rows<MessageRow>(
      env.DB.prepare(`SELECT * FROM messages WHERE mailbox_id = ? AND thread_id = ? ${withTrash ? "" : "AND folder != 'trash'"} ORDER BY date ASC`).bind(
        mailboxId,
        threadId,
      ),
    );
  }

  /** The replies to campaigns in a conversation of this mailbox. */
  static campaignReplies(mailboxId: string, threadId: string): Promise<CampaignReply[]> {
    return rows<CampaignReply>(
      env.DB.prepare(
        `SELECT m.id, c.id AS campaign_id, c.name, s.email, s.first_name, s.last_name FROM messages m
       JOIN campaigns c ON c.id = m.campaign_id LEFT JOIN subscribers s ON s.id = m.campaign_subscriber_id
       WHERE m.mailbox_id = ? AND m.thread_id = ? AND m.campaign_id IS NOT NULL`,
      ).bind(mailboxId, threadId),
    );
  }

  /** A folder of this mailbox, one line per conversation (its latest message), newest first. */
  static conversations(mailboxId: string, folder: Folder, limit: number, offset: number): Promise<ListRow[]> {
    return rows<ListRow>(
      env.DB.prepare(
        `SELECT m.*, s.thread_count, s.thread_unread, s.thread_starred, ${CAMPAIGN_NAME} FROM messages m
         JOIN (
           SELECT thread_id, MAX(date) AS last, COUNT(*) AS thread_count, SUM(1 - is_read) AS thread_unread,
             MAX(is_starred) AS thread_starred
           FROM messages WHERE mailbox_id = ?1 AND folder = ?2 GROUP BY thread_id
         ) s ON s.thread_id = m.thread_id AND s.last = m.date
         WHERE m.mailbox_id = ?1 AND m.folder = ?2
         GROUP BY m.thread_id
         ORDER BY m.date DESC LIMIT ?3 OFFSET ?4`,
      ).bind(mailboxId, folder, limit, offset),
    );
  }

  /** The webmail's search in this mailbox: the messages found outside Trash, newest first, as lines of a list. */
  static found(mailboxId: string, q: string, limit: number, offset: number): Promise<ListRow[]> {
    const search = searchSql(q);
    return rows<ListRow>(
      env.DB.prepare(
        `SELECT m.*, 1 AS thread_count, (1 - m.is_read) AS thread_unread, m.is_starred AS thread_starred, ${CAMPAIGN_NAME} FROM messages m
         WHERE m.mailbox_id = ? AND m.folder != 'trash'
           AND ${search.sql}
         ORDER BY m.date DESC LIMIT ? OFFSET ?`,
      ).bind(mailboxId, ...search.binds, limit, offset),
    );
  }

  /** Messages across the mailboxes given, newest first, with their mailbox's address: the API's list and search. */
  static find(f: MessageFilter): Promise<MessageIn[]> {
    const where: string[] = [];
    const binds: unknown[] = [];
    if (typeof f.mailboxes === "string") {
      where.push("m.mailbox_id = ?");
      binds.push(f.mailboxes);
    } else {
      // Worked out in SQL: no limit on how many.
      where.push(`m.mailbox_id IN (${f.mailboxes.sql})`);
      binds.push(...f.mailboxes.binds);
    }
    if (f.folder !== "all") {
      where.push("m.folder = ?");
      binds.push(f.folder);
    } else if (f.skipJunk) where.push("m.folder NOT IN ('spam', 'trash')");
    if (f.unread) where.push("m.is_read = 0");
    if (f.search) {
      const s = searchSql(f.search);
      where.push(s.sql);
      binds.push(...s.binds);
    }
    if (f.since != null) {
      where.push("m.date > ?");
      binds.push(f.since);
    }
    return rows<MessageIn>(
      env.DB.prepare(
        `SELECT m.*, b.address AS mailbox_address FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY m.date DESC LIMIT ?`,
      ).bind(...binds, f.limit),
    );
  }

  /**
   * A conversation across the mailboxes given, for an assistant: its first message, its `newest` latest ones (newest
   * first) and how many it has.
   */
  static async threadIn(mailboxes: Mailboxes, threadId: string, newest: number): Promise<{ first: MessageIn | undefined; newest: MessageIn[]; count: number }> {
    const from = `FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id WHERE m.thread_id = ? AND m.mailbox_id IN (${mailboxes.sql})`;
    const select = (order: string, limit: number) =>
      env.DB.prepare(`SELECT m.*, b.address AS mailbox_address ${from} ORDER BY m.date ${order}, m.id ${order} LIMIT ?`).bind(threadId, ...mailboxes.binds, limit);
    const [first, latest, count] = await env.DB.batch<any>([
      select("ASC", 1),
      select("DESC", newest),
      env.DB.prepare(`SELECT COUNT(*) AS n ${from}`).bind(threadId, ...mailboxes.binds),
    ]);
    return { first: first.results[0] as MessageIn | undefined, newest: latest.results as MessageIn[], count: (count.results[0] as { n: number }).n };
  }

  /** Unread messages per folder of one mailbox. */
  static async unreadByFolder(mailboxId: string): Promise<Partial<Record<Folder, number>>> {
    const { results } = await env.DB.prepare("SELECT folder, COUNT(*) AS n FROM messages WHERE mailbox_id = ? AND is_read = 0 GROUP BY folder")
      .bind(mailboxId)
      .all<{ folder: Folder; n: number }>();
    return Object.fromEntries(results.map((r) => [r.folder, r.n]));
  }

  /** The attachments of these messages, oldest first. Any number of ids. */
  static async attachments(messageIds: string[]): Promise<AttachmentRow[]> {
    const out: AttachmentRow[] = [];
    for (const part of chunks(messageIds)) {
      const { results } = await env.DB.prepare(`SELECT * FROM attachments WHERE message_id IN (${part.map(() => "?").join(",")}) ORDER BY created_at`)
        .bind(...part)
        .all<AttachmentRow>();
      out.push(...results);
    }
    return out;
  }

  /** An attachment, whoever may see it: the caller checks its message (getFor). */
  static attachment(id: string): Promise<AttachmentRow | null> {
    return env.DB.prepare("SELECT * FROM attachments WHERE id = ?").bind(id).first<AttachmentRow>();
  }

  /** An attachment with its message's mailbox, whoever may see it: the caller checks (can() for API keys). */
  static attachmentWithMailbox(id: string) {
    return env.DB.prepare(
      `SELECT a.*, m.mailbox_id, b.address AS mailbox_address FROM attachments a
     JOIN messages m ON m.id = a.message_id JOIN mailboxes b ON b.id = m.mailbox_id WHERE a.id = ?`,
    )
      .bind(id)
      .first<{ r2_key: string; filename: string; content_type: string; mailbox_id: string; mailbox_address: string }>();
  }
}
