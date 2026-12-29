/** The shapes GentleMail's API and webhooks send. Field names are the API's own (snake_case). */

export type Address = { name: string | null; address: string };

/** Where a message is filed. */
export type Folder = "inbox" | "sent" | "archive" | "spam" | "trash";

/**
 * "organize" (marking and moving messages) exists from GentleMail 0.6.1; before, "read" allowed it. "contacts_read" and
 * "contacts_write" exist from GentleMail 0.14.0.
 */
export type Permission = "read" | "organize" | "send" | "contacts_read" | "contacts_write";

export type Mailbox = {
  id: string;
  address: string;
  display_name: string;
  active: boolean;
  /** What this API key may do on the mailbox. */
  permissions: Permission[];
};

export type Attachment = {
  id: string;
  filename: string;
  content_type: string;
  size: number;
  /** An image shown inside the HTML body rather than a file attached to the message. */
  inline: boolean;
  /** Download address; needs a key with Read on the mailbox. */
  url: string;
};

/** A message as listed: everything but its text and HTML. */
export type MessageSummary = {
  id: string;
  thread_id: string;
  mailbox: { id: string; address: string };
  folder: Folder;
  direction: "inbound" | "outbound";
  from: Address;
  to: Address[];
  cc: Address[];
  reply_to: string | null;
  subject: string;
  /** ISO 8601. */
  date: string;
  message_id: string | null;
  in_reply_to: string | null;
  is_read: boolean;
  is_starred: boolean;
  snippet: string;
  has_html: boolean;
  attachments: Attachment[];
  url: string;
};

/** A message with its plain text, as in webhook events. */
export type MessageWithText = MessageSummary & {
  /** Up to 200,000 characters; see `text_truncated`. */
  text: string;
  text_truncated: boolean;
};

/** One message as `messages.get()` returns it. */
export type Message = MessageWithText & {
  /** The HTML exactly as received, or null. Sanitise it before showing it in a browser. */
  html: string | null;
};

export type MessageAction = "read" | "unread" | "star" | "unstar" | "archive" | "trash" | "spam" | "inbox";

export type ListMessagesOptions = {
  /** Only this mailbox's address. Without it, every mailbox the key can read. */
  mailbox?: string;
  /** Default `inbox`. */
  folder?: Folder | "all";
  /** Only unread messages. */
  unread?: boolean;
  /** Only messages after this moment: a Date, epoch milliseconds or an ISO 8601 string. */
  since?: Date | number | string;
  /** 1 to 100, default 25. */
  limit?: number;
};

/** A recipient: "a@b.c", "Name <a@b.c>" or { address, name }. */
export type Recipient = string | { address: string; name?: string };

export type OutgoingAttachment = {
  filename: string;
  /** The file: bytes, or a base64 string. */
  content: Uint8Array | ArrayBuffer | string;
  content_type?: string;
};

export type SendOptions = {
  /** Address of a mailbox the key can send from. */
  from: string;
  to?: Recipient | Recipient[];
  cc?: Recipient | Recipient[];
  bcc?: Recipient | Recipient[];
  subject?: string;
  /** At least one of text and html. With only HTML, a plain-text version is made for you. */
  text?: string;
  html?: string;
  /** Up to 25 MB in all. */
  attachments?: OutgoingAttachment[];
  /** Reply in this message's thread. `to` then defaults to its sender. Needs Read on the mailbox too. */
  reply_to_message_id?: string;
  /** With a reply, quote the original below your text. */
  quote?: boolean;
  /** Append the mailbox's signature. */
  signature?: boolean;
};

export type SendResult = { id: string; thread_id: string; from: string; status: "sent" };

/* ---------- Contacts (GentleMail 0.14.0 and later) ---------- */

/** Someone saved in a mailbox's contacts. */
export type Contact = {
  id: string;
  mailbox: { id: string; address: string };
  name: string;
  /** The one to write to first. An address is in one contact per mailbox. */
  emails: string[];
  phone: string | null;
  company: string | null;
  note: string | null;
  /** The name of the person, the assistant or the API key that saved it. */
  created_by: string;
  /** ISO 8601. */
  created_at: string;
  updated_at: string;
};

/** What a contact holds. In an update, anything left out stays as it is. */
export type ContactInput = {
  /** Without it, the first address is the name. */
  name?: string | null;
  /** Up to 20. In an update, they replace the ones it has. */
  emails?: string[];
  /** null clears it. */
  phone?: string | null;
  company?: string | null;
  note?: string | null;
};

export type ListContactsOptions = {
  /** Only this mailbox's address. Without it, every mailbox whose contacts the key can read. */
  mailbox?: string;
  /** The start of a name, a company or an address. */
  q?: string;
  /** Only the contact with exactly this address. */
  email?: string;
  /** From 1. */
  page?: number;
  /** 1 to 100, default 50. */
  limit?: number;
};

export type ContactPage = { data: Contact[]; total: number; page: number; limit: number; has_more: boolean };

/* ---------- Lists (GentleMail 0.11.0 and later) ---------- */

export type SubscriberStatus = "subscribed" | "pending" | "unsubscribed" | "bounced";
export type SubscriberCounts = Record<SubscriberStatus, number>;

export type List = {
  id: string;
  name: string;
  description: string | null;
  /** Whether people who subscribe on the list's page confirm by email. */
  confirm: boolean;
  counts: SubscriberCounts;
  created_at: string;
};

/** "data": any JSON (GentleMail 0.15.0 and later), written only through the API, replaced whole. */
export type ListField = { key: string; label: string; type: "text" | "number" | "date" | "data" };
/** A field's value: text, a number, a YYYY-MM-DD date, or for a Data field any JSON. */
export type FieldValue = string | number | boolean | null | FieldValue[] | { [key: string]: FieldValue };
export type ListWithFields = List & { fields: ListField[] };

export type Subscriber = {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  /** "en", "fr" or null: which version of a campaign they get. */
  language: string | null;
  /** The list's own fields, by variable name: numbers as numbers, dates as YYYY-MM-DD, Data fields as their JSON. */
  fields: Record<string, FieldValue>;
  list: { id: string; name: string };
  status: SubscriberStatus;
  source: "page" | "api" | "import" | "manual";
  joined_at: string | null;
  left_at: string | null;
  /** How they left: "manual", "api", "link" or "header". */
  left_via: string | null;
  created_at: string | null;
};

/** A person to add or update. Anything left out stays as it is. */
export type SubscriberInput = {
  email: string;
  /** null clears it. */
  first_name?: string | null;
  last_name?: string | null;
  language?: string | null;
  /** The list's fields by variable name. An empty string or null removes a value; a Data field takes any JSON. */
  fields?: Record<string, FieldValue>;
};

/**
 * What adding did. "not_resubscribed": they had left the list, so they stay off it (their details were updated).
 * "erased" and "invalid_email" come back from addMany() only; add() throws for them.
 */
export type SubscribeResult = "added" | "updated" | "not_resubscribed" | "erased" | "invalid_email";

export type ListSubscribersOptions = {
  status?: SubscriberStatus;
  /** Words in the email or name. */
  q?: string;
  /** From 1. */
  page?: number;
  /** 1 to 100, default 50. */
  limit?: number;
};

export type SubscriberPage = { data: Subscriber[]; total: number; page: number; limit: number; has_more: boolean };

/* ---------- Webhooks ---------- */

type EventBase<E extends string, D> = {
  /** The delivery id: the same event can arrive more than once, so skip ids you've handled. */
  id: string;
  event: E;
  /** ISO 8601. */
  created_at: string;
  data: D;
};

export type MessageReceivedEvent = EventBase<"message.received", MessageWithText>;
export type MessageSentEvent = EventBase<"message.sent", MessageWithText>;
/** Someone joined a list (GentleMail 0.11.0 and later). */
export type SubscriberSubscribedEvent = EventBase<"subscriber.subscribed", Subscriber>;
/** Someone left a list (GentleMail 0.11.0 and later); how is in `data.left_via`. */
export type SubscriberUnsubscribedEvent = EventBase<"subscriber.unsubscribed", Subscriber>;
/** What a `campaign.replied` event carries: the campaign, who replied, and their reply in the mailbox. */
export type CampaignReply = {
  campaign: { id: string; name: string };
  subscriber: { id: string; email: string; first_name: string | null; last_name: string | null };
  /** The reply itself: read it with `messages.get(message.id)`. */
  message: { id: string; mailbox: { id: string; address: string | null } };
};
/** Someone replied to a campaign, not automatically (GentleMail 0.11.0 and later). */
export type CampaignRepliedEvent = EventBase<"campaign.replied", CampaignReply>;
/** Sent by "Send test" on a webhook's page. */
export type PingEvent = EventBase<"ping", { webhook: string }>;

export type WebhookEvent = MessageReceivedEvent | MessageSentEvent | SubscriberSubscribedEvent | SubscriberUnsubscribedEvent | CampaignRepliedEvent | PingEvent;

/* ---------- Campaigns (GentleMail 0.15.0 and later, a key with the Campaigns permission) ---------- */

export type CampaignStatus = "draft" | "scheduled" | "sending" | "paused" | "done" | "cancelled";

/**
 * A block of a campaign's design, as the email builder saves it: its `type` (Text, Image, Button, Divider, Spacer,
 * Card, Video, Quote, Table, Code, Event, Menu, Social, Row with its columns in `one` to `four`, or If, Switch and
 * Repeat with their blocks in `branches`) and its settings. See https://gentlemail.dev/docs/api/campaigns/#the-document
 * for each one.
 */
export type CampaignBlock = { type: string; props: { id: string; [setting: string]: unknown } };

/** A campaign's design: the whole email's look, then its rows and blocks, top to bottom. */
export type CampaignDocument = {
  root?: { props?: { background?: string; content?: string; text?: string; link?: string; font?: "sans" | "serif"; width?: number } };
  content: CampaignBlock[];
};

/** One language's own words, by block id, in place of the default language's. */
export type CampaignWords = Record<
  string,
  {
    text?: string;
    label?: string;
    href?: string;
    alt?: string;
    heading?: string;
    name?: string;
    role?: string;
    caption?: string;
    code?: string;
    location?: string;
    details?: string;
    items?: { label?: string; href?: string }[];
    cells?: string[][];
  }
>;

export type CampaignLanguage = { language: string; subject: string; preview: string; words?: CampaignWords };

export type Campaign = {
  id: string;
  number: number;
  name: string;
  status: CampaignStatus;
  /** The sender's address, or null until one is chosen. */
  from: string | null;
  list_ids: string[];
  default_language: string;
  languages: CampaignLanguage[];
  /** Null for a campaign written in the editor without the builder. */
  document: CampaignDocument | null;
  created_at: string;
  updated_at: string;
};

export type CampaignSummary = Pick<Campaign, "id" | "number" | "name" | "status" | "created_at" | "updated_at"> & { subject: string; designed: boolean };
export type CampaignPage = { data: CampaignSummary[]; total: number; page: number; has_more: boolean };

/** What a draft is made or changed with. Anything left out stays as it is. */
export type CampaignInput = {
  name?: string;
  /** A verified sender's address, or null. */
  from?: string | null;
  list_ids?: string[];
  default_language?: string;
  /** Every version it has: one left out is removed. A version keeps what it isn't given (its words included). */
  languages?: { language: string; subject?: string; preview?: string; words?: CampaignWords }[];
  document?: CampaignDocument;
};

/** An uploaded image: put `image` in a block's `src`. */
export type CampaignImage = { image: string; url: string };
