import type { EventBlock } from "./index.ts";

/*
 * An Event block's times (PRD 36, phase 5): written as the wall time where it happens, in its time zone. The email
 * shows them in that zone, and the calendar file gives them in UTC, so every calendar puts them at the right moment.
 * Pure: the renderer, the builder and the .ics route share it.
 */

/** The offset of `zone` from UTC at instant `utc`, in minutes. */
function offset(utc: number, zone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(utc))
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, Number(p.value)]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  return Math.round((asUtc - Math.floor(utc / 1000) * 1000) / 60_000);
}

/** The instant a wall time (`YYYY-MM-DDTHH:mm`) in `zone` is, in ms; null for none. */
export function zonedToUtc(wall: string, zone: string): number | null {
  if (!wall) return null;
  const guess = Date.parse(`${wall}:00Z`);
  if (Number.isNaN(guess)) return null;
  try {
    // Twice: the offset can differ on either side of a change of hour.
    let utc = guess - offset(guess, zone) * 60_000;
    utc = guess - offset(utc, zone) * 60_000;
    return utc;
  } catch {
    return guess;
  }
}

/** When, in words, in the language of the version (`en`, `fr`) and the event's own zone: "Thursday, 15 January 2027, 18:00 – 20:00 (CET)". */
export function eventWhen(p: Pick<EventBlock["props"], "start" | "end" | "timezone">, language = "en"): string {
  const start = zonedToUtc(p.start, p.timezone);
  if (start === null) return "";
  const end = zonedToUtc(p.end, p.timezone);
  const locale = language === "fr" ? "fr-FR" : "en-GB";
  const day = (t: number) => new Intl.DateTimeFormat(locale, { timeZone: p.timezone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(t));
  const time = (t: number) => new Intl.DateTimeFormat(locale, { timeZone: p.timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(t));
  const zone =
    new Intl.DateTimeFormat(locale, { timeZone: p.timezone, timeZoneName: "short" }).formatToParts(new Date(start)).find((x) => x.type === "timeZoneName")?.value ?? p.timezone;
  if (end === null || end <= start) return `${day(start)}, ${time(start)} (${zone})`;
  if (day(end) === day(start)) return `${day(start)}, ${time(start)} – ${time(end)} (${zone})`;
  return `${day(start)}, ${time(start)} – ${day(end)}, ${time(end)} (${zone})`;
}

/** Text in an .ics: backslashes, semicolons, commas and line breaks escaped (RFC 5545). */
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** A UTC instant as an .ics date-time. */
const icsTime = (t: number) => new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** Lines over 75 octets folded, as calendars expect. */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let current = "";
  for (const ch of line) {
    if (new TextEncoder().encode(current + ch).length > (out.length ? 74 : 75)) {
      out.push(current);
      current = "";
    }
    current += ch;
  }
  out.push(current);
  return out.join("\r\n ");
}

/**
 * An event as an .ics file, for `uid` (the same for one event, so adding it twice updates it): null when it has no
 * start. Without an end it lasts an hour.
 */
export function eventIcs(p: EventBlock["props"], uid: string, now: number, link = ""): string | null {
  const start = zonedToUtc(p.start, p.timezone);
  if (start === null) return null;
  const endAt = zonedToUtc(p.end, p.timezone);
  const end = endAt !== null && endAt > start ? endAt : start + 3_600_000;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//GentleMail//Campaign event//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${icsTime(now)}`,
    `DTSTART:${icsTime(start)}`,
    `DTEND:${icsTime(end)}`,
    `SUMMARY:${icsText(p.heading.trim() || "Event")}`,
    ...(p.location.trim() ? [`LOCATION:${icsText(p.location.trim())}`] : []),
    ...(p.details.trim() ? [`DESCRIPTION:${icsText(p.details.trim())}`] : []),
    ...(link ? [`URL:${link}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
