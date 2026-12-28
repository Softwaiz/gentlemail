---
title: Campaigns
description: Write draft campaigns from your own program with the same blocks as the email builder, upload their images and send tests, with an API key that holds the Campaigns permission.
---

Your program can write [campaigns](/docs/guides/campaigns/): make drafts, give them a sender, lists and language versions, design them with the same blocks as the [email builder](/docs/guides/campaigns/#designing-with-blocks), upload their images and send tests. **Sending to the lists stays a decision taken in the app**: there's no endpoint for it.

## The Campaigns permission

In **Admin → API keys**, tick **Campaigns** on a key. It's apart from the mailboxes and lists: a mail or lists key gets `403 forbidden` here, and a Campaigns key can't read mail or lists. Tokens from signing in (assistants) don't reach campaigns.

| Endpoint | |
|---|---|
| `GET /api/v1/campaigns` | A page of campaigns (25), the latest changed first: `?page=2`. The answer is `{ data, total, page, has_more }`, each with its `id`, `number`, `name`, `status`, `subject`, whether it's `designed`, and its dates. |
| `POST /api/v1/campaigns` | A new draft |
| `GET /api/v1/campaigns/:id` | One campaign, its versions and its design |
| `PATCH /api/v1/campaigns/:id` | Change a draft: only what you send changes |
| `POST /api/v1/campaigns/:id/test` | Send it to up to 5 addresses |
| `POST /api/v1/campaigns/images` | Upload an image for a draft's design |

Only drafts change: a campaign that started answers `409 not_draft`. One that doesn't exist answers `404 not_found`. A change made while the campaign's default language was changed by someone else answers `409 default_changed` and changes nothing: read the campaign again and retry.

## Make a draft

```sh
curl -X POST https://mail.example.com/api/v1/campaigns \
  -H "Authorization: Bearer $GENTLEMAIL_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "December newsletter",
    "from": "news@example.com",
    "list_ids": ["LIST_ID"],
    "default_language": "en",
    "languages": [
      { "language": "en", "subject": "Three new pieces", "preview": "Made in the workshop" },
      { "language": "fr", "subject": "Trois nouvelles pièces", "words": { "intro": { "text": "<p>Bonjour {{first_name}}</p>" } } }
    ],
    "document": {
      "root": { "props": { "background": "#f4f4f2" } },
      "content": [
        { "type": "Text", "props": { "id": "intro", "text": "<p>Hello {{first_name | \"there\"}}</p>" } },
        { "type": "Button", "props": { "id": "shop", "label": "Visit the shop", "href": "https://example.com/shop" } }
      ]
    }
  }'
```

| Field | |
|---|---|
| `name` | Required to make one. For your team only: subscribers never see it. |
| `template` | What it starts from: a ready template (`newsletter`, `announcement`, `invitation`, `products`, `programme`, each a design in your brand) or a saved template's id. Fields you send replace what it gives. |
| `from` | The address of a sender verified in Amazon SES (**Campaigns → Settings**), or `null`. A mailbox's own address is refused (`403 sender_not_allowed`) unless the person who created the key can open that mailbox; the sender the campaign already has can always be sent back. |
| `list_ids` | The lists it goes to. |
| `default_language` | `en` or `fr`: the version for people without a language, or in one you didn't write. Defaults to the instance's. Changing it on a designed campaign (without a new `document`) moves that language's `words` into the `document`, and the old default keeps its own as `words`: no translation is lost. With a new `document`, the document is in the new default, and the old default keeps the words of the document saved before. A language whose saved `words` can't be read can't become the default (`409 words_invalid`). |
| `languages` | Its versions: `language`, `subject`, `preview`, and for every language but the default, `words` (below). A version you leave out is removed, as in the editor; one you keep keeps what you don't send. |
| `document` | The design (below). |

The answer is `201` with the campaign, as `GET` gives it. Whatever is wrong is refused before anything is made, with a code saying what (`invalid_name`, `invalid_from`, `unknown_list`, `invalid_language`, `default_missing`, `unknown_template`, `invalid_document`, `unknown_image`, `invalid_words`).

Who replies, the pace and the conditions are chosen in the app, and a change through the API keeps them. The footer (why they get it, your postal address, the unsubscribe link) is always added when it's sent.

## The document

The same JSON the builder saves. `root.props` is the whole email's look; `content` is its rows and blocks, top to bottom. Every block has a unique `id` and its `props`. A setting left out, or out of range, takes its default, and one GentleMail doesn't have is ignored. An unknown block is refused with where it is (`block 3: unknown block "Marquee"`).

| `root.props` | |
|---|---|
| `background`, `content`, `text`, `link` | Colours (`#rrggbb`): around the email, behind it, its text, its links |
| `font` | `sans` or `serif` |
| `width` | 480 to 720 pixels (600) |
| `viewOnline` | `true` for a **View in browser** link above the email (`false`) |

| Block | Its main settings |
|---|---|
| `Row` | `layout` (`1`, `1-1`, `1-2`, `2-1`, `1-1-1`, `1-1-1-1`), the blocks of each column in `one`, `two`, `three`, `four`, `split` (each column's share in percent), `gap`, `background`, `image` (a background picture), `padding`, `valign`, `bleed`, `stack`, `reverse`, `hide` (`phone`, `computer`), `radius` |
| `Text` | `text` (HTML: paragraphs, headings, bold, italic, underline, links, lists, variables), `align`, `size`, `color` |
| `Image` | `src`, `alt`, `href`, `width` (percent), `align`, `radius`, `fit` (`contain`, `cover`), `shape`, `background`, `padding` |
| `Button` | `label`, `href`, `background`, `color`, `radius`, `width` (`fit`, `full`, `fixed`), `fixed`, `size` (`sm`, `md`, `lg`), `style` (`filled`, `outline`), `align` |
| `Divider` | `color`, `thickness` |
| `Spacer` | `height` |
| `Card` | `src`, `alt`, `heading`, `text`, `label`, `href`, `background`, `color`, `buttonBackground`, `buttonColor`, `padding`, `radius`, `align` |
| `Video` | `url` (the video's page), `src` (its picture), `alt`, `width`, `align`, `radius` |
| `Quote` | `text`, `name`, `role`, `src` (a round photo), `accent`, `color`, `size`, `align` |
| `Table` | `cells` (rows of text, up to 30 × 6), `header`, `stripes`, `border`, `size`, `align` |
| `Code` | `code`, `caption`, `color`, `background`, `border`, `size` |
| `Event` | `heading`, `start` and `end` (`YYYY-MM-DDTHH:mm`, in its time zone; no end makes it an hour), `timezone` (`Europe/Paris`; unknown is `UTC`), `location`, `details`, `label` (its **Add to calendar** button), `align`, `background`, `color`, `buttonBackground`, `buttonColor`, `radius` |
| `Menu` | `items` (`label`, `href`), `separator` (`dot`, `bar`, `none`), `color`, `size`, `bold`, `align` |
| `Social` | `links` (`network`, `href`), `style` (`colour`, `dark`, `light`), `size`, `gap`, `align`. Networks: `facebook`, `instagram`, `x`, `linkedin`, `youtube`, `tiktok`, `threads`, `bluesky`, `mastodon`, `pinterest`, `github`, `website`, `email` |

| `If` | `branches`: each `{ "id", "when", "content" }`, in order, then optionally `{ "id", "else": true, "content" }`. Each person gets the first branch whose `when` holds, else the `else` one |
| `Switch` | `field` (a path in the person's data, such as `plan`), `branches`: each `{ "id", "values": ["pro", "team"], "content" }`, then optionally `{ "id", "else": true, "content" }` (the Default) |
| `Repeat` | `list` (a path to a list, such as `orders`), `as` (the item's name, `item`), `limit` (0 for all, up to 1000), `branches`: `[{ "id", "content" }, { "id", "else": true, "content" }]`: the first drawn once per item, the second when the list is empty |

A branch's `content` holds what the list around the logic block can hold: rows and blocks between rows, blocks only inside a column; and other logic blocks, up to 6 inside each other. A branch's `id` is unique like a block's; one left out is made from its block's. A condition (`when`) is `{ "match": "all" | "any", "rules": [{ "field": "plan", "op": "is", "value": "pro" }] }`, `op` being `is`, `is_not`, `contains`, `empty`, `not_empty`, `gt`, `lt`, `gte` or `lte` (`empty` and `not_empty` take no value); or `{ "liquid": "plan == 'pro' and total > 100" }`, what goes after `if`. Any block or row can also take its own `when` (**Show if** in the builder): only people it holds for get it.

Every block but `Spacer` also takes `above` and `below`, the space around it in pixels. Text is cleaned as the editor's is: tags it doesn't know (a `<script>`, a `<style>`) are dropped. [Variables](/docs/guides/campaigns/#variables) and [Liquid](/docs/guides/campaigns/#conditions-loops-and-filters-liquid) (`{% if %}`, `{% for %}`, filters) work in texts, labels, links and the subject, as in the app. A design with a mistake in its Liquid or its conditions (a rule left unfinished, a field nobody on its lists has) is saved as it is, so it can be fixed in the builder, which marks it; the campaign can't be sent until it is.

**Pictures** (`src`, a row's `image`) are an https address, or the `image` of one uploaded to that campaign (below). An id that isn't one of its images is refused (`unknown_image`). A new campaign has none yet: make it, upload, then `PATCH` its document.

### Other languages

The layout is the same in every language. The default language's words are in the document; each other version has its own `words`, by block id: `text`, `label`, `href`, `alt`, `heading`, `name`, `role`, `caption`, `code`, an event's `location` and `details`, a menu's `items` and a table's `cells`, in order. Where a version has no words of its own, the default's show. A `PATCH` that doesn't send a version's `words` keeps the ones it has.

## Images

`POST /api/v1/campaigns/images`, as `multipart/form-data` with `campaign` (its id) and `image` (the file): PNG, JPEG, GIF or WebP, read from its bytes, up to 2 MB.

```sh
curl https://mail.example.com/api/v1/campaigns/images \
  -H "Authorization: Bearer $GENTLEMAIL_KEY" \
  -F campaign=CAMPAIGN_ID -F image=@chair.jpg
```

```json
{ "image": "5c1e…", "url": "https://mail.example.com/campaign-image/CAMPAIGN_ID/5c1e…" }
```

Put `image` in the document's `src`. Email apps don't crop: crop a picture before uploading it.

## Send a test

`POST /api/v1/campaigns/:id/test` with `{ "to": ["you@example.com"] }` (or one string, addresses separated by commas): up to 5 addresses, through Amazon SES, with its subject starting `[Test]`. It needs a sender (`409 no_sender`) the key's creator may send from (`403 sender_not_allowed`, as for `from`) and something written in every version (`409 no_content`). The answer is `{ "sent": [...] }`.

## Read

`GET /api/v1/campaigns/:id`:

```json
{
  "id": "…",
  "number": 12,
  "name": "December newsletter",
  "status": "draft",
  "from": "news@example.com",
  "list_ids": ["…"],
  "default_language": "en",
  "languages": [
    { "language": "en", "subject": "Three new pieces", "preview": "Made in the workshop" },
    { "language": "fr", "subject": "Trois nouvelles pièces", "preview": "", "words": { "intro": { "text": "<p>Bonjour {{first_name}}</p>" } } }
  ],
  "document": { "root": { "props": { … } }, "content": [ … ] },
  "created_at": "2026-12-25T10:00:00.000Z",
  "updated_at": "2026-12-25T10:05:00.000Z"
}
```

`status` is `draft`, `scheduled`, `sending`, `paused`, `done` or `cancelled`. `document` is `null` for a campaign written in the editor without the builder: send one to design it.
