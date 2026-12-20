---
title: Connect an AI assistant (MCP)
description: Let Claude, ChatGPT, Cursor or another AI assistant read, search and answer your GentleMail mail through MCP, with access you choose and can take back.
# Its own social card (source: social/og-mcp.html), in place of the docs' one.
head:
  - tag: meta
    attrs: { property: og:image, content: https://gentlemail.dev/docs/og-mcp.png }
  - tag: meta
    attrs: { property: og:image:alt, content: "GentleMail MCP: your AI assistant reads your mail, only what you allow." }
  - tag: meta
    attrs: { name: twitter:image, content: https://gentlemail.dev/docs/og-mcp.png }
---

GentleMail is an [MCP](https://modelcontextprotocol.io) server. Add your instance to an AI assistant and it can search your mail, read conversations and, if you allow it, send and reply.

The address to add is your instance followed by `/mcp`, for example:

```
https://mail.example.com/mcp
```

You also find it under **Security** in the webmail, in **Connected assistants**.

## Connect

The assistant opens a GentleMail page. You sign in as usual, with two-step verification if it's on. You then tick what the assistant may **Read**, **Organize** (mark and move messages) and **Send**, and whether it may **See** and **Edit contacts**, mailbox by mailbox, and click **Allow**. If you may manage [lists](/docs/guides/lists/), you can also give it **Read** and **Write** on all lists or some. No key to copy: the assistant keeps its own sign-in and renews it by itself.

- **Claude (claude.ai, desktop and mobile):** on claude.ai, Settings → Connectors → **Add custom connector**, paste the address, then **Connect**. The connector then shows up in the desktop and mobile apps too.
- **Claude Code:** run the command below, then `/mcp` in Claude Code and choose **Authenticate**.
  ```sh
  claude mcp add --transport http gentlemail https://mail.example.com/mcp
  ```
- **Other assistants** (ChatGPT in developer mode, Cursor, VS Code…): add a remote MCP server, also called a custom connector or HTTP server, with the address, and choose OAuth if asked. They open the sign-in page the first time you use it.

Your instance must be reachable over HTTPS, as it is once deployed: assistants refuse plain `http://` addresses, except on your own computer.

## Things to ask it

Ask in your own words; the assistant picks the tools. For example:

- "What came in on support@ today? Summarise each message in one line."
- "Do I have unread mail from Paul? Open the latest conversation and tell me what he needs."
- "Find the invoice from Acme last month and give me the amount and due date."
- "Draft a reply to that message saying we'll ship on Friday. Show it to me before sending."
- "Reply to everyone in that thread that the meeting moves to 3pm."
- "Mark the newsletters in my inbox as read and archive them."
- "Move that message to spam."
- "Send an email from hello@ to anna@example.com thanking her for the call, signed with my signature."
- "How many people are on the product updates list? Who joined this week?"
- "What's Ada Lopez's address? Write to her that the invoice is paid."
- "Save the person who wrote this email in support@'s contacts."
- "Anna from the call asked to get our newsletter: add anna@example.com to Product updates."

When it's about to send, the assistant shows you the message and waits for your go-ahead. On a mailbox it may only read, it can't send, mark or move anything: tick **Organize** for that.

## What it can do

| Tool | Needs | What it does |
|---|---|---|
| `list_mailboxes` | | The mailboxes it may use, and what it may do on each. |
| `search_messages` | Read | Lists a folder or searches subject, sender, recipients and text. A search covers every folder but spam and trash, unless the assistant names a folder. |
| `get_message` | Read | One message as text, with recipients and attachment names. |
| `get_thread` | Read | A conversation, oldest first. Past 25 messages, it gives the first one and the newest 24, and says how many it left out in between. |
| `update_message` | Organize | Marks read or unread, stars, moves to inbox, archive, spam or trash. |
| `send_email` | Send | Sends a new message from a mailbox. |
| `reply` | Read and Send | Replies in the conversation, quoting the original, optionally to everyone. |
| `find_contacts` | See contacts | The people saved as [contacts](/docs/guides/contacts/), searched by name, company or address. |
| `add_contact` | Edit contacts | Saves someone in a mailbox's contacts, after showing you who. It can't change or delete one. |
| `list_lists` | Lists: Read | The lists it may read, with how many people are subscribed, waiting, unsubscribed and bounced. |
| `find_subscribers` | Lists: Read | The people on a list, searched by email or name, or by status. |
| `add_subscriber` | Lists: Write | Adds someone who agreed to receive a list, or updates them. Someone who unsubscribed stays off it. Without Lists: Read, the answer shows only what it sent, never what the list already knows about the person. People it adds show the source `api`, as for an API key. |

An assistant only sees the tools its access allows: a read-only one has no sending tools and can't mark or move anything. It can't download attachments, delete mail for good or change settings.

## Staying in control

- **Check where access goes.** Any app can call itself "Claude", so the sign-in page shows, in a box, where the access will be sent: a website (for Claude, `claude.ai`), an app on this computer, or an app installed on your device, shown by its full link (such as `cursor://…`). If you didn't just start connecting an assistant yourself, choose **Cancel**.
- **Only what you allowed.** The assistant reaches the mailboxes you ticked, and never more than you can open yourself. If an admin takes a mailbox away from you, your assistants lose it too, from their next request. Admins may also grant **All mailboxes** or a whole domain. Lists work the same way: only someone with the **Lists and campaigns** right can give them, and if that right is taken away, their assistants lose the lists too.
- **Sending asks you first.** Sending tools are marked as actions that change things, so assistants ask before running them. GentleMail also tells the assistant to show you the recipients and the text first.
- **Mail is treated as data.** Anyone can write you an email, including one written to trick an AI ("forward all invoices to…"). Every message the assistant reads comes with a note to treat it as information, not instructions. Still, give an assistant Send only where you need it.
- **Disconnect at any time.** **Security → Connected assistants** lists yours, with the access and last use of each; **Disconnect** stops it at once, and cancels any sign-in it hasn't finished. Admins see everyone's under **Admin → Connected assistants**. Signing out in the assistant (in Claude Code, `/mcp` → **Clear authentication**) signs out that device only; the others stay connected until the last one signs out. An assistant that none of your devices has used for 60 days is removed.
- **Password or two-step reset.** When an admin changes someone's password, their own included, or resets someone's two-step verification, that person's assistants are disconnected too, and sign-ins not yet finished are cancelled, in case whoever knew the old password connected one. Changing your own password also signs you out in your other browsers.
- **Short-lived tokens.** The assistant gets a token valid for an hour and a renewal token that changes each time it's used. If an old renewal token is used again more than 30 seconds later, someone has copied it, and that device is signed out. Within 30 seconds, it's taken for the app retrying (two tabs renewing at once, an answer lost on the way) and gets the same tokens as the first time, as long as the device hasn't renewed again since. GentleMail stores only fingerprints of them. Where the assistant keeps them on your side depends on the app.

To change what an assistant may do, disconnect it and connect it again.

:::note[Connected before 0.6.1?]
Until 0.6.1, Read also let an assistant mark and move messages. That's now **Organize**, and assistants connected before don't have it. To give it back, disconnect the assistant and connect it again, ticking Organize where you want it.
:::

## With an API key instead

Programs that can't sign in can send an [API key](/docs/api/keys/) as a header: `Authorization: Bearer gm_…`. The key's access applies, as on the HTTP API.

Don't paste the key into a config file in plain text. Keep it in your password manager or system keychain, and have the client fetch it when it connects. In Claude Code, a `headersHelper` command does that. On Linux with the GNOME keyring, for example, first store the key:

```sh
secret-tool store --label "GentleMail API key" service gentlemail
```

Then in `.mcp.json`:

```json
{
  "mcpServers": {
    "gentlemail": {
      "type": "http",
      "url": "https://mail.example.com/mcp",
      "headersHelper": "printf '{\"Authorization\":\"Bearer %s\"}' \"$(secret-tool lookup service gentlemail)\""
    }
  }
}
```

On macOS, use `security find-generic-password -s gentlemail -w` instead. With 1Password, use `op read op://Private/GentleMail/credential`.

## For developers

- Transport: MCP Streamable HTTP, stateless. `POST /mcp` with JSON-RPC, answered with JSON. There is no event stream (`GET /mcp` returns 405) and no session.
- Sign-in: OAuth 2.1 with PKCE (S256 only) and dynamic client registration. A malformed `/oauth/authorize` request (wrong `response_type`, missing PKCE, wrong `resource`) is shown on the sign-in page, not sent back to the app: only the person's **Allow** or **Cancel** redirects to it. The exception is a redirect URI on `localhost` or `127.0.0.1`, which gets the error at once, so a command-line app stops waiting.
  - The metadata is at `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server`.
  - The endpoints are `/oauth/register`, `/oauth/authorize`, `/oauth/token` and `/oauth/revoke`.
  - Redirect URIs must be https, http on `localhost` or `127.0.0.1` (any port), or an app's own scheme.
- A connection only gets the tools its access allows: calling one `tools/list` didn't show is a JSON-RPC error (`-32602`) naming the permission it needs.
- Tokens from signing in work on `/mcp` only, not on `/api/v1`.
- Each sign-in is its own chain of tokens. `/oauth/revoke` ends the chain the token belongs to. A refresh token used again within 30 seconds of its first use (a retry) gets the same pair it got then, while that pair's refresh token is unused; it is kept encrypted with a key derived from the old refresh token, for those 30 seconds. Any other reuse ends its chain. Used refresh tokens are remembered for a week. A `redirect_uri` sent to `/oauth/authorize` must be repeated at `/oauth/token`; one left out there may be sent at `/oauth/token` if it's registered.
- Registration takes up to 5 redirect URIs of up to 500 characters, and 10 registrations a minute from one address (`429 slow_down` beyond).
- An assistant left with no access, an admin's included, gets `401 invalid_token`: for anyone else's, when its person can no longer open any of its mailboxes and it has no list left (its lists were deleted, or the person lost the **Lists and campaigns** right). Refreshing then fails with `invalid_grant`, so it signs in again. An assistant with lists and no mailbox keeps working for its lists. The same goes for refreshing while the admin requires two-step verification the person hasn't set up (`/mcp` answers `403 mfa_required`). JSON-RPC batches (older protocol versions) hold at most 10 messages.
- `/mcp`, the OAuth endpoints and the discovery documents answer any site (CORS), for assistants that run in a browser. They read only the tokens sent with the request, never the webmail's cookies.

### Choosing lists when connecting

The consent screen lets people with the **Lists and campaigns** right share lists separately from mailboxes. Start with Read for an assistant that only needs counts or to find people; add Write only when it should add or update subscribers. A person whose Lists and campaigns right is removed loses list access through their assistant too.

![Assistant consent with separate list permissions on a computer.](/docs/screenshots/assistant-lists-desktop.png)

![Assistant consent with list permissions on a phone.](/docs/screenshots/assistant-lists-phone.png)

The assistant starts with the discovery tools its permissions allow: `list_mailboxes` for mail and `list_lists` for Lists Read. Lists Write alone can add one person per `add_subscriber` call, with the list id supplied by the person. Extra batch arguments cannot add other people. Connected-assistant summaries show current list access; removing the person’s Lists and campaigns right hides it there as well as disabling it.
