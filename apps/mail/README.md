# GentleMail

Multi-domain webmail, email API and webhooks that run entirely on your own Cloudflare account, built with [RedwoodSDK](https://rwsdk.com). One deployment serves any number of domains, mailboxes and people, for the $5/month Workers Paid plan.

**[GentleMail Auto Deploy](https://deploy.gentlemail.dev)**, our own service, or:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Softwaiz/gentlemail/tree/main/apps/mail)

Website: https://gentlemail.dev · [Deploy guide](https://gentlemail.dev/docs/deploy/) · [API and webhook docs](https://gentlemail.dev/docs) · Source: https://github.com/Softwaiz/gentlemail

- **Receive**: Email Routing catch-all on your domain → this Worker's `email()` handler → parsed with `postal-mime`
- **Store**: messages, mailboxes, users and sessions in **D1**; raw `.eml`, attachments and oversized HTML in **R2**
- **Send**: Cloudflare Email Service `send_email` binding (no API key; Workers Paid includes 3,000 a month, then $0.35 per 1,000), or your own Amazon SES account for the mailboxes you choose. [Campaigns](https://gentlemail.dev/docs/guides/campaigns/) always go through SES

**No Cloudflare API token, no account ID.** GentleMail never calls the Cloudflare API. It talks to D1, R2 and Email Service through [bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/) declared in `wrangler.jsonc`, which the Worker gets automatically when it's deployed. So there's no `CLOUDFLARE_API_TOKEN` or account ID to create, paste or rotate in the app. The only Cloudflare login involved is your own: the Deploy button and Workers Builds use your dashboard session, and the command line uses `wrangler login`. If you install with [Auto Deploy](#gentlemail-auto-deploy), you give that service access on Cloudflare's own page; the app itself still has no token.

## Contents
1. [What you need](#what-you-need)
2. [Deploy](#1-deploy)
3. [Create the admin account](#2-create-the-admin-account)
4. [Connect a domain](#3-connect-a-domain)
5. [Create mailboxes and users](#4-create-mailboxes-and-users)
6. [Use your own hostname (optional)](#5-use-your-own-hostname-optional)
7. [Test it end to end](#6-test-it-end-to-end)
8. [Configuration](#configuration) · [Updating](#updating) · [Troubleshooting](#troubleshooting)
9. [Features](#features) · [Spam](#spam) · [API & webhooks](#api--webhooks) · [Security](#security-of-displayed-mail)
10. [Tech stack](#tech-stack) · [Database and migrations](#database-and-migrations) · [Layout](#layout) · [Scripts](#scripts) · [Local development](#local-development) · [Storybook](#storybook)

## What you need
- A **Cloudflare account on the Workers Paid plan** ($5/month). It includes the outbound email.
- At least one **domain whose DNS is on Cloudflare**, in the same account. A domain has a single Email Routing catch-all, so use a domain (or subdomain) that isn't already routed to another Worker.
- A **GitHub account**, for your copy of GentleMail (any of the ways below except the command line alone).

## 1. Deploy
Pick one of these ways. They all end with the same Worker; what changes is how you get our releases afterwards.

| | Our releases | Good for |
|---|---|---|
| **Auto Deploy** | Its copy doesn't follow them: the first update is settled by hand | Starting without a terminal |
| **A clone in your own repository** (recommended) | `git pull`, your settings kept | An instance you keep |
| **Deploy to Cloudflare button** | Its copy doesn't follow them: the first update is settled by hand | Trying GentleMail |
| **Command line only** | `git pull`, then deploy yourself | Deploying from your computer |

### GentleMail Auto Deploy

[GentleMail Auto Deploy](https://deploy.gentlemail.dev), at deploy.gentlemail.dev, is our own service. You connect GitHub and Cloudflare, choose a domain and check everything on one page; nothing is created before you press **Deploy**. It then creates, on your accounts:

- a private repository on GitHub with the latest release, which Cloudflare builds and deploys on every push;
- the Worker, the D1 database and the R2 bucket, or an existing database or bucket you pick;
- Email Sending and Email Routing on your domain, with its catch-all rule sending every address to GentleMail. If the domain already has a catch-all rule, it asks before replacing it;
- the webmail's address, such as `mail.example.com`.

At the end it gives you the setup page's link and its one-time token. [Create the admin account](#2-create-the-admin-account), add the same domain in **Admin → Domains** (skip the commands there, they're done), then [create your mailboxes](#4-create-mailboxes-and-users).

**What it can reach.** On GitHub, it uses its access for the one repository it creates. On Cloudflare, you approve the list of permissions on Cloudflare's own page: it covers Workers, D1, R2, DNS, email, and the token Cloudflare's builds deploy with. We keep these connections encrypted. Choose **Remove it** before deploying and our Cloudflare access ends with the deploy (unless another of your installs still uses it), or remove it later under **Your installs**; GitHub access is removed in your GitHub settings. GentleMail keeps running either way. Your mail stays in your own database and bucket.

That repository doesn't share GentleMail's history, so [updating it](#updating) takes the same steps as one made by the Deploy button.

### A clone in your own repository (recommended)

Your repository keeps GentleMail's history, so a release is one `git pull`. It can be private. You need Git, [Node.js](https://nodejs.org) and [pnpm](https://pnpm.io/installation).

1. Create an empty repository on GitHub (no README), then:
   ```sh
   git clone https://github.com/Softwaiz/gentlemail my-gentlemail
   cd my-gentlemail
   git remote rename origin upstream      # where releases come from
   git remote add origin https://github.com/<you>/<your-repository>.git
   ```
2. Choose your Worker name: change `name` in `apps/mail/wrangler.jsonc`.
3. Deploy once from your computer. It creates the Worker, the database and the storage, which the builds need to exist:
   ```sh
   cd apps/mail
   pnpm install
   npx wrangler login
   pnpm run build
   npx wrangler deploy                            # the Worker, the D1 database and the R2 bucket
   npx wrangler d1 migrations apply DB --remote   # the tables
   npx wrangler secret put SETUP_TOKEN            # any long random string, used once at /setup
   ```
4. Commit your `wrangler.jsonc` and push:
   ```sh
   git commit -am "My settings"
   git push -u origin main
   ```
5. So that every push deploys, open your Worker in the Cloudflare dashboard, connect the repository under **Settings → Builds**, and set:

   | Setting | Value |
   |---|---|
   | Root directory | `apps/mail` |
   | Build command | `npm run build` |
   | Deploy command | `npm run deploy` (applies the database migrations, then deploys) |

Forking on GitHub works the same way, and updates with its **Sync fork** button. A fork of a public repository is always public, your `wrangler.jsonc` included.

### Deploy to Cloudflare button

The quickest way to try GentleMail. [Click it](https://deploy.workers.cloudflare.com/?url=https://github.com/Softwaiz/gentlemail/tree/main/apps/mail): Cloudflare copies the app into a new repository on your GitHub account, lets you choose the Worker name, creates the D1 database and the R2 bucket, asks for `SETUP_TOKEN` (any long random string, for example from `openssl rand -hex 32`), then builds and deploys. Every later push to that repository deploys again, with the database migrations applied first. The app sits at the root of that repository, so there's no path to set.

That copy isn't connected to GentleMail's repository: it doesn't follow our releases, and [updating it](#updating) takes more steps.

### Command line only

Steps 1 to 3 above, without a repository of your own: clone, set the Worker name, deploy. From then on, deploy with `npm run build && npm run deploy` from `apps/mail` (the first time, `npm run deploy` would stop: it applies the migrations before the database exists, and it doesn't build).

## 2. Create the admin account
Open `https://<your-worker>.<your-subdomain>.workers.dev/setup`, enter your `SETUP_TOKEN` and create the admin account. The setup page works only once.

## 3. Connect a domain
Installed with Auto Deploy? For the domain you chose there, only add it in **Admin → Domains**: the commands are done.

1. In the app, open **Admin → Domains → Add domain** and enter the domain. Its page shows a live DNS check and these commands, already filled in:
   ```sh
   npx wrangler email sending enable example.com    # allow sending from *@example.com
   npx wrangler email routing enable example.com    # receive mail: adds the MX and SPF records
   npx wrangler email routing rules update example.com catch-all \
     --action-type worker --action-value <your-worker-name> --enabled true
   ```
2. The last command sends every address on the domain to GentleMail. In the dashboard, the same setting is the domain's **Email → Email Routing → Routing rules → Catch-all**: action **Send to a Worker**, your Worker, enabled.
3. Back on the domain's page, the DNS check should be green.

Address-specific routing rules (for example a forward to Gmail) keep priority over the catch-all. Mail to an address with no mailbox is rejected with 550.

## 4. Create mailboxes and users
In **Admin**, create mailboxes (`anything@any-connected-domain`) and users, and choose which mailboxes each user can open. Admins can open them all. There's no limit on either.

## 5. Use your own hostname (optional)
The app runs on `workers.dev` until you give it a hostname like `mail.example.com`: add it under the Worker's **Settings → Domains & Routes**, or uncomment `routes` in `wrangler.jsonc`. Then set `PUBLIC_URL` to it, so links in webhook payloads are absolute.

## 6. Test it end to end
1. **Receive:** from another address (Gmail, for example), write to one of your mailboxes. It should appear in its Inbox within seconds.
2. **Unknown address:** write to an address with no mailbox. The sender should get a bounce (550).
3. **Send:** reply from GentleMail. It should arrive in Gmail's inbox, and Gmail's **Show original** should say `SPF: PASS` and `DKIM: PASS`.
4. **API:** create a key with **Send** on that mailbox in **Admin → API keys**, then:
   ```sh
   curl -X POST https://<your-app>/api/v1/send \
     -H "Authorization: Bearer gm_…" -H "Content-Type: application/json" \
     -d '{"from":"hello@example.com","to":"you@gmail.com","subject":"Test","text":"It works."}'
   ```
   It answers `201` with `"status": "sent"`, and the message shows in **Sent**.
5. **Webhook:** add a webhook for `message.received` pointing at a request inspector, send yourself a message, and check the signed JSON arrives.

## Configuration
Values in `wrangler.jsonc` (marked ◆), plus one secret:

| Name | What it does |
|---|---|
| `name` | The Worker name, and the Email Routing catch-all target. The app reads it at build time to fill in the domain setup commands. |
| `routes` | Optional hostnames to serve the app on (see step 5). |
| `PUBLIC_URL` | The app's public address, used for links in webhook payloads. Empty means relative links. |
| `APP_NAME` | Name shown in the interface and the browser tab. |
| `SPAM_SCORE_THRESHOLD` | Optional. Move mail to Spam when Cloudflare's spam score (`X-Cf-Spamh-Score`, up to 5, higher is spammier) reaches this value. Empty or `0` means off. If you turn it on, start at `5` and lower to `4` only if junk still gets through. |
| `SETUP_TOKEN` (secret) | One-time token for `/setup`. Listed in `.dev.vars.example`. |

## Updating
Your repository is yours to change. How you pull a release depends on how you installed GentleMail.

### A clone or fork

Your repository shares GentleMail's history. From your clone, with GentleMail as the `upstream` remote (if you don't have it: `git remote add upstream https://github.com/Softwaiz/gentlemail`):

```sh
git pull --no-rebase upstream main && git push
```

Your `wrangler.jsonc` is kept. If a release changes the same lines as you, Git shows a conflict there: keep your values and take the new lines. Once, in the first release after 0.8.1, it can conflict on the whole file if you edited it: see [a conflict in wrangler.jsonc](https://gentlemail.dev/docs/updating/#a-conflict-in-wranglerjsonc). On a fork, **Sync fork** on GitHub does the same without a terminal.

### A repository made by the Deploy button

The same goes for a repository made by [Auto Deploy](#gentlemail-auto-deploy).

It has no history in common with GentleMail, so the first update is settled by hand. Clone your repository, then:

```sh
git remote add upstream https://github.com/Softwaiz/gentlemail
git pull --no-rebase --allow-unrelated-histories -X subtree=apps/mail upstream main
```

Git reports every file changed since you deployed as a conflict. Keep GentleMail's version of everything but your settings and anything you changed yourself, then commit and push:

```sh
git checkout --theirs . && git checkout --ours wrangler.jsonc
pnpm install && npm run config:format
git add -A && git commit --no-edit && git push
```

Keeping your `wrangler.jsonc` also leaves out what releases added to it. Compare it with [ours](https://github.com/Softwaiz/gentlemail/blob/main/apps/mail/wrangler.jsonc) and copy any new entry.

Later updates merge normally: `git pull --no-rebase -X subtree=apps/mail upstream main && git push`.

To stop needing this, move to a clone: follow [Deploy](#1-deploy) with your own `wrangler.jsonc` in `apps/mail` (same Worker name, same database and bucket), skip its step 3, and connect the new repository to your Worker in place of the old one.

### Deploy the update
- **Repository connected to Workers Builds** (the Deploy button sets this up, too): the `git push` deploys, migrations included.
- **Command line**: a push deploys nothing. Run `npm run build && npm run deploy` from `apps/mail` (it applies the new migrations, then deploys).

## Troubleshooting
| Symptom | Check |
|---|---|
| The build fails right away on a full copy of the repository | Root directory must be `apps/mail` (step 1). |
| `/setup` says the token is missing | Set the `SETUP_TOKEN` secret, then reload. |
| Mail sent to you never arrives | Email Routing is enabled on the domain, and its catch-all is set to **Send to a Worker** with this Worker (step 3). |
| Senders get a 550 bounce | The address has no mailbox, or its domain or mailbox is turned off in **Admin**. |
| Sending fails | Run `npx wrangler email sending enable <domain>` for the sender's domain, and check the account is on Workers Paid. |
| Mail lands in Spam | See [Spam](#spam). **Not spam** moves it back and trusts the sender. |

## Features
**Mail**
- Inbox / Sent / Archive / Spam / Trash, conversations (threaded by `In-Reply-To`/`References`, subject fallback), search
- Compose, reply, reply-all, forward (forwards original attachments), file attachments up to 25 MB
- [Drafts](https://gentlemail.dev/docs/guides/drafts/) saved as you write, on every device you sign in on
- Sender name and [signature](https://gentlemail.dev/docs/guides/signatures/) per mailbox (toggle per message)
- Attachments: view (images/PDF/text) or download; inline `cid:` images; download original `.eml`
- Message details: SPF, DKIM and DMARC results and all the headers
- HTML mail rendered in a sandboxed iframe, scripts blocked, remote images blocked unless you click "Open with images"

**People**
- [Contacts](https://gentlemail.dev/docs/guides/contacts/) per mailbox: suggestions while you write, merging, CSV and vCard import and export; admins choose who sees them
- [Notifications](https://gentlemail.dev/docs/guides/notifications/) on phones and computers, with rules per mailbox, quiet hours and muted conversations; the webmail installs as an app
- [English and French](https://gentlemail.dev/docs/guides/languages/), each person their own; light and dark

**Lists and campaigns** (sent through [your Amazon SES account](https://gentlemail.dev/docs/guides/sending/))
- [Lists](https://gentlemail.dev/docs/guides/lists/) with fields of their own (text, number, date, and [Data](https://gentlemail.dev/docs/api/lists/#data-fields): any JSON, set through the API), CSV import and export, and [public pages](https://gentlemail.dev/docs/guides/subscribe-pages/) to subscribe, confirm and unsubscribe
- [Campaigns](https://gentlemail.dev/docs/guides/campaigns/) with templates, variables, segments, language versions and optional open tracking, sent a few at a time; replies come back to a mailbox
- An [email builder](https://gentlemail.dev/docs/guides/campaigns/#designing-with-blocks) for campaigns: columns, text, images, buttons, cards, videos, tables, events with Add to calendar, social links and more, dragged into place in the email as it will be sent, saved as you go; blocks and whole campaigns saved for reuse, ready templates in your brand; an optional View in browser link; themes that change the whole look in one click
- Conditions, loops and filters in campaigns ([Liquid](https://gentlemail.dev/docs/guides/campaigns/#conditions-loops-and-filters-liquid)): what each person reads changes with their details, mistakes shown before sending
- Logic blocks in the builder ([If, Switch, Repeat and Show if](https://gentlemail.dev/docs/guides/campaigns/#logic-blocks-if-switch-repeat-and-show-if)): branches of blocks for different people, a block per item of their list, conditions built without code, and the email seen as each person gets it, or with [test values](https://gentlemail.dev/docs/guides/campaigns/#test-values) typed by hand and kept as named sets
- A [campaigns API](https://gentlemail.dev/docs/api/campaigns/): draft campaigns, their design, images and tests, with keys that hold the Campaigns permission
- A do-not-send list, filled by bounces and complaints

**Admin**
- Admin adds domains (with a live DNS check and the exact setup commands), creates mailboxes (`anything@any-added-domain`) and users, and assigns who can use which mailbox
- Disabling a domain rejects its inbound mail and blocks sending from it
- A mailbox can send through Amazon SES instead of Cloudflare, which takes over when SES can't send
- [Two-step verification](#two-step-verification), for whoever wants it or required for everyone
- [AI assistants](https://gentlemail.dev/docs/mcp/) (Claude, ChatGPT, Cursor…) connect by signing in, with the access each person ticks
- Mail to unknown/disabled addresses is rejected with 550

## Spam
Cloudflare Email Routing rejects mail that fails SPF and DKIM, fails the sender's DMARC policy, or comes from a blocklisted server, before it reaches the app. Of the rest, a message goes to **Spam** when:
1. you blocked its sender (marking a conversation as spam blocks that address for the mailbox),
2. it arrives flagged `X-Spam-Flag: YES`,
3. DMARC failed but wasn't enforced (`p=none` or `p=quarantine`),
4. `SPAM_SCORE_THRESHOLD` is set and Cloudflare's `X-Cf-Spamh-Score` reaches it (off by default).

"Not spam" moves it back and trusts the sender from then on; trusted senders skip every rule. Both lists are under **Mailbox settings**. Spam doesn't trigger webhooks and is deleted after 30 days by the hourly purge.

## API & webhooks
Create keys in **Admin → API keys** and webhooks in **Admin → Webhooks**; the **Quick reference** tab beside them has the main calls. The full documentation is at [gentlemail.dev/docs/api](https://gentlemail.dev/docs/api/), and the [JavaScript SDK](https://gentlemail.dev/docs/sdk/) wraps it.

- **API keys** carry exactly the access you give them: **Read**, **Organize** (mark and move messages), **Send**, **See contacts** and **Edit contacts**, set separately on all mailboxes, on whole domains (which also covers mailboxes added to the domain later) and on individual mailboxes. A key can mix them, for example read on all of `example.com` plus send from `billing@other.com` only. Change a key's access at any time with **Edit access**; the program keeps the same key. **Lists** are apart: Read and Write on every list or on some. Only a SHA-256 fingerprint of the key is stored.
  - `GET /api/v1/mailboxes` lists the mailboxes the key can use, with `"permissions": ["read", "send"]` on each.
  - `POST /api/v1/send`: JSON `{from, to, cc, bcc, subject, text, html, attachments: [{filename, content (base64), content_type}], reply_to_message_id, signature}`. Replying with `reply_to_message_id` also needs Read on that mailbox, since the reply quotes and threads the original.
  - `GET /api/v1/mailboxes`, `GET /api/v1/messages?mailbox=&folder=&unread=true&since=`, `GET /api/v1/messages/:id`, `POST /api/v1/messages/:id {"action": "archive"}`, `GET /api/v1/attachments/:id`
  - [`/api/v1/contacts`](https://gentlemail.dev/docs/api/contacts/) lists, adds, changes and deletes contacts; [`/api/v1/lists`](https://gentlemail.dev/docs/api/lists/) reads lists and adds, changes or unsubscribes their subscribers.
- **Webhooks** receive the events you tick as signed JSON: `message.received` (not for spam), `message.sent`, `subscriber.subscribed`, `subscriber.unsubscribed` and `campaign.replied`.
  `X-GentleMail-Signature: v1=<hex HMAC-SHA256(secret, timestamp + "." + body)>`. Non-2xx answers are retried after 1 min, 5 min, 30 min, 2 h, 6 h and 12 h by a once-a-minute cron.

## Two-step verification
Everyone can turn on two-step verification under **Security** (the menu under their name). It works with any authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden, Authy…): after the password, signing in asks for the 6-digit code from the app.
- Setting it up gives **10 recovery codes**, shown once, to download as a `.txt` or copy. Each signs in once without the phone. New codes can be made at any time (the old ones stop working).
- A sign-in allows 5 wrong codes, then asks for the password again; a code can't be used twice.
- **Admin → Users → Require two-step verification for everyone** makes it mandatory: people without it can only open the Security page until they've set it up. When it's off, each person decides for themselves.
- **Reset two-step** (Admin → Users) is for someone who lost their phone and their recovery codes: it turns two-step off and signs them out everywhere, so they sign in with their password and set it up again.

## Security of displayed mail
Incoming HTML is untrusted. Three independent layers keep it inert:
1. **Sanitising**: scripts, event handlers (`onclick`, `onerror`…), `javascript:` links, iframes, objects, forms, `<base>`, `<link>` and `<meta>` are stripped with Cloudflare's HTML parser before display.
2. **CSP**: `script-src 'none'`, no remote loads (images, CSS, fonts) unless you click "Open with images", `form-action 'none'`, `base-uri 'none'`.
3. **Sandbox**: the body is shown in an iframe without `allow-scripts`, and the same sandbox is sent as a CSP header, so it also holds when the body URL is opened directly.

Session cookies are `HttpOnly` and `SameSite=Lax`, and attachments of risky types (HTML, SVG…) are always downloaded, never displayed.

## Tech stack
| Layer | What | Notes |
|---|---|---|
| Runtime | [Cloudflare Workers](https://developers.cloudflare.com/workers/) | One Worker handles HTTP (`fetch`), inbound mail (`email`) and the cron (`scheduled`). |
| Framework | [RedwoodSDK](https://rwsdk.com) (`rwsdk`) on React 19 | Server components, server functions (`serverAction` / `serverQuery`), route middleware. Built with Vite and `@cloudflare/vite-plugin`. |
| Database | [D1](https://developers.cloudflare.com/d1/) (SQLite) | Plain SQL, no ORM. See [Database and migrations](#database-and-migrations). |
| File storage | [R2](https://developers.cloudflare.com/r2/) | Raw `.eml`, attachments, large HTML bodies. |
| Inbound mail | [Email Routing](https://developers.cloudflare.com/email-routing/) → Worker, parsed with [`postal-mime`](https://github.com/postalsys/postal-mime) | |
| Outbound mail | [Email Service](https://developers.cloudflare.com/email-service/) `send_email` binding | No API key. |
| UI | Tailwind CSS 4, [shadcn/ui](https://ui.shadcn.com) components on Radix, `lucide-react` icons, `sonner` toasts | |
| Campaign Liquid | [`liquidjs`](https://liquidjs.com), its browser build everywhere | `src/lib/campaigns/liquid.ts` keeps it to email's tags and filters, escapes by where a value goes, and reads empty as false. |
| Auth | Own code: PBKDF2 password hashes, sessions in D1, `HttpOnly` cookie | No external identity provider. |
| Language / tooling | TypeScript, Wrangler 4, npm or pnpm | |

## Database and migrations
**No ORM.** Queries are plain SQL run through the D1 binding with prepared statements and bound parameters (`env.DB.prepare("… WHERE id = ?").bind(id)`). There's no Drizzle, Kysely or Prisma to learn or generate.

**Where the queries are:** in `src/data/`, a folder per area with two classes. What only reads is in `query.ts`, what changes data in `mutation.ts`: `DraftQuery.list(…)` and `DraftMutation.save(…)` are in `src/data/drafts/`. They don't check who may act: the page or the server action does, before calling them. Work with several steps (receiving and sending mail, sign-in, campaigns) is in `src/lib/`, with its own queries. Older code still has some queries in `src/app/` and `src/lib/`; they move to `src/data/` area by area ([the rules](../../AGENTS.md#code-conventions)).

**Schema changes are SQL files** in `migrations/`, numbered in order (`0001_init.sql`, `0002_domains.sql`, …). D1 records which ones it has applied in a `d1_migrations` table, so each runs once.

| When | Command (from `apps/mail`) |
|---|---|
| Deploying with the Deploy button, Workers Builds or `npm run deploy` | Nothing to do: the `deploy` script runs `wrangler d1 migrations apply DB --remote` before `wrangler deploy`. Exception: the very first command-line deploy, see [Deploy](#1-deploy). |
| Apply pending migrations to your Cloudflare D1 by hand | `npx wrangler d1 migrations apply DB --remote` |
| See which migrations are pending | `npx wrangler d1 migrations list DB --remote` |
| Apply them to your local dev database | `npm run db:migrate:local` |
| Add a migration (when changing the schema) | Change `src/data/schema/`, then `npx drizzle-kit generate --name short_description`, and read the SQL it wrote |
| Add a migration you write by hand (data, triggers, what the schema can't describe) | `npx drizzle-kit generate --custom --name short_description`, then write the SQL in the new file |
| Run a query against production | `npx wrangler d1 execute DB --remote --command "SELECT COUNT(*) FROM messages"` |

**The tables are also described in TypeScript**, in `src/data/schema/` (for [Drizzle](https://orm.drizzle.team), which the queries are moving to), and `test/schema.test.mjs` fails when the migrations and that description disagree. Migrations are written from it: change the schema, then `npx drizzle-kit generate --name short_description` writes the next numbered file. `migrations/meta/` is drizzle-kit's record of where it starts from (Wrangler ignores it), so every migration is added with drizzle-kit, `--custom` for one you write by hand, never with `wrangler d1 migrations create`: a file added without it would make the next `generate` repeat its number and its change. `test/schema.test.mjs` fails when the record falls behind. **Read the SQL it wrote before committing it.** When SQLite can't change a table in place, drizzle-kit rebuilds it: creates a new one, copies the rows, drops the old one and renames the new. If other tables reference that table, rewrite the migration by hand: on D1 `PRAGMA foreign_keys=OFF` has no effect, so dropping the old table deletes the rows of every table that references it with `ON DELETE CASCADE`. drizzle-kit also writes each `UNIQUE` as an index named `<table>_<column>_unique`, where the older migrations put it in the table: a generated `DROP INDEX …_unique` for one of those is a rebuild too.

`DB` is the binding name from `wrangler.jsonc`, so these commands work whatever you named the database. After pulling a new release, deploying it the usual way applies its migrations (see [Updating](#updating)).

## Layout
```
apps/mail/
├── wrangler.jsonc           Worker config: name, routes, D1/R2/Email bindings, cron, vars
├── vite.config.mts          Vite + Cloudflare plugin + RedwoodSDK; injects the Worker name at build time
├── package.json             scripts (see below) and the descriptions the Deploy button shows
├── .dev.vars.example        secrets the app expects (SETUP_TOKEN)
├── migrations/              D1 schema as numbered SQL files, applied in order
├── public/                  static files: favicon, app icons, sw.js (the service worker that shows notifications)
├── types/                   ambient TypeScript types
├── .storybook/              Storybook: its own Vite config, toolbar, and the fakes stories use (see Storybook)
├── scripts/                 compare-pages.mjs (see Storybook)
└── src/
    ├── worker.tsx           Worker entry (fetch, email, scheduled) and every route
    ├── client.tsx           browser entry (hydrates client components)
    ├── app/
    │   ├── document.tsx     HTML shell
    │   ├── headers.ts       security headers and CSP
    │   ├── http.ts          redirects, CSRF origin check, sign-in middleware
    │   ├── access.tsx       route middleware: admin only, mailbox access, 404 / 403
    │   ├── api/             public REST API (/api/v1): index.ts, contacts.ts, lists.ts
    │   ├── actions/         server functions: serverAction (mutations), serverQuery (reads);
    │   │                    each checks access itself (guards.ts), whatever page it is posted to
    │   ├── pages/           pages (server components): a folder each when there are several files (campaigns/,
    │   │                    contacts/, admin/…): index.tsx loads, views.tsx draws (see Storybook)
    │   └── components/      UI, in a folder per area (campaigns/, contacts/, compose/, mail/…); ui/ holds the
    │                        shadcn components; *.stories.tsx beside what they show
    ├── data/                database calls, a folder per area: query.ts reads, mutation.ts writes
    └── lib/                 work with several steps (receiving and sending mail, sign-in, campaigns) and helpers,
                             in a folder per area when it has several files (campaigns/, lists/, ses/…)
        ├── db.ts            row types and shared queries (mailbox access, attachments…)
        ├── auth.ts          PBKDF2 passwords, D1 sessions
        ├── inbound.ts       receive: parse → spam rules → D1/R2 → webhooks and notifications
        ├── outbound.ts      send via the EMAIL binding → saved in Sent
        ├── threads.ts       conversation grouping
        ├── spam.ts          spam rules, sender lists, 30-day purge
        ├── apikeys.ts       API keys and their access checks
        ├── notifications.ts who is notified about new mail (rules, quiet hours, muted conversations), devices
        ├── webpush.ts       Web Push sent by the Worker itself: VAPID keys and message encryption (RFC 8291/8292)
        └── webhooks.ts      webhook signing, delivery, retries
```

## Scripts
Run from `apps/mail` with `npm run <script>` (or `pnpm <script>`).

| Script | What it does |
|---|---|
| `dev` | Local dev server with local D1/R2 (Miniflare) on http://localhost:5173 |
| `build` | Production build into `dist/` |
| `deploy` | Applies remote D1 migrations, then `wrangler deploy` (what the Deploy button and Workers Builds run, after `build`). It doesn't build, so run `build` first; and the database must already exist (see [Deploy](#1-deploy)) |
| `db:migrate:local` / `db:migrate:remote` | Apply migrations to the local or the remote database |
| `db:seed:local` | Fill the local database with made-up mailboxes, mail, an API key and a webhook, to look at every screen; the sign-in details are at the top of `scripts/seed-local.mjs`. Rerunning replaces that data; nothing else is touched |
| `i18n` | Update the translation catalogs (`src/locales/<language>/messages.po`) from the keys in the code, compile them for the app, and count what each language is missing. Run it after changing text on screen; see [Languages](https://gentlemail.dev/docs/guides/languages/) |
| `config:format` | Put `wrangler.jsonc` in the layout Wrangler writes; values and comments don't change. Run it after editing the template |
| `generate` | Regenerate `worker-configuration.d.ts` from `wrangler.jsonc` (after changing bindings or vars) |
| `types` | Type-check with `tsc` |
| `check` | `generate`, then `types` (calls pnpm) |
| `preview` | Serve the production build locally |
| `clean` | Delete Vite's cache (`node_modules/.vite`), the fix when the dev server reports a missing module |
| `release` | Clean, apply remote migrations, build and deploy in one go (calls pnpm; needs a Cloudflare login) |
| `dev:init` / `worker:run` | RedwoodSDK helpers: prepare the dev environment, and run a script inside the Worker environment (`npm run worker:run ./path/to/script.ts`) |
| `storybook` | Storybook on http://localhost:6006: screens and components with made-up data (see [Storybook](#storybook)) |
| `build-storybook` | Static Storybook build into `storybook-static/` |
| `compare-pages` | Builds this tree and the commit it left `origin/dev` at (or another branch: `npm run compare-pages -- main`), renders the same pages from the same made-up data in both, and compares the HTML |

## Local development
```sh
echo 'SETUP_TOKEN=local-dev-setup-token' > .dev.vars
npm run db:migrate:local
npm run db:seed:local   # optional: made-up data and two accounts to sign in with
npm run dev
# open http://localhost:5173/setup (or sign in with a seeded account)
# simulate inbound mail:
curl -X POST "http://localhost:5173/cdn-cgi/handler/email?from=a@example.org&to=hello@your-domain" --data-binary @some.eml
```
Outbound mail is simulated locally (written under `.wrangler/tmp/email`).

## Storybook
```sh
npm run storybook
# open http://localhost:6006
```
Screens and components, in each of their states, with made-up data: no account, database or seed. So far: the foundations (`components/ui`), sign-in and first-run setup, the sidebar and the message list. The other screens follow; new and changed ones come with their stories. The toolbar switches the theme, the language, the app name (the GentleMail logo, or an instance with its own name), the width (phone, tablet, desktop) and how server actions answer (succeed, fail, slow). Controls lists each property, marks the required ones and lets you change them live; that's a try-out, nothing is written back to the code.

How it fits the code:

- **Stories sit beside what they show** (`button.stories.tsx` next to `button.tsx`).
- **Pages are split in two**: the page in `index.tsx` loads (database, request, redirects), and a view in `views.tsx`, in the same folder, only draws what it's given. Stories use the view. A page not split yet has stories for the components on it. Splitting moves the markup unchanged; a redesign comes in its own pull request.
- **Nothing in a story reaches the server.** `.storybook/vite.config.ts` replaces every `serverAction` and `serverQuery` in `src/app/actions/` with a fake: an action answers `{ ok: true }`, a query answers nothing. `.storybook/fakes/actions/<module>.ts` gives specific answers (see `mail.ts`). Anything else exported from an actions module, or an actions file that isn't a `.ts` directly in that folder, stops the build. `cloudflare:workers` is a stub holding only plain settings (`APP_NAME`), and rwsdk's client `navigate` only logs. Forms and links to the app's pages stay on the story, and cookies aren't set (`.storybook/fakes/browser.ts`).
- **Made-up data has fixed dates** (`"09:41"`, `"Yesterday"`), never "now", so stories look the same every day.
- **Checks in `play` functions test state, not motion**: that a menu is open (`aria-expanded`), not that it has finished sliding in. Wait for what fades in (`waitFor`). A check that reads words pins its language (`globals: { language: "en" }`), so the toolbar can't break it.
- **When you split a page, run `npm run compare-pages`**: every page must come out identical to `dev`. Add the page to `SCENARIOS` in `scripts/compare-pages.mjs` if it isn't there.

## License
[MIT](https://github.com/Softwaiz/gentlemail/blob/main/LICENSE) © Softwaiz
