# Contributing to GentleMail

Thanks for helping. GentleMail runs people's email, so every change is held to the same bar: it's tested, it's reviewed, and it never lets anyone reach mail they shouldn't. This page says how to get a change in. The detailed rules for the code are in [AGENTS.md](AGENTS.md), written for people and AI coding agents alike.

Questions, ideas or "would you take this?": ask on [Discord](https://discord.gg/ZBbky2Nb6) or in [Discussions](https://github.com/Softwaiz/gentlemail/discussions).

## Before you write code

| What you want to do | Start with |
|---|---|
| Fix a bug, a typo, a translation | A pull request straight away. Link the issue if there is one. |
| Add or change a feature | An issue using the **Feature proposal** template, **before** writing code. We agree on what it does, why, and how we'll know it's done; then you build it. |
| Report a security problem | **Not an issue.** See [SECURITY.md](SECURITY.md). |

A feature built without that agreement may overlap with something already planned, or be more than we can maintain, and then it can't be merged as it is, however good it is. A short proposal saves everyone that.

## Set up

You need Node 24 and pnpm. No Cloudflare account: everything runs locally.

```sh
pnpm install
cd apps/mail
npm run db:migrate:local
npm run db:seed:local     # made-up mailboxes and mail, and two accounts to sign in with
npm run dev               # http://localhost:5173
```

The seeded accounts and their password are at the top of `apps/mail/scripts/seed-local.mjs`. `npm run storybook` shows every screen with made-up data, no database needed.

## Every pull request

Open it against **`dev`**, never `main` (`main` holds releases only). Title it `Area: what changes`, for example `Composer: formatted messages`. Fill in every section of the template; a box you can't tick gets a line saying why.

### Tests are required

A change in behaviour comes with tests that fail without it and pass with it. "Tested by hand" is welcome on top, never instead.

The tests run the built Worker in the real Workers runtime (Miniflare) with a throwaway database: `npm test` from `apps/mail`. Add your cases to the file for the area you changed, or start a new `test/<area>.test.mjs` on the same harness (`test/harness.mjs`).

**Access is the part that's never optional.** If your change reads or writes mail, mailboxes, users, settings or anything else per person, its tests prove that someone without access gets nothing: another member, another mailbox, a signed-out visitor, an API key without the grant. The files that guard this:

| You changed | Add cases to |
|---|---|
| API keys or anything under `/api/v1` | `test/api-access.test.mjs` (every endpoint, every kind of grant) |
| The MCP endpoint, its tools or the assistant sign-in (`/oauth/*`) | `test/mcp.test.mjs` |
| Sign-in, sessions, two-step verification, `/setup` | `test/auth.test.mjs` |
| Anything on screen | `test/i18n.test.mjs` already checks every word has its English and French text |

A server function (`serverAction`, `serverQuery`) checks access itself, so its test calls it as someone who shouldn't be allowed and checks the answer and the database.

### What CI checks

On every push to a pull request, [GitHub Actions](.github/workflows/test.yml) runs:

- `npx tsc --noEmit` (types)
- `npm test` (the build, then every test file)
- the docs build (`apps/docs`)

A pull request is merged only with all of them green. A first-time contributor's first run waits for a maintainer to approve it; that's GitHub's rule for forks, not a judgement.

### The rest of the checklist

- **Changelog:** a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md), written for the people using or running GentleMail, with the pull request's number. A migration or a manual step also gets an **Upgrading** line.
- **Docs:** anything people see or do changes its page in `apps/docs/src/content/docs/` in the same pull request.
- **Translations:** no text written in a page. Every word comes from a key, with its French; run `npm run i18n`. See [AGENTS.md](AGENTS.md#code-conventions).
- **Stories:** a new or changed screen or component has its Storybook stories.
- **Database:** plain SQL with bound parameters, at most 100 bound values per query, and a new numbered migration for any schema change (never an edit to a released one).
- **Writes** go through a `serverAction` that checks access; reads through a `serverQuery`.
- **Nothing private:** no secrets, account IDs or domains of a real deployment. `apps/mail/wrangler.jsonc` stays a template.
- **Screenshots** for anything on screen, on a computer and on a phone.

## Review

1. **CI** runs on every push.
2. **An automatic review** reads the diff on every push and comments on what it finds: bugs, access checks, the rules above. It's an aid for you and for us; it never merges or approves.
3. **A maintainer** reviews, may ask for changes, and merges into `dev`. Keep the conversation on the pull request; push fixes as new commits rather than force-pushing, so the review can follow.

Your change ships in the next release, and the changelog credits the pull request.

## Code of conduct

Be kind and assume good intent. Criticise code, not people. Maintainers may remove comments, or block people, that don't follow this.
