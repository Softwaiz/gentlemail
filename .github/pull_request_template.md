<!--
Thanks for contributing! CONTRIBUTING.md explains each box below.
Title: "Area: what changes", for example "Composer: formatted messages" or "Docs: a social card for the MCP page".
Base branch: dev. Only a hotfix goes into main.
A new feature needs an agreed Feature proposal issue first; link it below.
Release work has fixed titles: "Version x.y.z" (into dev), "Release x.y.z" (dev into main),
"Fix: …" (hotfix into main), "Sync main into dev after x.y.z". See Branches and Releases in AGENTS.md.
-->

## What and why
<!-- What changes for the people using or running GentleMail, and why. -->

Closes #<!-- issue number; a feature links its agreed proposal -->

## What you'll see
<!-- Screenshots for anything on screen (computer and phone), or the API/MCP request and answer. -->


## Tests
<!--
Which test files you added to or changed, and what each new case proves.
Tests are required for any change in behaviour: they fail without your change and pass with it.
If it reads or writes anything per person or per mailbox, list the cases where someone without access gets nothing.
-->
- `apps/mail/test/…`:
- Access cases (who must be refused):
- Tried by hand:

## Checklist
<!-- Tick what's done. A box you can't tick gets a line saying why. -->
- [ ] Against `dev` (a hotfix: against `main`, then a sync pull request into `dev`)
- [ ] A feature: its proposal issue was agreed before work started (linked above)
- [ ] **Tests** added or changed for what this changes, including access: someone without access gets nothing ([how](../blob/dev/CONTRIBUTING.md#tests-are-required))
- [ ] A change to API keys or the API adds cases to `test/api-access.test.mjs`; to MCP or `/oauth/*`, to `test/mcp.test.mjs`; to sign-in, to `test/auth.test.mjs`
- [ ] From `apps/mail`: `npx tsc --noEmit` and `npm test` pass, and it was tried locally
- [ ] Writes go through a `serverAction` that checks access itself; reads through a `serverQuery`
- [ ] Plain SQL with bound parameters, at most 100 bound values per query
- [ ] A schema change is a new numbered migration, never an edit to a released one
- [ ] Every word on screen comes from a translation key, with its French (`npm run i18n`)
- [ ] A new or changed screen or component has its stories (`npm run storybook`); a page split into a view shows `npm run compare-pages` identical
- [ ] Lines under **Unreleased** in [CHANGELOG.md](../blob/dev/CHANGELOG.md) (Added / Changed / Fixed / Security / Removed, plus **Upgrading** for a migration or a manual step), or no line because nobody would notice
- [ ] Docs updated for what people see or do (`apps/docs` builds), or nothing in the docs changes
- [ ] No secrets, account IDs or deployment-specific domains
