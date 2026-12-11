// Reading an email's headers, from the original as it was received.

export type MailHeader = { name: string; value: string };

/** The headers as they came: everything before the first empty line. `cut` when that line isn't in what was read. */
export function headerBlock(start: string): { text: string; cut: boolean } {
  const end = /\r?\n\r?\n/.exec(start);
  return { text: (end ? start.slice(0, end.index) : start).replace(/\r\n/g, "\n"), cut: !end };
}

/** One entry per header, in order, with folded lines joined. */
export function parseHeaders(text: string): MailHeader[] {
  const out: MailHeader[] = [];
  for (const line of text.split("\n")) {
    if (/^[ \t]/.test(line)) {
      if (out.length) out[out.length - 1].value += ` ${line.trim()}`;
      continue;
    }
    const at = line.indexOf(":");
    if (at > 0) out.push({ name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() });
  }
  return out;
}

export const CHECKS = ["spf", "dkim", "dmarc"] as const;
export type Check = { check: (typeof CHECKS)[number]; result: "pass" | "fail" | "none"; domain: string };

/** Who may say a message passed: the server that received it for us. Anyone can write this header into their own mail. */
const RECEIVER = "mx.cloudflare.net";

/** Where Cloudflare's own hop comes from: its Received line says `by cloudflare-email.net`. */
const CLOUDFLARE = ["cloudflare-email.net", "cloudflare.net"];

/** Comments, in parentheses, are for people and may hold anything. */
const uncomment = (v: string) => v.replace(/\([^()]*\)/g, " ");

/**
 * What Cloudflare found when it received the message. Null when that can't be told for sure.
 *
 * Each server adds its lines above the ones that came with the message. As Cloudflare delivers it, the original
 * starts with Cloudflare's hop (Received: … by cloudflare-email.net), then what Cloudflare found (ARC-Seal,
 * ARC-Authentication-Results: i=1; mx.cloudflare.net; …, Received-SPF, Authentication-Results: mx.cloudflare.net; …),
 * then the sender's own Received and the rest. Only a result between Cloudflare's hop and the next Received counts,
 * and the topmost one there: a sender's fake can only come below Cloudflare's own.
 */
export function authChecks(headers: MailHeader[]): Check[] | null {
  const isReceived = (h: MailHeader) => h.name.toLowerCase() === "received";
  const hop = headers.findIndex(isReceived);
  const by = hop < 0 ? undefined : uncomment(headers[hop].value).match(/\bby\s+([^\s;]+)/i)?.[1].toLowerCase();
  if (!by || !CLOUDFLARE.some((d) => by === d || by.endsWith(`.${d}`))) return null;
  const next = headers.findIndex((h, i) => i > hop && isReceived(h));
  const top = headers
    .slice(hop + 1, next < 0 ? undefined : next)
    .find((h) => /^(arc-)?authentication-results$/i.test(h.name) && serverOf(h) === RECEIVER);
  if (!top) return null;
  const [, ...parts] = results(top);
  return CHECKS.map((check) => {
    const found = parts.flatMap((p) => {
      const result = p.match(/^([a-z]+)\s*=\s*([a-z]+)/i);
      if (result?.[1].toLowerCase() !== check) return [];
      const about = p.match(/\b(?:header\.d|header\.i|header\.from|smtp\.mailfrom|smtp\.helo)\s*=\s*"?([^\s";]+)/i)?.[1] ?? "";
      return [{ result: result[2].toLowerCase(), domain: about.replace(/^.*@/, "") }];
    });
    // A message can carry several DKIM signatures: one good one is enough.
    const best = found.find((f) => f.result === "pass") ?? found.find((f) => f.result !== "none") ?? found[0];
    return { check, result: best?.result === "pass" ? "pass" : !best || best.result === "none" ? "none" : "fail", domain: best?.domain ?? "" };
  });
}

/** The parts of a result header, after the `i=` of the ARC form: the server first, then each result. */
function results(h: MailHeader): string[] {
  const parts = uncomment(h.value).split(";").map((p) => p.trim());
  return /^arc-/i.test(h.name) && /^i\s*=\s*\d+$/i.test(parts[0]) ? parts.slice(1) : parts;
}

function serverOf(h: MailHeader): string {
  return (results(h)[0] ?? "").split(/\s/)[0].toLowerCase();
}
