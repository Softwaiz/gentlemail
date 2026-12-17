import { env } from "cloudflare:workers";
import type { AwsCredentials } from "@/lib/aws";
import { block } from "@/lib/do-not-send";
import { normalizeEmail } from "@/lib/lists";
import { noConfigurationSet } from "@/lib/send-errors";
import { SAME_KEYS, sameKeysBinds, sesAccount, sesCall, sesCredentials, SesError } from "@/lib/ses";
import { snsCall, xmlValue } from "@/lib/sns";
import { domainOf, newId, now } from "@/lib/util";

/*
 * Senders and SES events (PRD 16, items 16 and 17).
 *
 * A sender is a From address on a domain verified in Amazon SES. Adding one creates the domain's SES identity
 * (Easy DKIM) and a custom MAIL FROM on bounce.<domain>, and keeps the DNS records to add. "Check again" asks SES.
 *
 * SES events: one configuration set per instance publishes bounces and complaints to an SNS topic, which posts
 * them to this instance (/hooks/ses, checked in src/app/ses-hook.ts). A permanent bounce or a complaint puts the
 * address on the do-not-send list and marks it bounced on every list.
 */

export type SenderStatus = "pending" | "verified" | "failed";

/** One DNS record to add for a sender's domain. `status` is what SES saw; DMARC is recommended, SES doesn't check it. */
export type DnsRecord = {
  kind: "dkim" | "mail_from_mx" | "mail_from_spf" | "dmarc";
  type: "CNAME" | "MX" | "TXT";
  name: string;
  value: string;
  status: "pending" | "ok" | "failed" | "recommended";
};

export type SenderRow = {
  id: string;
  email: string;
  name: string;
  domain: string;
  status: SenderStatus;
  dns: string;
  checked_at: number | null;
  identity_created: number;
  /** Made for a mailbox that sends through SES: in campaigns, only for people who can open it. */
  for_mailbox?: number;
  created_at: number;
  updated_at: number;
};

export type Sender = Omit<SenderRow, "dns" | "identity_created"> & { records: DnsRecord[] };

export const toSender = ({ dns, identity_created: _, ...row }: SenderRow): Sender => ({ ...row, records: JSON.parse(dns) as DnsRecord[] });

export const listSenders = async () =>
  (await env.DB.prepare("SELECT * FROM senders ORDER BY email COLLATE NOCASE").all<SenderRow>()).results.map(toSender);

export const getSender = (id: string) => env.DB.prepare("SELECT * FROM senders WHERE id = ?").bind(id).first<SenderRow>();

/** The sender with this From address, or null. */
export const senderByEmail = (email: string) => env.DB.prepare("SELECT * FROM senders WHERE email = ?").bind(normalizeEmail(email)).first<SenderRow>();

/** The From address's domain, as the SES identity: news@News.Example.com → news.example.com. */
export const senderDomain = domainOf;

/** A plausible From address: one @, a dotted domain, nothing SES or a mail header would choke on. */
export const isSenderAddress = (s: string) => /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(s) && s.length <= 254;

/** Common two-part endings (example.co.uk is a whole domain). Not every one there is: the warning only shows when it's clear. */
const TWO_PART_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "com.au", "net.au", "org.au", "edu.au", "co.nz", "org.nz",
  "co.jp", "ne.jp", "or.jp", "co.kr", "co.za", "co.in", "co.id", "co.il", "co.th", "com.br", "com.mx", "com.ar", "com.co",
  "com.cn", "com.hk", "com.tw", "com.sg", "com.my", "com.tr", "com.ng", "com.gh", "com.eg", "com.pk", "com.ph", "com.vn",
]);

/** True for news.example.com, false for example.com and example.co.uk. Unknown endings count as subdomains (no warning). */
export function isSubdomain(domain: string) {
  const labels = domain.toLowerCase().split(".");
  const suffix = TWO_PART_SUFFIXES.has(labels.slice(-2).join(".")) ? 2 : 1;
  return labels.length > suffix + 1;
}

/* ---------- SES identities ---------- */

type Identity = {
  VerifiedForSendingStatus?: boolean;
  DkimAttributes?: { Status?: string; Tokens?: string[] };
  MailFromAttributes?: { MailFromDomain?: string; MailFromDomainStatus?: string };
};

const path = (domain: string) => `/v2/email/identities/${encodeURIComponent(domain)}`;
const recordStatus = (s?: string): DnsRecord["status"] => (s === "SUCCESS" ? "ok" : s === "FAILED" ? "failed" : "pending");

/** The records to add and the sender's status, from what SES says about the identity. */
export function readIdentity(domain: string, region: string, id: Identity): { status: SenderStatus; records: DnsRecord[] } {
  const dkim = recordStatus(id.DkimAttributes?.Status);
  const mailFrom = id.MailFromAttributes?.MailFromDomain || `bounce.${domain}`;
  const mailFromStatus = recordStatus(id.MailFromAttributes?.MailFromDomainStatus);
  const records: DnsRecord[] = [
    ...(id.DkimAttributes?.Tokens ?? []).map((token): DnsRecord => ({
      kind: "dkim",
      type: "CNAME",
      name: `${token}._domainkey.${domain}`,
      value: `${token}.dkim.amazonses.com`,
      status: dkim,
    })),
    { kind: "mail_from_mx", type: "MX", name: mailFrom, value: `10 feedback-smtp.${region}.amazonses.com`, status: mailFromStatus },
    { kind: "mail_from_spf", type: "TXT", name: mailFrom, value: '"v=spf1 include:amazonses.com ~all"', status: mailFromStatus },
    { kind: "dmarc", type: "TXT", name: `_dmarc.${domain}`, value: '"v=DMARC1; p=none;"', status: "recommended" },
  ];
  const status: SenderStatus = id.VerifiedForSendingStatus ? "verified" : dkim === "failed" ? "failed" : "pending";
  return { status, records };
}

export const fetchIdentity = (creds: AwsCredentials, domain: string) => sesCall<Identity>(creds, "GET", path(domain));

/**
 * Creates the domain's SES identity (Easy DKIM, sends with the configuration set when there is one). An identity
 * already in the account is kept as it is: `created` is false then. Its MAIL FROM is setMailFrom(), apart, so a
 * caller can delete an identity it just created if a later step fails.
 */
export async function createIdentity(creds: AwsCredentials, domain: string, events?: SesEvents | null): Promise<{ created: boolean }> {
  const configurationSet = events?.configurationSet;
  try {
    await sesCall(creds, "POST", "/v2/email/identities", { EmailIdentity: domain, ...(configurationSet && { ConfigurationSetName: configurationSet }) });
    return { created: true };
  } catch (e) {
    if (!(e instanceof SesError)) throw e;
    if (events && noConfigurationSet(e)) {
      await loseSesEvents(events);
      return createIdentity(creds, domain);
    }
    if (e.type !== "AlreadyExistsException") throw e;
    return { created: false };
  }
}

/** The identity's MAIL FROM on bounce.<domain>, so bounces come back to SES under the sender's own domain. */
export const setMailFrom = (creds: AwsCredentials, domain: string) =>
  sesCall(creds, "PUT", `${path(domain)}/mail-from`, { MailFromDomain: `bounce.${domain}`, BehaviorOnMxFailure: "USE_DEFAULT_VALUE" });

/** Deletes the identity at SES; one that's already gone is fine. */
export async function deleteIdentity(creds: AwsCredentials, domain: string) {
  try {
    await sesCall(creds, "DELETE", path(domain));
  } catch (e) {
    if (!(e instanceof SesError && e.type === "NotFoundException")) throw e;
  }
}

/** Asks SES about a domain and saves what it says on every sender of that domain, unless SES was connected with other keys meanwhile. */
export async function checkDomain(creds: AwsCredentials, domain: string) {
  const t = now();
  let identity: Identity;
  try {
    identity = await fetchIdentity(creds, domain);
  } catch (e) {
    // Not in this SES account or region (any more): it can't send, and there's nothing of GentleMail's left to delete.
    if (e instanceof SesError && e.type === "NotFoundException")
      await env.DB.prepare(`UPDATE senders SET status = 'failed', identity_created = 0, checked_at = ?, updated_at = ? WHERE domain = ? AND ${SAME_KEYS}`).bind(t, t, domain, ...sameKeysBinds(creds)).run();
    throw e;
  }
  const { status, records } = readIdentity(domain, creds.region, identity);
  await env.DB.prepare(`UPDATE senders SET status = ?, dns = ?, checked_at = ?, updated_at = ? WHERE domain = ? AND ${SAME_KEYS}`)
    .bind(status, JSON.stringify(records), t, t, domain, ...sameKeysBinds(creds))
    .run();
  return { status, records };
}

/**
 * "Check again", asked by an admin: a domain that's no longer in SES (removed there, or SES connected with another account
 * or region) is added again first, so its new DNS records show.
 */
export async function recheckDomain(creds: AwsCredentials, domain: string) {
  try {
    return await checkDomain(creds, domain);
  } catch (e) {
    if (!(e instanceof SesError && e.type === "NotFoundException")) throw e;
  }
  const { created } = await createIdentity(creds, domain, await readySesEvents());
  if (created) {
    try {
      await setMailFrom(creds, domain);
      await env.DB.prepare(`UPDATE senders SET identity_created = 1 WHERE domain = ? AND ${SAME_KEYS}`).bind(domain, ...sameKeysBinds(creds)).run();
    } catch (e) {
      // All or nothing: the next "Check again" starts over, rather than leave the domain without its MAIL FROM.
      await deleteIdentity(creds, domain).catch((d) => console.error("couldn't delete the SES identity again", d));
      throw e;
    }
  }
  return checkDomain(creds, domain);
}

/** Saves a new sender with what SES said about its domain. */
export async function insertSender(s: { email: string; name: string; domain: string; status: SenderStatus; records: DnsRecord[]; identityCreated: boolean; forMailbox?: boolean }) {
  const id = newId();
  const t = now();
  await env.DB.prepare(
    "INSERT INTO senders (id, email, name, domain, status, dns, checked_at, identity_created, for_mailbox, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, normalizeEmail(s.email), s.name, s.domain, s.status, JSON.stringify(s.records), t, s.identityCreated ? 1 : 0, s.forMailbox ? 1 : 0, t, t)
    .run();
  return id;
}

/* ---------- SES events: configuration set → SNS topic → /hooks/ses ---------- */

/** How SES events reach this instance, kept in `settings`. */
export type SesEvents = {
  configurationSet: string;
  topicArn: string;
  endpoint: string;
  /** SNS confirmed the subscription: events arrive. */
  confirmed: boolean;
  /**
   * False while set-up is under way (saved early, so SNS's confirmation, which can arrive at once, is accepted)
   * or if it stopped half way: the configuration set may not exist yet. Absent on a set-up from before this field.
   */
  complete?: boolean;
  /** The configuration set is gone from SES, or SES is another account now: campaigns wait until it's set up again. */
  lost?: boolean;
  /** When its AWS account was left (SES disconnected, or connected with another one): what it reports counts for OLD_TOPIC more. */
  leftAt?: number;
  /** Topics of accounts used before: what they report about mail already sent counts `until` then. */
  previous?: { arn: string; until: number }[];
  setUpAt: number;
};

const EVENTS = "ses_events";

/** How long an account that was left is still believed: bounces and complaints about its last mail have come by then, and whoever has that account can't block addresses here for ever. */
const OLD_TOPIC = 14 * 86_400_000;

export async function sesEvents(): Promise<SesEvents | null> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(EVENTS).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as SesEvents) : null;
}

export const saveSesEvents = (e: SesEvents) =>
  env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(EVENTS, JSON.stringify(e)).run();

/** Whether what this topic posts is ours to read: "current" also confirms the subscription, "old" only reports. */
export function topicState(e: SesEvents, arn: unknown, at = now()): "current" | "old" | null {
  if (arn === e.topicArn) return !e.leftAt ? "current" : at < e.leftAt + OLD_TOPIC ? "old" : null;
  return e.previous?.some((p) => p.arn === arn && at < p.until) ? "old" : null;
}

/** Only this field, and only for this topic: a set-up saved meanwhile stays as it is. */
export const setEventsConfirmed = (topicArn: string, confirmed: boolean) =>
  env.DB.prepare("UPDATE settings SET value = json_set(value, '$.confirmed', json(?)) WHERE key = ? AND json_extract(value, '$.topicArn') = ?")
    .bind(String(confirmed), EVENTS, topicArn)
    .run();

/** The set-up, if it was finished: its configuration set exists, so mail can be sent with it. */
export async function readySesEvents(): Promise<SesEvents | null> {
  const e = await sesEvents();
  return e && e.complete !== false && !e.lost ? e : null;
}

/** Its configuration set isn't in SES any more. Only if it's still the set-up that was used: a newer one stays. */
export const loseSesEvents = (used: SesEvents) =>
  env.DB.prepare(
    "UPDATE settings SET value = json_set(value, '$.lost', json('true')) WHERE key = ? AND json_extract(value, '$.topicArn') = ? AND json_extract(value, '$.setUpAt') = ?",
  )
    .bind(EVENTS, used.topicArn, used.setUpAt)
    .run();

const OWNER = "ses_owner";

/** The topic's account isn't used any more, from now (or since it was left). */
const leaveEvents = (lost: boolean) =>
  env.DB.prepare(
    `UPDATE settings SET value = json_set(value, '$.leftAt', COALESCE(json_extract(value, '$.leftAt'), ?)${lost ? ", '$.lost', json('true')" : ""}) WHERE key = ?`,
  ).bind(now(), EVENTS);

/** SES is disconnected: its reports count a while longer. */
export const leaveSesEvents = () => leaveEvents(false);

/**
 * Whether new keys are for another AWS account or region than the last ones (`owner`, from awsOwner), and what to change
 * in the same step as saving them. If they are, nothing kept about the old one is trusted: every domain has to be verified
 * again before SES sends for it, GentleMail deletes none it didn't add there, and bounce reports need setting up. For the
 * same account, everything stays.
 */
export async function changeSesOwner(owner: string): Promise<{ moved: boolean; changes: D1PreparedStatement[] }> {
  const saved = (await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(OWNER).first<{ value: string }>())?.value;
  const events = await sesEvents();
  // Connected before the owner was kept: the topic's ARN names it (arn:aws:sns:<region>:<account>:<name>).
  const old = saved ?? events?.topicArn.split(":").slice(3, 5).join(":");
  const save = env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").bind(OWNER, owner);
  if (old === owner) {
    // Connected again after Disconnect: its topic is in use again. Not one still left from another account.
    const back = env.DB.prepare("UPDATE settings SET value = json_remove(value, '$.leftAt') WHERE key = ? AND instr(json_extract(value, '$.topicArn'), ?) > 0").bind(EVENTS, `:${owner}:`);
    return { moved: false, changes: [save, back] };
  }
  // Nothing tells whose the old keys were: only another region is sure to be another place.
  const region = (await sesAccount())?.region;
  const moved = !!old || (!!region && region !== owner.split(":")[0]);
  const reset = env.DB.prepare(`UPDATE senders SET identity_created = 0${moved ? ", status = 'pending', checked_at = NULL" : ""}`);
  return { moved, changes: [reset, leaveEvents(true), save] };
}

/**
 * After a change of account: asks it about the senders' domains, so those verified there send at once. A few at a time
 * (SES takes about one such question a second); the cron job asks about the rest, and again about those it didn't answer.
 */
export async function checkNewDomains(known?: AwsCredentials) {
  const { results } = await env.DB.prepare("SELECT domain FROM senders WHERE checked_at IS NULL GROUP BY domain ORDER BY random() LIMIT 20").all<{ domain: string }>();
  if (!results.length) return;
  const creds = known ?? (await sesCredentials().catch(() => null));
  if (!creds) return;
  for (const [i, { domain }] of results.entries()) {
    if (i) await new Promise((done) => setTimeout(done, 1000));
    await checkDomain(creds, domain).catch((e) => console.error("SES domain check", domain, e instanceof Error ? e.message : e));
  }
}

/** The configuration set's and topic's name for an instance: gentlemail-mail-example-com, so two instances on one AWS account don't clash. */
export const eventsName = (base: string) => `gentlemail-${new URL(base).hostname.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`.slice(0, 64).replace(/-+$/, "");

/** Thrown when the instance has no https address SNS could post to. */
export class NoPublicHttps extends Error {}

/**
 * Creates (or finds) the SNS topic, lets SES publish to it, subscribes `${base}/hooks/ses` over HTTPS, and creates
 * (or updates) the configuration set that publishes bounces and complaints to it. Every step is safe to repeat.
 * SNS then posts a SubscriptionConfirmation, which /hooks/ses confirms.
 */
export async function setUpEvents(creds: AwsCredentials, base: string): Promise<SesEvents> {
  if (!/^https:\/\//.test(base)) throw new NoPublicHttps(`SNS needs an https address, not ${base}`);
  const name = eventsName(base);
  const endpoint = `${base.replace(/\/$/, "")}/hooks/ses`;

  const topicArn = xmlValue(await snsCall(creds, "CreateTopic", { Name: name }), "TopicArn");
  if (!topicArn) throw new SesError("other", "SNS CreateTopic: no TopicArn");
  const account = topicArn.split(":")[4];
  const policy = {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "SesPublishesEvents",
        Effect: "Allow",
        Principal: { Service: "ses.amazonaws.com" },
        Action: "sns:Publish",
        Resource: topicArn,
        Condition: {
          StringEquals: { "AWS:SourceAccount": account },
          ArnLike: { "AWS:SourceArn": `arn:aws:ses:${creds.region}:${account}:configuration-set/${name}` },
        },
      },
    ],
  };
  await snsCall(creds, "SetTopicAttributes", { TopicArn: topicArn, AttributeName: "Policy", AttributeValue: JSON.stringify(policy) });

  // Saved before subscribing: SNS posts its confirmation as soon as Subscribe returns, and /hooks/ses only accepts
  // one for the topic it knows. A subscription confirmed before (same topic and address) stays confirmed.
  const before = await sesEvents();
  const same = (e: SesEvents | null) => !!e && e.topicArn === topicArn && e.endpoint === endpoint;
  const previous = [...(before ? [{ arn: before.topicArn, until: (before.leftAt ?? now()) + OLD_TOPIC }] : []), ...(before?.previous ?? [])]
    .filter((p) => p.arn !== topicArn && p.until > now())
    .slice(0, 3);
  await saveSesEvents({ configurationSet: name, topicArn, endpoint, confirmed: same(before) && before!.confirmed, complete: false, lost: before?.lost, previous, setUpAt: now() });
  // Without ReturnSubscriptionArn, SNS answers "pending confirmation" until the address has confirmed, and the
  // subscription's ARN once it has (with it, SNS gives an ARN either way).
  const subscription = xmlValue(await snsCall(creds, "Subscribe", { TopicArn: topicArn, Protocol: "https", Endpoint: endpoint }), "SubscriptionArn");

  try {
    await sesCall(creds, "POST", "/v2/email/configuration-sets", { ConfigurationSetName: name });
  } catch (e) {
    if (!(e instanceof SesError && e.type === "AlreadyExistsException")) throw e;
  }
  const destination = { Enabled: true, MatchingEventTypes: ["BOUNCE", "COMPLAINT"], SnsDestination: { TopicArn: topicArn } };
  try {
    await sesCall(creds, "POST", `/v2/email/configuration-sets/${name}/event-destinations`, { EventDestinationName: "sns", EventDestination: destination });
  } catch (e) {
    if (!(e instanceof SesError && e.type === "AlreadyExistsException")) throw e;
    await sesCall(creds, "PUT", `/v2/email/configuration-sets/${name}/event-destinations/sns`, { EventDestination: destination });
  }

  // Read again: the confirmation may have arrived while the configuration set was being made.
  const meanwhile = await sesEvents();
  const events: SesEvents = {
    configurationSet: name,
    topicArn,
    endpoint,
    confirmed: (!!subscription && subscription.startsWith("arn:")) || (same(meanwhile) && meanwhile!.confirmed),
    complete: true,
    previous,
    setUpAt: now(),
  };
  await saveSesEvents(events);
  return events;
}

/* ---------- What SES reports ---------- */

type SesEvent = {
  eventType?: string;
  notificationType?: string;
  bounce?: { bounceType?: string; bounceSubType?: string; bouncedRecipients?: { emailAddress?: string; diagnosticCode?: string }[] };
  complaint?: { complaintFeedbackType?: string; complainedRecipients?: { emailAddress?: string }[] };
};

/** Marks an address bounced on every list it's on (pending or subscribed); people who left stay as they are. */
export const markBounced = (email: string, via: "bounce" | "complaint") => {
  const t = now();
  return env.DB.prepare(
    "UPDATE list_members SET status = 'bounced', left_at = ?, left_via = ?, updated_at = ? WHERE subscriber_id IN (SELECT id FROM subscribers WHERE email = ?) AND status IN ('pending', 'subscribed')",
  )
    .bind(t, via, t, normalizeEmail(email))
    .run();
};

/**
 * One SES event (event publishing's `eventType`, or a feedback notification's `notificationType`). A permanent
 * bounce or a complaint blocks the address and marks it bounced on every list; a transient bounce, a delivery
 * or anything else changes nothing. Returns the addresses blocked.
 */
export async function handleSesEvent(event: SesEvent): Promise<string[]> {
  const type = event.eventType ?? event.notificationType;
  const hits: { email: string; reason: "bounce" | "complaint"; detail: string }[] = [];
  if (type === "Bounce" && event.bounce?.bounceType === "Permanent") {
    for (const r of event.bounce.bouncedRecipients ?? [])
      if (r.emailAddress) hits.push({ email: r.emailAddress, reason: "bounce", detail: r.diagnosticCode || `Permanent/${event.bounce.bounceSubType ?? ""}` });
  } else if (type === "Complaint") {
    for (const r of event.complaint?.complainedRecipients ?? [])
      if (r.emailAddress) hits.push({ email: r.emailAddress, reason: "complaint", detail: event.complaint?.complaintFeedbackType ?? "" });
  }
  for (const h of hits.slice(0, 100)) {
    await block(h.email, h.reason, h.detail);
    await markBounced(h.email, h.reason);
  }
  return hits.map((h) => normalizeEmail(h.email));
}
