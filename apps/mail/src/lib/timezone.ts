// The reader's time zone. Only their browser knows it: client.tsx keeps it in a cookie, the server writes
// every date in it, and puts the zone it used on <html data-tz> so the browser draws the same dates.
export const ZONE_COOKIE = "tz";

/** A zone this runtime knows, or null: the cookie could hold anything. */
export function validZone(zone: string | null | undefined): string | null {
  if (!zone || !/^[A-Za-z0-9_+\-/]{1,64}$/.test(zone)) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

export const zoneFrom = (cookieHeader: string | null) => validZone(cookieHeader?.match(/(?:^|;\s*)tz=([^;]+)/)?.[1]);

// Shared through globalThis, like the translations (see lib/i18n.ts).
const KEY = Symbol.for("gentlemail.zone");
type WithGetter = typeof globalThis & { [KEY]?: () => string | null };

/** Called once by the Worker: from then on, dates are in the current request's zone. */
export function followRequestZone(get: () => string | null) {
  (globalThis as WithGetter)[KEY] = get;
}

/** The reader's zone; null when it isn't known yet (dates are then in UTC, and say so). */
export function readerZone(): string | null {
  if (typeof document !== "undefined") return validZone(document.documentElement.dataset.tz);
  try {
    return (globalThis as WithGetter)[KEY]?.() ?? null;
  } catch {
    return null; // outside a request
  }
}
