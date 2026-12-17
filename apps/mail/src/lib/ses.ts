import { env } from "cloudflare:workers";
import { type AwsCredentials, signRequest } from "@/lib/aws";
import { open, seal, SecretBoxError, SETTINGS_KEY_MIN } from "@/lib/secret-box";
import { now } from "@/lib/util";

/*
 * Amazon SES, the only service campaigns are sent through (PRD 16). This file holds the connection: the keys an
 * admin gives, sealed in `settings` with SETTINGS_KEY, and what SES says about the account (sandbox, quota, rate),
 * kept beside them so Campaigns → Settings doesn't call AWS on every load. SES API v2, signed with SigV4; no AWS SDK.
 */

/** Regions where SES sends email. https://docs.aws.amazon.com/general/latest/gr/ses.html */
export const SES_REGIONS = [
  "us-east-1", "us-east-2", "us-west-1", "us-west-2", "ca-central-1", "sa-east-1", "mx-central-1",
  "eu-west-1", "eu-west-2", "eu-west-3", "eu-central-1", "eu-central-2", "eu-south-1", "eu-north-1",
  "ap-south-1", "ap-southeast-1", "ap-southeast-2", "ap-southeast-3", "ap-northeast-1", "ap-northeast-2", "ap-northeast-3",
  "me-south-1", "me-central-1", "il-central-1", "af-south-1", "us-gov-west-1", "us-gov-east-1",
] as const;

/** What SES said about the account the last time it was asked. */
export type SesAccount = {
  region: string;
  /** The last four characters of the access key ID, to tell keys apart without showing them. */
  keyEnd: string;
  /** False while the account is in the SES sandbox: it only delivers to verified addresses. */
  production: boolean;
  /** False if AWS paused sending for the account (too many bounces or complaints). */
  sendingEnabled: boolean;
  max24h: number;
  maxPerSecond: number;
  sent24h: number;
  checkedAt: number;
};

/** Why SES refused or couldn't be reached. The message is for logs; `kind` picks what people are told. */
export class SesError extends Error {
  constructor(
    readonly kind: "keys" | "permission" | "unreachable" | "other",
    message: string,
    readonly status?: number,
    /** AWS's error type, such as MessageRejected or TooManyRequestsException ("" when there's none). */
    readonly type = "",
    /** The region the call went to ("" when unknown): a refusal is often the wrong region. */
    readonly region = "",
  ) {
    super(message);
  }
}

/** SES said yes, but its answer was lost on the way: what was asked is done. */
export class SesAnswerLost extends Error {}

const SEALED = "ses_keys";
const ACCOUNT = "ses_account";

const endpoint = (region: string) => `https://email.${region}.amazonaws.com`;

/** One call to the SES v2 API. Returns its JSON, or throws SesError. */
export async function sesCall<T>(creds: AwsCredentials, method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const url = `${endpoint(creds.region)}${path}`;
  const json = body === undefined ? "" : JSON.stringify(body);
  const signed = await signRequest({ method, url, body: json, headers: json ? { "content-type": "application/json" } : {} }, creds, "ses");
  delete signed.host; // fetch sets it
  let res: Response;
  try {
    res = await fetch(url, { method, headers: signed, body: json || undefined });
  } catch {
    throw new SesError("unreachable", "Amazon SES couldn't be reached");
  }
  if (res.ok) {
    try {
      const answer = await res.text();
      return (answer ? JSON.parse(answer) : {}) as T;
    } catch {
      throw new SesAnswerLost("Amazon SES accepted the request, but its answer was lost");
    }
  }
  const text = await res.text().catch(() => "");
  let type = "";
  let message = text.slice(0, 300);
  try {
    const e = JSON.parse(text) as { __type?: string; message?: string; Message?: string };
    type = (e.__type ?? "").split("#").pop() ?? "";
    message = e.message ?? e.Message ?? message;
  } catch {
    /* not JSON */
  }
  type ||= res.headers.get("x-amzn-errortype")?.split(":")[0] ?? "";
  const kind =
    /UnrecognizedClient|InvalidSignature|InvalidClientTokenId|SignatureDoesNotMatch|IncompleteSignature/.test(type) ? "keys"
    : /AccessDenied|NotAuthorized/.test(type) || res.status === 403 ? "permission"
    : "other";
  throw new SesError(kind, `${type || res.status}: ${message}`, res.status, type, creds.region);
}

type GetAccount = {
  ProductionAccessEnabled?: boolean;
  SendingEnabled?: boolean;
  SendQuota?: { Max24HourSend?: number; MaxSendRate?: number; SentLast24Hours?: number };
};

/** Asks SES about the account the keys belong to. Throws SesError. */
export async function fetchAccount(creds: AwsCredentials): Promise<SesAccount> {
  const a = await sesCall<GetAccount>(creds, "GET", "/v2/email/account");
  return {
    region: creds.region,
    keyEnd: creds.accessKeyId.slice(-4),
    production: !!a.ProductionAccessEnabled,
    sendingEnabled: a.SendingEnabled !== false,
    max24h: a.SendQuota?.Max24HourSend ?? 0,
    maxPerSecond: a.SendQuota?.MaxSendRate ?? 0,
    sent24h: a.SendQuota?.SentLast24Hours ?? 0,
    checkedAt: now(),
  };
}

const put = (key: string, value: string) =>
  env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value);

/** Saves the keys (sealed) and what SES said, with `changes`: all of it or nothing. */
export async function saveSes(creds: AwsCredentials, account: SesAccount, changes: D1PreparedStatement[]) {
  const sealed = await seal(env.SETTINGS_KEY, "ses", JSON.stringify(creds));
  await env.DB.batch([...changes, put(SEALED, sealed), put(ACCOUNT, JSON.stringify(account))]);
}

export async function saveSesAccount(account: SesAccount) {
  await put(ACCOUNT, JSON.stringify(account)).run();
}

/** Deletes the keys and what SES said, with `change`: both or neither. */
export async function forgetSes(change: D1PreparedStatement) {
  await env.DB.batch([change, env.DB.prepare("DELETE FROM settings WHERE key IN (?, ?)").bind(SEALED, ACCOUNT)]);
}

/** In a WHERE: these keys are still the ones saved, so what SES said to them is still true here. Binds: sameKeysBinds. */
export const SAME_KEYS = `EXISTS (SELECT 1 FROM settings k WHERE k.key = '${ACCOUNT}' AND json_extract(k.value, '$.region') = ? AND json_extract(k.value, '$.keyEnd') = ?)`;
export const sameKeysBinds = (creds: AwsCredentials) => [creds.region, creds.accessKeyId.slice(-4)] as const;

/** What SES said last time, or null when SES isn't connected. Never the keys. */
export async function sesAccount(): Promise<SesAccount | null> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(ACCOUNT).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as SesAccount) : null;
}

/**
 * The keys, opened with SETTINGS_KEY: null when SES isn't connected. Throws SecretBoxError when they can't be
 * opened (SETTINGS_KEY missing or changed since they were saved): connect SES again.
 */
export async function sesCredentials(): Promise<AwsCredentials | null> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(SEALED).first<{ value: string }>();
  if (!row) return null;
  return JSON.parse(await open(env.SETTINGS_KEY, "ses", row.value)) as AwsCredentials;
}

/** Whether this Worker has a usable SETTINGS_KEY, so SES can be connected at all. */
export const hasSettingsKey = () => {
  try {
    return (env.SETTINGS_KEY ?? "").length >= SETTINGS_KEY_MIN;
  } catch {
    return false;
  }
};

export { SecretBoxError };

/** SES's sending limits, as the campaign engine paces itself by them (PRD 16, item 18). */
export type SesLimits = {
  /** How many emails the account may send in 24 hours, and how many it sent in the last 24 hours. */
  max24h: number;
  sent24h: number;
  /** What's left of the 24-hour quota right now (never below 0). */
  left24h: number;
  /** The most emails a second SES accepts. */
  maxPerSecond: number;
  /** False in the SES sandbox (only verified addresses receive). */
  production: boolean;
  /** False if AWS paused sending: nothing goes out. */
  sendingEnabled: boolean;
  checkedAt: number;
};

/**
 * The account's current limits, for the campaign engine: null when SES isn't connected. With `fresh`, asks SES
 * first (GetAccount) and saves what it says, as before each campaign batch; when SES can't be asked then, the
 * last saved limits are returned. Without it, the limits saved at the last check (no call to AWS).
 */
export async function sesLimits({ fresh = false }: { fresh?: boolean } = {}): Promise<SesLimits | null> {
  let account = await sesAccount();
  if (!account) return null;
  if (fresh) {
    try {
      const creds = await sesCredentials();
      if (creds) {
        account = await fetchAccount(creds);
        await saveSesAccount(account);
      }
    } catch (e) {
      console.error("SES limits", e instanceof Error ? e.message : e);
    }
  }
  return {
    max24h: account.max24h,
    sent24h: account.sent24h,
    left24h: Math.max(0, account.max24h - account.sent24h),
    maxPerSecond: account.maxPerSecond,
    production: account.production,
    sendingEnabled: account.sendingEnabled,
    checkedAt: account.checkedAt,
  };
}
