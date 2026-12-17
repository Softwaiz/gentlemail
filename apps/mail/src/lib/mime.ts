import type { OutgoingMail } from "@/lib/send";

/*
 * The raw MIME message sent through SES (SendEmail with Content.Raw), built here so our own headers
 * (List-Unsubscribe, List-Unsubscribe-Post…) go out as we wrote them. Text and HTML as multipart/alternative,
 * both UTF-8 in base64. SES replaces a Message-ID header with its own (<MessageId@…amazonses.com>).
 */

const enc = new TextEncoder();

/** Base64 of bytes, a piece at a time (each a multiple of 3, so the pieces join up). */
export const base64Bytes = (bytes: Uint8Array) => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x6000) out += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000)));
  return out;
};

/** Base64 of UTF-8 text. */
export const base64 = (s: string) => base64Bytes(enc.encode(s));

/** A header value on one line: no CR or LF, so nobody can add headers through it. Tabs (a folded header keeps one) count as spaces. */
const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, " ").trim();

const ascii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/** Whether every word fits on a header line (998 characters at most, RFC 5322): lines only break at spaces. */
const fits = (s: string) => !/[^ ]{900}/.test(s);

/**
 * Anything but ASCII as RFC 2047 encoded words (=?UTF-8?B?…?=) of 64 characters at most (39 bytes of text, never
 * splitting a character; RFC 2047 allows 75), short enough that "Subject: " and one fit on a 78-character line.
 * Separated by spaces, so foldHeader puts them on lines of their own. ASCII stays as is, unless a word is too long for a line.
 */
export function encodeWord(s: string) {
  if (ascii(s) && fits(s)) return s;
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
  const shown = ascii(n) && fits(n) ? `"${n.replace(/["\\]/g, "\\$&")}"` : encodeWord(n);
  return `${shown} <${oneLine(address)}>`;
}

const wrap76 = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");

/** Headers we write ourselves; the same names in `mail.headers` are ignored. */
const OURS = new Set(["from", "to", "reply-to", "subject", "date", "mime-version", "content-type", "content-transfer-encoding", "bcc", "cc", "return-path"]);

/** Headers made of message IDs: mail apps can't read them encoded, so anything but ASCII is left out. */
const IDS = new Set(["references", "in-reply-to", "message-id"]);

/** An ID too long for a line is left out: the others still keep the conversation together. */
const ids = (value: string) => value.replace(/[^\x21-\x7e]+/g, " ").split(" ").filter((id) => id && fits(id)).join(" ");

/** A header name as RFC 5322 allows (printable ASCII, no colon or space). */
const isHeaderName = (s: string) => /^[!-9;-~]+$/.test(s);

const part = (type: string, body: string) => [
  `Content-Type: ${type}; charset=UTF-8`,
  "Content-Transfer-Encoding: base64",
  "",
  wrap76(base64(body)).trimEnd(),
];

/** The text and HTML of a message, from its Content-Type line on. */
const alternative = (mail: { text: string; html: string }, boundary: string) => [
  `Content-Type: multipart/alternative; boundary="${boundary}"`,
  "",
  `--${boundary}`,
  ...part("text/plain", mail.text),
  `--${boundary}`,
  ...part("text/html", mail.html),
  `--${boundary}--`,
];

function headerLines(mail: { from: { address: string; name?: string }; subject: string; headers?: Record<string, string> }, recipients: string[], date: Date) {
  const lines = [
    foldHeader("From", formatAddress(mail.from.address, mail.from.name)),
    ...recipients,
    foldHeader("Subject", encodeWord(oneLine(mail.subject))),
    `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
  ];
  for (const [name, value] of Object.entries(mail.headers ?? {})) {
    if (!isHeaderName(name) || OURS.has(name.toLowerCase()) || (IDS.has(name.toLowerCase()) && !ids(value))) continue;
    // Not ASCII (a name in a header): encoded like the subject.
    lines.push(foldHeader(name, IDS.has(name.toLowerCase()) ? ids(value) : encodeWord(oneLine(value))));
  }
  return lines;
}

export function buildMime(mail: OutgoingMail, { date = new Date(), boundary = `gm-${crypto.randomUUID()}` } = {}): string {
  const recipients = [`To: <${oneLine(mail.to)}>`, ...(mail.replyTo ? [`Reply-To: <${oneLine(mail.replyTo)}>`] : [])];
  return [...headerLines(mail, recipients, date), ...alternative(mail, boundary), ""].join("\r\n");
}

export type MimeFile = { filename: string; type: string; content: ArrayBuffer; contentId?: string };

/** A message from a mailbox: several people, files, images inside the HTML. Bcc is left out on purpose: it goes in the envelope only. */
export type MailboxMail = {
  from: { address: string; name?: string };
  to: { address: string; name?: string }[];
  cc: { address: string; name?: string }[];
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
  files: MimeFile[];
};

/** Past this, a file name is cut into several parameters: a line holds 998 characters at most (RFC 5322). */
const NAME_LINE = 800;

/** A file name as a header parameter: plain when it's ASCII, else RFC 2231 (filename*=UTF-8''…, or filename*0*=… when it's very long). */
function nameParam(key: string, filename: string) {
  // Encoded and back: half a character (a lone surrogate) becomes "�" instead of an error.
  const name = new TextDecoder().decode(enc.encode(oneLine(filename))) || "file";
  if (ascii(name) && name.length < NAME_LINE / 2) return `${key}="${name.replace(/["\\]/g, "\\$&")}"`;
  const coded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  if (coded.length <= NAME_LINE) return `${key}*=UTF-8''${coded}`;
  // Never cut inside a %XX.
  const pieces = coded.match(new RegExp(`(?:%[0-9A-F]{2}|[^%]){1,${NAME_LINE / 4}}`, "g")) ?? [];
  return pieces.map((p, i) => `${key}*${i}*=${i ? "" : "UTF-8''"}${p}`).join(";\r\n ");
}

const isType = (s: string) => /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(s);

/** What a file's type may say about itself: a calendar invitation needs its method, a text its charset. */
const TYPE_PARAM = /^(charset|method|component|format|delsp)=("?)([a-z0-9!#$&^_.+-]{1,60})\2$/i;

/** A file's type with the parameters above. A message or multipart type can't be in base64 (RFC 2046): such a file goes as plain bytes. */
function fileType(given: string) {
  const [type, ...params] = given.split(";").map((s) => s.trim());
  if (!isType(type) || /^(message|multipart)\//i.test(type)) return "application/octet-stream";
  return [type, ...params.filter((p) => TYPE_PARAM.test(p))].join("; ");
}

function filePart(f: MimeFile) {
  return [
    `Content-Type: ${fileType(f.type)};`,
    ` ${nameParam("name", f.filename)}`,
    "Content-Transfer-Encoding: base64",
    ...(f.contentId ? [`Content-ID: <${oneLine(f.contentId)}>`] : []),
    `Content-Disposition: ${f.contentId ? "inline" : "attachment"};`,
    ` ${nameParam("filename", f.filename)}`,
    "",
    wrap76(base64Bytes(new Uint8Array(f.content))).trimEnd(),
  ];
}

/** Wraps a part and files in a multipart of this kind; without files, the part as it is. */
const wrap = (kind: "related" | "mixed", inner: string[], files: MimeFile[], boundary: string) =>
  files.length
    ? [`Content-Type: multipart/${kind}; boundary="${boundary}"`, "", `--${boundary}`, ...inner, ...files.flatMap((f) => [`--${boundary}`, ...filePart(f)]), `--${boundary}--`]
    : inner;

/** The raw message a mailbox sends through SES: mixed(related(alternative, images), attachments), only the levels it needs. */
export function buildMailboxMime(mail: MailboxMail, { date = new Date(), boundary = `gm-${crypto.randomUUID()}` } = {}): string {
  const list = (name: string, people: MailboxMail["to"]) => (people.length ? [foldHeader(name, people.map((p) => formatAddress(p.address, p.name)).join(", "))] : []);
  const images = wrap("related", alternative(mail, `${boundary}-a`), mail.files.filter((f) => f.contentId), `${boundary}-r`);
  const body = wrap("mixed", images, mail.files.filter((f) => !f.contentId), `${boundary}-m`);
  // Only Bcc: RFC 5322 allows no To at all, but some servers mark that as spam.
  const to = mail.to.length || mail.cc.length ? list("To", mail.to) : ["To: undisclosed-recipients:;"];
  return [...headerLines(mail, [...to, ...list("Cc", mail.cc)], date), ...body, ""].join("\r\n");
}
