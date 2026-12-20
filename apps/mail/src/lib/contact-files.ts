import { CONTACT_COMPANY_MAX, CONTACT_EMAILS_MAX, CONTACT_NAME_MAX, CONTACT_NOTE_MAX, CONTACT_PHONE_MAX, foldName } from "./contacts.ts";
import { csvCell, parseCsv } from "./list-csv.ts";
import { isEmail } from "./email.ts";

/*
 * Contacts in files: read from what Gmail, Outlook, phones and other address books export (CSV or vCard), and written as
 * both. Shared by the browser, which reads the file, and the server, which writes the exports. No database here.
 */

/** Someone in a file. */
export type FilePerson = { name: string; emails: string[]; phone: string; company: string; note: string };

/** The biggest file read: photos in a vCard make it heavy, and are left out. */
export const CONTACT_FILE_MAX = 50 * 1024 * 1024;
export const CONTACT_FILE_PEOPLE = 10_000;
/** How many are checked or saved in one go. */
export const CONTACT_FILE_BATCH = 100;

/** "empty": nobody in it. "columns": a CSV with no column for names or addresses. "big": too many people. "unreadable": not a CSV or a vCard. */
export class ContactFileError extends Error {
  readonly kind: "empty" | "columns" | "big" | "unreadable";
  constructor(kind: ContactFileError["kind"]) {
    super(kind);
    this.kind = kind;
  }
}

/** The people in a file, each once. What can't be kept (an address that isn't one) is left out. */
export function readContactFile(bytes: ArrayBuffer): FilePerson[] {
  const text = decode(bytes);
  const found = /^\s*BEGIN:VCARD/im.test(text) ? readVcards(text) : readCsv(text);
  const people = oneEach(found.map(tidy).filter((p) => p !== null));
  if (!people.length) throw new ContactFileError("empty");
  if (people.length > CONTACT_FILE_PEOPLE) throw new ContactFileError("big");
  return people;
}

/** UTF-8, or the older encodings Outlook still writes. */
function decode(bytes: ArrayBuffer): string {
  const [a, b] = new Uint8Array(bytes.slice(0, 2));
  if ((a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff)) return new TextDecoder(a === 0xff ? "utf-16le" : "utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

type Raw = { name: string; emails: string[]; phones: string[]; company: string; note: string };

function tidy(r: Raw): FilePerson | null {
  const line = (v: string, max: number) => v.replace(/\s+/g, " ").trim().slice(0, max);
  const unique = (list: string[]) => [...new Map(list.map((v) => line(v, 320)).filter(Boolean).map((v) => [v.toLowerCase(), v])).values()];
  const emails = unique(r.emails).map((e) => e.toLowerCase()).filter(isEmail);
  const [phone = "", ...phones] = unique(r.phones);
  const company = line(r.company, CONTACT_COMPANY_MAX);
  const name = line(r.name, CONTACT_NAME_MAX) || emails[0] || company || phone;
  if (!name) return null;
  // Nothing is lost quietly: the other phones, and addresses past the most a contact holds, go in the note.
  const note = [r.note.replace(/\r\n?/g, "\n").trim(), ...phones, ...emails.slice(CONTACT_EMAILS_MAX)].filter(Boolean).join("\n").slice(0, CONTACT_NOTE_MAX);
  return { name, emails: emails.slice(0, CONTACT_EMAILS_MAX), phone: phone.slice(0, CONTACT_PHONE_MAX), company, note };
}

/** Two entries sharing an address are one person; so are two without any, with the same name and phone. */
function oneEach(people: FilePerson[]): FilePerson[] {
  const byKey = new Map<string, FilePerson>();
  const out: FilePerson[] = [];
  for (const p of people) {
    const keys = p.emails.length ? p.emails : [`${foldName(p.name)}\n${digits(p.phone)}`];
    const same = keys.map((k) => byKey.get(k)).find(Boolean);
    if (same) {
      same.emails = [...new Set([...same.emails, ...p.emails])].slice(0, CONTACT_EMAILS_MAX);
      same.phone ||= p.phone;
      same.company ||= p.company;
      if (!same.note) same.note = p.note;
    } else out.push(p);
    for (const k of keys) if (!byKey.has(k)) byKey.set(k, same ?? p);
  }
  return out;
}

export const digits = (phone: string) => phone.replace(/\D/g, "");

/* ---------- CSV ---------- */

type Column = "name" | "first" | "middle" | "last" | "email" | "mobile" | "phone" | "company" | "note";

/** What a column holds, from its title in Gmail's, Outlook's and our own exports, in English or French. */
function columnOf(title: string): Column | null {
  const h = foldName(title).replace(/’/g, "'");
  if (/label$|type$|display name$|photo|phonetic|fax/.test(h) && h !== "display name") return null;
  if (/^(e-?mails?|courriels?|mail|adresses? (e-?mail|mail|de messagerie|electronique))( \d+)?( (address|adresse))?( \d+)?( - (value|valeur))?$/.test(h)) return "email";
  if (/^(mobile|cell|portable)$|^(mobile|cell) phone|^tel(ephone|\.)? ?\(?(mobile|portable)/.test(h)) return "mobile";
  if (/(^| )phone( \d+)?( - value)?$|^tel(ephone)?\b/.test(h)) return "phone";
  if (/^(name|full name|display name|nom complet|nom affiche|contact)$/.test(h)) return "name";
  if (/^(first|given) name$|^prenom$/.test(h)) return "first";
  if (/^(middle|additional) name$|^deuxieme prenom$/.test(h)) return "middle";
  if (/^(last|family) name$|^surname$|^nom( de famille)?$/.test(h)) return "last";
  if (/^(company|organi[sz]ation|societe|entreprise)( name)?$|^organi[sz]ation \d+ - name$/.test(h)) return "company";
  if (/^notes?$|^(remarques|commentaires)$/.test(h)) return "note";
  return null;
}

function readCsv(text: string): Raw[] {
  // The separator is the one the titles are parted by, outside quotes.
  const titles = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, "");
  const semicolons = titles.split(";").length > titles.split(",").length;
  let parsed: ReturnType<typeof parseCsv>;
  try {
    // The file's weight was checked when it was chosen (CONTACT_FILE_MAX): here only the number of people is limited.
    parsed = parseCsv(text, semicolons ? ";" : ",", Infinity);
  } catch (e) {
    const kind = (e as { kind?: string }).kind;
    throw new ContactFileError(kind === "empty" ? "empty" : kind === "limit" ? "big" : "unreadable");
  }
  const columns = parsed.headers.map(columnOf);
  if (!columns.some((c) => c === "email" || c === "name" || c === "first" || c === "last")) throw new ContactFileError("columns");
  return parsed.rows.map(({ values }) => {
    // Gmail puts several values of one kind in a cell, parted by " ::: ". Our export writes '=1 for =1, which a spreadsheet would run.
    const of = (c: Column) => values.flatMap((v, i) => (columns[i] === c ? v.split(" ::: ") : [])).map((v) => v.trim().replace(/^'(?=\s*[=+@'-])/, "")).filter(Boolean);
    const whole = [...of("first"), ...of("middle"), ...of("last")].join(" ");
    return { name: of("name")[0] || whole, emails: of("email"), phones: [...of("mobile"), ...of("phone")], company: of("company")[0] ?? "", note: of("note").join("\n") };
  });
}

/* ---------- vCard (2.1, 3.0 and 4.0) ---------- */

function readVcards(text: string): Raw[] {
  // Long lines are folded: the next one starts with a space. In 2.1, quoted-printable ones end with "=" instead.
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const out: Raw[] = [];
  let card: (Raw & { parts: string }) | null = null;
  for (let i = 0; i < lines.length; i++) {
    const colon = valueStart(lines[i]);
    if (colon < 0) continue;
    const [title, ...params] = lines[i].slice(0, colon).split(";");
    // "item1.EMAIL", as Apple writes the ones with a label.
    const kind = title.slice(title.lastIndexOf(".") + 1).trim().toUpperCase();
    const printable = params.some((p) => /^(ENCODING=)?QUOTED-PRINTABLE$/i.test(p));
    let value = lines[i].slice(colon + 1);
    if (printable) {
      while (value.endsWith("=") && i + 1 < lines.length) value = value.slice(0, -1) + lines[++i];
      value = unquote(value, params.find((p) => /^CHARSET=/i.test(p))?.slice(8));
    }
    if (kind === "BEGIN") card = { name: "", emails: [], phones: [], company: "", note: "", parts: "" };
    if (!card) continue;
    if (kind === "FN") card.name ||= plain(value);
    else if (kind === "N") {
      // Family; given; middle; prefix; suffix.
      const [last = "", first = "", middle = ""] = parts(value);
      card.parts = [first, middle, last].filter(Boolean).join(" ");
    } else if (kind === "EMAIL") card.emails.push(plain(value));
    else if (kind === "TEL") {
      const phone = plain(value).replace(/^tel:/i, "");
      if (params.some((p) => /\bfax\b/i.test(p))) continue;
      if (params.some((p) => /\bcell\b/i.test(p))) card.phones.unshift(phone);
      else card.phones.push(phone);
    } else if (kind === "ORG") card.company ||= parts(value)[0] ?? "";
    else if (kind === "NOTE") card.note = [card.note, plain(value)].filter(Boolean).join("\n");
    else if (kind === "END") {
      out.push({ ...card, name: card.name || card.parts });
      card = null;
    }
  }
  return out;
}

/** Where a line's value starts: the first ":" that isn't inside a quoted parameter. */
function valueStart(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) return i;
  }
  return -1;
}

const plain = (v: string) => v.replace(/\\([\\,;nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c)).trim();
/** A value made of parts parted by ";", an escaped one being part of the text. */
const parts = (v: string) => (v.match(/(?:\\.|[^;\\])*(?:;|$)/g) ?? []).map((p) => plain(p.replace(/;$/, "")));

function unquote(v: string, charset = "utf-8"): string {
  const bytes = Uint8Array.from(v.replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))).split(""), (c) => c.charCodeAt(0));
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/* ---------- Exports ---------- */

/** The titles Outlook and Gmail both read. `addresses`: how many the contact with the most has. */
export const csvTitles = (addresses: number) =>
  `\uFEFF${["First Name", "Last Name", ...Array.from({ length: Math.max(1, addresses) }, (_, i) => (i ? `E-mail ${i + 1} Address` : "E-mail Address")), "Mobile Phone", "Company", "Notes"].map(csvCell).join(",")}\r\n`;

export function csvContact(p: FilePerson, addresses: number): string {
  const [first, ...rest] = p.name.split(" ");
  // A number with its + is left as it is: escaped, another address book would keep the sign in front.
  const phone = /^\+[\d\s().-]+$/.test(p.phone) ? `"${p.phone}"` : csvCell(p.phone);
  return `${[...[first, rest.join(" "), ...Array.from({ length: Math.max(1, addresses) }, (_, i) => p.emails[i] ?? "")].map(csvCell), phone, csvCell(p.company), csvCell(p.note)].join(",")}\r\n`;
}

const escaped = (v: string) => v.replace(/[\\,;]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");

/** Lines are at most 75 bytes; a longer one goes on after a line break and a space. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  let out = "";
  let room = 75;
  for (const c of line) {
    const size = encoder.encode(c).length;
    if (size > room) {
      out += "\r\n ";
      room = 74;
    }
    out += c;
    room -= size;
  }
  return `${out}\r\n`;
}

export function vcard(p: FilePerson): string {
  const [first, ...rest] = p.name.split(" ");
  return [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `FN:${escaped(p.name)}`,
    `N:${escaped(rest.join(" "))};${escaped(first)};;;`,
    ...p.emails.map((e) => `EMAIL;TYPE=INTERNET:${escaped(e)}`),
    ...(p.phone ? [`TEL;TYPE=CELL:${escaped(p.phone)}`] : []),
    ...(p.company ? [`ORG:${escaped(p.company)}`] : []),
    ...(p.note ? [`NOTE:${escaped(p.note)}`] : []),
    "END:VCARD",
  ]
    .map(fold)
    .join("");
}
