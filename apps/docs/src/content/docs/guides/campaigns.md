---
title: Campaigns
description: Writing a campaign to your lists, with variables, language versions and templates, who it reaches, sending it a few at a time through Amazon SES, its progress and replies, and the settings admins choose (postal address, pace).
---

A **campaign** is one email, written once and sent to one or more [lists](/docs/guides/lists/). A newsletter issue, a release announcement and an invitation are all campaigns. They go out through your [Amazon SES account](/docs/guides/sending/), never through Cloudflare, a few at a time, and replies come back to a mailbox you choose.

**Campaigns** is in the sidebar's Campaigns group, between Lists and Settings, for admins and people with the **Lists and campaigns** right.

## Writing a campaign

**New campaign** asks for a name (for your team only: subscribers never see it) and what to start from: a blank page, or one of the ready templates (**Newsletter issue**, **Announcement**, **Invitation**, **Product grid**, **Event programme**), or a template your team saved. The ready templates are designs: they open in the builder in your brand, the colours and font of the last design saved. The editor opens next. A draft has:

- **Subject** and **Preview text** (the line most inboxes show after the subject).
- **Message**, written in the same editor as mail, plus **Heading 1**, **Heading 2** and **Heading 3** at the start of its toolbar for titles and sections, and an optional **Button** (its text and link) after it. Headings are sent with their sizes written into the email (28, 22 and 18 pixels), so every mail app shows them alike; a heading pasted from elsewhere that's smaller than a heading 3 becomes one. In the plain-text version, each heading is a line of its own.
- **Header image**: optional, an image shown above the message, full width. **Choose an image** picks a PNG, JPEG, GIF or WebP file of up to 2 MB from your computer; it's saved at once and shown in the editor, with **Replace** and **Remove**. GentleMail keeps it in its own storage (the R2 bucket) and serves it at a public address (`/campaign-image/…`), since people read your email without signing in to GentleMail; that address shows only the image. **Duplicate** gives the new draft its own copy. Once a campaign has started its image can't change, and it stays available even if the campaign is deleted later, so emails already delivered keep it.
- **Track opens**: off by default. See [Opens](#opens).
- **Lists**: one or more. The editor shows how many people that is (see [Who gets it](#who-gets-it)). **Only people where…** narrows it to people whose details match (see [Segments](#segments-only-people-where)).
- **From**: a sender verified in Amazon SES, or **None** while you don't know yet. If a chosen sender stops being verified, the draft still saves and shows it as not verified; the campaign can't be sent until you choose another.
- **Replies go to**: a mailbox. There's no default, and only mailboxes you can open are offered. Replies land there, whatever address the campaign is sent from.
- **Pace**: leave it empty for the instance's default, or go slower (see [Pace](#pace)). Each of its two fields can stay empty on its own: that one is the default.

**Save** keeps the draft. Above the editor, **Before it can be sent** lists what's still missing: lists, a sender, the Reply-To mailbox, a subject and a message in every language, and the postal address (set by an admin). **Send…** says the same while something's missing: click it for the list, each item taking you to its field. It follows what's saved, so after a change, **Save**, then **Send…**.

**⋮ → Duplicate** makes a new draft with the same content, lists and settings, from any campaign, sent or not. **⋮ → Delete** removes a campaign that isn't going out.

### Designing with blocks

**Open the builder**, under a draft's message, opens the email builder: the email in the middle, exactly as people will get it, the blocks on the left and the settings of what's selected on the right. The message, header image and button you wrote come along as blocks, and nothing changes until you change something there.

- **Blocks**: **Columns** (one to four, with their widths, the space between them, a background colour or picture that can run across the whole window, and on a phone the last column first or the row shown on phones or computers only), **Heading**, **Text**, **Image**, **Button**, **Divider** and **Space**. Then the pieces: **Card** (a picture, a heading, a text and a button together), **Video** (a YouTube or Vimeo link: its picture is fetched with a play mark, and opens the video), **Quote** (with who said it and their photo), **Table** (up to 30 rows and 6 columns, typed in the email itself: click a cell of the selected table, Tab to the next one, Tab in the last adds a row; the bar over the cell adds a row above or below or a column before or after, or removes the cell's row or column, and the grips at the start of its row and the top of its column move them by dragging, or with Alt and the arrow keys. In another language, the cells take that language's words and the shape stays the main language's), **Code** (a discount code people can copy), **Event** (what, when in its own time zone, where, and an **Add to calendar** button), and for the top and bottom **Logo**, **Menu** (links in a line) and **Social links** (the networks' own logos, for up to 12 networks, in their colours, dark or light). Under **Logic**: **If**, **Switch** and **Repeat**, which hold other blocks and decide who gets them (see [Logic blocks](#logic-blocks-if-switch-repeat-and-show-if)). Click one to add it at the end, or drag it where it goes, into a column too. Drag a block in the email, or its name tag, to move it. **Layers** lists every row, column and block, to pick one that's hard to reach.
- **Text** is typed in the email itself: click a text, then type. Its menu has bold, italic, underline, links, lists and variables (or type `{{`).
- **Images** are uploaded from your computer (PNG, JPEG, GIF or WebP, up to 2 MB) and kept like the header image. **Cropped** cuts one to a shape, around the point you choose; **Whole** shows it uncropped, on a background of your choice. **Alt text** says what it shows, for people who can't see images.
- **The whole email**: its colours, font and width, when nothing is selected. They're your brand: the ready templates start with the last ones saved. **Themes** at the top dress the whole email in one click (Paper, Journal, Mint, Citrus, Minimal, Night): its colours and font, and the colours of its buttons, cards, events, codes, quotes, lines and coloured rows. Words, links, images and the layout stay as they are, and **Undo** takes it back. Under **Extras**, **View in browser** puts a small link above the email to each person's own copy on the web, for inboxes that show it badly. That copy is theirs alone (with their name where the email has it), in the language they got, and opening it isn't counted as an open.
- **Event**: its start and end are typed in the event's time zone, and the email says them that way ("Friday, 15 January 2027, 18:00 – 20:00 (CET)"). **Add to calendar** downloads an event file every calendar opens (Google, Apple, Outlook), in the language the person got. Without a start, the event isn't sent; without an end, calendars make it an hour long.
- **Saved blocks**: **Save this block** (the bookmark in a block's or row's settings) keeps it under a name, with its images. It's listed under **Saved**, at the top of the blocks, for everyone who writes campaigns: click it to drop a copy into any campaign. The ✕ next to it deletes it; campaigns it was dropped into keep their copy.
- **Undo** and **Redo** go back through every change. **Computer** and **Phone** show the email at each width.
- The builder **saves as you go**, a moment after each change. The line under the campaign's name says when it's saved, and it tries again on its own if it couldn't. **Preview** shows the email without the builder's outlines, and **Send a test** saves first, then sends it to the addresses you give.

Once a campaign is designed, its editor shows **Designed in the builder** with **Edit the design** in place of the message, header image and button, and its preview shows the design as last saved. Subject, preview text, lists and the rest stay in the editor. Every language has the same layout: in the builder, **Words in** switches to another language to change its texts, buttons and image descriptions only. A language added later starts with the default language's words. **Duplicate** copies the design with its own images. **Save as template…**, in a campaign's ⋮ menu, keeps its design, subject and words (not who it goes to) as a template offered under **New campaign**; the ✕ on a saved template there deletes it, and campaigns started from it keep their content.

### Languages

A campaign can be written in several languages: **+ Language** adds a version (French, English), each with its own subject, preview text, message and button. The **Default language** version goes to people without a language, or in one you didn't write. Each subscriber gets the version in their language. The footer is always in the subscriber's language.

## Variables

The subject, the message and the button can greet each person by name:

| Variable | What it is |
| --- | --- |
| `{{first_name}}` | First name |
| `{{last_name}}` | Last name |
| `{{email}}` | Email address |
| `{{company}}`… | A list's own [fields](/docs/guides/lists/#fields), by their variable name |

Give a default for people without the value: `{{first_name | "there"}}` writes "there" when someone has no first name. A variable nobody has, or one mistyped, is left out: nobody ever sees `{{…}}` in their email. Values are inserted as text, never as formatting.

Typing `{{` in the subject, the message or the button opens a short list of the variables where you're typing: type to narrow it, pick one, then give what people without it get (or leave it empty). It's written in for you, such as `{{first_name | "there"}}`. **Variable** in the message's toolbar, and the **{ }** button next to the other fields, open the same list. **Preview** shows the campaign as one of the people on the chosen lists (or as someone with no details, to see the defaults), with the version they'd get (its tab opens if it isn't the one you're on) and their footer. Variables work in the button's link too, after the address (`https://example.com/r/{{email}}`), each value encoded so it stays part of the link.

### Conditions, loops and filters (Liquid)

Everywhere words go (the subject, the preview text, texts, headings, button labels, links and image descriptions), a campaign can change what each person reads, with a part of [Liquid](https://shopify.github.io/liquid/), the template language of Shopify, Klaviyo and Customer.io:

```liquid
{% if plan == "pro" %}Thanks for being Pro, {{ first_name | default: "friend" }}.{% else %}Try Pro for a month.{% endif %}
{% for order in orders limit: 3 %}{% if forloop.index > 1 %}, {% endif %}{{ order.id }}: {{ order.total | money: "EUR" }}{% else %}No orders yet.{% endfor %}
```

- **Tags:** `if`, `elsif`, `else`, `for` (with `limit:`, `offset:`, `reversed`, `forloop.index`, `forloop.first`, `forloop.last`, and `else` for an empty list), `break`, `continue`, `assign`, `capture`, `comment`, `raw`. Comparisons: `==`, `!=`, `<`, `>`, `<=`, `>=`, `contains`, `and`, `or`.
- **Filters:** `default`, `upcase`, `downcase`, `capitalize`, `truncate`, `date` (`"%e %B %Y"`; month and day names in the version's language), `money` (two decimals, or `money: "EUR"` for a currency, written the version's way), `round`, `plus`, `minus`, `size`, `first`, `last`, `join`, `url_encode`.
- **Missing data is quiet:** an empty value prints nothing (or its `default`), a condition on it is false, a loop over it has nothing. Numbers written as text compare as numbers, dates written `2026-12-01` in order.
- **A value is never run:** someone whose first name holds `{{` or `<script>` gets it printed as text.
- **Mistakes show once saved:** in the builder, a count beside **Saved** goes to the first block with one, outlined in red, and its settings say what's wrong (a tag left open, a filter emails don't have, a condition on a field nobody on these lists has). A campaign with a mistake can't be sent until it's fixed. `include`, `render` and other files aren't part of it.
- **One person's email too big to send** (a long loop over a lot of data) skips that person, with the reason in the campaign's report; the others get theirs.

### Logic blocks: If, Switch, Repeat and Show if

Rather than typing tags, conditions can be built in the builder, around blocks: drag a logic block into the email, then drop blocks into its branches. A branch can hold any block, columns (between rows), and other logic blocks, to say "Pro customers in Paris".

- **If** has an **If** branch with its condition, as many **Else if** as you add (each with its own, in order: drag them with the arrows), and one optional **Else** for everyone else. Each person gets the first branch whose condition holds, else the Else, else nothing.
- **Switch** looks at one field (such as `plan` or `language`) and has **cases**, each holding one or more values (`pro, team`), and one optional **Default**. Each person gets the case their value is in, else the Default.
- **Repeat** goes through a list field (a person's orders or favourite products, set through the API as [Data fields](/docs/guides/lists/#fields)): the blocks of its **Each** branch are drawn once per item, at most as many as you choose. Name the item (`order`) and use it in their words: `{{ order.name }}`, `{{ order.total | money: "EUR" }}`, `{{ forloop.index }}`. Its **If the list is empty** branch is for people with none.
- **Show if**, at the bottom of any block's or row's settings, gives that one block a condition: people it doesn't hold for don't get it. On the canvas it wears a small mark with its condition, and is faded for the person shown when it doesn't hold for them.
- **A condition** is one or more rules: a field (pick it, or type a deeper one such as `address.city`), a comparison (is, is not, contains, is empty, is not empty, is more than, is less than, is at least, is at most) and a value, joined by **All of these** or **Any of these**. **Write it in Liquid** turns it into what goes after `if`, to write by hand (`plan == "pro" and total > 100`). Rules and Liquid agree: numbers compare as numbers, an empty value is empty, a list contains its items.
- **On the canvas**, a logic block is a frame with a tab for each branch; click a tab to see and fill that branch (**+ Else if**, **+ Case**, **+ Else** and **+ Default** add one). The tab of the branch the person shown gets wears a dot. **See it as**, in the top bar, shows the email as each of the first people it goes to gets it: their branches open, their items fill the Repeat, and the words switch to their language. **Layers** lists each branch and what it holds.
- **The logic is the same in every language**; the words inside each branch are each language's own.
- **Mistakes block the send**, as Liquid's do: a rule left unfinished, a condition on a field nobody on these lists has, a value in two cases, a Repeat without its list. They're counted beside **Saved** and said in the block's settings.

### Test values

To see the email with values nobody on your lists has yet (a plan that doesn't exist, an empty city, five orders, a very long name), type them yourself.

- **Test values**, next to **See it as** in the top bar, opens a form made from what the email uses: each person's own details it reads, the fields in its conditions and words, and a list of items for each Repeat (**+ Item** adds one, with a box for each thing an item has, such as `order.item` and `order.price`). A field the email doesn't use isn't there. The values start from the person picked in **See it as**, so you only change what you want to try.
- **The email follows as you type**, on the canvas and in **Preview**: the branches open for the values, and a Repeat shows every item (the first one to change, the others faded after it). A campaign in more than one language also gets a choice of the language the values are in.
- **JSON** shows the same values as a JSON object, for anything the form can't hold (lists inside lists, nested groups). While what you type isn't JSON yet, the email keeps the last values that were.
- **Keep as a set** keeps them with the campaign under a name ("Pro in Paris", "No orders"). Everyone who can open the campaign sees its sets under **Test values** in **See it as**. Change a set and **Save** it, or **Delete set**. **Reset** goes back to where you started, **Stop** back to the person. A campaign keeps up to 20 sets of up to 64 KB each, copied when the campaign is duplicated. They're never sent to anyone.
- **Send a test** while test values are on makes the test email with them, in their language's version when the campaign is written in it: the button says **Send a test as** and the set's name.

## Who gets it

The people **subscribed** on any of the chosen lists, **each once** even when they're on several. Never:

- people waiting for confirmation, or who unsubscribed (from that list: if they're still subscribed to another chosen list, they get it from that one),
- addresses that bounced, on any list,
- addresses on the do-not-send list.

The editor counts them as you choose the lists ("1,240 people").

### Segments: only people where…

Under the lists, **Only people where…** narrows a campaign to the people whose details match, such as "Gender is female" or "Plan is one of pro, team". It starts as **Everyone on these lists**; **+ Condition** adds a row, and the × removes it. A campaign has up to 10 conditions, and someone gets it only if they match **all** of them.

Each condition is a field, a comparison and a value:

| Field | Comparisons |
|---|---|
| A text field of the chosen lists | is, isn't, is one of (values separated by commas), contains, is empty, isn't empty |
| A number field | is, is more than, is less than, is empty, isn't empty |
| A date field | is before, is after, is empty, isn't empty |
| **Language** | is, isn't |
| **Email** | is, isn't, is one of, contains (`billing@`), ends with, doesn't end with (`@example.com`) |

Text is compared without regard to case or spaces at the ends: "Female", "female " and "FEMALE" all match "is female". Someone without a value doesn't match "is", and does match "isn't". The fields offered are those of the lists chosen; set them on each subscriber by hand, by [CSV import](/docs/guides/lists/) or through the [API](/docs/api/lists/).

The count follows the conditions as you change them: "430 people, of 1,240 on these lists". **Preview as** offers only people who match. When nobody matches, **Before it can be sent** says so. A condition left without a value (or with one that doesn't fit, such as letters for a number) stops the campaign from being sent until you finish or remove it: ignoring it would send to more people than you meant.

- Who gets it is decided **when sending starts**: someone whose details change afterwards isn't added or removed.
- A condition on a field none of the chosen lists has any more (a list taken off, a field deleted) is shown struck through, and the campaign can't be sent until you remove it or choose a list that has the field again: leaving it out would send to more people than you meant.
- **Duplicate** copies the conditions with the rest. Once a campaign has started, its conditions show read-only.

## The footer

Every campaign ends with a footer, in the subscriber's language: "You're receiving this because you subscribed to *list*", the sender's name and your **postal address**, and an **Unsubscribe** link. Admins set the postal address in **Campaigns → Settings → Sending**; no campaign can be sent without it (US law, among others, asks for it on commercial email).

## Settings (admins)

**Campaigns → Settings → Sending** (`/campaigns/settings/sending`) holds:

- **Postal address**, shown in every footer.
- **Default language**: the language a new campaign is written in first.
- **Pace**: the **default batch** and **default wait** (50 people every 15 minutes unless you change it), and the limits no campaign may pass: the **largest batch** (100 at most) and the **shortest wait** (1 minute at least).

### Pace

A campaign goes out in batches: so many people, then a wait. A campaign can be set slower than the default, never faster than the limits. Amazon SES's own sending rate and 24-hour quota are respected on top of them: within a batch, emails are spaced to SES's rate per second, and when the day's quota is used up the next batch waits an hour. GentleMail asks SES for its quota before every batch; if SES can't be reached then, what campaigns sent since its last answer counts against it.

## Sending

**Send…** (once **Before it can be sent** is empty) opens three steps:

1. **Test**: send the campaign to yourself or up to five addresses, through Amazon SES, with "[Test]" before the subject and the default version. A test has no unsubscribe link in its headers, so mail apps don't offer to unsubscribe from it. Optional.
2. **When**: now, or a date and time.
3. **Send**: how many people, the pace, and around when the last ones get it. **Send to 1,240 people** (or **Schedule**) starts it.

From then on the campaign can't be edited. Each email is sent through Amazon SES, never through Cloudflare, with:

- the person's version, their details in the variables, and the footer;
- a `List-Unsubscribe` header with one-click unsubscribe (`List-Unsubscribe-Post`), which Gmail and Yahoo ask of bulk senders;
- its own `Message-ID`, and a Reply-To that is the reply mailbox's address tagged with the campaign's number: `hello+c42@example.com` (see [Replies](#replies)).

Everyone who was on the lists when it started is in line. Someone who unsubscribes, bounces or is put on the do-not-send list before their turn is skipped. Nobody gets the same campaign twice: if sending is interrupted between handing an email to SES and recording it, that person is counted as **Not sure it went** and never sent it again.

**Pause** stops after the batch going out; **Resume** carries on. A scheduled campaign paused before its time goes back to waiting for that time when resumed. If a campaign's next batch is more than 10 minutes late (after an outage, for example), GentleMail starts it again by itself within 5 minutes. **⋮ → Cancel sending…** (confirmed) stops it for good: those still waiting don't get it. A campaign also pauses by itself when it can't go on (SES isn't connected or paused by AWS, the sender is no longer verified, the postal address or the `SETTINGS_KEY` secret is missing, a translation of a designed email can't be read), and says why above its progress; **Resume** once it's fixed.

### Progress

A campaign that has started shows how many were sent out of how many, and what didn't go: **Waiting**, **Failed** (SES refused the address), **Skipped**, **Not sure it went**, the people who **unsubscribed since** it started, **Replies**, and, for a campaign that tracks them, **Opened** with the share of those sent (see [Opens](#opens)). With several languages, how far each version is. While sending: when the next batch goes and around when the last ones will.

## Opens

**Track opens**, in the editor, is off unless you turn it on, for each campaign. With it on:

- each email loads its header image from an address of its own (`/o/…`) instead of the shared one. A campaign without a header image gets an invisible 1×1 image at the end of the email instead;
- the first time that address loads, GentleMail records that this person opened the email, and counts later loads;
- the campaign's page shows **Opened**: how many people, and the share of those it was sent to (counting those it's not sure went, as opens are).

The address is signed (like unsubscribe links), so it can't be guessed or changed into someone else's. It also names the image the email was sent with, so emails keep it even after the campaign is deleted. A wrong address gets the invisible 1×1 image, records nothing, and never says anything about a campaign or a person. No cookie is read or set.

**Opens are approximate**, and the campaign page says so:

- **Apple Mail** (Mail Privacy Protection) loads every image when the email arrives, read or not: those count as opened.
- **Gmail** loads images once, through its own server, and keeps them: the first open counts, later ones don't.
- **Many apps block images** until the reader allows them: people who read the email that way aren't counted.

So take the number as a trend between campaigns, not as who read it. Replies and unsubscribes are firmer signals. People on a list whose campaigns track opens should be told: say it on your subscribe form or in your privacy policy.

## Replies

Replies go to the campaign's Reply-To mailbox, through its tagged address (`hello+c42@example.com`). GentleMail delivers that address to the mailbox `hello@example.com` (unless a mailbox has that very address). Email Routing must send it to the Worker: a **catch-all** rule for the domain does, or a rule for each tagged address.

A reply from someone the campaign was sent to (or one answering its email) is marked in the mailbox: **Reply to December newsletter** in the list, and who wrote it in the conversation. The campaign counts its replies and lists the latest ones, linking to them for people who can open that mailbox. Automatic replies (out of office, `Auto-Submitted`) are marked but not counted, and spam isn't matched. Someone else answering a copy that was forwarded to them is marked with the campaign but not counted, and not taken for the subscriber. A reply mailbox whose address has a `+` (`team+news@example.com`) works too: its replies come to `team+news+c42@example.com`.

Webhooks can send **`campaign.replied`** for each reply that isn't automatic:

```json
{
  "event": "campaign.replied",
  "data": {
    "campaign": { "id": "…", "name": "December newsletter" },
    "subscriber": { "id": "…", "email": "anna@example.com", "first_name": "Anna", "last_name": null },
    "message": { "id": "…", "mailbox": { "id": "…", "address": "hello@example.com" } }
  }
}
```
