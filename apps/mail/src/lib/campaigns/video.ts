/*
 * A video block's picture (PRD 36): the app fetches a YouTube or Vimeo video's thumbnail once, when its link is pasted,
 * and keeps it with the campaign's images, so the email never loads anything from those sites. Only from their own
 * picture addresses: the link someone pastes is read for an id, never fetched as it is. No Worker imports: the caller
 * gives the fetch, the image check and the size limit, so the tests run it directly.
 */

export type Fetching = { fetcher: typeof fetch; sniff: (bytes: ArrayBuffer) => string | null; limit: number };

const YOUTUBE = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#/]|$)/i;
const VIMEO = /^https:\/\/(?:www\.)?vimeo\.com\/(\d{1,12})(?:[?#/]|$)/i;
const VIMEO_PICTURE = /^https:\/\/i\.vimeocdn\.com\/[^\s"<>]+$/i;

export type Thumbnail = { ok: true; bytes: ArrayBuffer; type: string } | { ok: false; reason: "link" | "missing" | "image" };

async function picture(url: string, f: Fetching): Promise<Thumbnail> {
  const res = await f.fetcher(url, { redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!res.ok) return { ok: false, reason: "missing" };
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > f.limit) return { ok: false, reason: "image" };
  const type = f.sniff(bytes);
  return type ? { ok: true, bytes, type } : { ok: false, reason: "image" };
}

/** The thumbnail of a YouTube or Vimeo link, or why there's none. */
export async function videoThumbnail(link: string, f: Fetching): Promise<Thumbnail> {
  const url = link.trim();
  try {
    const yt = url.match(YOUTUBE);
    if (yt) {
      // The largest picture every video has; a larger one exists only for some.
      const big = await picture(`https://img.youtube.com/vi/${yt[1]}/maxresdefault.jpg`, f);
      return big.ok ? big : picture(`https://img.youtube.com/vi/${yt[1]}/hqdefault.jpg`, f);
    }
    const vimeo = url.match(VIMEO);
    if (vimeo) {
      const res = await f.fetcher(`https://vimeo.com/api/oembed.json?width=1280&url=${encodeURIComponent(`https://vimeo.com/${vimeo[1]}`)}`, { redirect: "error", signal: AbortSignal.timeout(8000) });
      if (!res.ok) return { ok: false, reason: "missing" };
      const info = (await res.json().catch(() => null)) as { thumbnail_url?: unknown } | null;
      const thumb = typeof info?.thumbnail_url === "string" ? info.thumbnail_url : "";
      return VIMEO_PICTURE.test(thumb) ? picture(thumb, f) : { ok: false, reason: "missing" };
    }
    return { ok: false, reason: "link" };
  } catch {
    return { ok: false, reason: "missing" };
  }
}
