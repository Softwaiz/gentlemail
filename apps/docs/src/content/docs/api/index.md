---
title: API overview
description: The GentleMail HTTP API, its base URL, authentication and conventions.
---

Programs send and read mail through the HTTP API, on the same mailboxes people use in the web app. From JavaScript or TypeScript, the [SDK](/docs/sdk/) wraps all of it.

- **Base URL:** `https://<your-gentlemail>/api/v1`
- **Authentication:** an [API key](/docs/api/keys/) on every request, as `Authorization: Bearer gm_…`
- **Format:** JSON in and out (`Content-Type: application/json`), except attachment downloads.
- **Errors:** an HTTP status and a body with a `code` your program can switch on. See [Errors](/docs/api/errors/).

| Method and path | Needs | What it does |
|---|---|---|
| `GET /mailboxes` | any permission | The mailboxes this key can use, with its permissions on each. |
| `POST /send` | Send | [Send an email](/docs/api/send/), or reply in a thread. |
| `GET /messages` | Read | [List messages](/docs/api/read/), newest first. |
| `GET /messages/:id` | Read | One message, with its text, its original HTML and its attachments. |
| `POST /messages/:id` | Organize | Mark read or unread, star, archive, trash, spam or move back to the inbox. |
| `GET /attachments/:id` | Read | The file itself. |
| `GET /contacts`, `GET /contacts/:id` | See contacts | [A mailbox's contacts](/docs/api/contacts/), with a search. |
| `POST /contacts` | Edit contacts | Add a contact. |
| `PATCH`, `DELETE /contacts/:id` | See and Edit contacts | Change or delete one. |
| `GET /lists`, `GET /lists/:id` | Lists: Read | The lists this key can read, with their counts and fields. |
| `GET /lists/:id/subscribers[/:subscriber]` | Lists: Read | [Who is on a list](/docs/api/lists/#read), or one person by id or email. |
| `PUT /lists/:id/subscribers` | Lists: Write | [Add or update people](/docs/api/lists/), one or up to 100. |
| `PATCH`, `DELETE /lists/:id/subscribers/:subscriber` | Lists: Write | Change someone's details, or unsubscribe them. |
| `GET /campaigns`, `GET /campaigns/:id` | Campaigns | [Campaigns](/docs/api/campaigns/), and one with its versions and design. |
| `POST /campaigns`, `PATCH /campaigns/:id` | Campaigns | Make or change a draft, designed with the builder's blocks. |
| `POST /campaigns/images`, `POST /campaigns/:id/test` | Campaigns | Upload an image for a design; send a test. |

Inside the app, **Admin → Quick reference** has examples with your instance's address filled in.

## A first call

```sh
curl https://mail.example.com/api/v1/mailboxes \
  -H "Authorization: Bearer $GENTLEMAIL_KEY"
```

```json
{
  "data": [
    { "id": "…", "address": "support@example.com", "display_name": "Support", "active": true, "permissions": ["read", "organize", "send"] },
    { "id": "…", "address": "invoices@example.com", "display_name": "Invoices", "active": true, "permissions": ["read"] }
  ]
}
```
