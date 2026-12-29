---
title: Lists and subscribers
description: Add people to your GentleMail lists from your product, keep their details up to date, unsubscribe them, and read who is on a list.
---

Your product can add the people who sign up to a [list](/docs/guides/lists/), update their name, language and fields, and unsubscribe them, with an API key that holds the **Lists** permission.

## The Lists permission

In **Admin → API keys**, a key's access has a **Lists** part, apart from the mailboxes. Each line grants **Read** and/or **Write** on **All lists** (now and later) or on one list:

| Permission | Lets the key |
|---|---|
| **Read** | see lists and their counts, list subscribers, read one |
| **Write** | add and update people, and unsubscribe them |

The two are separate from mail: a key that only adds signups can't read or send mail, and a mail key can't touch lists. A list the key has no line for answers `404`, as if it didn't exist; one it may read but not write answers `403 write_required` to a write (and `403 read_required` the other way round). A key that may read no list at all answers `403` on every read endpoint, and one that may write none on every write.

A person can be on several lists, and their name and language are the same on all of them. Their fields aren't: a subscriber in an answer (or a [webhook](/docs/webhooks/)) has only the fields of the list it's about. A key for some lists only can't change someone's address, since they may be on lists it can't see: that needs **Write** on **All lists**. So a key for some lists only can't replace a name or language either: `PATCH` answers `403 all_lists_required`, and adding someone again keeps theirs. It may fill in one that's empty. When such a key (without **Read** on **All lists**) adds someone, the answer shows only what the call gave, not a name or language already known from other lists.

A key with **Write** but not **Read** on a list (a sign-up form's key) adds, changes and unsubscribes people without seeing them: every answer about a person holds only what that call sent, their id, address and status, and the result (`added`, `updated`, `not_resubscribed`). It never shows a name, a language, a field or a date it didn't send.

Deleting a list removes its lines from every key. A key whose only lines were for that list is left with no Lists access, and answers `403` until you give it another list.

## Add or update people

`PUT /api/v1/lists/:id/subscribers`, with **Write**. One person:

```sh
curl -X PUT https://mail.example.com/api/v1/lists/LIST_ID/subscribers \
  -H "Authorization: Bearer $GENTLEMAIL_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "ana@example.com",
    "first_name": "Ana",
    "last_name": "Diallo",
    "language": "fr",
    "fields": { "company": "Acme", "seats": 12 }
  }'
```

| Field | |
|---|---|
| `email` | Required. Compared without regard to case. |
| `first_name`, `last_name` | Text, or `null` to clear. |
| `language` | `en`, `fr`, or `null`. Decides which version of a campaign they get. |
| `fields` | The list's own fields, by their variable name (`company` for `{{company}}`). A value is a string, a number or `null`. Numbers (`12`, `3.5`) and dates (`YYYY-MM-DD`, a day that exists) are checked; an empty string or `null` removes a value. A field the list doesn't have is refused: add it on the list's page first. A [Data field](#data-fields) takes any JSON. |

Anything left out is kept as it is. A call that adds someone says they agreed to receive the list (for example by ticking a box in your sign-up): they're subscribed at once, with no confirmation email.

The answer says what happened in `result`, with the subscriber:

| `result` | Status | |
|---|---|---|
| `added` | `201` | They're on the list now. |
| `updated` | `200` | They were already on it: their details were updated. |
| `not_resubscribed` | `200` | They unsubscribed (or bounced) earlier. Their details were updated, but **they stay off the list**: only they can come back, by subscribing again themselves. |

```json
{
  "result": "added",
  "subscriber": {
    "id": "…",
    "email": "ana@example.com",
    "first_name": "Ana",
    "last_name": "Diallo",
    "language": "fr",
    "fields": { "company": "Acme", "seats": 12 },
    "list": { "id": "…", "name": "Product updates" },
    "status": "subscribed",
    "source": "api",
    "joined_at": "2026-12-03T10:12:00.000Z",
    "left_at": null,
    "left_via": null,
    "created_at": "2026-12-03T10:12:00.000Z"
  }
}
```

Someone who asked to be [erased](/docs/guides/lists/#erasing) gets `409 erased`, and nothing is saved.

### Data fields

A field of type **Data** holds any JSON you keep about someone: their orders, the products picked for them, their bookings. It's for the logic in campaign emails: [conditions, loops](/docs/guides/campaigns/#conditions-loops-and-filters-liquid) and [logic blocks](/docs/guides/campaigns/#logic-blocks-if-switch-repeat-and-show-if). Data fields are written only here, through the API (and the [SDK](/docs/sdk/)): the app shows them read-only on the person, and CSV imports and exports leave them out.

```json
{
  "email": "ana@example.com",
  "fields": {
    "orders": [
      { "id": "A-1042", "date": "2026-12-01", "total": 42.5, "items": ["Beeswax candle", "Card"] }
    ],
    "vip": true
  }
}
```

- **Any JSON:** an object, a list, text, a number, `true` or `false`. It comes back as it was sent.
- **Replaced whole:** a new value replaces the one before; it's never merged into it. To add an order, send all of them. `null` removes the value.
- **Inside an object, `null` is the same as leaving the key out**, at every level and with PUT or PATCH alike: `{"gift": null}` comes back as `{}`. Inside a list, `null` stays.
- **Up to a database row per person:** the database keeps a person in one row, so all of one person's fields together (what they already have plus what you send) can hold up to 1,900,000 bytes of JSON; past that the call is refused with `413 too_large` and nothing in it is saved. No limit on how many items.
- **Up to 20,000,000 bytes of JSON per call** that writes people, so the Worker can read it: past that, `413 call_too_large`. With large Data fields, send fewer people per call.
- **Reading a page of people** answers `413 page_too_large` when their fields together pass 5,000,000 bytes: ask for fewer with a smaller `limit`.
- **A call that writes people** answers with them as the list has them, so it's refused (`413 call_too_large`, nothing saved) when their fields together would pass 5,000,000 bytes once saved: send fewer people per call.
- **At most 500 levels deep** of objects and lists, so the database can still read it: deeper is refused with `422 invalid_field`.
- **A variable is Data on every list or on none:** a person's value is the same on all their lists, so a list can't have `orders` as text while another has it as Data.
- **Not in webhooks:** `subscriber.*` events leave Data fields out (they can be large). Read them here.
- **As a variable in a campaign,** `{{orders}}` prints nothing: lists and objects are for campaign logic.

### Up to 100 at once

Send `{ "subscribers": [ … ] }` with up to 100 people. The answer is `200` with one entry per person, in order: `{ "email", "result", "subscriber" }`, where `result` can also be `erased` or `invalid_email` (and `subscriber` is then `null`). If one of them has a mistake in its fields or language, the whole call is refused with `422` and nobody is saved; the message names it (`subscribers[3]: …`). The same valid address twice is refused too (`422 duplicate_email`); an address that isn't valid just gets `invalid_email` each time.

## Unsubscribe someone

`DELETE /api/v1/lists/:id/subscribers/:subscriber`, with **Write**. `:subscriber` is their id or their email address. They're marked `unsubscribed` with `left_via: "api"`, and the answer is the subscriber (to a key without **Read**, only their id, address and status). Unsubscribing someone already off the list answers the same.

They're kept, not deleted, so a later call can't add them back.

## Change someone's details

`PATCH /api/v1/lists/:id/subscribers/:subscriber`, with **Write**, takes the same fields as adding, all optional, and `email` to change their address (`409 email_taken` if another subscriber has it, `403 all_lists_required` if the key isn't for all lists). A key that isn't for all lists also gets `403 all_lists_required` for a new `first_name`, `last_name` or `language` when the person already has one: those are theirs on every list. It never changes whether they're subscribed.

## Read

With **Read**:

- `GET /api/v1/lists`: the lists the key can read, each with `id`, `name`, `description`, `confirm` and `counts` (`subscribed`, `pending`, `unsubscribed`, `bounced`).
- `GET /api/v1/lists/:id`: one list, with its `fields` (`key`, `label`, `type`).
- `GET /api/v1/lists/:id/subscribers`: its subscribers, newest first. Query: `status` (one of the four), `q` (words in the email or name), `page` (1 to 1,000,000) and `limit` (1 to 100, default 50). The answer has `data`, `total`, `page`, `limit` and `has_more`. A page past the end has an empty `data`.
- `GET /api/v1/lists/:id/subscribers/:subscriber`: one person, by id or email address.

## Being told who joined and left

[Webhooks](/docs/webhooks/) can send `subscriber.subscribed` and `subscriber.unsubscribed`, with the subscriber as `data`.
