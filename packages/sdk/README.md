# gentlemail

The JavaScript and TypeScript SDK for [GentleMail](https://gentlemail.dev), the open-source webmail, API and webhooks you run on your own Cloudflare account.

- Send, read, file and reply to mail through your instance's API.
- Verify webhook deliveries in one call.
- Typed from end to end. No dependencies. Runs on Cloudflare Workers, Node 20+, Deno and Bun.

```sh
npm install gentlemail
```

Full guide: [gentlemail.dev/docs/sdk](https://gentlemail.dev/docs/sdk/).

## Send

```ts
import { GentleMail } from "gentlemail";

const mail = new GentleMail({ url: "https://mail.example.com", apiKey: process.env.GENTLEMAIL_KEY! });

await mail.send({
  from: "support@example.com",
  to: "Ada Lovelace <ada@example.org>",
  subject: "Your order has shipped",
  text: "It should arrive on Friday.",
  attachments: [{ filename: "invoice.pdf", content: pdfBytes }], // bytes or base64
});
```

## Read

```ts
const unread = await mail.messages.list({ mailbox: "support@example.com", unread: true });
const message = await mail.messages.get(unread[0].id); // with text and HTML
await mail.messages.update(message.id, "archive");      // needs Organize: read, unread, star, unstar, archive, trash, spam, inbox
await mail.messages.reply(message, { text: "Thanks, we're on it." });

const file = await mail.attachments.download(message.attachments[0].url); // a Response
```

## Lists and subscribers

Since 0.2.0, with a key that has the **Lists** permission (GentleMail 0.11.0 and later): add the people who sign up to your product to a list, keep them up to date and unsubscribe them.

```ts
const { result } = await mail.subscribers.add(LIST_ID, {
  email: user.email,
  first_name: user.firstName,
  language: user.locale, // "en" or "fr"
  fields: { company: user.company },
});
// "added", "updated", or "not_resubscribed" for someone who unsubscribed earlier: they stay off the list.

await mail.subscribers.addMany(LIST_ID, users.map((u) => ({ email: u.email }))); // up to 100
await mail.subscribers.update(LIST_ID, user.email, { last_name: "Diallo" });
await mail.subscribers.unsubscribe(LIST_ID, user.email);
```

`subscribers.get()`, `subscribers.list()`, `lists.list()` and `lists.get()` read them. See [the SDK docs](https://gentlemail.dev/docs/sdk/#lists-and-subscribers).

## Webhooks

```ts
import { GentleMail, verifyWebhook } from "gentlemail";

export default {
  async fetch(request: Request, env: Env) {
    const event = await verifyWebhook(request, env.WEBHOOK_SECRET).catch(() => null);
    if (!event) return new Response("Bad signature", { status: 401 });

    if (event.event === "message.received") {
      const mail = new GentleMail({ url: env.GENTLEMAIL_URL, apiKey: env.GENTLEMAIL_KEY });
      await mail.messages.reply(event.data, { text: "Got it, thanks!" });
    }
    return new Response("OK");
  },
};
```

With Express, verify the raw body: `verifyWebhook({ body: req.body, headers: req.headers }, secret)` behind `express.raw({ type: "application/json" })`.

## Errors

API errors throw `GentleMailError` with the HTTP `status` and a stable `code` (`mailbox_not_allowed`, `missing_body`, `not_found`…). A refused webhook throws `WebhookVerificationError` with a `reason`: `bad_signature`, `expired`, `missing_headers` or `invalid_json`.

## Versions

The SDK is versioned on its own; see [CHANGELOG.md](CHANGELOG.md). It works with GentleMail 0.3.0 and later.

MIT licensed.
