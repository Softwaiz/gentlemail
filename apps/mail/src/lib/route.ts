import { env, waitUntil } from "cloudflare:workers";
import type { AwsCredentials } from "@/lib/aws";
import { base64, buildMailboxMime, type MailboxMail } from "@/lib/mime";
import { type FallbackReason, noConfigurationSet, routeFailure } from "@/lib/send-errors";
import { checkDomain, type DnsRecord, loseSesEvents, readySesEvents, type SenderRow, type SenderStatus, toSender } from "@/lib/senders";
import { sesAccount, SesAnswerLost, sesCall, sesCredentials, SesError } from "@/lib/ses";
import { asciiAddress, domainOf, now } from "@/lib/util";

/*
 * The Amazon SES route for mail leaving a mailbox (PRD 29): what people write, and what the API and MCP send.
 * Campaigns have their own (lib/send.ts), which never falls back to Cloudflare.
 */

/** Past this, a message takes Cloudflare: SES's API wants it as text inside text, more than a Worker's memory holds at 25 MB. */
const SES_MAX = 10 * 1024 * 1024;

/** How long to wait before each new try when SES is over its rate, in ms (plus up to half again, so a burst spreads out). */
const WAITS = [300, 700, 1500, 3000, 5000];

export type SesOutcome =
  | { ok: true; messageId: string }
  /** `fallback`: Cloudflare may send it, and why. Null: SES refused the message itself, or (`uncertain`) may have sent it. */
  | { ok: false; fallback: FallbackReason | null; message: string; uncertain?: boolean };

/** The Message-ID SES gives a message, as its recipients see it: replies name it. */
export const sesMessageId = (id: string, region: string) => `${id}@${region === "us-east-1" ? "email" : region}.amazonses.com`;

/** A domain SES hasn't verified is asked about again when mail leaves it, at most this often. */
const RECHECK = 5 * 60_000;

/** A mailbox's way out, as its Sending tab and the New mailbox steps show it. */
export type MailboxSending = {
  id: string;
  address: string;
  send_via: "cloudflare" | "ses";
  /** Amazon SES is connected. */
  connected: boolean;
  /** Whether SES may send for its domain; null when the domain isn't in SES yet. */
  status: SenderStatus | null;
  /** The domain's DNS records, with what SES found. */
  records: DnsRecord[];
};

const domainSender = (domain: string) =>
  env.DB.prepare("SELECT * FROM senders WHERE domain = ? COLLATE NOCASE ORDER BY status = 'verified' DESC, checked_at DESC LIMIT 1").bind(domain).first<SenderRow>();

export async function mailboxSending(mailbox: { id: string; address: string; send_via: "cloudflare" | "ses" }): Promise<MailboxSending> {
  const [account, row] = await Promise.all([sesAccount(), domainSender(domainOf(mailbox.address))]);
  const sender = row && toSender(row);
  return { id: mailbox.id, address: mailbox.address, send_via: mailbox.send_via, connected: !!account, status: sender?.status ?? null, records: sender?.records ?? [] };
}

/** For the New mailbox steps: whether SES is connected, and the domains it may send for. */
export async function sesReadiness(): Promise<{ connected: boolean; ready: Set<string> }> {
  const [account, { results }] = await Promise.all([sesAccount(), env.DB.prepare("SELECT DISTINCT domain FROM senders WHERE status = 'verified'").all<{ domain: string }>()]);
  return { connected: !!account, ready: new Set(results.map((r) => r.domain.toLowerCase())) };
}

/** Whether SES can be reached, whatever it says. Asked for a few seconds: a short break in the network isn't SES being down. */
async function sesAnswers(creds: AwsCredentials) {
  for (const wait of [0, 1000, 2000]) {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    const answers = await sesCall(creds, "GET", "/v2/email/account").then(
      () => true,
      (e) => !(e instanceof SesError && e.kind === "unreachable"),
    );
    if (answers) return true;
  }
  return false;
}

export async function sendMailboxWithSes(given: MailboxMail & { bcc: MailboxMail["to"] }, domain: string, size: number): Promise<SesOutcome> {
  const inAscii = (list: MailboxMail["to"]) => list.map((a) => ({ ...a, address: asciiAddress(a.address) }));
  const mail = { ...given, to: inAscii(given.to), cc: inAscii(given.cc), bcc: inAscii(given.bcc) };
  const fall = (fallback: FallbackReason, message: string): SesOutcome => ({ ok: false, fallback, message });
  if (size > SES_MAX) return fall("too_large", "over the size sent through SES");
  let creds: AwsCredentials | null;
  try {
    creds = await sesCredentials();
  } catch {
    return fall("keys", "the SES keys can't be opened with this SETTINGS_KEY");
  }
  if (!creds) return fall("not_connected", "Amazon SES isn't connected");
  const keys = creds;
  const sender = await domainSender(domain);
  // What SES says of the domain now, asked after this message: its DNS records may be there, or gone.
  const recheck = () => {
    if (sender && now() - (sender.checked_at ?? 0) > RECHECK)
      waitUntil(checkDomain(keys, sender.domain).catch((e) => console.error("SES domain check", e instanceof Error ? e.message : e)));
  };
  if (sender?.status !== "verified") {
    recheck();
    return fall(sender?.status === "pending" ? "pending" : "unverified", `${domain} isn't verified in SES`);
  }

  const events = await readySesEvents();
  const addresses = (list: MailboxMail["to"]) => list.map((a) => a.address);
  const body: Record<string, unknown> = {
    FromEmailAddress: mail.from.address,
    Destination: { ToAddresses: addresses(mail.to), CcAddresses: addresses(mail.cc), BccAddresses: addresses(mail.bcc) },
    Content: { Raw: { Data: base64(buildMailboxMime(mail)) } },
    ...(events && { ConfigurationSetName: events.configurationSet }),
  };
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await sesCall<{ MessageId?: string }>(creds, "POST", "/v2/email/outbound-emails", body);
      return { ok: true, messageId: r.MessageId ? sesMessageId(r.MessageId, creds.region) : "" };
    } catch (e) {
      // Sent: only its ID is unknown.
      if (e instanceof SesAnswerLost) return { ok: true, messageId: "" };
      if (!(e instanceof SesError)) throw e;
      // The connection broke. If SES is down, it hasn't taken the message. If it answers, it may have: another copy
      // through Cloudflare could reach everyone twice.
      if (e.kind === "unreachable" && (await sesAnswers(creds))) return { ok: false, fallback: null, message: e.message, uncertain: true };
      // Not taken: sent again without the set. Admins see in the settings that reports need setting up again.
      if (events && body.ConfigurationSetName && noConfigurationSet(e)) {
        delete body.ConfigurationSetName;
        await loseSesEvents(events);
        continue;
      }
      const { retry, fallback, uncertain } = routeFailure(e);
      // SES doesn't know an address or the domain: perhaps ours, though it was verified when last asked.
      if (fallback === "sandbox" || fallback === "unverified") recheck();
      if (!retry || attempt >= WAITS.length) return { ok: false, fallback, message: e.message, uncertain };
      await new Promise((done) => setTimeout(done, WAITS[attempt] * (1 + Math.random() / 2)));
    }
  }
}

/**
 * What admins are told: mail that took Cloudflare because SES couldn't send it, by reason, since SES last sent one for the
 * same mailbox; for one mailbox, or all that use SES. A message too large for SES, or sent while the domain waits for its
 * DNS records, is expected: it isn't counted.
 */
export async function sesFallbacks(mailboxId: string | null = null): Promise<{ reason: FallbackReason; count: number; last: number }[]> {
  const { results } = await env.DB.prepare(
    `SELECT f.fallback_reason AS reason, COUNT(*) AS count, MAX(f.date) AS last FROM messages f
       JOIN mailboxes m ON m.id = f.mailbox_id AND m.send_via = 'ses'
       LEFT JOIN (SELECT mailbox_id, MAX(date) AS date FROM messages WHERE sent_via = 'ses' GROUP BY mailbox_id) s ON s.mailbox_id = f.mailbox_id
     WHERE f.fallback_reason IS NOT NULL AND f.fallback_reason NOT IN ('too_large', 'pending')
       AND f.date > COALESCE(s.date, 0) AND (?1 IS NULL OR f.mailbox_id = ?1)
     GROUP BY f.fallback_reason ORDER BY last DESC`,
  )
    .bind(mailboxId)
    .all<{ reason: FallbackReason; count: number; last: number }>();
  return results;
}

/** How many messages mailboxes sent through SES since the month began (UTC). Campaigns are counted apart. */
export async function sesMailboxSends(at = new Date()): Promise<number> {
  const from = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE sent_via = 'ses' AND date >= ?").bind(from).first<{ n: number }>())?.n ?? 0;
}
