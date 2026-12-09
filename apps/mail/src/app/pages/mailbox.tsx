import { env } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { ChevronLeft, Download, Forward, Megaphone, OctagonAlert, Paperclip, Reply, ReplyAll, Search, Star } from "lucide-react";
import { Shell } from "@/app/components/shell";
import { type ListItem, MessageList } from "@/app/components/message-list";
import { MarkThreadRead, StarButton, ThreadToolbar } from "@/app/components/thread-actions";
import { isThreadMuted } from "@/lib/notifications";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { cn } from "@/lib/utils";
import { MailFrame } from "@/app/components/mail-frame";
import { redirect } from "@/app/http";
import { draftItem } from "@/app/pages/drafts";
import { ThreadDraft } from "@/app/pages/drafts-views";
import { threadDrafts } from "@/lib/drafts";
import { ReplyLink, ThreadReply } from "@/app/components/thread-reply";
import { missing } from "@/app/pages/errors";
import { SPAM_RETENTION_DAYS, spamReasonText as spamReason } from "@/lib/spam";
import {
  type AttachmentRow,
  folderName,
  type Folder,
  type MessageRow,
  getMailboxForUser,
  isFolder,
  listAttachments,
  parseAddrs,
  searchSql,
} from "@/lib/db";
import { formatAddr, formatBytes, formatDate, htmlHasOwnColors } from "@/lib/util";
import { plural, t } from "@lingui/core/macro";

const PAGE_SIZE = 50;

type ListRow = MessageRow & { thread_count: number; thread_unread: number; thread_starred: number; campaign_name: string | null };

/** The campaign a message answers, by name: a column of the list's queries. */
const CAMPAIGN_NAME = "(SELECT c.name FROM campaigns c WHERE c.id = m.campaign_id) AS campaign_name";

/* ---------- Folder / search list ---------- */

export async function FolderPage(ri: RequestInfo) {
  const { params, ctx, request } = ri;
  const user = ctx.user!;
  const mailbox = await getMailboxForUser(user, params.mailboxId);
  if (!mailbox) return missing(ri, "mailbox");
  const folder = params.folder;
  if (!isFolder(folder)) return missing(ri, "page");

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const offset = (page - 1) * PAGE_SIZE;

  let rows: ListRow[];
  if (q) {
    const search = searchSql(q);
    rows = (
      await env.DB.prepare(
        `SELECT m.*, 1 AS thread_count, (1 - m.is_read) AS thread_unread, m.is_starred AS thread_starred, ${CAMPAIGN_NAME} FROM messages m
         WHERE m.mailbox_id = ? AND m.folder != 'trash'
           AND ${search.sql}
         ORDER BY m.date DESC LIMIT ? OFFSET ?`,
      )
        .bind(mailbox.id, ...search.binds, PAGE_SIZE + 1, offset)
        .all<ListRow>()
    ).results;
  } else {
    // One row per conversation: the latest message of each thread in this folder.
    rows = (
      await env.DB.prepare(
        `SELECT m.*, s.thread_count, s.thread_unread, s.thread_starred, ${CAMPAIGN_NAME} FROM messages m
         JOIN (
           SELECT thread_id, MAX(date) AS last, COUNT(*) AS thread_count, SUM(1 - is_read) AS thread_unread,
             MAX(is_starred) AS thread_starred
           FROM messages WHERE mailbox_id = ?1 AND folder = ?2 GROUP BY thread_id
         ) s ON s.thread_id = m.thread_id AND s.last = m.date
         WHERE m.mailbox_id = ?1 AND m.folder = ?2
         GROUP BY m.thread_id
         ORDER BY m.date DESC LIMIT ?3 OFFSET ?4`,
      )
        .bind(mailbox.id, folder, PAGE_SIZE + 1, offset)
        .all<ListRow>()
    ).results;
  }
  const hasMore = rows.length > PAGE_SIZE;
  rows = rows.slice(0, PAGE_SIZE);
  const label = folderName(folder);
  const unreadHere = rows.filter((r) => r.thread_unread > 0).length;

  const items: ListItem[] = rows.map((m) => ({
    key: q ? m.id : m.thread_id,
    threadId: m.thread_id,
    folder: q ? m.folder : folder,
    who:
      m.direction === "out"
        ? t({ id: "list.to", message: `To ${parseAddrs(m.to_json).map((a) => a.name || a.address).join(", ") || t({ id: "list.nobody", message: "nobody" })}` })
        : m.from_name || m.from_addr,
    subject: m.subject,
    snippet: m.snippet,
    date: formatDate(m.date),
    unread: m.thread_unread > 0,
    starred: m.thread_starred > 0,
    attachments: !!m.has_attachments,
    count: m.thread_count,
    campaign: m.campaign_name,
  }));

  return (
    <Shell user={user} mailboxId={mailbox.id} folder={q ? undefined : folder} bleed fab>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b px-4 py-4 md:px-6">
        <div className="min-w-0">
          <h1 className="text-xl leading-tight font-semibold tracking-[-0.02em]">{q ? t({ id: "mailbox.search_title", message: "Search" }) : label}</h1>
          <p className="text-[13px] text-muted-foreground">
            {q
              ? t({ id: "mailbox.search_results", message: `Results for “${q}” in ${mailbox.address}` })
              : rows.length === 0
                ? mailbox.address
                : hasMore
                  ? unreadHere
                    ? t({ id: "mailbox.count_more_unread", message: plural(rows.length, { one: `#+ conversation, ${unreadHere} unread`, other: `#+ conversations, ${unreadHere} unread` }) })
                    : t({ id: "mailbox.count_more", message: plural(rows.length, { one: "#+ conversation", other: "#+ conversations" }) })
                  : unreadHere
                    ? t({ id: "mailbox.count_unread", message: plural(rows.length, { one: `# conversation, ${unreadHere} unread`, other: `# conversations, ${unreadHere} unread` }) })
                    : t({ id: "mailbox.count", message: plural(rows.length, { one: "# conversation", other: "# conversations" }) })}
          </p>
        </div>
        <form method="get" action={`/mb/${mailbox.id}/inbox`} role="search" className="relative w-full sm:w-96">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input name="q" type="search" placeholder={t({ id: "mailbox.search_placeholder", message: "Search this mailbox" })} defaultValue={q} aria-label={t({ id: "mailbox.search_label", message: "Search mail" })} className="h-9 bg-card pl-9" />
        </form>
      </div>

      {folder === "spam" && !q && (
        <p className="border-b bg-muted/50 px-4 py-2 text-[13px] text-muted-foreground md:px-6">
          {t({
            id: "mailbox.spam_note",
            message: `Spam is deleted automatically after ${SPAM_RETENTION_DAYS} days. Marking a conversation “Not spam” keeps that sender in your inbox from now on.`,
          })}
        </p>
      )}

      {items.length === 0 ? (
        <div className="grid flex-1 place-items-center px-6 py-24 text-center">
          <div>
            <div className="text-lg font-semibold">{q ? t({ id: "mailbox.nothing_found", message: "Nothing found" }) : t({ id: "mailbox.empty", message: `${label} is empty` })}</div>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {q
                ? t({ id: "mailbox.nothing_found_hint", message: "Try a name, an address or a word from the subject." })
                : folder === "inbox"
                  ? t({ id: "mailbox.empty_inbox_hint", message: `New mail to ${mailbox.address} shows up here.` })
                  : t({ id: "mailbox.empty_hint", message: "Conversations you move here show up in this list." })}
            </p>
          </div>
        </div>
      ) : (
        <MessageList mailboxId={mailbox.id} folder={folder} scope={q ? "message" : "thread"} items={items} showFolder={!!q} />
      )}

      {(page > 1 || hasMore) && (
        <div className="flex justify-end gap-2 px-4 py-4 md:px-6">
          {page > 1 && (
            <Button variant="outline" size="sm" asChild>
              <a href={pageUrl(url, page - 1)}>{t({ id: "mailbox.newer", message: "Newer" })}</a>
            </Button>
          )}
          {hasMore && (
            <Button variant="outline" size="sm" asChild>
              <a href={pageUrl(url, page + 1)}>{t({ id: "mailbox.older", message: "Older" })}</a>
            </Button>
          )}
        </div>
      )}
    </Shell>
  );
}

const pageUrl = (url: URL, p: number) => {
  const u = new URL(url);
  u.searchParams.set("page", String(p));
  return u.pathname + u.search;
};

/* ---------- Conversation view ---------- */

export async function ThreadPage(ri: RequestInfo) {
  const { params, ctx, request } = ri;
  const user = ctx.user!;
  const mailbox = await getMailboxForUser(user, params.mailboxId);
  if (!mailbox) return missing(ri, "mailbox");
  const url = new URL(request.url);
  const folder = isFolder(url.searchParams.get("f") ?? "") ? url.searchParams.get("f")! : "inbox";

  const { results: msgs } = await env.DB.prepare(
    `SELECT * FROM messages WHERE mailbox_id = ? AND thread_id = ? ${folder === "trash" ? "" : "AND folder != 'trash'"} ORDER BY date ASC`,
  )
    .bind(mailbox.id, params.threadId)
    .all<MessageRow>();
  if (!msgs.length) return redirect(`/mb/${mailbox.id}/${folder}`);

  const hasUnread = msgs.some((m) => !m.is_read);
  const atts = await listAttachments(msgs.map((m) => m.id));
  const byMsg = new Map<string, AttachmentRow[]>();
  for (const a of atts) byMsg.set(a.message_id, [...(byMsg.get(a.message_id) ?? []), a]);

  const last = msgs[msgs.length - 1];
  const lastIncoming = [...msgs].reverse().find((m) => m.direction === "in") ?? last;
  const back = `/mb/${mailbox.id}/${folder}`;
  const drafts = await threadDrafts(user, mailbox.id, params.threadId);
  const muted = await isThreadMuted(user.id, mailbox.id, params.threadId);
  const people = new Set(msgs.map((m) => m.from_addr.toLowerCase())).size;
  // Replies to campaigns: which campaign, and which subscriber wrote it.
  const replies = msgs.filter((m) => m.campaign_id);
  const labels = new Map<string, { campaign: string; campaignId: string; subscriber: string }>();
  if (replies.length) {
    const { results } = await env.DB.prepare(
      `SELECT m.id, c.id AS campaign_id, c.name, s.email, s.first_name, s.last_name FROM messages m
       JOIN campaigns c ON c.id = m.campaign_id LEFT JOIN subscribers s ON s.id = m.campaign_subscriber_id
       WHERE m.mailbox_id = ? AND m.thread_id = ? AND m.campaign_id IS NOT NULL`,
    )
      .bind(mailbox.id, params.threadId)
      .all<{ id: string; campaign_id: string; name: string; email: string | null; first_name: string | null; last_name: string | null }>();
    for (const r of results)
      labels.set(r.id, { campaign: r.name, campaignId: r.campaign_id, subscriber: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.email || "" });
  }

  return (
    <Shell user={user} mailboxId={mailbox.id} folder={folder}>
      <div className="w-full">
        <a href={back} className="mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" /> {folderName(folder as Folder)}
        </a>
        <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.025em] text-balance md:text-[32px]">
          {last.subject || t({ id: "common.no_subject", message: "(no subject)" })}
        </h1>
        <div className="mt-2 text-sm text-muted-foreground">
          {t({ id: "thread.messages", message: plural(msgs.length, { one: "# message", other: "# messages" }) })},{" "}
          {t({ id: "thread.people", message: plural(people, { one: "# person", other: "# people" }) })}
        </div>

        {hasUnread && <MarkThreadRead mailboxId={mailbox.id} threadId={params.threadId} folder={folder} />}
        <div className="my-5 border-y py-1.5">
          <ThreadToolbar mailboxId={mailbox.id} threadId={params.threadId} folder={folder} muted={muted} />
        </div>

        <div className="flex flex-col gap-3">
          {msgs.map((m) => (
            <MessageCard
              key={m.id}
              m={m}
              mailboxId={mailbox.id}
              attachments={byMsg.get(m.id) ?? []}
              campaign={labels.get(m.id) ?? null}
              open={m.id === last.id || msgs.length <= 3}
              isLast={m.id === last.id}
            />
          ))}
        </div>

        {drafts.length > 0 && (
          <div className="mt-3 flex flex-col gap-3">
            {drafts.map((d) => (
              <ThreadDraft key={d.id} mailboxId={mailbox.id} draft={draftItem(d)} />
            ))}
          </div>
        )}

        <ThreadReply mailboxId={mailbox.id} userId={user.id} replyTo={lastIncoming.id} forward={last.id} draftId={url.searchParams.get("draft")} />
      </div>
    </Shell>
  );
}

function MessageCard({
  m,
  mailboxId,
  attachments,
  campaign,
  open,
  isLast,
}: {
  m: MessageRow;
  mailboxId: string;
  attachments: AttachmentRow[];
  /** A reply to a campaign: its name, and the subscriber who wrote it. */
  campaign: { campaign: string; campaignId: string; subscriber: string } | null;
  open: boolean;
  isLast: boolean;
}) {
  const to = parseAddrs(m.to_json);
  const cc = parseAddrs(m.cc_json);
  const bcc = parseAddrs(m.bcc_json);
  const hasHtml = !!(m.html_body || m.html_key);
  const files = attachments.filter((a) => a.disposition !== "inline" || !a.content_id);
  const name = m.from_name || m.from_addr;

  return (
    <details open={open} className="group/msg rounded-lg border bg-card [&:not([open])]:bg-card/60">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-4 py-3.5 hover:bg-accent/40 group-open/msg:hover:bg-transparent [&::-webkit-details-marker]:hidden">
        <span
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold",
            m.direction === "out" ? "bg-lime text-lime-ink" : "bg-secondary text-secondary-foreground",
          )}
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">
            <span className="font-semibold">{name}</span>
            {m.from_name && <span className="ml-1.5 text-xs text-muted-foreground">{m.from_addr}</span>}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            <span className="hidden group-open/msg:inline">
              {t({ id: "thread.to", message: `to ${to.map(formatAddr).join(", ") || t({ id: "list.nobody", message: "nobody" })}` })}
              {cc.length > 0 && t({ id: "thread.cc", message: `, cc ${cc.map(formatAddr).join(", ")}` })}
              {bcc.length > 0 && t({ id: "thread.bcc", message: `, bcc ${bcc.map(formatAddr).join(", ")}` })}
            </span>
            <span className="group-open/msg:hidden">{m.snippet}</span>
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          {m.is_starred ? <Star className="size-3.5 fill-current text-violet" /> : null}
          {files.length > 0 && <Paperclip className="size-3.5" />}
          {formatDate(m.date, true)}
        </span>
      </summary>

      <div className="px-4 pb-4 md:pl-16">
        {campaign && (
          <p className="mb-3 flex flex-wrap items-center gap-x-2 rounded-md bg-lime/15 px-3 py-2 text-[13px]">
            <Megaphone className="size-4 shrink-0" aria-hidden="true" />
            <span>
              {campaign.subscriber
                ? t({ id: "thread.campaign_reply_from", message: `Reply to ${campaign.campaign} from ${campaign.subscriber}` })
                : t({ id: "thread.campaign_reply", message: `Reply to ${campaign.campaign}` })}
            </span>
          </p>
        )}
        {m.folder === "spam" && m.spam_reason && (
          <p className="mb-3 flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-[13px] text-destructive">
            <OctagonAlert className="size-4 shrink-0" /> {t({ id: "thread.in_spam", message: `In spam: ${spamReason(m.spam_reason)}` })}
          </p>
        )}
        {hasHtml ? (
          <>
            <MailFrame src={`/body/${m.id}`} title={m.subject} adaptive={!!m.html_body && !htmlHasOwnColors(m.html_body)} />
            <p className="mt-2 text-xs text-muted-foreground">
              {t({ id: "thread.images_blocked", message: "Remote images are blocked to protect your privacy." })}{" "}
              <a href={`/body/${m.id}?images=1`} target="_blank" rel="noopener" className="font-medium text-foreground underline underline-offset-2">
                {t({ id: "thread.open_with_images", message: "Open with images" })}
              </a>
            </p>
          </>
        ) : (
          <pre className="max-w-[75ch] font-sans text-[14.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{m.text_body ?? ""}</pre>
        )}

        {files.length > 0 && (
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {files.map((a) => {
              const viewable = /^(image\/|application\/pdf|text\/plain)/.test(a.content_type);
              return (
                <div key={a.id} className="flex items-center gap-3 rounded-md border p-2">
                  {a.content_type.startsWith("image/") ? (
                    <a href={`/attachments/${a.id}?inline=1`} target="_blank" rel="noopener" className="shrink-0">
                      <img src={`/attachments/${a.id}?inline=1`} alt={a.filename} loading="lazy" className="size-11 rounded-sm object-cover" />
                    </a>
                  ) : (
                    <span className="grid size-11 shrink-0 place-items-center rounded-sm bg-secondary text-[10px] font-bold text-muted-foreground uppercase">
                      {(a.filename.split(".").pop() ?? "file").slice(0, 4)}
                    </span>
                  )}
                  <div className="min-w-0 flex-1 text-[13px]">
                    <div className="truncate font-medium" title={a.filename}>
                      {a.filename}
                    </div>
                    <div className="flex gap-2 text-xs text-muted-foreground">
                      <span>{formatBytes(a.size)}</span>
                      {viewable && (
                        <a href={`/attachments/${a.id}?inline=1`} target="_blank" rel="noopener" className="font-medium text-foreground hover:underline">
                          {t({ id: "thread.view", message: "View" })}
                        </a>
                      )}
                      <a href={`/attachments/${a.id}`} className="font-medium text-foreground hover:underline">
                        {t({ id: "thread.download", message: "Download" })}
                      </a>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-4 -ml-2 flex flex-wrap gap-1">
          {/* The last message is answered from the buttons under the thread. */}
          {!isLast && (
            <>
              <Button variant="ghost" size="sm" className="text-muted-foreground" asChild>
                <ReplyLink mailboxId={mailboxId} open={{ reply: m.id }}>
                  <Reply /> {t({ id: "thread.reply", message: "Reply" })}
                </ReplyLink>
              </Button>
              <Button variant="ghost" size="sm" className="text-muted-foreground" asChild>
                <ReplyLink mailboxId={mailboxId} open={{ reply: m.id, all: true }}>
                  <ReplyAll /> {t({ id: "thread.reply_all", message: "Reply all" })}
                </ReplyLink>
              </Button>
              <Button variant="ghost" size="sm" className="text-muted-foreground" asChild>
                <ReplyLink mailboxId={mailboxId} open={{ forward: m.id }}>
                  <Forward /> {t({ id: "thread.forward", message: "Forward" })}
                </ReplyLink>
              </Button>
            </>
          )}
          <StarButton mailboxId={mailboxId} messageId={m.id} starred={!!m.is_starred} />
          {m.raw_key && (
            <Button variant="ghost" size="sm" className="text-muted-foreground" asChild>
              <a href={`/raw/${m.id}`}>
                <Download /> {t({ id: "thread.original", message: "Original .eml" })}
              </a>
            </Button>
          )}
        </div>
      </div>
    </details>
  );
}
