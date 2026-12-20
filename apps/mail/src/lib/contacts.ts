/** A name as it's searched: small letters, no accents, single spaces. "Élodie  Martin" → "elodie martin". */
export const foldName = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** What's kept in contacts.search, and company_search for the company: a word typed is found with "% word%", at the start of any word of the name. */
export const searchName = (name: string) => ` ${foldName(name)}`;

/** Who sees a mailbox's contacts, besides the people who can open it. */
export const CONTACTS_FOR = ["members", "everyone", "people"] as const;
export type ContactsFor = (typeof CONTACTS_FOR)[number];
export const isContactsFor = (v: string): v is ContactsFor => (CONTACTS_FOR as readonly string[]).includes(v);

export const CONTACT_NAME_MAX = 200;
export const CONTACT_PHONE_MAX = 60;
export const CONTACT_COMPANY_MAX = 200;
export const CONTACT_NOTE_MAX = 5000;
export const CONTACT_EMAILS_MAX = 20;

/** How many contacts the list shows at first, and adds each time. */
export const CONTACTS_STEP = 100;
/** The same for the conversations on a contact's page. */
export const EXCHANGES_STEP = 20;
