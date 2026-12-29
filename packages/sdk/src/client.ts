import type {
  Campaign,
  CampaignImage,
  CampaignInput,
  CampaignPage,
  Contact,
  ContactInput,
  ContactPage,
  List,
  ListContactsOptions,
  ListMessagesOptions,
  ListSubscribersOptions,
  ListWithFields,
  Mailbox,
  Message,
  MessageAction,
  MessageSummary,
  OutgoingAttachment,
  SendOptions,
  SendResult,
  SubscribeResult,
  Subscriber,
  SubscriberInput,
  SubscriberPage,
} from "./types.js";

export type GentleMailOptions = {
  /** Your GentleMail's address, for example "https://mail.example.com". */
  url: string;
  /** An API key (gm_…) from Admin → API & webhooks. */
  apiKey: string;
  /** A fetch to use instead of the global one (tests, proxies). */
  fetch?: typeof fetch;
};

/** An error answered by the API. `code` is stable; switch on it. */
export class GentleMailError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "GentleMailError";
    this.status = status;
    this.code = code;
  }
}

/**
 * A client for one GentleMail instance.
 *
 * ```ts
 * const mail = new GentleMail({ url: "https://mail.example.com", apiKey: env.GENTLEMAIL_KEY });
 * await mail.send({ from: "support@example.com", to: "ada@example.org", subject: "Hi", text: "Hello" });
 * ```
 */
export class GentleMail {
  readonly #base: string;
  readonly #key: string;
  readonly #fetch: typeof fetch;

  constructor(options: GentleMailOptions) {
    if (!options?.url) throw new TypeError("GentleMail: `url` is required, for example https://mail.example.com");
    if (!options.apiKey) throw new TypeError("GentleMail: `apiKey` is required");
    this.#base = `${options.url.replace(/\/+$/, "")}/api/v1`;
    this.#key = options.apiKey;
    // Bound, so a global fetch keeps its `this` (Workers require it).
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
  }

  /** Sends an email, or a reply in a thread with `reply_to_message_id`. */
  send(options: SendOptions): Promise<SendResult> {
    const { attachments, ...rest } = options;
    return this.#json("POST", "/send", {
      ...rest,
      ...(attachments ? { attachments: attachments.map(encodeAttachment) } : {}),
    });
  }

  readonly mailboxes = {
    /** The mailboxes this key can use, with its permissions on each. */
    list: async (): Promise<Mailbox[]> => (await this.#json<{ data: Mailbox[] }>("GET", "/mailboxes")).data,
  };

  readonly messages = {
    /** Messages, newest first. */
    list: async (options: ListMessagesOptions = {}): Promise<MessageSummary[]> => {
      const q = new URLSearchParams();
      if (options.mailbox) q.set("mailbox", options.mailbox);
      if (options.folder) q.set("folder", options.folder);
      if (options.unread) q.set("unread", "true");
      if (options.since != null) q.set("since", options.since instanceof Date ? String(options.since.getTime()) : String(options.since));
      if (options.limit != null) q.set("limit", String(options.limit));
      const qs = q.toString();
      return (await this.#json<{ data: MessageSummary[] }>("GET", `/messages${qs ? `?${qs}` : ""}`)).data;
    },

    /** One message, with its text and its HTML as received. */
    get: async (id: string): Promise<Message> =>
      (await this.#json<{ data: Message }>("GET", `/messages/${encodeURIComponent(id)}`)).data,

    /**
     * Marks or moves a message: read, unread, star, unstar, archive, trash, spam or inbox.
     * The key needs Organize on its mailbox (Read, before GentleMail 0.6.1).
     */
    update: async (id: string, action: MessageAction): Promise<void> => {
      await this.#json("POST", `/messages/${encodeURIComponent(id)}`, { action });
    },

    /**
     * Replies to a message from its own mailbox, in its thread: pass a message from
     * `messages.get()`, `messages.list()` or a webhook event's `data`. The key needs
     * Read and Send on that mailbox.
     */
    reply: (
      message: { id: string; mailbox: { address: string } },
      options: Omit<SendOptions, "from" | "reply_to_message_id"> & { from?: string },
    ): Promise<SendResult> =>
      this.send({ ...options, from: options.from ?? message.mailbox.address, reply_to_message_id: message.id }),
  };

  readonly attachments = {
    /**
     * Downloads an attachment, by id or by its `url`. Returns the response, so you
     * can stream it (`.body`), or read it (`.arrayBuffer()`, `.blob()`).
     */
    download: async (idOrUrl: string): Promise<Response> => {
      const path = idOrUrl.includes("/") ? idOrUrl.slice(idOrUrl.lastIndexOf("/") + 1) : idOrUrl;
      const res = await this.#request("GET", `/attachments/${encodeURIComponent(path)}`);
      if (!res.ok) throw await errorFrom(res);
      return res;
    },
  };

  /** A mailbox's contacts, with a key that has the Contacts permissions on it (GentleMail 0.14.0 and later). */
  readonly contacts = {
    /** A page of contacts, by name. Needs contacts_read. */
    list: (options: ListContactsOptions = {}): Promise<ContactPage> => {
      const q = new URLSearchParams();
      if (options.mailbox) q.set("mailbox", options.mailbox);
      if (options.q) q.set("q", options.q);
      if (options.email) q.set("email", options.email);
      if (options.page != null) q.set("page", String(options.page));
      if (options.limit != null) q.set("limit", String(options.limit));
      const qs = q.toString();
      return this.#json("GET", `/contacts${qs ? `?${qs}` : ""}`);
    },

    /** One contact. Needs contacts_read. */
    get: async (id: string): Promise<Contact> => (await this.#json<{ data: Contact }>("GET", contactPath(id))).data,

    /**
     * Saves someone in a mailbox's contacts: `mailbox` is its address. Needs contacts_write. Throws `address_taken` (409)
     * when one of the addresses is in another of its contacts.
     */
    create: async (contact: ContactInput & { mailbox: string }): Promise<Contact> => (await this.#json<{ data: Contact }>("POST", "/contacts", contact)).data,

    /** Changes what's given and leaves the rest. Needs contacts_read and contacts_write. */
    update: async (id: string, changes: ContactInput): Promise<Contact> => (await this.#json<{ data: Contact }>("PATCH", contactPath(id), changes)).data,

    /** Deletes a contact. The emails exchanged with them stay. Needs contacts_read and contacts_write. */
    delete: async (id: string): Promise<void> => {
      await this.#json("DELETE", contactPath(id));
    },
  };

  /** Lists, with a key that has the Lists permission (GentleMail 0.11.0 and later). */
  readonly lists = {
    /** The lists this key can read, with their counts. Needs Read. */
    list: async (): Promise<List[]> => (await this.#json<{ data: List[] }>("GET", "/lists")).data,

    /** One list, with its counts and fields. Needs Read. */
    get: (id: string): Promise<ListWithFields> => this.#json("GET", `/lists/${encodeURIComponent(id)}`),
  };

  /** The people on a list, with a key that has the Lists permission (GentleMail 0.11.0 and later). */
  readonly subscribers = {
    /** A page of a list's subscribers, newest first. Needs Read. */
    list: (listId: string, options: ListSubscribersOptions = {}): Promise<SubscriberPage> => {
      const q = new URLSearchParams();
      if (options.status) q.set("status", options.status);
      if (options.q) q.set("q", options.q);
      if (options.page != null) q.set("page", String(options.page));
      if (options.limit != null) q.set("limit", String(options.limit));
      const qs = q.toString();
      return this.#json("GET", `${subscribersPath(listId)}${qs ? `?${qs}` : ""}`);
    },

    /**
     * Adds someone who agreed to receive the list, or updates them if they're on it. Someone who left stays off it:
     * `result` is then "not_resubscribed". Needs Write. Throws `erased` (409) for someone who asked to be erased.
     */
    add: (listId: string, person: SubscriberInput): Promise<{ result: SubscribeResult; subscriber: Subscriber }> =>
      this.#json("PUT", subscribersPath(listId), person),

    /** add() for up to 100 people: one result per person, in order. A mistake in one refuses them all. Needs Write. */
    addMany: async (listId: string, people: SubscriberInput[]): Promise<{ email: string; result: SubscribeResult; subscriber: Subscriber | null }[]> =>
      (await this.#json<{ data: { email: string; result: SubscribeResult; subscriber: Subscriber | null }[] }>("PUT", subscribersPath(listId), { subscribers: people })).data,

    /** One person on a list, by id or email address. Needs Read. */
    get: (listId: string, idOrEmail: string): Promise<Subscriber> => this.#json("GET", subscriberPath(listId, idOrEmail)),

    /** Changes someone's details (never whether they're subscribed). Anything left out stays. Needs Write. */
    update: (listId: string, idOrEmail: string, changes: Partial<SubscriberInput>): Promise<Subscriber> =>
      this.#json("PATCH", subscriberPath(listId, idOrEmail), changes),

    /** Takes someone off a list. A later add() won't put them back. Needs Write. */
    unsubscribe: (listId: string, idOrEmail: string): Promise<Subscriber> => this.#json("DELETE", subscriberPath(listId, idOrEmail)),
  };

  /** Campaigns, with a key that has the Campaigns permission (GentleMail 0.15.0 and later). Only drafts change; sending to the lists is done in GentleMail. */
  readonly campaigns = {
    /** A page of campaigns (25), the latest changed first. */
    list: (options: { page?: number } = {}): Promise<CampaignPage> => this.#json("GET", `/campaigns${options.page != null ? `?page=${options.page}` : ""}`),

    /** One campaign, with its versions and its design. */
    get: (id: string): Promise<Campaign> => this.#json("GET", campaignPath(id)),

    /**
     * Makes a draft: `name`, and optionally a `template` (newsletter, announcement, invitation, products, programme, or
     * a saved template's id) and the rest. Throws with the reason (`invalid_document`, `unknown_list`…) and makes nothing.
     */
    create: (campaign: CampaignInput & { name: string; template?: string }): Promise<Campaign> => this.#json("POST", "/campaigns", campaign),

    /** Changes a draft: only what's given. Throws `not_draft` (409) once it started. */
    update: (id: string, changes: CampaignInput): Promise<Campaign> => this.#json("PATCH", campaignPath(id), changes),

    /** Sends it to up to 5 addresses, its subject starting [Test]. */
    test: (id: string, to: string | string[]): Promise<{ sent: string[] }> => this.#json("POST", `${campaignPath(id)}/test`, { to }),

    /** Uploads an image for a draft's design (PNG, JPEG, GIF or WebP, up to 2 MB). */
    uploadImage: async (campaignId: string, image: Blob | ArrayBuffer | Uint8Array, filename = "image"): Promise<CampaignImage> => {
      const form = new FormData();
      form.append("campaign", campaignId);
      form.append("image", image instanceof Blob ? image : new Blob([image as BlobPart]), filename);
      const res = await this.#fetch(`${this.#base}/campaigns/images`, { method: "POST", headers: { Authorization: `Bearer ${this.#key}`, Accept: "application/json" }, body: form });
      if (!res.ok) throw await errorFrom(res);
      return (await res.json()) as CampaignImage;
    },
  };

  #request(method: string, path: string, body?: unknown): Promise<Response> {
    return this.#fetch(this.#base + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.#key}`,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  async #json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.#request(method, path, body);
    if (!res.ok) throw await errorFrom(res);
    return (await res.json()) as T;
  }
}

const campaignPath = (id: string) => `/campaigns/${encodeURIComponent(id)}`;
const contactPath = (id: string) => `/contacts/${encodeURIComponent(id)}`;
const subscribersPath = (listId: string) => `/lists/${encodeURIComponent(listId)}/subscribers`;
const subscriberPath = (listId: string, idOrEmail: string) => `${subscribersPath(listId)}/${encodeURIComponent(idOrEmail)}`;

async function errorFrom(res: Response): Promise<GentleMailError> {
  let code = "http_error";
  let message = `GentleMail answered ${res.status} ${res.statusText}`.trim();
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    if (body?.error?.code) code = body.error.code;
    if (body?.error?.message) message = body.error.message;
  } catch {
    // Not JSON (a proxy's error page, say): keep the status line.
  }
  return new GentleMailError(res.status, code, message);
}

function encodeAttachment(a: OutgoingAttachment) {
  const content = typeof a.content === "string" ? a.content : toBase64(a.content instanceof Uint8Array ? a.content : new Uint8Array(a.content));
  return { filename: a.filename, content, ...(a.content_type ? { content_type: a.content_type } : {}) };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In slices, so large files don't overflow the argument list.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
