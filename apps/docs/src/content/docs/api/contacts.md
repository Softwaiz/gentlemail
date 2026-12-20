---
title: Contacts
description: Find, add, change and delete the contacts of a GentleMail mailbox from your own program.
---

Every mailbox has its [contacts](/docs/guides/contacts/). A program can read and change them with an API key that holds the **contacts** permissions on that mailbox. From JavaScript or TypeScript, the [SDK](/docs/sdk/#contacts) wraps all of it. Contacts exist from GentleMail 0.14.0.

## The permissions

In **Admin → API keys**, two columns beside Read, Organize and Send:

| Permission | Lets the key |
|---|---|
| **See contacts** (`contacts_read`) | list, search and read contacts |
| **Edit contacts** (`contacts_write`) | add contacts. With See contacts too: change and delete them |

They're separate from mail: a key that reads mail sees no contacts until you tick them, and a contacts key can't read or send anything. Keys made before contacts existed have neither.

## List and search

`GET /api/v1/contacts`, with **See contacts**. Sorted by name, from every mailbox whose contacts the key sees.

| Query | |
|---|---|
| `mailbox` | Only this mailbox's contacts, by its address. |
| `q` | The start of a word of the name or company, or of an address. Accents and capitals don't matter. |
| `email` | The contact with exactly this address. |
| `page`, `limit` | From page 1; 1 to 100 per page, 50 by default. |

```sh
curl "https://mail.example.com/api/v1/contacts?mailbox=support@example.com&q=ada" \
  -H "Authorization: Bearer $GENTLEMAIL_KEY"
```

```json
{
  "data": [
    {
      "id": "…",
      "mailbox": { "id": "…", "address": "support@example.com" },
      "name": "Ada Lopez",
      "emails": ["ada@acme.example", "ada@home.example"],
      "phone": "+33 6 12 34 56 78",
      "company": "Acme",
      "note": null,
      "created_by": "Max",
      "created_at": "2026-12-20T09:12:00.000Z",
      "updated_at": "2026-12-20T09:12:00.000Z"
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 50,
  "has_more": false
}
```

`created_by` is the name of the person, the assistant or the API key that saved the contact. `GET /api/v1/contacts/:id` answers one, as `{ "data": { … } }`.

## Add

`POST /api/v1/contacts`, with **Edit contacts**. `mailbox` is required, and a name or an address.

```sh
curl -X POST https://mail.example.com/api/v1/contacts \
  -H "Authorization: Bearer $GENTLEMAIL_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "mailbox": "support@example.com",
    "name": "Ada Lopez",
    "emails": ["ada@acme.example"],
    "company": "Acme"
  }'
```

The answer is `201` with the contact. Without a name, the first address is used.

An address is in one contact per mailbox: one that's already there answers `409 address_taken`, and nothing is saved. Find that contact with `?email=` and change it instead.

| Field | Limit |
|---|---|
| `name`, `company` | 200 characters |
| `emails` | 20 addresses, the one to write to first |
| `phone` | 60 characters |
| `note` | 5,000 characters |

## Change

`PATCH /api/v1/contacts/:id`, with both permissions. Send only what changes; `null` empties a field. `emails` replaces all the addresses, so send the ones to keep too.

## Delete

`DELETE /api/v1/contacts/:id`, with both permissions, answers `{ "id": "…", "status": "deleted" }`. The emails exchanged with them stay.

A contact in a mailbox the key has no contacts permission on answers `404`, as if it didn't exist. Being a contact never puts anyone on a [list](/docs/api/lists/).
