import type { RequestInfo } from "rwsdk/worker";
import { notFound } from "@/app/http";
import { eventFile, webVersion } from "@/lib/campaigns/engine";
import { engineDeps } from "@/lib/campaigns/sender";
import { readEvent, readView } from "@/lib/lists/links";

/*
 * The public links in designed campaign emails (PRD 36, phase 5). Nobody is signed in: each acts only through its
 * signed token, which names one campaign and one person (or one event), and a made-up or changed token gets nothing.
 * Answered before anyone is looked up: no cookie is read or set.
 *
 *   GET /v/<token>       one person's email as a web page, without counting an open
 *   GET /e/<token>.ics   an Event block's calendar file
 */

/** The web version: their own email, nothing else. Scripts never run, images load from anywhere https. */
export async function webVersionHandler({ params }: RequestInfo) {
  const claim = await readView(String(params.token ?? ""));
  const mail = claim ? await webVersion(engineDeps(), claim) : null;
  if (!mail) return notFound();
  const title = `<title>${mail.subject.replace(/[<>&"]/g, (ch) => `&#${ch.charCodeAt(0)};`)}</title>`;
  return new Response(mail.html.replace("<head>", `<head>${title}`), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      "Cache-Control": "private, no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** An event's .ics, named after nothing personal. */
export async function eventFileHandler({ params }: RequestInfo) {
  const claim = await readEvent(String(params.token ?? "").replace(/\.ics$/, ""));
  const ics = claim ? await eventFile(engineDeps().db, claim, Date.now()) : null;
  if (!ics) return notFound();
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="event.ics"',
      "Cache-Control": "private, max-age=300",
      "X-Robots-Tag": "noindex",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
