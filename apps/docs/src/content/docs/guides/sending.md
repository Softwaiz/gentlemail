---
title: Sending campaigns
description: Campaigns and confirmation emails go out through your own Amazon SES account. Creating its keys, connecting it, senders and their DNS records, bounce reports, the do-not-send list, the sandbox and the limits.
---

Campaigns, and the emails that ask people to confirm they want a list, are sent through **your own Amazon SES account**, never through Cloudflare. Cloudflare's Email Service is made for mail people write to each other: its terms don't allow bulk or marketing mail. Your mailboxes keep sending and receiving through Cloudflare as before; SES only carries campaigns.

Admins connect SES in **Campaigns → Settings**, in the sidebar. People with the **Lists and campaigns** right see the Campaigns group, but not its Settings.

## Before you start

- An **AWS account** with Amazon SES, in the region you want to send from (for example `eu-west-1`, Ireland). The AWS regions in China (`cn-north-1`, `cn-northwest-1`) aren't supported: their SNS addresses end in `amazonaws.com.cn`, which GentleMail doesn't accept, so bounce reports would never arrive.
- The `SETTINGS_KEY` secret on your GentleMail: the SES keys are stored encrypted with it. If it's missing, Campaigns → Settings says "A secret is missing". See [Deploy](/docs/deploy/#configuration).

## Create keys for GentleMail

The **Connect Amazon SES** dialog shows these steps too, with the policy and a **Copy** button.

In the AWS console, open **IAM → Users → Create user**, named for example `gentlemail`, without console access. Give it this policy (**Add permissions → Create inline policy → JSON**):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "Ses",
      "Effect": "Allow",
      "Action": [
        "ses:GetAccount",
        "ses:CreateEmailIdentity",
        "ses:GetEmailIdentity",
        "ses:DeleteEmailIdentity",
        "ses:PutEmailIdentityMailFromAttributes",
        "ses:CreateConfigurationSet",
        "ses:CreateConfigurationSetEventDestination",
        "ses:UpdateConfigurationSetEventDestination",
        "ses:SendEmail",
        "ses:SendRawEmail"
      ],
      "Resource": "*"
    },
    {
      "Sid": "BounceReports",
      "Effect": "Allow",
      "Action": ["sns:CreateTopic", "sns:SetTopicAttributes", "sns:Subscribe"],
      "Resource": "arn:aws:sns:*:*:gentlemail-*"
    }
  ]
}
```

Then **Security credentials → Create access key** (use case: application running outside AWS). Copy the **access key ID** and the **secret access key**: AWS shows the secret only once.

What each part is for: `ses:GetAccount` reads the account's status and limits; the identity actions add [senders](#senders) and their domains; the configuration set and `sns:` actions set up [bounce reports](#bounce-and-complaint-reports); `ses:SendEmail` and `ses:SendRawEmail` send. If you connected SES with the earlier policy (only `ses:GetAccount`), replace it with this one before adding a sender.

Use these keys for GentleMail only, so you can delete them without breaking anything else.

## Connect

**Campaigns → Settings → Connect Amazon SES**, then the region, the access key ID and the secret. GentleMail asks SES about the account before saving anything:

- Keys AWS doesn't know: "AWS didn't accept these keys". Nothing is saved.
- Keys AWS refuses (a 403): it says what AWS refused and in which region ("AWS refused ses:GetAccount in eu-west-1"), and to check the **region** first: SES is set up separately in each region, so keys that work are refused in a region where your SES isn't. If the region is right, the keys need the policy above. What AWS answered is also written to the Worker's logs.

**Campaigns → Settings** has three tabs: **Amazon SES** (the account and bounce reports), **Senders** and **Do not send**.

Once connected, the section shows the region, the end of the access key ID (never the secret), the account's status and its limits: how many emails a day and how many a second, and how many went out in the last 24 hours. **Check again** asks SES once more, after AWS raises a limit for example. Campaigns read the limits from SES again before they send, and never go faster than them.

## The sandbox

A new SES account starts in the **sandbox**: it delivers only to addresses you verified in SES, at most 200 a day. GentleMail shows it, with a link to [request production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) from AWS. It's a short form (what you send, to whom, how people subscribe and leave), usually answered quickly. Campaigns wait until the account is out of the sandbox.

If AWS **pauses sending** on the account, usually after too many bounces or complaints, the section says so in red. Nothing can be sent until it's resumed in the AWS console.

## Change keys or disconnect

**Change keys** checks the new keys with SES first; the old ones stay until the new ones work. **Disconnect** deletes the keys from GentleMail. Nothing changes at AWS: delete the access key in IAM too if you won't use it again.

If `SETTINGS_KEY` changes, the saved keys can't be read any more: **Check again** says to connect SES again.

## Senders

A sender is the From address campaigns and confirmation emails come from, such as `news@news.example.com`. Add one in **Campaigns → Settings → Senders → New sender**, with the address and the name people see.

**Use a subdomain**, such as `news.example.com`, rather than the domain your mailboxes use. Complaints and bounces from campaigns then count against the subdomain's reputation, not your everyday mail's. Replies don't go to the sender: each campaign names the mailbox that receives them.

GentleMail adds the domain to SES (Easy DKIM) with a custom MAIL FROM on `bounce.<domain>`, and shows the records to add at your DNS provider, each with Copy buttons:

| Type | Name | Value | For |
| --- | --- | --- | --- |
| CNAME (three of them) | `<token>._domainkey.news.example.com` | `<token>.dkim.amazonses.com` | DKIM: SES signs the mail with your domain |
| MX | `bounce.news.example.com` | `10 feedback-smtp.<region>.amazonses.com` | MAIL FROM: bounces come back to SES |
| TXT | `bounce.news.example.com` | `"v=spf1 include:amazonses.com ~all"` | SPF: SES may send for the MAIL FROM domain |
| TXT | `_dmarc.news.example.com` | `"v=DMARC1; p=none;"` | DMARC, recommended: Gmail and Yahoo ask bulk senders for one |

DKIM and the MAIL FROM on a subdomain of yours make SPF and DKIM align with the From address, which DMARC checks. If your domain already has a DMARC record, keep it; skip the last line.

Then **Check again**. DNS changes take from a few minutes to a few hours. The sender shows **Waiting for DNS** until SES finds the DKIM records, then **Verified**; **Not found** means SES gave up looking: check the records and try again. A verified sender has **Send a test**, which sends an email to you through SES (in the sandbox, your own address must be verified in SES too).

Nothing is sent from a sender until it's verified. A second sender on the same domain (`hello@news.example.com`) uses the same records.

**Remove** deletes the sender. Lists using it lose their sender until you choose another. If it was the last sender on its domain and GentleMail added the domain to SES, the domain is removed from SES too; a domain that was already in SES before is left as it was.

## Bounce and complaint reports

SES tells GentleMail when an email bounces or someone marks it as spam. GentleMail sets this up when you add the first sender, and shows it on the Amazon SES tab:

- a **configuration set** named `gentlemail-<your host>` that publishes bounces and complaints, used for every campaign and confirmation email;
- an **SNS topic** with the same name, which SES is allowed to publish to;
- an **HTTPS subscription** of that topic to `https://<your GentleMail>/hooks/ses`. SNS confirms it with a first message, which GentleMail answers by itself, usually within a minute. Until then the tab says **Waiting for Amazon SNS**, and it only says reports are on once SNS has confirmed. If it keeps waiting, SNS can't reach your GentleMail: check that `PUBLIC_URL` is its public https address, then click **Set up** again.

This needs GentleMail to be reachable over https at its `PUBLIC_URL` (see [Deploy](/docs/deploy/#configuration)). **Set up again** repeats every step safely, after changing the address or the keys for example.

GentleMail checks the signature of every message posted to `/hooks/ses`: it must be signed by SNS (signature version 1 or 2, with a certificate from `https://sns.<region>.amazonaws.com`) and come from GentleMail's own topic. Anything else is refused and changes nothing.

- A **permanent bounce** (the address doesn't exist) or a **complaint** puts the address on the do-not-send list and marks it **bounced** on every list it's subscribed to (or waiting on).
- A **temporary bounce** (mailbox full, server down) changes nothing: SES has already retried.

## The do-not-send list

**Campaigns → Settings → Do not send** lists the addresses nothing is sent to, on any list: the reason (bounced, complained, added by hand), when, and what SES said. Search it by address.

Everything that sends checks it first, campaigns and confirmation emails alike. **Add address** puts one there by hand, with a note for the other admins. Removing an address lets campaigns reach it again, but it stays **bounced** on the lists it was on: the person subscribes again to get back on one.

Only admins see Campaigns → Settings, its senders and its do-not-send list.
