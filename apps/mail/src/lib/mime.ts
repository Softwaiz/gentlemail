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

/** ASCII stays as is; anything else becomes an RFC 2047 encoded word (=?UTF-8?B?…?=). */
export const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${base64(s)}?=`);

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
    `From: ${formatAddress(mail.from.address, mail.from.name)}`,
    `To: <${oneLine(mail.to)}>`,
    ...(mail.replyTo ? [`Reply-To: <${oneLine(mail.replyTo)}>`] : []),
    `Subject: ${encodeWord(oneLine(mail.subject))}`,
    `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
  ];
  for (const [name, value] of Object.entries(mail.headers ?? {})) {
    if (!isHeaderName(name) || OURS.has(name.toLowerCase())) continue;
    lines.push(`${name}: ${oneLine(value)}`);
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
