import { mailboxFor, readJson, withKey } from "@/app/api";
import { type Author, type ContactFields, ContactMutation, ContactsChanged } from "@/data/contacts/mutation";
import { ContactQuery, type FullContact } from "@/data/contacts/query";
import { type ApiAuth, type Scope, apiError, apiJson, can, mailboxesWith } from "@/lib/apikeys";
import { CONTACT_COMPANY_MAX, CONTACT_EMAILS_MAX, CONTACT_NAME_MAX, CONTACT_NOTE_MAX, CONTACT_PHONE_MAX } from "@/lib/contacts";
import { isEmail } from "@/lib/util";

/*
 * Contacts through the public API and MCP (src/app/mcp.ts calls the same functions). Two permissions of their own on each
 * mailbox: contacts_read shows them, contacts_write adds them; changing or deleting one needs both, as it shows what was
 * there. Reading mail gives neither.
 *   GET    /api/v1/contacts      those this key reads: mailbox, q, email, page, limit (contacts_read)
 *   POST   /api/v1/contacts      a new one (contacts_write)
 *   GET    /api/v1/contacts/:id  one (contacts_read)
 *   PATCH  /api/v1/contacts/:id  changes what's given (both)
 *   DELETE /api/v1/contacts/:id  (both)
 */

const contactJson = (c: FullContact) => ({
  id: c.id,
  mailbox: { id: c.mailbox_id, address: c.mailbox_address },
  name: c.name,
  emails: c.emails.split(", ").filter(Boolean),
  phone: c.phone || null,
  company: c.company || null,
  note: c.note || null,
  created_by: c.created_by_name,
  created_at: new Date(c.created_at).toISOString(),
  updated_at: new Date(c.updated_at).toISOString(),
});

/** An assistant writes for its person, a key in its own name. Both are shown by name on the contact. */
const authorOf = (auth: ApiAuth): Author => ({ id: auth.key.user_id, name: auth.key.name });

const isTaken = (e: unknown) => /UNIQUE constraint/i.test(String((e as Error)?.message));
const taken = (email: string) => apiError(409, "address_taken", `${email} is already in a contact of this mailbox. Change that one instead.`);

/** A whole number from a query, within bounds; `fallback` when missing or unreadable. */
function numberOf(raw: string | null, fallback: number, max: number) {
  const n = raw?.trim() ? Math.trunc(Number(raw)) : Number.NaN;
  return Number.isNaN(n) ? fallback : Math.min(max, Math.max(1, n));
}

export const contactsHandler = withKey("contacts_read", async ({ request }, auth) => listContacts(auth, new URL(request.url).searchParams));

export async function listContacts(auth: ApiAuth, q: URLSearchParams) {
  const asked = q.get("mailbox");
  const mailbox = asked ? await mailboxFor(auth, asked, "contacts_read") : null;
  if (asked && !mailbox) return apiError(403, "mailbox_not_allowed", `This key can't read the contacts of ${asked}.`);
  const page = numberOf(q.get("page"), 1, 1_000_000);
  const limit = numberOf(q.get("limit"), 50, 100);
  const { contacts, total } = await ContactQuery.page(mailboxesWith(auth, "contacts_read"), {
    mailboxId: mailbox?.id,
    q: (q.get("q") ?? "").trim().slice(0, 100),
    email: (q.get("email") ?? "").trim().toLowerCase(),
    page,
    limit,
  });
  return apiJson({ data: contacts.map(contactJson), total, page, limit, has_more: page * limit < total });
}

export const contactHandler = withKey("contacts_read", async ({ params }, auth) => {
  const contact = await ContactQuery.among(mailboxesWith(auth, "contacts_read"), params.id);
  return contact ? apiJson({ data: contactJson(contact) }) : apiError(404, "not_found", "No such contact.");
});

const LINES = { name: CONTACT_NAME_MAX, phone: CONTACT_PHONE_MAX, company: CONTACT_COMPANY_MAX, note: CONTACT_NOTE_MAX };

/** What a body says about a contact: only the fields given, or why it can't be used. `null` empties one. */
function readFields(b: Record<string, unknown>): Partial<ContactFields> | Response {
  const out: Partial<ContactFields> = {};
  for (const [key, max] of Object.entries(LINES) as [keyof typeof LINES, number][]) {
    const v = b[key];
    if (v === undefined) continue;
    if (v !== null && typeof v !== "string") return apiError(422, `invalid_${key}`, `"${key}" must be a string or null.`);
    const text = key === "note" ? (v ?? "").trim() : (v ?? "").trim().replace(/\s+/g, " ");
    if (text.length > max) return apiError(422, `invalid_${key}`, `"${key}" can have ${max} characters at most.`);
    out[key] = text;
  }
  if (b.emails !== undefined) {
    if (!Array.isArray(b.emails) || b.emails.some((e) => typeof e !== "string")) return apiError(422, "invalid_emails", '"emails" must be an array of email addresses.');
    const emails = [...new Set((b.emails as string[]).map((e) => e.trim().toLowerCase()))];
    const wrong = emails.find((e) => !isEmail(e));
    if (wrong !== undefined) return apiError(422, "invalid_emails", `"${wrong}" isn't an email address.`);
    if (emails.length > CONTACT_EMAILS_MAX) return apiError(422, "invalid_emails", `A contact holds ${CONTACT_EMAILS_MAX} addresses at most.`);
    out.emails = emails;
  }
  return out;
}

export const createContactHandler = withKey("contacts_write", async ({ request }, auth) => createContact(auth, await readJson(request)));

export async function createContact(auth: ApiAuth, b: Record<string, unknown> | null) {
  if (!b) return apiError(400, "invalid_json", "Send a JSON object body.");
  if (typeof b.mailbox !== "string") return apiError(422, "invalid_mailbox", '"mailbox" must be the address of the mailbox the contact is for.');
  const mailbox = await mailboxFor(auth, b.mailbox, "contacts_write");
  if (!mailbox) return apiError(403, "mailbox_not_allowed", `This key can't add contacts to ${b.mailbox}.`);
  const given = readFields(b);
  if (given instanceof Response) return given;
  const fields: ContactFields = { name: "", emails: [], phone: "", company: "", note: "", ...given };
  fields.name ||= fields.emails[0] ?? "";
  if (!fields.name) return apiError(422, "invalid_name", "Give a name or an email address.");
  const [held] = await ContactQuery.holders(mailbox.id, fields.emails);
  if (held) return taken(held.email);
  let id: string;
  try {
    id = await ContactMutation.create(mailbox.id, fields, authorOf(auth));
  } catch (e) {
    // Saved by someone else in between.
    if (isTaken(e)) return taken(fields.emails.length === 1 ? fields.emails[0] : "One of these addresses");
    throw e;
  }
  return apiJson({ data: contactJson((await ContactQuery.among(mailboxesWith(auth, "contacts_write"), id))!) }, 201);
}

/** The contact a write names. One the key sees but can't change says what's missing; one it can't see is "not found". */
async function writable(auth: ApiAuth, id: string): Promise<FullContact | Response> {
  const contact = (await ContactQuery.among(mailboxesWith(auth, "contacts_read"), id)) ?? (await ContactQuery.among(mailboxesWith(auth, "contacts_write"), id));
  if (!contact) return apiError(404, "not_found", "No such contact.");
  const mailbox = { id: contact.mailbox_id, address: contact.mailbox_address };
  const missing = (["contacts_read", "contacts_write"] satisfies Scope[]).find((s) => !can(auth, mailbox, s));
  return missing ? apiError(403, `${missing}_required`, `Changing a contact needs the "${missing}" permission on ${mailbox.address}.`) : contact;
}

// Any key: writable() answers with what is missing.
export const updateContactHandler = withKey(null, async ({ params, request }, auth) => {
  const b = await readJson(request);
  const contact = await writable(auth, params.id);
  if (contact instanceof Response) return contact;
  if (!b) return apiError(400, "invalid_json", "Send a JSON object body.");
  const given = readFields(b);
  if (given instanceof Response) return given;
  // A name emptied becomes the first address.
  if (given.name === "") given.name = (given.emails ?? contact.emails.split(", "))[0] ?? "";
  if (given.name === "") return apiError(422, "invalid_name", "A contact needs a name or an email address.");
  const held = (await ContactQuery.holders(contact.mailbox_id, given.emails ?? [])).find((h) => h.contact_id !== contact.id);
  if (held) return taken(held.email);
  try {
    // Only what's given is written: someone else may have changed the rest meanwhile.
    await ContactMutation.update(contact, given);
  } catch (e) {
    if (isTaken(e)) return taken("One of these addresses");
    if (e instanceof ContactsChanged) return apiError(404, "not_found", "No such contact.");
    throw e;
  }
  const now = await ContactQuery.among(mailboxesWith(auth, "contacts_read"), contact.id);
  return now ? apiJson({ data: contactJson(now) }) : apiError(404, "not_found", "No such contact.");
});

export const deleteContactHandler = withKey(null, async ({ params }, auth) => {
  const contact = await writable(auth, params.id);
  if (contact instanceof Response) return contact;
  await ContactMutation.remove(contact.id);
  return apiJson({ id: contact.id, status: "deleted" });
});
