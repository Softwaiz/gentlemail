import { env } from "cloudflare:workers";
import { type Addr, chunks } from "@/lib/util";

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

/** What a change sets on each message. */
const CHANGES = {
  read: { set: "is_read = 1", binds: [] },
  unread: { set: "is_read = 0", binds: [] },
  star: { set: "is_starred = 1", binds: [] },
  unstar: { set: "is_starred = 0", binds: [] },
  archive: { set: "folder = 'archive'", binds: [] },
  trash: { set: "folder = 'trash'", binds: [] },
  // The API's: moved, nothing else.
  spam: { set: "folder = 'spam'", binds: [] },
  inbox: { set: "folder = CASE direction WHEN 'out' THEN 'sent' ELSE 'inbox' END", binds: [] },
  // The webmail's: marked as spam, which also blocks the sender (lib/spam.ts) and says so; and back out of it.
  markedSpam: { set: "folder = 'spam', is_read = 1, spam_reason = ?", binds: [MARKED_SPAM] },
  notSpam: { set: "folder = CASE direction WHEN 'out' THEN 'sent' ELSE 'inbox' END, spam_reason = NULL", binds: [] },
} satisfies Record<string, { set: string; binds: string[] }>;

export type MessageChange = keyof typeof CHANGES;

export class MessageMutation {
  /** Applies a change to these messages, any number of them. */
  static async change(ids: string[], change: MessageChange): Promise<void> {
    const { set, binds } = CHANGES[change];
    if (!ids.length) return;
    await env.DB.batch(chunks(ids).map((part) => env.DB.prepare(`UPDATE messages SET ${set} WHERE id IN (${part.map(() => "?").join(",")})`).bind(...binds, ...part)));
  }

  /** Marks a conversation of this mailbox read, as its page shows it: what's in Trash only with `withTrash`. */
  static async readThread(mailboxId: string, threadId: string, withTrash: boolean): Promise<void> {
    await env.DB.prepare(
      `UPDATE messages SET is_read = 1 WHERE mailbox_id = ? AND thread_id = ? AND is_read = 0
       ${withTrash ? "" : "AND folder != 'trash'"}`,
    )
      .bind(mailboxId, threadId)
      .run();
  }

  /** Only the row: its files go first (deleteMessageForever in lib/db.ts). */
  static async remove(id: string): Promise<void> {
    await env.DB.prepare("DELETE FROM messages WHERE id = ?").bind(id).run();
  }

  /** Keeps who a sent message went to, for their contact's page. A statement: it runs with the one that keeps the sent copy, after it. */
  static sentTo(messageId: string, people: Addr[]): D1PreparedStatement {
    const emails = [...new Set(people.map((p) => p.address.toLowerCase()))];
    return env.DB.prepare("INSERT INTO sent_to (email, message_id) SELECT value, ? FROM json_each(?)").bind(messageId, JSON.stringify(emails));
  }
}
