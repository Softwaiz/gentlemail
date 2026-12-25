---
title: API keys
description: Give each program a GentleMail API key with Read, Organize, Send and contacts access on exactly the mailboxes, domains or all mailboxes it needs, Read or Write on lists, and Campaigns.
---

Create keys in **Admin → API keys → New key**. Give each program its own key, with only the access it needs.

## Access, where you choose

A key's access is a table. Each line grants any of **Read**, **Organize**, **Send**, **See contacts** and **Edit contacts** on:

- **All mailboxes**, now and later;
- **a whole domain**, including mailboxes added to it later;
- **a single mailbox**.

A key can mix lines: for example Read on all of `example.com`, plus Send from `billing@other.com` only. What a key may do on a mailbox is everything any of its lines allows there.

| Permission | Lets the key |
|---|---|
| **Read** | list and read messages, download attachments |
| **Organize** | mark read or unread, star, and move to the inbox, archive, spam or trash. It works without Read: a program can file a message by its ID, from a webhook, without reading the mailbox. |
| **Send** | send from the mailbox. Replying with `reply_to_message_id` also needs Read, since the reply quotes and threads the original. |
| **See contacts** | list and search the mailbox's [contacts](/docs/api/contacts/). Read doesn't include it. |
| **Edit contacts** | add contacts, and with See contacts, change and delete them |

:::note[Upgrading from before 0.6.1]
Read used to allow marking and moving too. Since 0.6.1 that's **Organize**, and existing keys don't have it: tick it with **Edit access** on keys that mark or move messages, or they get `403 organize_required`.
:::

Change a key's access at any time with **Edit access**. Programs keep the same key, and the new access applies from their next request. **Revoke** stops a key for good.

Keys made before 0.14.0 have neither contacts permission until you tick them.

### Lists

Below the mailboxes, a **Lists** part grants **Read** and/or **Write** on **All lists** or on chosen lists, for adding the people who sign up to your product. It's separate from mail: a key can have mailboxes, lists or both. See [Lists and subscribers](/docs/api/lists/).

### Campaigns

Last, **Campaigns** lets a key write draft campaigns, upload their images and send tests, apart from mailboxes and lists. Sending to the lists stays in the app. See [Campaigns](/docs/api/campaigns/).

`GET /api/v1/mailboxes` returns the mailboxes a key can use, with `"permissions"` on each, so a program can check what it's allowed to do.

## Using a key

Keys start with `gm_` and are shown once. GentleMail only stores a fingerprint (SHA-256), so a lost key can't be shown again: revoke it and make a new one.

```http
Authorization: Bearer gm_…
```

Keep keys in your program's secrets (for example `wrangler secret put GENTLEMAIL_KEY`), never in code or in a URL.
