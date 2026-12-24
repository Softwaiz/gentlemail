---
title: Errors
description: GentleMail API error statuses and codes.
---

Errors use HTTP status codes and a body your program can switch on:

```json
{ "error": { "code": "mailbox_not_allowed", "message": "This key can't send from sales@example.com." } }
```

| Status | Codes | Meaning |
|---|---|---|
| 400 | `invalid_json` | The body isn't a JSON object. |
| 401 | `unauthorized` | No key, or an unknown or revoked one. |
| 403 | `forbidden` | The key has no permission of this kind on any mailbox (or, for lists, on any list). |
| 403 | `read_required`, `write_required` (lists) | The key can use this list, but not for this. |
| 403 | `all_lists_required` | Changing a subscriber's address needs Write on all lists. |
| 403 | `mailbox_not_allowed` | The key can't use this mailbox for this. |
| 403 | `read_required` | Replying needs Read on the mailbox as well as Send. |
| 403 | `organize_required` | Marking or moving needs Organize on the message's mailbox. The key can read the message, but not file it. |
| 403 | `contacts_read_required`, `contacts_write_required` | Changing or deleting a contact needs both contacts permissions on its mailbox. |
| 404 | `not_found`, `original_not_found` | No such message, attachment, contact, list, subscriber or route, or `reply_to_message_id` isn't in this mailbox. A list the key has no permission on is "not found" too. |
| 409 | `address_taken` | The address is already in a contact of this mailbox. |
| 409 | `erased`, `email_taken` | The person asked to be erased, or another subscriber has this address. |
| 413 | `too_large` | A subscriber's fields together are more JSON than one database row holds (1,900,000 bytes). Nothing was saved. |
| 422 | `invalid_from`, `invalid_recipient`, `missing_body`, `invalid_attachments`, `invalid_folder`, `invalid_since`, `invalid_action`, `mailbox_disabled`, for contacts `invalid_mailbox`, `invalid_name`, `invalid_emails`, `invalid_phone`, `invalid_company`, `invalid_note`, and for lists `invalid_subscriber`, `no_subscribers`, `invalid_email`, `invalid_first_name`, `invalid_last_name`, `invalid_language`, `invalid_fields`, `unknown_field`, `invalid_field`, `invalid_status`, `invalid_page`, `invalid_limit`, `too_many`, `duplicate_email` | Something in the request needs fixing. The message says what. |
| 422 | `recipient_blocked`, `message_rejected` | From a mailbox that [sends through Amazon SES](/docs/guides/sending/#send-a-mailboxs-mail-through-ses): a recipient is on the do-not-send list, or SES refused the message. Nothing was sent; sending it again unchanged won't help. |
| 422 | `send_uncertain` | From a mailbox that sends through Amazon SES: the connection broke before SES answered, so the message may have been sent. Don't send it again without checking. |
| 422 | `send_failed` and others | The mail couldn't be sent (for example, sending is turned off for the domain). |
| 500 | `internal` | Something went wrong on the server. Retry later. |
