import { env } from "cloudflare:workers";

/*
 * Signed links in emails to subscribers (PRD 16): confirm a subscription, unsubscribe. A link is tied to one
 * subscriber, one list and what it's for, and signed with a key derived from SETTINGS_KEY, so it can't be made up
 * or changed and reveals nothing about anyone else. Links don't expire: an unsubscribe link must work years later.
 *
 *   /l/<list id>                 subscribe page (track B)
 *   /l/confirm/<token>           confirm a subscription (track B)
 *   /u/<token>                   unsubscribe page, and POST for one-click unsubscribe (track B)
 *   /o/<token>                   a campaign email's image, when its campaign records opens (item 28)
 *
 * The campaign engine (track C) puts unsubscribeUrl() in every footer and in List-Unsubscribe.
 */

export type LinkPurpose = "confirm" | "unsubscribe";
export type LinkClaim = { purpose: LinkPurpose; subscriberId: string; listId: string; /** The campaign it came in, if any. */ campaignId?: string };

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function key() {
  const secret = env.SETTINGS_KEY;
  if (!secret) throw new Error("SETTINGS_KEY is needed to sign list links");
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: enc.encode("gentlemail list links") },
    base,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"],
  );
}

/** A token for a link: the claim, then its signature. */
export async function signLink(claim: LinkClaim): Promise<string> {
  const body = b64url(enc.encode([claim.purpose, claim.subscriberId, claim.listId, claim.campaignId ?? ""].join(".")));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await key(), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

/** The claim in a token, or null when it was made up, changed, or is for something else. */
export async function readLink(token: string, purpose: LinkPurpose): Promise<LinkClaim | null> {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  try {
    if (!(await crypto.subtle.verify("HMAC", await key(), fromB64url(sig), enc.encode(body)))) return null;
    const [p, subscriberId, listId, campaignId] = new TextDecoder().decode(fromB64url(body)).split(".");
    if (p !== purpose || !subscriberId || !listId) return null;
    return { purpose: p, subscriberId, listId, ...(campaignId ? { campaignId } : {}) };
  } catch {
    return null;
  }
}

export const confirmUrl = async (base: string, c: Omit<LinkClaim, "purpose">) => `${base}/l/confirm/${await signLink({ ...c, purpose: "confirm" })}`;
export const unsubscribeUrl = async (base: string, c: Omit<LinkClaim, "purpose">) => `${base}/u/${await signLink({ ...c, purpose: "unsubscribe" })}`;

/*
 * Opens (item 28): the address one person's email loads its image from. The token names that person's row in
 * campaign_sends (the campaign and the subscriber) and is signed like the links above, under its own purpose, so it
 * can't be made up, changed into another person's, or used as an unsubscribe link.
 */
export type OpenClaim = { campaignId: string; subscriberId: string };

export async function signOpen(c: OpenClaim): Promise<string> {
  const body = b64url(enc.encode(["open", c.campaignId, c.subscriberId].join(".")));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await key(), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

/** Whose open a token records, or null when it was made up or changed. Never throws. */
export async function readOpen(token: string): Promise<OpenClaim | null> {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined || token.length > 400) return null;
  try {
    if (!(await crypto.subtle.verify("HMAC", await key(), fromB64url(sig), enc.encode(body)))) return null;
    const [p, campaignId, subscriberId, more] = new TextDecoder().decode(fromB64url(body)).split(".");
    return p === "open" && campaignId && subscriberId && more === undefined ? { campaignId, subscriberId } : null;
  } catch {
    return null;
  }
}

/**
 * The campaign a token says it's for, without checking it: only to answer with that campaign's public header image
 * when the token is wrong. Never used to record anything.
 */
export function campaignOfOpen(token: string): string | null {
  try {
    const [p, campaignId] = new TextDecoder().decode(fromB64url(token.split(".")[0].slice(0, 300))).split(".");
    return p === "open" && campaignId ? campaignId : null;
  } catch {
    return null;
  }
}

export const openUrl = async (base: string, c: OpenClaim) => `${base}/o/${await signOpen(c)}`;
