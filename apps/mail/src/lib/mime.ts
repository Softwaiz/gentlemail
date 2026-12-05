import type { OutgoingMail } from "@/lib/send";

/*
 * The raw MIME message sent through SES (SendEmail with Content.Raw), built here so our own headers
 * (List-Unsubscribe, List-Unsubscribe-Post…) go out as we wrote them. Text and HTML as multipart/alternative,
 * both UTF-8 in base64. SES replaces a Message-ID header with its own (<MessageId@…amazonses.com>).
 */

const enc = new TextEncoder();

/** Base64 of UTF-8 text. */
export const base64 = (s: string) => {
  const bytes = enc.encode(s);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/** A header value on one line: no CR or LF, so nobody can add headers through it. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

const ascii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/**
 * Anything but ASCII as RFC 2047 encoded words (=?UTF-8?B?…?=) of 64 characters at most (39 bytes of text, never
 * splitting a character; RFC 2047 allows 75), short enough that "Subject: " and one fit on a 78-character line.
 * Separated by spaces, so foldHeader puts them on lines of their own. ASCII stays as is.
 */
export function encodeWord(s: string) {
  if (ascii(s)) return s;
  const words: string[] = [];
  let chunk = "";
  for (const ch of s) {
    if (chunk && enc.encode(chunk + ch).length > 39) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${base64(w)}?=`).join(" ");
}

/**
 * "Name: value", folded as RFC 5322 asks: at a space, before a line passes 78 characters, the next line starting
 * with that space. Unfolded, it's the same value. Spaces next to each other stay together.
 */
export function foldHeader(name: string, value: string) {
  const lines: string[] = [];
  let line = `${name}:`;
  for (const word of value.split(" ")) {
    if (word && line.length + 1 + word.length > 78 && line.length > name.length + 1) {
      lines.push(line);
      line = "";
    }
    line += ` ${word}`;
  }
  lines.push(line);
  return lines.join("\r\n");
}

/** "Name" <address>, the name quoted or encoded. */
export function formatAddress(address: string, name?: string) {
  const n = oneLine(name ?? "");
  if (!n) return `<${oneLine(address)}>`;
  const shown = /^[\x20-\x7e]*$/.test(n) ? `"${n.replace(/["\\]/g, "\\$&")}"` : encodeWord(n);
  return `${shown} <${oneLine(address)}>`;
}

const wrap76 = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");

/** Headers we write ourselves; the same names in `mail.headers` are ignored. */
const OURS = new Set(["from", "to", "reply-to", "subject", "date", "mime-version", "content-type", "content-transfer-encoding", "bcc", "cc", "return-path"]);

/** A header name as RFC 5322 allows (printable ASCII, no colon or space). */
const isHeaderName = (s: string) => /^[!-9;-~]+$/.test(s);

export function buildMime(mail: OutgoingMail, { date = new Date(), boundary = `gm-${crypto.randomUUID()}` } = {}): string {
  const lines = [
    foldHeader("From", formatAddress(mail.from.address, mail.from.name)),
    `To: <${oneLine(mail.to)}>`,
    ...(mail.replyTo ? [`Reply-To: <${oneLine(mail.replyTo)}>`] : []),
    foldHeader("Subject", encodeWord(oneLine(mail.subject))),
    `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
  ];
  for (const [name, value] of Object.entries(mail.headers ?? {})) {
    if (!isHeaderName(name) || OURS.has(name.toLowerCase())) continue;
    // Not ASCII (a name in a header): encoded like the subject.
    lines.push(foldHeader(name, encodeWord(oneLine(value))));
  }
  lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`, "");
  const part = (type: string, body: string) => [
    `--${boundary}`,
    `Content-Type: ${type}; charset=UTF-8`,
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(base64(body)).trimEnd(),
  ];
  return [...lines, ...part("text/plain", mail.text), ...part("text/html", mail.html), `--${boundary}--`, ""].join("\r\n");
}
