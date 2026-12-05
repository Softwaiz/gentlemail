/*
 * AWS Signature Version 4, for calling Amazon SES's HTTP API from the Worker without the AWS SDK.
 * https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
 * Checked against AWS's own test vectors in test/aws.test.mjs.
 */

export type AwsCredentials = { accessKeyId: string; secretAccessKey: string; region: string };

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (data: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(data)));
const hmac = async (key: ArrayBuffer | Uint8Array, data: string) =>
  crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), enc.encode(data));

/** RFC 3986 encoding, as SigV4 wants it (keeps A-Z a-z 0-9 - _ . ~). */
const uriEncode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** `20150830T123600Z` */
export const amzDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/**
 * The headers to send with a request: the ones given, plus `host`, `x-amz-date`, `x-amz-content-sha256` (unless
 * `payloadHeader` is false, as in AWS's generic test vectors) and `authorization`. Every header given is signed.
 */
export async function signRequest(
  req: { method: string; url: string; headers?: Record<string, string>; body?: string },
  creds: AwsCredentials,
  service: string,
  { now = new Date(), payloadHeader = true }: { now?: Date; payloadHeader?: boolean } = {},
): Promise<Record<string, string>> {
  const url = new URL(req.url);
  const body = req.body ?? "";
  const date = amzDate(now);
  const day = date.slice(0, 8);
  const payloadHash = await sha256(body);
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers ?? {})) headers[k.toLowerCase()] = v.trim().replace(/\s+/g, " ");
  headers.host = url.host;
  headers["x-amz-date"] = date;
  if (payloadHeader) headers["x-amz-content-sha256"] = payloadHash;
  const names = Object.keys(headers).sort();
  const canonicalQuery = [...url.searchParams]
    .map(([k, v]) => [uriEncode(k), uriEncode(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const path = url.pathname.split("/").map((p) => uriEncode(decodeURIComponent(p))).join("/") || "/";
  const canonical = [req.method, path, canonicalQuery, names.map((n) => `${n}:${headers[n]}\n`).join(""), names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${creds.region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", date, scope, await sha256(canonical)].join("\n");
  let key = await hmac(enc.encode(`AWS4${creds.secretAccessKey}`), day);
  for (const part of [creds.region, service, "aws4_request"]) key = await hmac(key, part);
  const signature = hex(await hmac(key, toSign));
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`;
  return headers;
}
