---
title: Notifications
description: Be told about new mail on your phone and computer, even when the webmail is closed. Choose what notifies, per mailbox, and when it stays quiet.
---

GentleMail can tell you about new mail on each phone and computer you use, even when the webmail is closed. It sends the notifications itself, from your Worker: there's no service to sign up for and nothing to set up for an admin.

Open them from the menu under your name, **Notifications**, or from **Mailbox settings** → **Notifications**.

## Turn them on, on each device

On the device you want notified, open **Notifications** and press **Turn on notifications**, then allow them when the browser asks. Do it once on each phone and computer.

- **Android, Windows, Mac, Linux, ChromeOS**: Chrome, Edge, Firefox, Opera, Samsung Internet and Safari (on a Mac) all work, in the browser or with the webmail installed as an app.
- **iPhone and iPad** (iOS 16.4 or later): Safari only sends notifications to web apps on the Home Screen. Open the webmail in Safari, tap **Share**, then **Add to Home Screen**, open it from there, and turn notifications on in that app.

**Send a test** checks that the device gets them. Under **Your devices**, each one has a switch to pause it without forgetting it, and a button to remove it. A removed device stays removed: opening the webmail on it again doesn't turn notifications back on, only **Turn on notifications** does. A device that the browser stops accepting notifications for (cleared site data, uninstalled app) is removed by itself.

**Log out** turns notifications off on that device, so a shared or borrowed computer doesn't keep showing your mail. Turn them on again after signing back in.

Lost a phone? When an admin resets your password or your two-step verification, notifications stop on every one of your devices. Turn them on again on each device you still use.

If the browser blocked notifications for the site, allow them again in its site settings (the padlock or icon left of the address), then come back to the page.

## What a notification shows

A notification shows the sender, the subject and the start of the message. A tap opens the conversation. New messages in the same conversation replace the previous notification instead of piling up.

With **Show sender and subject** off, notifications only say which mailbox has new mail: nothing about the message shows on a locked screen.

Notifications are encrypted for each device: the push service that carries them (Google, Mozilla, Apple or Microsoft, depending on the browser) can't read them.

## What you're told about, per mailbox

Each mailbox you can open has its own card:

- **Notify me about**: **Every new message**, **Only important messages**, or **Nothing**.
- **Important senders**: one per line, an address (`jane@example.com`) or a whole domain (`@example.com`).
- **Important words in the subject**: one per line, such as `invoice` or `urgent`. Upper and lower case don't matter.
- **Replies are important**: a reply in a conversation this mailbox wrote in.

These are yours: in a shared mailbox, each person chooses their own.

An admin can open every mailbox, but is only told about the mailboxes they're a member of. The other mailboxes' cards start on **Nothing**: choose **Every new message** or **Only important messages** on the ones you want to hear about. Spam never notifies, and neither does mail a rule moved to spam.

To stop hearing about one conversation, open it and press **Mute** (in the inbox or archive). **Unmute** brings its notifications back. Muting is only for you.

## Quiet hours

With **Quiet hours** on, only important messages notify between the two times you give, for example from 22:00 to 07:00. They follow your device's time zone, saved when you press **Save**. Everything else waits in the inbox, as usual.

## In the tab and on the app icon

The number of unread messages in your inboxes shows in the browser tab, and on the app's icon where the device shows one. A mail list on screen shows new mail as it comes, without reloading, unless you're typing or have conversations selected.

## For admins

There's nothing to configure. The first time someone turns notifications on, GentleMail makes the server's notification key (a VAPID key pair) and keeps it in the database. Notifications are sent from the Worker with `fetch`, so they count as subrequests: one per device for each message that notifies.
