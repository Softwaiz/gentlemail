import { type AwsCredentials, signRequest } from "@/lib/aws";
import { SesError } from "@/lib/ses";

/*
 * Amazon SNS, which carries SES's bounce and complaint events to the instance (PRD 16, item 17). Two halves:
 * calling SNS's query API to create the topic and its HTTPS subscription (signed with SigV4, no AWS SDK), and
 * checking the signature of every message SNS posts to /hooks/ses, so a forged one changes nothing.
 */

const endpoint = (region: string) => `https://sns.${region}.amazonaws.com/`;

/** The text inside the first <tag>…</tag> of an SNS XML answer, unescaped. */
export const xmlValue = (xml: string, tag: string) => {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&") : null;
};

/** One call to SNS's query API (form-encoded, XML answers). Returns the XML, or throws SesError as SES calls do. */
export async function snsCall(creds: AwsCredentials, action: string, params: Record<string, string>): Promise<string> {
  const url = endpoint(creds.region);
  const body = new URLSearchParams({ Action: action, Version: "2010-03-31", ...params }).toString();
  const signed = await signRequest({ method: "POST", url, body, headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" } }, creds, "sns");
  delete signed.host;
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: signed, body });
  } catch {
    throw new SesError("unreachable", "Amazon SNS couldn't be reached");
  }
  const text = await res.text();
  if (res.ok) return text;
  const code = xmlValue(text, "Code") ?? "";
  const message = xmlValue(text, "Message") ?? text.slice(0, 300);
  const kind =
    /InvalidClientTokenId|SignatureDoesNotMatch|IncompleteSignature|UnrecognizedClient/.test(code) ? "keys"
    : /AuthorizationError|AccessDenied/.test(code) || res.status === 403 ? "permission"
    : "other";
  throw new SesError(kind, `SNS ${code || res.status}: ${message}`, res.status, code, creds.region);
}

/**
 * The account and region the keys work in, as "eu-west-1:123456789012". STS answers any valid key, whatever its policy
 * allows. Throws SesError.
 */
export async function awsOwner(creds: AwsCredentials): Promise<string> {
  const url = `https://sts.${creds.region}.amazonaws.com/`;
  const body = "Action=GetCallerIdentity&Version=2011-06-15";
  const signed = await signRequest({ method: "POST", url, body, headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" } }, creds, "sts");
  delete signed.host;
  const res = await fetch(url, { method: "POST", headers: signed, body }).catch(() => null);
  const account = res?.ok ? xmlValue(await res.text().catch(() => ""), "Account") : null;
  if (!account) throw new SesError("unreachable", `STS didn't say whose keys these are (${res?.status ?? "no answer"})`);
  return `${creds.region}:${account}`;
}

/* ---------- Checking what SNS posts ---------- */

/** A message as SNS posts it (JSON body), whatever its type. */
export type SnsMessage = {
  Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation" | string;
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  Subject?: string;
  Token?: string;
  SubscribeURL?: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
};

/** The region in a topic's ARN: arn:aws:sns:eu-west-1:123456789012:name → eu-west-1. */
export const topicRegion = (arn: string) => arn.split(":")[3] ?? "";

/**
 * Whether a URL is SNS's, in that region, over https: where its signing certificates and subscription
 * confirmations live. Anything else could be someone's own server.
 */
export function isSnsUrl(raw: string | undefined, region: string) {
  if (!raw || !/^[a-z0-9-]+$/.test(region)) return false;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname === `sns.${region}.amazonaws.com` && !u.port && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** The text SNS signed: some of the message's fields, each as "Name\nvalue\n", in this order. */
export function stringToSign(m: SnsMessage): string | null {
  const keys =
    m.Type === "Notification"
      ? ["Message", "MessageId", ...(m.Subject !== undefined && m.Subject !== null ? ["Subject"] : []), "Timestamp", "TopicArn", "Type"]
      : m.Type === "SubscriptionConfirmation" || m.Type === "UnsubscribeConfirmation"
        ? ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"]
        : null;
  if (!keys) return null;
  let out = "";
  for (const k of keys) {
    const v = (m as Record<string, unknown>)[k];
    if (typeof v !== "string") return null;
    out += `${k}\n${v}\n`;
  }
  return out;
}

/* A certificate's public key, read from its DER: Certificate → tbsCertificate → subjectPublicKeyInfo. */

type Tlv = { tag: number; start: number; end: number; contentStart: number };

function readTlv(b: Uint8Array, at: number): Tlv {
  if (at + 2 > b.length) throw new Error("DER: truncated");
  const tag = b[at];
  let len = b[at + 1];
  let p = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 4 || p + n > b.length) throw new Error("DER: bad length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[p + i];
    p += n;
  }
  if (p + len > b.length) throw new Error("DER: truncated");
  return { tag, start: at, contentStart: p, end: p + len };
}

const children = (b: Uint8Array, parent: Tlv) => {
  const out: Tlv[] = [];
  for (let p = parent.contentStart; p < parent.end; ) {
    const c = readTlv(b, p);
    out.push(c);
    p = c.end;
  }
  return out;
};

/** The SubjectPublicKeyInfo (DER) of an X.509 certificate given as PEM. Throws when it isn't one. */
export function certificateSpki(pem: string): Uint8Array {
  const m = pem.match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/);
  if (!m) throw new Error("not a PEM certificate");
  const der = Uint8Array.from(atob(m[1].replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const cert = readTlv(der, 0);
  const tbs = children(der, cert)[0];
  if (cert.tag !== 0x30 || tbs?.tag !== 0x30) throw new Error("not a certificate");
  const parts = children(der, tbs);
  // [0] version is optional; then serial, signature algorithm, issuer, validity, subject, subjectPublicKeyInfo.
  const spki = parts[parts[0]?.tag === 0xa0 ? 6 : 5];
  if (spki?.tag !== 0x30) throw new Error("no public key in the certificate");
  return der.slice(spki.start, spki.end);
}

/** Certificates already fetched, by URL: SNS signs with a handful, so each is fetched once per Worker instance. */
const certCache = new Map<string, Promise<Uint8Array>>();

async function fetchSpki(url: string): Promise<Uint8Array> {
  let pending = certCache.get(url);
  if (!pending) {
    pending = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`certificate: HTTP ${res.status}`);
      return certificateSpki(await res.text());
    })();
    certCache.set(url, pending);
    pending.catch(() => certCache.delete(url)); // a failure is tried again next time
    if (certCache.size > 50) certCache.delete(certCache.keys().next().value!);
  }
  return pending;
}

/**
 * Whether SNS really sent this message: the fields signed, signature version 1 (SHA-1) or 2 (SHA-256), with the
 * certificate at SigningCertURL, which must be https on sns.<the topic's region>.amazonaws.com. False for anything
 * else (unsigned, another host, a bad signature, a certificate that can't be read).
 */
export async function verifySnsMessage(m: SnsMessage): Promise<boolean> {
  try {
    if (!m || typeof m !== "object") return false;
    const hash = m.SignatureVersion === "1" ? "SHA-1" : m.SignatureVersion === "2" ? "SHA-256" : null;
    const text = stringToSign(m);
    if (!hash || !text || typeof m.Signature !== "string" || typeof m.TopicArn !== "string") return false;
    if (!isSnsUrl(m.SigningCertURL, topicRegion(m.TopicArn)) || !new URL(m.SigningCertURL).pathname.endsWith(".pem")) return false;
    const spki = await fetchSpki(m.SigningCertURL);
    const key = await crypto.subtle.importKey("spki", spki as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);
    const signature = Uint8Array.from(atob(m.Signature), (c) => c.charCodeAt(0));
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, new TextEncoder().encode(text));
  } catch (e) {
    console.error("SNS signature", e instanceof Error ? e.message : e);
    return false;
  }
}
