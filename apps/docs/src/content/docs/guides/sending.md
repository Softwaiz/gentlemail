---
title: Sending campaigns
description: Campaigns and confirmation emails go out through your own Amazon SES account. Creating its keys, connecting it, the sandbox and the limits.
---

Campaigns, and the emails that ask people to confirm they want a list, are sent through **your own Amazon SES account**, never through Cloudflare. Cloudflare's Email Service is made for mail people write to each other: its terms don't allow bulk or marketing mail. Your mailboxes keep sending and receiving through Cloudflare as before; SES only carries campaigns.

Admins connect SES in **Campaigns → Settings**, in the sidebar. People with the **Lists and campaigns** right see the Campaigns group, but not its Settings.

## Before you start

- An **AWS account** with Amazon SES, in the region you want to send from (for example `eu-west-1`, Ireland).
- The `SETTINGS_KEY` secret on your GentleMail: the SES keys are stored encrypted with it. If it's missing, Campaigns → Settings says "A secret is missing". See [Deploy](/docs/deploy/#configuration).

## Create keys for GentleMail

In the AWS console, open **IAM → Users → Create user**, named for example `gentlemail`, without console access. Give it this policy (**Add permissions → Create inline policy → JSON**):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["ses:GetAccount"],
      "Resource": "*"
    }
  ]
}
```

Then **Security credentials → Create access key** (use case: application running outside AWS). Copy the **access key ID** and the **secret access key**: AWS shows the secret only once.

This version of GentleMail only reads the account. Later versions, which send campaigns and add senders, will list the extra permissions here; their changelog says when to update the policy.

Use these keys for GentleMail only, so you can delete them without breaking anything else.

## Connect

**Campaigns → Settings → Connect Amazon SES**, then the region, the access key ID and the secret. GentleMail asks SES about the account before saving anything:

- Keys AWS doesn't know: "AWS didn't accept these keys". Nothing is saved.
- Keys without `ses:GetAccount`: it says to add the policy above.

Once connected, the section shows the region, the end of the access key ID (never the secret), the account's status and its limits: how many emails a day and how many a second. **Check again** asks SES once more, after AWS raises a limit for example.

## The sandbox

A new SES account starts in the **sandbox**: it delivers only to addresses you verified in SES, at most 200 a day. GentleMail shows it, with a link to [request production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) from AWS. It's a short form (what you send, to whom, how people subscribe and leave), usually answered quickly. Campaigns wait until the account is out of the sandbox.

If AWS **pauses sending** on the account, usually after too many bounces or complaints, the section says so in red. Nothing can be sent until it's resumed in the AWS console.

## Change keys or disconnect

**Change keys** checks the new keys with SES first; the old ones stay until the new ones work. **Disconnect** deletes the keys from GentleMail. Nothing changes at AWS: delete the access key in IAM too if you won't use it again.

If `SETTINGS_KEY` changes, the saved keys can't be read any more: **Check again** says to connect SES again.
