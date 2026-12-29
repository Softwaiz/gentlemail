import { env } from "cloudflare:workers";
import { readImage } from "../signature";
import { newId } from "../util";

/*
 * A campaign's header image (PRD 16, item 19): picked in the editor, kept in the app's R2 bucket under the campaign,
 * and served by the app at a public address (/campaign-image/<campaign>/<file>), since emails are read without
 * signing in. `campaigns.header_image` holds the file's id, or '' for none. A campaign written before uploads may
 * still hold an https address there: it keeps working as it was.
 */

export const HEADER_IMAGE_LIMIT = 2 * 1024 * 1024;
export const HEADER_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** What an image is, from its own bytes: PNG, JPEG, GIF or WebP. Null for anything else, whatever its name says. */
export function headerImageType(buf: ArrayBuffer): string | null {
  const known = readImage(buf);
  if (known) return known.type;
  const b = new Uint8Array(buf);
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 16 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP" && /^VP8[ LX]$/.test(ascii(12, 16))) return "image/webp";
  return null;
}

/** An uploaded image's id, as opposed to an address written before uploads (or nothing). */
export const isUploadedImage = (value: string | null | undefined): value is string => !!value && !/^https?:\/\//i.test(value);

/** Ids are UUIDs: anything else in an address is never looked up. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isImageAddress = (campaignId: string, fileId: string) => ID.test(campaignId) && ID.test(fileId);

export const headerImageKey = (campaignId: string, fileId: string) => `campaigns/${campaignId}/header/${fileId}`;

/** Stores an image for a campaign and returns its id. Nothing records it yet. */
export async function storeHeaderImage(campaignId: string, bytes: ArrayBuffer, type: string): Promise<string> {
  const fileId = newId();
  await env.MAIL_BUCKET.put(headerImageKey(campaignId, fileId), bytes, { httpMetadata: { contentType: type } });
  return fileId;
}

/** Deletes a campaign's uploaded image (an address or nothing: nothing to do). */
export async function deleteHeaderImage(campaignId: string, value: string | null | undefined) {
  if (isUploadedImage(value)) await env.MAIL_BUCKET.delete(headerImageKey(campaignId, value));
}

/** A copy of one campaign's image for another (Duplicate), so removing either never takes the other's. */
export async function copyHeaderImage(from: string, to: string, value: string): Promise<string> {
  if (!isUploadedImage(value)) return value;
  const obj = await env.MAIL_BUCKET.get(headerImageKey(from, value));
  const type = obj?.httpMetadata?.contentType;
  if (!obj || !type) return "";
  return storeHeaderImage(to, await obj.arrayBuffer(), type);
}

/** The stored image itself, with its type, or null. */
export async function readHeaderImage(campaignId: string, fileId: string): Promise<{ body: ReadableStream; size: number; type: string; etag: string } | null> {
  if (!isImageAddress(campaignId, fileId)) return null;
  const obj = await env.MAIL_BUCKET.get(headerImageKey(campaignId, fileId));
  const type = obj?.httpMetadata?.contentType;
  if (!obj || !type || !HEADER_IMAGE_TYPES.includes(type)) return null;
  return { body: obj.body, size: obj.size, type, etag: obj.httpEtag };
}

/**
 * A design's images, copied from one campaign to another, and the design pointing at the copies (Duplicate, a
 * template). An image that can't be copied any more is left out (the block shows no image), never shared.
 */
export async function copyDesignImages(from: string, to: string, json: string): Promise<string> {
  const ids = [...new Set(json.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [])];
  let out = json;
  for (const old of ids) {
    // Only ids that are files of this campaign: block ids or anything else stay as they are.
    const obj = await env.MAIL_BUCKET.head(headerImageKey(from, old));
    if (!obj) continue;
    const fresh = await copyHeaderImage(from, to, old);
    out = out.split(old).join(fresh);
  }
  return out;
}

/** Deletes every image a campaign holds (its header and its design's), when a draft is deleted. */
export async function deleteCampaignImages(campaignId: string): Promise<void> {
  if (!ID.test(campaignId)) return;
  const prefix = `campaigns/${campaignId}/`;
  let cursor: string | undefined;
  do {
    const page = await env.MAIL_BUCKET.list({ prefix, cursor });
    if (page.objects.length) await env.MAIL_BUCKET.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

/** The uploaded images a design points at: the ids in its pictures (`src`, a row's `image`, the uncropped `original`). */
export function designImageIds(doc: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) {
        if ((k === "src" || k === "image" || k === "original") && typeof x === "string" && ID.test(x.trim())) found.add(x.trim());
        else walk(x);
      }
  };
  walk(doc);
  return [...found];
}

/** The ones of `ids` that aren't images of this campaign (never uploaded to it, or deleted). */
export async function missingImages(campaignId: string, ids: string[]): Promise<string[]> {
  if (!ID.test(campaignId)) return ids;
  const heads = await Promise.all(ids.map((id) => env.MAIL_BUCKET.head(headerImageKey(campaignId, id))));
  return ids.filter((_, i) => !heads[i]);
}
