# Working on GentleMail

Instructions for anyone changing this repository, human or AI coding agent. Contributors start with [CONTRIBUTING.md](CONTRIBUTING.md): how to propose a feature, set up, and what a pull request needs. The app lives in `apps/mail`; its [README](apps/mail/README.md) has the stack, layout, scripts and database commands. The documentation site lives in `apps/docs`.

## Every change goes in the changelog
[CHANGELOG.md](CHANGELOG.md) is the record of what was done and when. A pull request isn't finished until it updates it.

- Add your lines under **Unreleased**, in the same pull request as the change.
- Put each line under **Added**, **Changed**, **Fixed**, **Security** or **Removed**. If the change has a database migration or anything an operator must do by hand, add an **Upgrading** line too.
- Write what changed for the people using or running GentleMail, not what the code does. Link the pull request: `([#12](https://github.com/Softwaiz/gentlemail/pull/12))`.
- Changes nobody would notice (refactors, comments, tests only) can skip it. When in doubt, add a line.
- A release turns **Unreleased** into `## x.y.z (YYYY-MM-DD)` and leaves an empty **Unreleased** above it (see Releases). While GentleMail is 0.x, a minor version (0.4.0) can hold anything and a patch (0.3.1) only fixes.

## Docs follow the code
The documentation is `apps/docs` ([Astro Starlight](https://starlight.astro.build)), served at [gentlemail.dev/docs](https://gentlemail.dev/docs/). Pages are Markdown files in `apps/docs/src/content/docs/`.

- A pull request that changes what people see or do (a page, a setting, an API field or error, a webhook, a deploy or upgrade step) updates the docs page about it, in the same pull request.
- A new feature also updates the feature lists in both READMEs, in the same pull request: the short one in [README.md](README.md) if it's something people would choose GentleMail for, and **Features** in [apps/mail/README.md](apps/mail/README.md#features) always.
- The changelog page is built from `CHANGELOG.md` at build time. Don't copy release notes into the docs.
- Links between pages start with `/docs/` (`[API keys](/docs/api/keys/)`).
- From `apps/docs`: `npm run dev` to preview, `npm run build` must pass.
- **The SDK's docs follow its versions.** A pull request that changes `packages/sdk` updates `apps/docs/src/content/docs/sdk.md` in the same pull request: a new function or option goes in its section with `<p class="since">Since X.Y.Z</p>` (the version it will ship in), a change says what changed and from which version. Its line goes in `packages/sdk/CHANGELOG.md`, which is the [SDK changelog](https://gentlemail.dev/docs/sdk/changelog/) page. If it's something new the SDK can do, add it with its version to `sdk.features` on the website (`gentlemail-site`, `src/app/content.ts`).

## Branches
People run GentleMail from `main`: the Deploy to Cloudflare button copies it, operators update with `git pull upstream main`, and merging to it deploys the docs. So `main` only ever holds releases.

- **Work goes to `dev`.** Branch from `dev` and open the pull request against `dev`. Never against `main`.
- **`main` changes only by a promotion** from `dev` (see Releases), which is merged and tagged as one release.
- **A fix that can't wait** for the next release: branch from `main` and open a pull request against `main` titled `Fix: …`. It releases itself as a patch: its changelog section is the new version (`## 0.7.1 (date)`) and it sets that version in `apps/mail/package.json`. Once merged, it's tagged and released, and a `Sync main into dev after x.y.z` pull request opens so the fix isn't lost.

## Releases
A release promotes what is in `dev` into `main`. [`release.yml`](.github/workflows/release.yml) does the bookkeeping:
1. **A promotion pull request stays open** from `dev` into `main`, titled `Release next`. Every merge into `dev` updates it with the lines under **Unreleased** and the pull requests waiting.
2. **Version pull request into `dev`**: run **Prepare release** in the Actions tab. It opens `Version x.y.z`, turning **Unreleased** into `## x.y.z (YYYY-MM-DD)` and setting the same version in `apps/mail/package.json`. It suggests the version from the changelog (a minor version for anything Added, Changed, Removed or with an Upgrading step, a patch for fixes only); give one to override it. If the release has a migration or anything to do by hand, it's under **Upgrading**. Merging it renames the promotion `Release x.y.z`.
3. **Merging the promotion** deploys the docs and makes the release available. Its merge commit on `main` is tagged `vX.Y.Z` and the GitHub release is published with that changelog section, automatically.
4. Between releases, builds show the last version with `+dev` (the changelog has lines under **Unreleased**), so admins can tell a release from a build of `dev`.
5. Packages in `packages/` (such as the SDK) have their own versions and changelogs, released independently of the app. Their changes go through `dev` too; tag them (`sdk-vX.Y.Z`) on `main` once promoted.

## Code conventions
- **Data access is plain SQL** through the D1 binding with bound parameters (`env.DB.prepare("… WHERE id = ?").bind(id)`). No ORM.
- **Database calls live in `apps/mail/src/data/`, in two classes per area**: `<Area>Query` (`<area>/query.ts`) only reads, `<Area>Mutation` (`<area>/mutation.ts`) only writes. Static methods, named for what they do, with their types written out. The class already says the area, so the name doesn't repeat it: `UserQuery.list()`, `ApiKeyMutation.revoke(id)`.
  - **New code follows this**: no SQL and no `env.DB` in `src/app/` (pages, actions, routes, the API, MCP). A new area gets its own pair; an area that has one uses it.
  - **One owner per operation.** What several areas need is written once, by the area that owns the data, and the others call it.
  - **Neither class checks who may act**: routes and actions do, before calling (`requireAdmin`, `adminOnly`, mailbox access). So never put `"use server"` in these files: browsers could then call them directly. A read of what one person may see takes that person and applies it in its SQL, counts and pages included.
  - **Pages only read.** Mutations are called from server actions and the other write handlers.
  - **Done so far:** `Contact`, `Setting`, `User`, `ApiKey` (assistants connected by signing in included), `Notification`, `Draft`, `Domain`, `Webhook`, `List` (lists and their fields; who is on one changes in `lib/lists/`), `Sender` (what SES says of a domain is saved in `lib/senders.ts`), `DoNotSend`, `Campaign` (sending them is in `lib/campaigns/`) and `Mailbox` (who can open one is written once there, in the methods ending in `For`). `Admin` holds only what no area owns (how many each tab holds, update checks): add nothing to it. Older code still has SQL in `src/app/` and `src/lib/`, and moves area by area: don't add to it, and don't move it inside an unrelated change.
  - **`test/data-guard.test.mjs` holds the line**: it fails when `src/app/` has SQL or a use of `env.DB` that isn't in `test/data-guard.left.json`, which lists what's left, statement by statement. A new query fails even in a file that has some already, and so does a change anywhere in an old one. Moving some out, remove their entries in the same pull request; fixing an old one where it is, replace its entry with the text the failure shows. It reads the text of the SQL only: a change to the condition that adds a filter, to a bound value or to an access check passes it, so that needs a test of what the query returns.
  - **Settings are read and written only through `SettingQuery` and `SettingMutation`** (`data/settings/`), workflows included (SES, update checks, sweeps): each keeps deciding what its own keys mean. One exception: the campaign engine reads its pace and postal address from the database it's given, so its tests can run it on their own. Whether two-step is required for everyone is written once, `MFA_REQUIRED_SQL`, and used inside the session and assistant queries.
  - **Stays in `src/lib/`:** work whose steps depend on each other (sending campaigns, receiving and sending mail, sessions, two-step codes, assistant sign-in, webhook deliveries).
- **Files about the same thing share a folder.** As soon as two files are about one thing (campaigns, contacts, a page and its view), they go in a folder named after it: the main file is its `index`, and the others drop the shared prefix (`pages/campaigns/index.tsx`, `views.tsx`, `settings/`; `components/contacts/merge.tsx`, not `merge-contact.tsx`). A file and its story count as one: `button.tsx` and `button.stories.tsx` stay side by side, and a story is named after what it shows (`campaigns.stories.tsx` in `pages/campaigns/`). What several areas use stays where it is (`components/ui/`, `section.tsx`). `src/app/actions/` stays flat: a server function is called by its file's path, so moving one breaks tabs left open across an update.
- **D1 accepts at most 100 bound values per query.** Never build `IN (?, ?, …)` from a list that can grow; split it with `chunks()` from `src/lib/util.ts`, or express the filter as a join or subquery.
- **Schema changes are new numbered files in `apps/mail/migrations/`** (`npx wrangler d1 migrations create DB name`). Never edit a migration that has been released. Deploys apply pending migrations.
- **The browser changes data only through server functions**: `serverAction` for writes and `serverQuery` for reads, in `src/app/actions/`. Each one checks access itself (`signedIn`, `adminOnly`, mailbox access). Page renders only read. A write made while someone types (saving a draft) is a `serverQuery(…, { method: "POST" })`: it checks access the same way, but doesn't draw the page again after each call as an action would. Plain routes are kept for sign-in, file downloads, the public `/api/v1`, and the public list pages (`/l/*` to subscribe and confirm, `/u/*` to unsubscribe), where nobody is signed in and which act only through a list id or a signed link. Sign-in includes the OAuth endpoints for AI assistants and their consent form (`/oauth/*`), whose answer is a redirect to the app.
- **Every word on screen comes from a translation key**, never text written in a page: `t({ id: "area.key", message: "English text" })`, `plural(…)` for counts, `<Trans id="…">` for text with markup. Never call `t()` at module level (it would run once, in English): use `msg({ id, message })` and `i18n._(…)`, or a function. After changing text, run `npm run i18n`, translate the new or reworded keys in every catalog (`src/locales/<language>/messages.po`), then run `npm run i18n` again: the app uses the compiled `messages.ts`, not the `.po` files. Text in mail that goes out stays English (dates there: `mailDate`). The API, MCP and logs stay English.
- **Access is checked on the server, every time**, whatever page a form was posted from.
- **A new or changed screen or component comes with its stories** ([Storybook](apps/mail/README.md#storybook), `npm run storybook`): written or updated in the same pull request. Made-up data only, with fixed dates; checks on state, not on animation.
- **A look used in more than one place is one shared component** in `src/app/components/ui/`, never the same classes pasted again: changing it there changes it everywhere. The main button is `Button variant="raised"` (`buttonVariants` on a link), an icon alone is `IconButton`, a person is `Initials`, a pressed-in field is `Input variant="inset"`. A colour used twice is a token in `styles.css`. Before writing a long list of classes, look there first.
- **Motion and quick answers are part of a screen from its first version**, never added later. The pull request says how each thing opens, closes and reacts.
  - **One way of moving:** what moves (position, size, scale, enter and exit) goes through `motion/react`; CSS is for colour and opacity on hover, focus and state. What appears uses `[0.22, 1, 0.36, 1]` for 0.2 to 0.3 s, what slides or follows the finger a short spring (0.28 to 0.4 s, little bounce). Leaving is faster than arriving. Copy what's there (`shell/mailbox-switcher.tsx`, `mail/message-card.tsx`) before choosing new values.
  - **Never sluggish:** a click shows something at once (a pressed state, the change itself, a spinner only for what waits on the server). Nothing typed or clicked waits for an animation. What's on screen stays while new data loads, and a late answer never replaces a newer one. No layout jumps.
  - **Everything clickable** has hover, focus and pressed states, red when it destroys. A short task opens next to what it's about with `PopoverSheet`: a popover, a sheet on a phone.
  - **Reduced motion is respected:** `MotionConfig reducedMotion="user"`, and `useReducedMotion()` for heights, which it doesn't cover.
- **Pages load, views draw.** A page in `src/app/pages/` reads the database and the request, then renders a view (`views.tsx` in its folder) that only draws its props, so stories can show it. Splitting a page moves its markup unchanged, and `npm run compare-pages` must show every page identical to `dev`.
- **No secrets, account IDs or deployment-specific domains in this repository.** `apps/mail/wrangler.jsonc` stays a template, and `.dev.vars` is never committed.
- **`apps/mail/wrangler.jsonc` merges with people's settings**, so a release is one `git pull`. Keep it in the layout Wrangler writes (`npm run config:format` after editing; a test checks it). Don't touch the lines people change (those marked ◆, and the names of the database and bucket) or the lines next to them without a reason; a new variable goes at the top of `vars`, not the end.

## Tests
- **A change in behaviour comes with tests** that fail without it and pass with it, in `apps/mail/test/` (the built Worker in Miniflare, see `test/harness.mjs`). Add cases to the file for the area, or a new `test/<area>.test.mjs`.
- **Access is always tested.** Anything read or written per person or per mailbox has cases where someone without access (another member, another mailbox, a signed-out visitor, an API key without the grant) gets nothing, and the database is unchanged.
- API keys and `/api/v1`: `test/api-access.test.mjs`. MCP and `/oauth/*`: `test/mcp.test.mjs`. Sign-in, sessions, two-step verification and `/setup`: `test/auth.test.mjs`.
- CI ([test.yml](.github/workflows/test.yml)) runs the types, `npm test` and the docs build on every push to a pull request, and an automatic review ([review.yml](.github/workflows/review.yml)) comments on the diff. Merge only with CI green.

## Before opening a pull request
Open it against `dev` (see Branches) and fill in the [template](.github/pull_request_template.md): what and why, what you'll see (screenshots for anything on screen), how it was tested, and its checklist. Title it `Area: what changes` (`Composer: formatted messages`). Release work has fixed titles: `Version x.y.z` (the version pull request into `dev`), `Release x.y.z` (the promotion into `main`), `Fix: …` (a hotfix into `main`) and `Sync main into dev after x.y.z`.

A security fix that would show a hole before it's deployed is prepared in a private fork from a GitHub security advisory, then merged, released and published together.

From `apps/mail`: `npx tsc --noEmit`, `npm run build` and `npm test` pass, and the change is tried locally (`npm run db:migrate:local`, `npm run dev`). If you changed `apps/docs`, its `npm run build` passes too.

`npm test` runs the built Worker locally against a throwaway database and checks that API keys reach exactly the mailboxes their grants allow, on every `/api/v1` endpoint. A change to API keys or the API adds its cases there (`apps/mail/test/api-access.test.mjs`). It also runs the MCP endpoint and its OAuth sign-in end to end (`apps/mail/test/mcp.test.mjs`): a change to either adds its cases there.
