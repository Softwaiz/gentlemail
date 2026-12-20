import { answer, server } from "../server";

/* Specific answers for src/app/actions/contacts.ts: a made-up address book, searched like the real one. */

const book = [
  { id: "c1", name: "Anna Lopez", emails: "anna@acme.example" },
  { id: "c2", name: "Élodie Martin", emails: "elodie@brindille.example, elodie.martin@home.example" },
  { id: "c3", name: "Karim Haddad", emails: "karim@northwind.example" },
  { id: "c4", name: "Mei Tanaka", emails: "mei@acme.example" },
];
const fold = (s: string) => ` ${s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()}`;

export const searchEditableContacts = async (_mailboxId: string, typed: string) => {
  await answer(undefined);
  if (server.mode === "fail") throw new Error("Something went wrong on the server.");
  return book.filter((c) => fold(c.name).includes(fold(typed)) || c.emails.startsWith(typed));
};

const rows = [
  { id: "c1", name: "Anna Lopez", company: "Acme", emails: "anna@acme.example" },
  { id: "c2", name: "Élodie Martin", company: "", emails: "elodie@brindille.example, elodie.martin@home.example" },
];
export const listContacts = async () => {
  await answer(undefined);
  if (server.mode === "fail") throw new Error("Something went wrong on the server.");
  return { contacts: rows, total: rows.length };
};

/** Two saved people and one only written to before. */
export const suggestRecipients = async (typed: string) => {
  await answer(undefined);
  if (server.mode === "fail") throw new Error("Something went wrong on the server.");
  const all = [
    ...book.flatMap((c) => c.emails.split(", ").map((email) => ({ name: c.name, email, contactId: c.id as string | null }))),
    { name: "", email: "events@venue.example", contactId: null },
  ];
  return all.filter((s) => fold(s.name).includes(fold(typed)) || s.email.startsWith(typed.toLowerCase())).slice(0, 8);
};

/** Anna is there already, Élodie gets an address more, Karim's contact is full, everyone else is new. */
const outcome = (p: { name: string }) => (p.name === "Anna Lopez" ? "same" : p.name === "Élodie Martin" ? "completed" : p.name === "Karim Haddad" ? "full" : "new");
const takeIn = async (_mailboxId: string, people: { name: string }[]) => {
  await answer(undefined);
  if (server.mode === "fail") throw new Error("Something went wrong on the server.");
  return { ok: true as const, data: people.map(outcome) };
};
export const previewImport = takeIn;
export const importContacts = takeIn;
