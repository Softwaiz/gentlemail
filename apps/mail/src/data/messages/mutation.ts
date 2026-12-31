import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { SQLiteUpdateSetSource } from "drizzle-orm/sqlite-core";
import { type Addr, chunks } from "@/lib/util";
import { db, statement } from "../db";
import { messages, sentTo } from "../schema";

/*
 * Changes to messages that people make: marking, moving, deleting. Reads are in query.ts. Storing a message that arrives
 * or is sent is part of receiving and sending (lib/inbound.ts, lib/outbound.ts), and so is linking a reply to its
 * campaign (lib/campaigns/replies.ts). Deleting a message's files from R2 is lib/db.ts's deleteMessageForever, which
 * then calls remove.
 *
 * Nothing here checks access: callers do, before calling (the mailbox, or an API key's organize permission). So never
 * add "use server" to this file: browsers could then call these directly.
 */

/** Why a message someone marked as spam is there, as the open email says. */
const MARKED_SPAM = "You marked it as spam, so this sender is blocked.";

/** Back to where it came from: Sent for what was sent, Inbox for what was received. */
const backHome = sql`CASE ${messages.direction} WHEN 'out' THEN 'sent' ELSE 'inbox' END`;

/** What a change sets on each message. */
const CHANGES = {
  read: { is_read: 1 },
  unread: { is_read: 0 },
  star: { is_starred: 1 },
  unstar: { is_starred: 0 },
  archive: { folder: "archive" },
  trash: { folder: "trash" },
  // The API's: moved, nothing else.
  spam: { folder: "spam" },
  inbox: { folder: backHome },
  // The webmail's: marked as spam, which also blocks the sender (lib/spam.ts) and says so; and back out of it.
  markedSpam: { folder: "spam", is_read: 1, spam_reason: MARKED_SPAM },
  notSpam: { folder: backHome, spam_reason: null },
} satisfies Record<string, SQLiteUpdateSetSource<typeof messages>>;

export type MessageChange = keyof typeof CHANGES;

export class MessageMutation {
  /** Applies a change to these messages, any number of them. */
  static async change(ids: string[], change: MessageChange): Promise<void> {
    const [first, ...rest] = chunks(ids).map((part) => db.update(messages).set(CHANGES[change]).where(inArray(messages.id, part)));
    if (first) await db.batch([first, ...rest]);
  }

  /** Marks a conversation of this mailbox read, as its page shows it: what's in Trash only with `withTrash`. */
  static async readThread(mailboxId: string, threadId: string, withTrash: boolean): Promise<void> {
    await db
      .update(messages)
      .set({ is_read: 1 })
      .where(
        and(eq(messages.mailbox_id, mailboxId), eq(messages.thread_id, threadId), eq(messages.is_read, 0), withTrash ? undefined : ne(messages.folder, "trash")),
      );
  }

  /** Only the row: its files go first (deleteMessageForever in lib/db.ts). */
  static async remove(id: string): Promise<void> {
    await db.delete(messages).where(eq(messages.id, id));
  }

  /**
   * Keeps who a sent message went to, for their contact's page. A statement: it runs with the one that keeps the sent
   * copy, after it. SQL: the addresses go in as one JSON value, however many there are.
   */
  static sentTo(messageId: string, people: Addr[]): D1PreparedStatement {
    const emails = [...new Set(people.map((p) => p.address.toLowerCase()))];
    return statement(sql`INSERT INTO ${sentTo} (email, message_id) SELECT value, ${messageId} FROM json_each(${JSON.stringify(emails)})`);
  }
}
