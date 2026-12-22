import { env } from "cloudflare:workers";
import { MailboxQuery } from "@/data/mailboxes/query";
import { MessageQuery } from "@/data/messages/query";
import { MessageMutation } from "@/data/messages/mutation";
import type { ContactsFor } from "./contacts";
import type { User } from "./auth";
import { type Addr, domainOf } from "./util";

export { domainOf };

export type Folder = "inbox" | "sent" | "archive" | "trash" | "spam";
export const FOLDERS: { id: Folder }[] = [{ id: "inbox" }, { id: "sent" }, { id: "archive" }, { id: "spam" }, { id: "trash" }];
export { folderName } from "@/lib/folders";
const FOLDER_IDS: ReadonlySet<string> = new Set(FOLDERS.map((f) => f.id));
export const isFolder = (f: string): f is Folder => FOLDER_IDS.has(f);

export type Mailbox = {
  id: string;
  address: string;
  display_name: string;
  /** Plain text: the signature itself, or the plain version of signature_html. */
  signature: string;
  signature_html: string;
  signature_line: number;
  logo_key: string | null;
  logo_type: string | null;
  logo_ratio: number | null;
  logo_width: number;
  logo_link: string;
  logo_position: "left" | "above";
  active: number;
  /** How its mail goes out (lib/route.ts). */
  send_via: "cloudflare" | "ses";
  /** Who sees its contacts besides the people who can open it (lib/contacts.ts). */
  contacts_for: ContactsFor;
  created_at: number;
};

export type MessageRow = {
  id: string;
  mailbox_id: string;
  thread_id: string;
  folder: Folder;
  direction: "in" | "out";
  message_id: string | null;
  in_reply_to: string | null;
  references_hdr: string | null;
  from_addr: string;
  from_name: string;
  to_json: string;
  cc_json: string;
  bcc_json: string;
  reply_to: string | null;
  subject: string;
  snippet: string;
  text_body: string | null;
  html_body: string | null;
  html_key: string | null;
  raw_key: string | null;
  size: number;
  has_attachments: number;
  is_read: number;
  is_starred: number;
  date: number;
  spam_reason: string | null;
  /** A reply to a campaign: the campaign and the subscriber who wrote it. */
  campaign_id?: string | null;
  campaign_subscriber_id?: string | null;
  /** The route a sent message took, and why it wasn't its mailbox's own (lib/send-errors.ts). */
  sent_via?: "cloudflare" | "ses" | null;
  fallback_reason?: string | null;
};

export type AttachmentRow = {
  id: string;
  message_id: string;
  filename: string;
  content_type: string;
  size: number;
  r2_key: string;
  content_id: string | null;
  disposition: string;
};

export const parseAddrs = (json: string): Addr[] => {
  try {
    return JSON.parse(json);
  } catch {
    return [];
  }
};

/** `list` without `exclude` (the mailbox's own address), empty addresses or repeats. */
const uniqAddrs = (list: Addr[], exclude: string) => {
  const seen = new Set([exclude.toLowerCase()]);
  return list.filter((a) => {
    const k = a.address?.toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/**
 * Who a reply goes to, as the webmail answers: the sender of a message received,
 * the recipients of one sent from this mailbox. Reply-all adds everyone else in
 * To and Cc as cc. The mailbox itself is never a recipient.
 */
export function replyRecipients(
  original: Pick<MessageRow, "direction" | "from_name" | "from_addr" | "reply_to" | "to_json" | "cc_json">,
  mailboxAddress: string,
  all = false,
): { to: Addr[]; cc: Addr[] } {
  const target =
    original.direction === "out" ? parseAddrs(original.to_json) : [{ name: original.from_name, address: original.reply_to || original.from_addr }];
  const to = uniqAddrs(target, mailboxAddress);
  if (!all) return { to, cc: [] };
  const already = new Set(to.map((a) => a.address.toLowerCase()));
  const cc = uniqAddrs(
    [...parseAddrs(original.to_json), ...parseAddrs(original.cc_json)].filter((a) => !already.has(a.address?.toLowerCase())),
    mailboxAddress,
  );
  return { to, cc };
}

export async function getHtmlBody(msg: MessageRow): Promise<string | null> {
  if (msg.html_body) return msg.html_body;
  if (msg.html_key) {
    const obj = await env.MAIL_BUCKET.get(msg.html_key);
    return obj ? obj.text() : null;
  }
  return null;
}

/** Deletes a message and its R2 objects. */
export async function deleteMessageForever(msg: MessageRow) {
  const atts = await MessageQuery.attachments([msg.id]);
  const keys = [...atts.map((a) => a.r2_key), msg.raw_key, msg.html_key].filter(
    (k): k is string => !!k,
  );
  if (keys.length) await env.MAIL_BUCKET.delete(keys);
  await MessageMutation.remove(msg.id);
}

export type SwitcherGroup = {
  domain: string;
  mailboxes: { id: string; address: string; name: string; unread: number; active: boolean }[];
};

/** Mailboxes a user can open, grouped by domain, with inbox unread counts. */
export async function switcherGroups(user: User): Promise<SwitcherGroup[]> {
  const groups = new Map<string, SwitcherGroup>();
  for (const m of await MailboxQuery.listFor(user)) {
    const d = domainOf(m.address);
    if (!groups.has(d)) groups.set(d, { domain: d, mailboxes: [] });
    groups.get(d)!.mailboxes.push({ id: m.id, address: m.address, name: m.display_name, unread: m.unread, active: !!m.active });
  }
  return [...groups.values()].sort((a, b) => a.domain.localeCompare(b.domain));
}
