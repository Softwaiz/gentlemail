---
title: Contacts
description: Save the people you write to, find them as you type an address, merge duplicates, and import or export your address book.
---

Each mailbox has its own contacts, shared by the people who can open it. Nobody is added on their own: someone becomes a contact only when you save them.

**Contacts**, in the sidebar under the mail folders, lists everyone saved in the mailbox, by name, with a search on names, companies and addresses. Open someone to see their addresses, phone, company and note, write to them, or find the emails you exchanged.

## Save someone

- **From an email**: **Add contact** on an open message (in its ⋮ menu on a phone). Pick one or several of the people on it, with the name you want for each, as a new contact or added to one you have.
- **After sending**: when you wrote to people who aren't contacts yet, the notice that the message left offers to add them. Ignore it and nothing is saved.
- **By hand**: **New contact** on the Contacts page.

An address is in one contact per mailbox. A contact holds up to 20 addresses.

## Suggestions while you write

Type in **To**, **Cc** or **Bcc** and matching people appear: contacts, and addresses this mailbox wrote to before. The list opens with the first letter, and says when it's still searching or when nobody matches. Choose with the arrow keys and Enter, or a click. A full address you typed yourself is never replaced.

## Merge two contacts

When someone was saved twice, open one, choose **Merge with another contact**, then the other one and the name to keep. The addresses, phones, companies and notes of both are kept. This can't be undone.

## Import and export

The **⋮** menu beside **New contact**:

- **Import contacts…** takes a CSV file (from Gmail, Outlook or another address book) or a vCard file (`.vcf`), up to 10,000 people. You see who is new, who gets completed and who is already there before anything is saved. Importing the same file twice adds nobody twice, and what you wrote about someone stays. A contact holds 20 addresses: if someone in the file has more, the extra ones are left out and the import says so.
- **Export as CSV** or **Export as vCard** downloads all the mailbox's contacts. Both can be imported again.

## Who sees them

Admins choose in **Admin → Mailboxes → Manage → Access**, for each mailbox:

- **People with access to this mailbox**, the default;
- **Everyone here**: anyone with an account on this GentleMail;
- **People with access, and some others**, ticked one by one.

Seeing a mailbox's contacts never opens its emails. Someone who sees them without access to the mailbox gets them as suggestions while writing, and can't change them: only people with access can.

## From a program or an assistant

API keys and AI assistants have two permissions of their own on each mailbox, to see contacts and to edit them. See [the contacts API](/docs/api/contacts/), [the SDK](/docs/sdk/#contacts) and [AI assistants](/docs/mcp/).
