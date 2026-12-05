---
title: Campaigns
description: Writing a campaign to your lists, with variables, language versions and templates, who it reaches, and the settings admins choose (postal address, pace).
---

A **campaign** is one email, written once and sent to one or more [lists](/docs/guides/lists/). A newsletter issue, a release announcement and an invitation are all campaigns. They go out through your [Amazon SES account](/docs/guides/sending/), never through Cloudflare, a few at a time, and replies come back to a mailbox you choose.

**Campaigns** is in the sidebar's Campaigns group, between Lists and Settings, for admins and people with the **Lists and campaigns** right.

## Writing a campaign

**New campaign** asks for a name (for your team only: subscribers never see it) and what to start from: a blank page, or one of the ready templates (**Newsletter issue**, **Announcement**, **Invitation**). The editor opens next. A draft has:

- **Subject** and **Preview text** (the line most inboxes show after the subject).
- **Message**, written in the same editor as mail, plus **Heading 1**, **Heading 2** and **Heading 3** at the start of its toolbar for titles and sections, and an optional **Button** (its text and link) after it. Headings are sent with their sizes written into the email (28, 22 and 18 pixels), so every mail app shows them alike; a heading pasted from elsewhere that's smaller than a heading 3 becomes one. In the plain-text version, each heading is a line of its own.
- **Header image**: optional, an image shown above the message, full width. **Choose an image** picks a PNG, JPEG, GIF or WebP file of up to 2 MB from your computer; it's saved at once and shown in the editor, with **Replace** and **Remove**. GentleMail keeps it in its own storage (the R2 bucket) and serves it at a public address (`/campaign-image/…`), since people read your email without signing in to GentleMail; that address shows only the image. **Duplicate** gives the new draft its own copy. Once a campaign has started its image can't change, and it stays available even if the campaign is deleted later, so emails already delivered keep it.
- **Lists**: one or more. The editor shows how many people that is (see [Who gets it](#who-gets-it)).
- **From**: a sender verified in Amazon SES, or **None** while you don't know yet. If a chosen sender stops being verified, the draft still saves and shows it as not verified; the campaign can't be sent until you choose another.
- **Replies go to**: a mailbox. There's no default, and only mailboxes you can open are offered. Replies land there, whatever address the campaign is sent from.
- **Pace**: leave it empty for the instance's default, or go slower (see [Pace](#pace)). Each of its two fields can stay empty on its own: that one is the default.

**Save** keeps the draft. Above the editor, **Before it can be sent** lists what's still missing: lists, a sender, the Reply-To mailbox, a subject and a message in every language, and the postal address (set by an admin).

**⋮ → Duplicate** makes a new draft with the same content, lists and settings, from any campaign, sent or not. **⋮ → Delete** removes a campaign that isn't going out.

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

The **{ }** button next to the subject and under the message inserts a variable where the cursor is. **Preview** shows the campaign as one of the people on the chosen lists (or as someone with no details, to see the defaults), with the version they'd get (its tab opens if it isn't the one you're on) and their footer. Variables work in the button's link too, after the address (`https://example.com/r/{{email}}`), each value encoded so it stays part of the link.

## Who gets it

The people **subscribed** on any of the chosen lists, **each once** even when they're on several. Never:

- people waiting for confirmation, or who unsubscribed (from that list: if they're still subscribed to another chosen list, they get it from that one),
- addresses that bounced, on any list,
- addresses on the do-not-send list.

The editor counts them as you choose the lists ("1,240 people").

## The footer

Every campaign ends with a footer, in the subscriber's language: "You're receiving this because you subscribed to *list*", the sender's name and your **postal address**, and an **Unsubscribe** link. Admins set the postal address in **Campaigns → Settings → Sending**; no campaign can be sent without it (US law, among others, asks for it on commercial email).

## Settings (admins)

**Campaigns → Settings → Sending** (`/campaigns/settings/sending`) holds:

- **Postal address**, shown in every footer.
- **Default language**: the language a new campaign is written in first.
- **Pace**: the **default batch** and **default wait** (50 people every 15 minutes unless you change it), and the limits no campaign may pass: the **largest batch** (100 at most) and the **shortest wait** (1 minute at least).

### Pace

A campaign goes out in batches: so many people, then a wait. A campaign can be set slower than the default, never faster than the limits. Amazon SES's own sending rate and 24-hour quota are respected on top of them.
