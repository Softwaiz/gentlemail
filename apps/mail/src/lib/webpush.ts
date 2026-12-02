import { env } from "cloudflare:workers";

/*
 * Web Push, sent by the Worker itself with WebCrypto: no push provider and no dependency.
 * - VAPID (RFC 8292): each request carries a JWT signed with this server's own key pair, made the
 *   first time it's needed and kept in the settings table.
 * - Message encryption (RFC 8291, aes128gcm from RFC 8188): only the browser that subscribed can
 *   read what is sent; the push service (Google, Mozilla, Apple) sees an opaque blob.
 */

export type PushSubscriptionKeys = { endpoint: string; p256dh: string; auth: string };
export type VapidKeys = { publicKey: string; privateJwk: JsonWebKey; subject: string };

const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;

export const b64url = (bytes: ArrayBuffer | Uint8Array) => {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const fromB64url = (s: string): Bytes => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

async function hmac(key: Bytes, data: Bytes) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

/** HKDF with SHA-256, one block of output at most (all RFC 8291 needs). */
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number) {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, length);
}

/** A new VAPID key pair: the public key in the raw form browsers take as applicationServerKey. */
export async function generateVapidKeys(subject: string): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const publicKey = b64url((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const privateJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  return { publicKey, privateJwk, subject };
}

const VAPID_KEY = "vapid_keys";

/**
 * This server's VAPID keys, made and saved the first time. `subject` (the app's address) is kept
 * with them: push services use it to reach whoever runs the server if something goes wrong.
 */
export async function vapidKeys(subject: string): Promise<VapidKeys> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(VAPID_KEY).first<{ value: string }>();
  if (row) return JSON.parse(row.value) as VapidKeys;
  const keys = await generateVapidKeys(subject);
  // Two first requests at once: the first one saved wins, and both use it.
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING").bind(VAPID_KEY, JSON.stringify(keys)).run();
  const saved = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(VAPID_KEY).first<{ value: string }>();
  return JSON.parse(saved!.value) as VapidKeys;
}

/** The saved keys, or null when no device has ever been set up for notifications. */
export async function savedVapidKeys(): Promise<VapidKeys | null> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(VAPID_KEY).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as VapidKeys) : null;
}

/** `vapid t=…, k=…` for one push service (the JWT's audience is its origin), valid 12 hours. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSeconds + 12 * 3600, sub: keys.subject })));
  const key = await crypto.subtle.importKey("jwk", keys.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  // WebCrypto's ECDSA signature is already the raw r||s that JWS expects.
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${keys.publicKey}`;
}

/**
 * Encrypts `plaintext` for one subscription (RFC 8291, aes128gcm). The result is the request body:
 * salt, record size and the sender's public key, then the single encrypted record.
 */
export async function encryptPayload(sub: Pick<PushSubscriptionKeys, "p256dh" | "auth">, plaintext: Bytes) {
  const uaPublic = fromB64url(sub.p256dh);
  const authSecret = fromB64url(sub.auth);
  const local = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", local.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  // One record: the text, then the 0x02 delimiter that marks the last record.
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));

  const header = new Uint8Array(16 + 4 + 1);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, sealed);
}

export type PushResult = { ok: true } | { ok: false; status: number | null; gone: boolean; error: string };

/**
 * Sends one notification. `gone` means the browser dropped the subscription (404, 410): the caller
 * forgets that device. Urgency "high" asks phones to wake for it; "normal" can wait for the next wake.
 */
export async function sendPush(
  sub: PushSubscriptionKeys,
  payload: unknown,
  keys: VapidKeys,
  opts: { ttl?: number; urgency?: "very-low" | "low" | "normal" | "high"; topic?: string } = {},
): Promise<PushResult> {
  try {
    const body = await encryptPayload(sub, enc.encode(JSON.stringify(payload)));
    const headers: Record<string, string> = {
      Authorization: await vapidAuthorization(sub.endpoint, keys),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(opts.ttl ?? 24 * 3600),
      Urgency: opts.urgency ?? "normal",
    };
    // A newer notification with the same topic replaces one still waiting at the push service.
    if (opts.topic) headers.Topic = opts.topic;
    const res = await fetch(sub.endpoint, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(10_000) });
    if (res.ok) return { ok: true };
    const error = (await res.text().catch(() => "")).slice(0, 300) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, gone: res.status === 404 || res.status === 410, error };
  } catch (e) {
    return { ok: false, status: null, gone: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Push services browsers use. Subscriptions elsewhere are refused, so the server never posts to an address someone made up. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
  /^push\.services\.mozilla\.com$/,
];

export function isPushEndpoint(endpoint: string, extraHosts: string[] = []) {
  try {
    const u = new URL(endpoint);
    if (extraHosts.includes(u.host)) return true;
    return u.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}
