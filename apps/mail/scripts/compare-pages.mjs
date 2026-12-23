/*
 * Checks that a change leaves the pages exactly as they were: builds this tree and a base
 * (origin/dev by default), renders the same pages from the same made-up data in both, and
 * compares the HTML. Run it when splitting a page into a loader and a view.
 *
 *   npm run compare-pages               # against where this branch left origin/dev
 *   npm run compare-pages -- main       # against another branch, tag or commit
 *
 * The base is the last commit this branch shares with that ref (fetched first when it's a remote
 * branch), so what others merged since doesn't count as a difference. It's built once per commit in
 * .compare-pages/ at the repository root (a git worktree, ignored by git; not under node_modules,
 * where Vite would treat the source as a dependency). The rendered pages are kept there too, to
 * look at when something differs.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Response as WorkerResponse } from "miniflare";
import { BASE, q, sha256, startWorker } from "../test/harness.mjs";

const APP = resolve(import.meta.dirname, "..");
const ref = process.argv[2] ?? "origin/dev";

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" }).trim();
const step = (s) => console.log(`\n» ${s}`);
/** Builds a tree with its own Vite (not whichever `vite` comes first on PATH). */
const build = (app) => run(join(app, "node_modules/.bin/vite"), ["build"], app);

/** The repository, and where the app is in it: apps/mail/ here, the top of a copy made by the Deploy button. */
const ROOT = resolve(run("git", ["rev-parse", "--show-toplevel"], APP));
const APP_IN_ROOT = run("git", ["rev-parse", "--show-prefix"], APP);
const CACHE = join(ROOT, ".compare-pages");

/* ---------- Builds ---------- */

const [remote, ...branch] = ref.split("/");
if (branch.length && run("git", ["remote"], ROOT).split("\n").includes(remote)) {
  try {
    run("git", ["fetch", "--quiet", remote, branch.join("/")], ROOT);
  } catch {
    console.warn(`Couldn't fetch ${ref}: comparing with the copy fetched last.`);
  }
}
let sha;
try {
  sha = run("git", ["rev-parse", "--short", run("git", ["merge-base", "HEAD", ref], ROOT)], ROOT);
} catch {
  console.error(`There's no ${ref} to compare with here. Name a branch, tag or commit: npm run compare-pages -- main`);
  process.exit(2);
}
const baseRoot = join(CACHE, `base-${sha}`);
const baseApp = join(baseRoot, APP_IN_ROOT);
/** Written once the base is built, so a build that failed or was stopped is done again. */
const built = join(baseRoot, ".built");
if (!existsSync(built)) {
  step(`Building ${ref} (${sha}) in ${baseRoot}`);
  rmSync(baseRoot, { recursive: true, force: true });
  run("git", ["worktree", "prune"], ROOT);
  run("git", ["worktree", "add", "--detach", baseRoot, sha], ROOT);
  // A copy made by the Deploy button holds neither pnpm's lockfile nor its workspace settings: npm there.
  if (existsSync(join(baseRoot, "pnpm-lock.yaml"))) run("pnpm", ["install", "--frozen-lockfile"], baseRoot);
  else run("npm", existsSync(join(baseApp, "package-lock.json")) ? ["ci"] : ["install", "--no-package-lock"], baseApp);
  build(baseApp);
  writeFileSync(built, "");
  // Each base is a whole checkout and install: keep only this one.
  for (const old of readdirSync(CACHE).filter((d) => d.startsWith("base-") && d !== `base-${sha}`)) rmSync(join(CACHE, old), { recursive: true, force: true });
  run("git", ["worktree", "prune"], ROOT);
} else step(`${ref} (${sha}) already built`);

step("Building this tree");
build(APP);

/* ---------- Pages ---------- */

/** The made-up data both builds render: two domains, a turned-off mailbox, mail in each folder, an admin, a member and someone with no mailbox. */
function seed() {
  const t = 1795000000000; // fixed, so dates read the same in both
  const rows = [
    `INSERT INTO domains (id, name, active, created_at) VALUES ('dA', 'alpha.test', 1, ${t});`,
    `INSERT INTO domains (id, name, active, created_at) VALUES ('dB', 'beta.test', 1, ${t});`,
    `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mA1', 'one@alpha.test', 'One', 1, ${t});`,
    `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mA2', 'two@alpha.test', 'Two', 0, ${t});`,
    `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mB1', 'one@beta.test', 'Beta', 1, ${t});`,
  ];
  for (const [id, email, role, mailboxes] of [["uAdmin", "admin@alpha.test", "admin", []], ["uMember", "member@alpha.test", "member", ["mA1"]], ["uNobody", "nobody@beta.test", "member", []]]) {
    rows.push(`INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (${q(id)}, ${q(email)}, ${q(id)}, 'x', ${q(role)}, ${t});`);
    rows.push(`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(`session-${id}`))}, ${q(id)}, ${Date.now() + 3600e3}, ${t});`);
    for (const mb of mailboxes) rows.push(`INSERT INTO mailbox_members (mailbox_id, user_id) VALUES (${q(mb)}, ${q(id)});`);
  }
  // An AI assistant asking to connect.
  rows.push(`INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES ('client1', 'Made-up assistant', '["https://assistant.test/back"]', ${t});`);
  // Keys (one revoked), an assistant of an admin's and one of a member's, on mailboxes and on a list; the member has two-step on.
  rows.push(`INSERT INTO lists (id, name, created_at, updated_at) VALUES ('l1', 'Made-up list', ${t}, ${t});`);
  // A second list with fields and 60 people (two pages) in every status, some also on the first, and a draft campaign to it.
  rows.push(`INSERT INTO senders (id, email, name, domain, status, created_at, updated_at) VALUES ('s1', 'news@alpha.test', 'News', 'alpha.test', 'verified', ${t}, ${t});`);
  // More senders: one that isn't verified, a mailbox's own; and addresses nothing is sent to, over two pages.
  rows.push(`INSERT INTO senders (id, email, name, domain, status, dns, created_at, updated_at) VALUES ('s2', 'later@beta.test', '', 'beta.test', 'pending', '[{"kind":"dmarc","type":"TXT","name":"_dmarc.beta.test","value":"v=DMARC1; p=none;","status":"recommended"}]', ${t}, ${t});`);
  rows.push(`INSERT INTO senders (id, email, name, domain, status, for_mailbox, created_at, updated_at) VALUES ('s3', 'one@alpha.test', 'One', 'alpha.test', 'verified', 1, ${t}, ${t});`);
  for (let i = 0; i < 60; i++)
    rows.push(`INSERT INTO do_not_send (email, reason, detail, created_at) VALUES ('stop_${i}@people.test', ${q(["bounce", "complaint", "manual"][i % 3])}, ${q(i % 2 ? `why ${i}` : "")}, ${t + Math.floor(i / 2)});`);
  rows.push(`INSERT INTO lists (id, name, description, confirm, sender_id, created_at, updated_at) VALUES ('l2', 'another list', 'About this list', 1, 's1', ${t}, ${t});`);
  [["company", "Company", "text"], ["size", "Size", "number"], ["since", "Since", "date"]].forEach(([key, label, type], i) =>
    rows.push(`INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l2', ${q(key)}, ${q(label)}, ${q(type)}, ${2 - i});`),
  );
  for (let i = 0; i < 60; i++) {
    const status = ["subscribed", "subscribed", "pending", "unsubscribed", "bounced"][i % 5];
    const at = t + Math.floor(i / 2) * 1000; // two at a time joined together, so ties are ordered too
    rows.push(`INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at) VALUES ('p${i}', 'person${i}@people.test', ${q(i % 3 ? `Per_son ${i}` : "")}, ${q(i % 4 ? "100%" : "")}, ${q(i % 2 ? "fr" : null)}, ${q(JSON.stringify(i % 2 ? { company: `Company ${i}`, size: i } : {}))}, ${at}, ${at});`);
    for (const list of i % 10 ? ["l2"] : ["l1", "l2"])
      rows.push(`INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, left_at, left_via, created_at, updated_at) VALUES (${q(list)}, 'p${i}', ${q(status)}, 'import', ${q(status === "pending" ? null : at)}, ${q(status === "unsubscribed" ? at : null)}, ${q(status === "unsubscribed" ? "link" : null)}, ${at}, ${at});`);
  }
  rows.push(`INSERT INTO campaigns (id, number, name, sender_id, created_at, updated_at) VALUES ('c1', 1, 'Made-up campaign', 's1', ${t}, ${t});`);
  rows.push(`INSERT INTO campaign_lists (campaign_id, list_id) VALUES ('c1', 'l2');`);
  rows.push(`INSERT INTO campaign_versions (campaign_id, language, subject, html, text, updated_at) VALUES ('c1', 'en', 'Hello', '<p>Hello {{company}}</p>', 'Hello {{company}}', ${t});`);
  // More campaigns, two pages of them, in every status: with people sent and waiting in two languages, opens, replies, conditions, and saved templates.
  const statuses = ["draft", "scheduled", "sending", "paused", "done", "cancelled"];
  for (let i = 2; i <= 31; i++) {
    const [id, status, at] = [`c${i}`, statuses[i % 6], t + Math.floor(i / 2) * 1000];
    rows.push(`INSERT INTO campaigns (id, number, name, sender_id, reply_mailbox_id, header_image, track_opens, status, batch_size, interval_minutes, scheduled_at, started_at, next_batch_at, stopped_reason, replies, created_at, updated_at)
      VALUES (${q(id)}, ${i}, 'Campaign ${i}', ${q(["s1", "s2", "s3", null][i % 4])}, ${q([null, "mA1", "mB1"][i % 3])}, ${q(i % 5 ? "" : "https://images.test/top.png")}, ${i % 2}, ${q(status)}, ${i % 4 ? "NULL" : 20}, ${i % 4 ? "NULL" : 30},
        ${status === "scheduled" ? 4000000000000 : "NULL"}, ${status === "draft" ? "NULL" : at}, ${["scheduled", "sending"].includes(status) ? 4000000000000 : "NULL"}, ${q(status === "paused" ? "not_connected" : null)}, ${i % 3}, ${at}, ${at});`);
    for (const list of i % 7 ? ["l2"] : ["l1", "l2"]) rows.push(`INSERT INTO campaign_lists (campaign_id, list_id) VALUES (${q(id)}, ${q(list)});`);
    for (const language of i % 2 ? ["fr", "en"] : ["en"]) rows.push(`INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at) VALUES (${q(id)}, ${q(language)}, 'Subject ${i} ${language}', 'Preview', '<p>Hello</p>', 'Hello', 'Go', 'https://example.test/go', ${at});`);
    if (i % 3 === 0) rows.push(`INSERT INTO campaign_conditions (campaign_id, position, field, operator, value) VALUES (${q(id)}, 0, 'company', 'contains', '"company"'), (${q(id)}, 1, 'size', 'more', '"10"');`);
    if (status === "draft") continue;
    for (let p = 0; p < 10; p++) {
      const outcome = status === "scheduled" ? "waiting" : ["sent", "sent", "waiting", "failed", "skipped", "unknown", "sending", "cancelled"][(p + i) % 8];
      rows.push(`INSERT INTO campaign_sends (campaign_id, subscriber_id, list_id, status, language, message_id, position, opened_at, open_count) VALUES (${q(id)}, 'p${p}', 'l2', ${q(outcome)}, ${q(outcome === "sent" ? (p % 2 && i % 2 ? "fr" : "en") : null)}, 'm-${i}-${p}', ${p}, ${outcome === "sent" && p % 3 ? at : "NULL"}, ${p % 3});`);
    }
    for (let r = 0; r < 12; r++)
      rows.push(`INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, from_name, to_json, cc_json, bcc_json, subject, snippet, date, created_at, campaign_id, campaign_subscriber_id) VALUES ('reply-${i}-${r}', 'mB1', 'reply-${i}-${r}', ${q(r % 5 ? "archive" : "trash")}, 'in', 'person${r}@people.test', ${q(r % 2 ? "Someone" : "")}, '[]', '[]', '[]', 'Re: ${i} ${r}', '', ${at + r}, ${at + r}, ${q(id)}, ${q(r % 4 ? `p${r}` : null)});`);
  }
  // Blocked and trusted senders for two mailboxes, a mailbox shared with contacts viewers, and an assistant on a mailbox.
  for (const [id, mailbox, sender, kind] of [["r1", "mA1", "spam@bad.test", "block"], ["r2", "mA1", "@friends.test", "allow"], ["r3", "mB1", "other@bad.test", "block"], ["r4", "mA1", "late@bad.test", "block"]])
    rows.push(`INSERT INTO sender_rules (id, mailbox_id, sender, kind, created_at) VALUES (${q(id)}, ${q(mailbox)}, ${q(sender)}, ${q(kind)}, ${t + Number(id[1])});`);
  rows.push(`UPDATE mailboxes SET contacts_for = 'people' WHERE id = 'mB1';`, `INSERT INTO contact_viewers (mailbox_id, user_id) VALUES ('mB1', 'uMember');`);
  for (const [id, name] of [["tpl1", "zebra template"], ["tpl2", "Another template"]]) rows.push(`INSERT INTO campaign_templates (id, name, created_at, updated_at) VALUES (${q(id)}, ${q(name)}, ${t}, ${t});`);
  for (const [id, owner, revoked] of [["k1", null, null], ["k2", null, t], ["a1", "uAdmin", null], ["a2", "uMember", null]]) {
    rows.push(`INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at, revoked_at, user_id, client_id) VALUES (${q(id)}, ${q(`Key ${id}`)}, 'gm_test', ${q(id)}, '', ${t}, ${q(revoked)}, ${q(owner)}, ${q(owner && "client1")});`);
    rows.push(`INSERT INTO api_key_grants (key_id, target_type, target_id, can_read, can_organize, can_send) VALUES (${q(id)}, 'mailbox', 'mA1', 1, 0, 1);`);
    rows.push(`INSERT INTO api_key_list_grants (key_id, list_id, can_read, can_write) VALUES (${q(id)}, 'l1', 1, 0);`);
  }
  rows.push(`UPDATE users SET mfa_secret = 'AAAA', mfa_enabled_at = ${t} WHERE id = 'uMember';`);
  for (const [code, used] of [["c1", null], ["c2", null], ["c3", t]]) rows.push(`INSERT INTO mfa_recovery_codes (user_id, code_hash, used_at) VALUES ('uMember', ${q(code)}, ${q(used)});`);
  // A webhook that works, one that fails, and one turned off, for one mailbox, that was never sent anything.
  for (const [id, mailbox, active, statuses] of [["h1", null, 1, ["success", "success"]], ["h2", "mA1", 1, ["success", "failed", "pending"]], ["h3", "mB1", 0, []]]) {
    const at = t + Number(id[1]);
    rows.push(`INSERT INTO webhooks (id, name, url, secret, mailbox_id, events, active, created_at) VALUES (${q(id)}, ${q(`Hook ${id}`)}, ${q(`https://hooks.test/${id}`)}, ${q(`secret-${id}`)}, ${q(mailbox)}, 'message.received,message.sent', ${active}, ${at});`);
    statuses.forEach((status, i) => rows.push(`INSERT INTO webhook_deliveries (id, webhook_id, event, payload, status, attempts, last_status, last_error, created_at) VALUES (${q(`d-${id}-${i}`)}, ${q(id)}, 'message.received', '{}', ${q(status)}, ${i + 1}, ${status === "success" ? 200 : 500}, ${q(status === "success" ? null : "made-up error")}, ${at + i});`));
  }
  rows.push("INSERT INTO api_key_grants (key_id, target_type, target_id, can_read, can_organize, can_send) VALUES ('a1', 'domain', 'dB', 1, 1, 0);");
  // The member's drafts (a new message with a file, a reply, one deleted from the list), device, rule and muted conversation.
  for (const [id, thread, deleted] of [["dr1", null, null], ["dr2", "t0", null], ["dr3", null, t]])
    rows.push(`INSERT INTO drafts (id, mailbox_id, user_id, mode, original_id, thread_id, to_text, subject, body, created_at, updated_at, deleted_at) VALUES (${q(id)}, 'mA1', 'uMember', ${q(thread && "reply")}, ${q(thread && "m0")}, ${q(thread)}, 'someone@elsewhere.test', ${q(`Draft ${id}`)}, 'Not sent yet', ${t}, ${t + (thread ? 1 : 0)}, ${q(deleted)});`);
  rows.push(`INSERT INTO draft_files (id, draft_id, filename, content_type, size, r2_key, created_at) VALUES ('f1', 'dr1', 'notes.txt', 'text/plain', 5, 'drafts/mA1/dr1/f1', ${t});`);
  rows.push(`INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, label, active, created_at, last_error) VALUES ('p1', 'uMember', 'https://push.test/1', 'x', 'x', 'Chrome · Android', 0, ${t}, 'made-up error');`);
  rows.push(`INSERT INTO notification_prefs (user_id, preview, quiet_start, quiet_end, time_zone, updated_at) VALUES ('uMember', 0, 1320, 420, 'Europe/Paris', ${t});`);
  rows.push(`INSERT INTO notification_rules (user_id, mailbox_id, mode, senders, keywords, replies, updated_at) VALUES ('uMember', 'mA1', 'important', 'boss@elsewhere.test', 'invoice', 0, ${t});`);
  rows.push(`INSERT INTO muted_threads (user_id, mailbox_id, thread_id, created_at) VALUES ('uMember', 'mA1', 't0', ${t});`);
  // An admin whose password was right and whose two-step code is still due.
  rows.push(`INSERT INTO login_challenges (id, user_id, next, expires_at) VALUES (${q(sha256("challenge-uAdmin"))}, 'uAdmin', '/', ${Date.now() + 600e3});`);
  const mail = [["mA1", "inbox", 0], ["mA1", "inbox", 0], ["mA1", "inbox", 1], ["mA1", "archive", 0], ["mA1", "spam", 0], ["mA1", "sent", 1], ["mB1", "inbox", 0]];
  mail.forEach(([mb, folder, read], i) =>
    rows.push(
      `INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, from_name, to_json, subject, snippet, text_body, is_read, date, created_at)
       VALUES ('m${i}', ${q(mb)}, 't${i}', ${q(folder)}, ${q(folder === "sent" ? "out" : "in")}, 'sender@elsewhere.test', 'Sender', '[]', 'Subject ${i}', 'hi', 'Body ${i}', ${read}, ${t - i * 1000}, ${t});`,
    ),
  );
  return rows.join("\n");
}

/** Nothing is fetched from the internet, so an answer that changes (DNS, a new version) isn't a difference between the two. */
const outbound = () => new WorkerResponse("{}");

const session = (user) => ({ Cookie: `kb_session=session-${user}` });

/** What the made-up assistant sends people to. */
const consent = `/oauth/authorize?${new URLSearchParams({
  response_type: "code", client_id: "client1", redirect_uri: "https://assistant.test/back", state: "s",
  code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256",
})}`;

const french = { "Accept-Language": "fr" };

/**
 * Who opens which page, on which data. A page must answer 200; write the status in front when it
 * shouldn't ("303 /setup"), so a page that starts redirecting fails instead of comparing two redirects.
 * "POST /login email=…" sends a form: errors come back on the page that was posted to.
 * Add a page here when you split it.
 */
const SCENARIOS = {
  admin: {
    headers: session("uAdmin"),
    pages: [
      "/mb/mA1/inbox", "/mb/mA1/sent", "/mb/mA1/archive", "/mb/mA1/spam", "/mb/mA1/trash", "/mb/mA1/settings",
      "/mb/mA1/compose", "/mb/mA1/thread/t0?f=inbox", "/mb/mA2/inbox", "/mb/mB1/inbox", "/mb/mA1/inbox?q=Subject",
      "/admin", "/admin/users", "/admin/api", "/admin/api/keys", "/admin/api/assistants", "/admin/api/webhooks", "/admin/webhooks/h1", "/admin/webhooks/h2", "/admin/webhooks/h3", "404 /admin/webhooks/nope",
      "/admin/domains/dA", "404 /admin/domains/nope", "/admin/mailboxes/mA1", "/account/security", "404 /mb/nope/inbox", "404 /nope", consent, "/oauth/authorize?client_id=nope",
      "/lists", "/lists/l1", "/lists/l2", "/lists/l2?page=2", "/lists/l2?page=9", "/lists/l2?status=pending", "/lists/l2?q=100%25", "/lists/l2?q=r_s&status=subscribed", "/lists/l2?q=nobody", "404 /lists/nope",
      "/lists/l1/export.csv", "/lists/l2/export.csv", "404 /lists/nope/export.csv", "/campaigns", "/campaigns?page=2", "/campaigns?page=9", "/campaigns/c1", "404 /campaigns/nope", ...Array.from({ length: 12 }, (_, i) => `/campaigns/c${i + 2}`),
      "/campaigns/settings", "/campaigns/settings/senders", "/campaigns/settings/do-not-send", "/campaigns/settings/do-not-send?page=2", "/campaigns/settings/do-not-send?q=stop_5", "/campaigns/settings/do-not-send?q=nobody", "/campaigns/settings/sending",
      "/admin/mailboxes", "/admin/mailboxes/mA1/sending", "/admin/mailboxes/mB1", "/admin/mailboxes/mB1/sending",
      "/admin/mailboxes/mA1/access", "/admin/mailboxes/mB1/access", "/admin/mailboxes/mA1/signature", "/admin/mailboxes/mA2", "404 /admin/mailboxes/nope",
      "/mb/mA1/settings/blocked", "/mb/mA1/settings/trusted", "/mb/mB1/settings/blocked", "/account/notifications", "/admin/domains/dB",
    ],
  },
  adminFrench: {
    headers: { ...session("uAdmin"), ...french },
    pages: ["/mb/mA1/inbox", "/mb/mA1/settings", "/admin", "/account/security", "404 /nope", consent, "/lists", "/lists/l2", "/campaigns", "/campaigns/c4", "/campaigns/c5"],
  },
  member: {
    headers: session("uMember"),
    pages: ["/mb/mA1/inbox", "/mb/mA1/drafts", "/mb/mA1/thread/t0?f=inbox", "/mb/mA1/compose?draft=dr1", "/mb/mA1/settings", "/mb/mA1/settings/blocked", "/mb/mA1/settings/trusted", "403 /mb/mB1/settings/blocked", "404 /mb/nope/settings", "/account/security", "/account/notifications", "403 /admin", "403 /mb/mB1/inbox", "403 /lists", "403 /lists/l2", "403 /campaigns", "403 /campaigns/c2", "403 /campaigns/settings/senders", "403 /campaigns/settings/do-not-send"],
  },
  /** Signed in, with no mailbox to open. */
  noMailbox: { headers: session("uNobody"), pages: ["303 /", "/no-mailbox"] },
  signedOut: {
    pages: [
      "/login", "/login?err=signin_timeout&next=/mb", "401 POST /login email=nobody@alpha.test&password=wrong&next=/mb",
      "303 /setup", "303 /login/verify", "303 /mb/mA1/inbox", "/l/l1", "/l/l2", "404 /l/nope",
    ],
  },
  signedOutFrench: { headers: french, pages: ["/login", "401 POST /login email=nobody@alpha.test&password=wrong"] },
  /** The password was right; the two-step code is due. */
  codeDue: { headers: { Cookie: "kb_mfa=challenge-uAdmin" }, pages: ["/login/verify", "401 POST /login/verify code=000000"] },
  codeDueFrench: { headers: { Cookie: "kb_mfa=challenge-uAdmin", ...french }, pages: ["/login/verify"] },
  /** A new instance: nobody has an account yet. */
  firstRun: {
    empty: true,
    bindings: { SETUP_TOKEN: "made-up" },
    pages: [
      "/setup", "403 POST /setup token=wrong&name=Ada&email=ada@alpha.test&password=long-enough",
      "400 POST /setup token=made-up&name=Ada&email=ada@alpha.test&password=short", "303 /login",
    ],
  },
  firstRunFrench: { empty: true, bindings: { SETUP_TOKEN: "made-up" }, headers: french, pages: ["/setup"] },
  firstRunNoToken: { empty: true, pages: ["/setup"] },
};

const PAGES = Object.entries(SCENARIOS).flatMap(([who, { pages }]) =>
  pages.map((p) => {
    const [, status, post, path, form] = p.match(/^(?:(\d{3}) )?(POST )?(\S+)(?: (.*))?$/);
    const name = `${who}_${[post, path, form].join("").replace(/[^\w]+/g, "_")}`.replace(/_+/g, "_").replace(/_$/, "");
    return { who, path, body: post && new URLSearchParams(form), status: Number(status ?? 200), name: `${name.slice(0, 100)}.html` };
  }),
);

/** Removes what differs between any two builds or requests, so only real changes are left. */
const normalize = (html, root, version) =>
  html
    .replace(/nonce="[^"]*"/g, 'nonce=""') // new on every request
    // Page data is cut into chunks of a fixed size, so a path can be split in two: join them first.
    .replaceAll('")</script><script nonce="">(self.__FLIGHT_DATA||=[]).push("', "")
    .replaceAll(root, "<root>") // dev builds write source paths into the page data
    .replace(version, "<version>") // the version admins see, with or without "+dev"
    .replace(/\/assets\/[\w.-]+?-[\w-]{8}\.(js|css)/g, "/assets/<hashed>.$1"); // build hashes

/** Matches the version in a tree's package.json, as its build writes it. */
function versionOf(app) {
  const { version } = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
  return new RegExp(`(?<![\\w.])${version.replace(/[.+]/g, "\\$&")}(\\+dev)?(?![\\w.+-])`, "g");
}

/**
 * Renders every page from a tree's built Worker, started from inside that tree. Miniflare names
 * the Worker's modules relative to the current folder: from outside, the names start with "../"
 * and workerd refuses to start ("internal error").
 */
async function render(app, root, out) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  process.chdir(app);
  const version = versionOf(app);
  for (const [who, { headers = {}, empty, bindings }] of Object.entries(SCENARIOS)) {
    const { mf, request } = await startWorker(empty ? "" : seed(), { app, bindings, outbound });
    try {
      for (const page of PAGES.filter((p) => p.who === who)) {
        const { path, body } = page;
        const r = await request(path, body ? { method: "POST", body: String(body), headers: { ...headers, Origin: BASE, "Content-Type": "application/x-www-form-urlencoded" } } : { headers });
        writeFileSync(join(out, page.name), `${r.status} ${r.headers.get("location") ?? ""}\n${normalize(await r.text(), root, version)}`);
      }
    } finally {
      await mf.dispose();
    }
  }
}

step("Rendering the pages");
const baseOut = join(CACHE, "pages/base");
const headOut = join(CACHE, "pages/this");
await render(baseApp, baseRoot, baseOut);
await render(APP, ROOT, headOut);

/* ---------- Comparison ---------- */

const read = (dir, { name }) => readFileSync(join(dir, name), "utf8");
const statusOf = (html) => Number(html.slice(0, 3));
let same = 0;
const details = [];

console.log();
for (const page of PAGES) {
  const a = read(baseOut, page);
  const b = read(headOut, page);
  const wrong = [[ref, a], ["this", b]].filter(([, html]) => statusOf(html) !== page.status);
  if (wrong.length) {
    // Two redirects are the same whatever the page draws: that's not a comparison.
    for (const [where, html] of wrong) details.push(`${page.name}: expected ${page.status}, ${where} answered ${html.split("\n", 1)[0].trim()}`);
  } else if (a !== b) {
    let i = 0;
    while (a[i] === b[i]) i++;
    details.push(`${page.name}, first difference:\n  ${ref}: …${a.slice(Math.max(0, i - 120), i + 120)}…\n  this: …${b.slice(Math.max(0, i - 120), i + 120)}…`);
  } else same++;
  console.log(`${wrong.length ? "✗ status   " : a !== b ? "✗ differs  " : "✓ identical"}  ${statusOf(b)}  ${page.name}`);
}
for (const d of details) console.log(`\n${d}`);
console.log(`\n${same} of ${PAGES.length} pages identical to ${ref} (${sha}). Pages kept in ${join(CACHE, "pages")}.`);
process.exit(details.length ? 1 : 0);
