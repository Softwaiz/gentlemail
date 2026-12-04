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
  ) {
    super(message);
  }
}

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
  const text = await res.text();
  if (res.ok) return (text ? JSON.parse(text) : {}) as T;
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
  throw new SesError(kind, `${type || res.status}: ${message}`, res.status);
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

/** Saves the keys (sealed) and what SES said, together. */
export async function saveSes(creds: AwsCredentials, account: SesAccount) {
  const sealed = await seal(env.SETTINGS_KEY, "ses", JSON.stringify(creds));
  await env.DB.batch([put(SEALED, sealed), put(ACCOUNT, JSON.stringify(account))]);
}

export async function saveSesAccount(account: SesAccount) {
  await put(ACCOUNT, JSON.stringify(account)).run();
}

export async function forgetSes() {
  await env.DB.prepare("DELETE FROM settings WHERE key IN (?, ?)").bind(SEALED, ACCOUNT).run();
}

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
