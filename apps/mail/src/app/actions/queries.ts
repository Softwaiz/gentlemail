"use server";

import { env } from "cloudflare:workers";
import { requestInfo, serverQuery } from "rwsdk/worker";
import { signedIn } from "@/app/actions/guards";
import type { MessageDetails } from "@/app/components/mail/message-details";
import { parseAddrs, switcherGroups } from "@/lib/db";
import { MessageQuery } from "@/data/messages/query";
import { authChecks, headerBlock, parseHeaders } from "@/lib/headers";
import { formatAddr, formatBytes, formatDate } from "@/lib/util";

/** Fresh mailbox list with unread counts for the switcher. Data only: the page isn't re-rendered. */
export const getSwitcherGroups = serverQuery([signedIn, async () => switcherGroups(requestInfo.ctx.user!)]);

/** Headers are at the start of the original; its attachments aren't read for them. */
const HEADERS_MAX = 128 * 1024;

/** Where a message comes from and its headers, for someone who can open it; null for anyone else. */
export const getMessageDetails = serverQuery([
  signedIn,
  async (id: string): Promise<MessageDetails | null> => {
    const m = (await MessageQuery.getFor(requestInfo.ctx.user!, String(id)))?.msg;
    if (!m) return null;
    const original = m.raw_key ? await env.MAIL_BUCKET.get(m.raw_key, { range: { offset: 0, length: HEADERS_MAX } }) : null;
    const block = original ? headerBlock(await original.text()) : null;
    const headers = block && parseHeaders(block.text);
    const names = (json: string) => parseAddrs(json).map(formatAddr).join(", ");
    return {
      from: formatAddr({ name: m.from_name, address: m.from_addr }),
      replyTo: m.reply_to && m.reply_to.toLowerCase() !== m.from_addr.toLowerCase() ? m.reply_to : null,
      to: names(m.to_json),
      cc: names(m.cc_json),
      bcc: names(m.bcc_json),
      date: formatDate(m.date, true),
      subject: m.subject,
      messageId: m.message_id,
      size: m.size ? formatBytes(m.size) : "",
      incoming: m.direction === "in",
      sentVia: m.sent_via ?? null,
      // The state of the AWS account is for admins.
      fallbackReason: m.fallback_reason && m.fallback_reason !== "too_large" && requestInfo.ctx.user!.role !== "admin" ? "other" : (m.fallback_reason ?? null),
      checks: m.direction === "in" && headers ? authChecks(headers) : null,
      headers,
      raw: block?.text ?? "",
      cut: block?.cut ?? false,
    };
  },
]);
