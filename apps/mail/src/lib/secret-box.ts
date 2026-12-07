/*
 * Settings that are secrets (the Amazon SES keys) are stored encrypted in the database, with a key that only the
 * Worker has: the SETTINGS_KEY secret. A copy of the database alone doesn't give them away.
 * AES-256-GCM, a fresh 12-byte nonce each time, the key derived from SETTINGS_KEY with HKDF-SHA-256.
 * Stored as `v1.<nonce>.<ciphertext>`, both base64url.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** SETTINGS_KEY must be at least this long (`openssl rand -hex 32` gives 64). */
export const SETTINGS_KEY_MIN = 32;

export class SecretBoxError extends Error {}

async function key(secret: string | undefined, purpose: string) {
  if (!secret || secret.length < SETTINGS_KEY_MIN) throw new SecretBoxError("SETTINGS_KEY is missing or shorter than 32 characters");
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(`gentlemail settings v1: ${purpose}`) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** `purpose` names what is sealed ("ses"): a value sealed for one purpose can't be opened as another. */
export async function seal(secret: string | undefined, purpose: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(secret, purpose), enc.encode(plain)));
  return `v1.${b64(iv)}.${b64(ct)}`;
}

/** Throws SecretBoxError if the key is missing or wrong, or the value was changed. */
export async function open(secret: string | undefined, purpose: string, sealed: string): Promise<string> {
  const [v, iv, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !ct) throw new SecretBoxError("Not a sealed value");
  try {
    return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await key(secret, purpose), unb64(ct)));
  } catch (e) {
    if (e instanceof SecretBoxError) throw e;
    throw new SecretBoxError("Can't be opened with this SETTINGS_KEY");
  }
}
