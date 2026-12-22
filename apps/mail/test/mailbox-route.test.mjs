/*
 * Mail from a mailbox set to Amazon SES (PRD 29): sent through SES, through Cloudflare when SES can't, through
 * neither when SES refuses the message or a recipient is on the do-not-send list. Amazon SES is faked.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { Response as WorkerResponse } from "miniflare";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";
import { buildMailboxMime } from "../src/lib/mime.ts";
import { routeFailure } from "../src/lib/send/errors.ts";

const ADMIN = "session-route-admin", MEMBER = "session-route-member", KEY = "gm_route_test_key";
const SETTINGS_KEY = "s".repeat(64);
let mf, db, request, sent, answer;
let asked = [], identity, exists, refuseDelete, refuseMailFrom, down, gone, meanwhile;
const TOKENS = ["tokenone", "tokentwo"];
const pendingIdentity = { VerifiedForSendingStatus: false, DkimAttributes: { Status: "PENDING", Tokens: TOKENS } };
const verifiedIdentity = { VerifiedForSendingStatus: true, DkimAttributes: { Status: "SUCCESS", Tokens: TOKENS } };

const json = (body, status = 200, type) => WorkerResponse.json(body, { status, headers: type ? { "x-amzn-errortype": type } : {} });
/** Makes fetch() throw in the Worker, as a connection that breaks does: a redirect it can't follow. */
const broken = () => new WorkerResponse(null, { status: 302, headers: { Location: "nowhere:x" } });
const refuse = (status, type, message) => () => json({ message }, status, type);
async function aws(req) {
  await meanwhile?.(req);
  if (down) return broken();
  const url = new URL(req.url);
  asked.push(`${req.method} ${url.pathname}`);
  if (url.host.startsWith("sts.")) return new WorkerResponse("<Account>123456789012</Account>");
  if (url.pathname.startsWith("/v2/email/identities")) {
    if (refuseMailFrom && url.pathname.endsWith("/mail-from")) return json({ message: "slow down" }, 429, "TooManyRequestsException");
    if (gone && req.method === "POST") gone = false;
    else if (gone) return json({ message: "no such identity" }, 404, "NotFoundException");
    if (!identity) return json({ message: "down" }, 503, "ServiceUnavailable");
    if (req.method === "DELETE" && refuseDelete) return json({ message: "no" }, 403, "AccessDeniedException");
    if (req.method === "POST" && exists) return json({ message: "exists" }, 400, "AlreadyExistsException");
    return json(req.method === "GET" ? identity : {});
  }
  if (url.pathname === "/v2/email/outbound-emails") {
    const body = JSON.parse(await req.text());
    sent.push({ ...body, mime: Buffer.from(body.Content.Raw.Data, "base64").toString() });
    return answer(sent.length);
  }
  if (url.pathname === "/v2/email/account") return json({ ProductionAccessEnabled: true, SendingEnabled: true, SendQuota: { Max24HourSend: 50000, MaxSendRate: 14, SentLast24Hours: 0 } });
  return json({});
}

const t = Date.now();
const seed = [
  ...[["u1", "admin", ADMIN], ["u2", "member", MEMBER]].flatMap(([id, role, session]) => [
    `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('${id}', '${id}@alpha.test', 'U', 'x', '${role}', ${t});`,
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(session))}, '${id}', ${t + 3600e3}, ${t});`,
  ]),
  `INSERT INTO domains (id, name, active, created_at) VALUES ('d1', 'alpha.test', 1, ${t});`,
  ...["ses", "cf"].map((n) => `INSERT INTO mailboxes (id, address, display_name, signature, active, created_at) VALUES ('${n}', '${n}@alpha.test', 'Box ${n}', '', 1, ${t});`),
  `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('ses', 'u2');`,
  `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at) VALUES ('k1', 'k1', 'gm_test', ${q(sha256(KEY))}, '', ${t});`,
  ...["ses", "cf"].map((n) => `INSERT INTO api_key_grants (key_id, target_type, target_id, can_read, can_organize, can_send) VALUES ('k1', 'mailbox', '${n}', 1, 0, 1);`),
].join("\n");

async function call(file, name, args, session = ADMIN, path = "/admin/mailboxes") {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`${path}?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
    method: "POST",
    headers: { ...(session && { Cookie: `kb_session=${session}` }), Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
    body: await multipart.arrayBuffer(),
  });
  if (res.status !== 200) return { status: res.status };
  return (await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } })).actionResult;
}
const form = (fields) => Object.entries(fields).reduce((f, [k, v]) => (f.append(k, v), f), new FormData());
const setRoute = (id, send_via, session) => call("admin", "setMailboxRoute", [form({ id, send_via })], session);
const connect = () => call("sending", "connectSesAction", [form({ access_key_id: "AKIAEXAMPLEKEY1234", secret_access_key: "secretsecretsecret", region: "eu-west-1" })]);
const routeOf = async (id) => (await db.prepare("SELECT send_via FROM mailboxes WHERE id = ?").bind(id).first()).send_via;
async function send(fields = {}) {
  const res = await request("/api/v1/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "ses@alpha.test", to: "ada@example.org", subject: "Hello", text: "Hi", ...fields }),
  });
  return { status: res.status, body: await res.json() };
}
const stored = (id) => db.prepare("SELECT * FROM messages WHERE id = ?").bind(id).first();
const senders = async () => (await db.prepare("SELECT email FROM senders ORDER BY email").all()).results.map((r) => r.email);
const count = async () => (await db.prepare("SELECT COUNT(*) AS n FROM messages").first()).n;
const page = async (path, session = ADMIN) => (await request(path, { headers: { Cookie: `kb_session=${session}` } })).text();
/** The props a page sent to the browser, in one piece: the page cuts them into chunks anywhere, even inside a word. */
const payload = (html) => [...html.matchAll(/__FLIGHT_DATA\|\|=\[\]\)\.push\(("(?:[^"\\]|\\.)*")\)/g)].map((m) => JSON.parse(m[1])).join("");

before(async () => {
  ({ mf, db, request } = await startWorker(seed, { bindings: { SETTINGS_KEY }, outbound: aws }));
});
after(() => mf?.dispose());

beforeEach(async () => {
  sent = [];
  asked = [];
  identity = verifiedIdentity;
  exists = refuseDelete = refuseMailFrom = down = gone = false;
  meanwhile = undefined;
  answer = () => json({ MessageId: `0102-message-${sent.length}` });
  await db.batch(["DELETE FROM settings", "DELETE FROM senders", "DELETE FROM do_not_send", "DELETE FROM messages", "UPDATE mailboxes SET send_via = 'cloudflare'"].map((s) => db.prepare(s)));
  assert.equal((await connect()).ok, true);
  await db.prepare("INSERT INTO senders (id, email, name, domain, status, dns, identity_created, created_at, updated_at) VALUES ('s1', 'ses@alpha.test', '', 'alpha.test', 'verified', '[]', 1, 1, 1)").run();
});

describe("choosing the route", () => {
  test("an admin sets a mailbox to SES and back; a member or a visitor can't", async () => {
    for (const session of [MEMBER, null]) {
      assert.ok([303, 401, 403].includes((await setRoute("ses", "ses", session)).status));
      assert.equal(await routeOf("ses"), "cloudflare");
    }
    assert.equal((await setRoute("ses", "ses")).ok, true);
    assert.deepEqual([await routeOf("ses"), await routeOf("cf")], ["ses", "cloudflare"]);
    assert.equal((await setRoute("ses", "cloudflare")).ok, true);
    assert.equal(await routeOf("ses"), "cloudflare");
  });

  test("not without SES, nor to anything else", async () => {
    assert.equal((await setRoute("ses", "smtp")).ok, false);
    await db.prepare("DELETE FROM settings").run();
    assert.equal((await setRoute("ses", "ses")).ok, false);
    assert.equal(await routeOf("ses"), "cloudflare");
  });

  test("choosing SES makes the address a sender; a second mailbox on the domain needs nothing new at AWS", async () => {
    await db.prepare("DELETE FROM senders").run();
    asked = [];
    identity = pendingIdentity;
    const r = await setRoute("ses", "ses");
    assert.equal(r.ok, true, r.error);
    assert.equal(r.data.status, "pending");
    assert.ok(r.data.records.some((x) => x.name === "tokenone._domainkey.alpha.test"));
    assert.deepEqual(await senders(), ["ses@alpha.test"]);
    assert.ok(asked.includes("POST /v2/email/identities"));
    asked = [];
    identity = verifiedIdentity;
    assert.equal((await setRoute("cf", "ses")).ok, true);
    assert.deepEqual(await senders(), ["cf@alpha.test", "ses@alpha.test"]);
    assert.ok(!asked.includes("POST /v2/email/identities"));
    await setRoute("cf", "ses"); // again: no second one
    assert.equal((await senders()).length, 2);
  });

  test("when SES refuses the sender, the mailbox stays on Cloudflare", async () => {
    await db.prepare("DELETE FROM senders").run();
    identity = null;
    assert.equal((await setRoute("ses", "ses")).ok, false);
    assert.deepEqual([await routeOf("ses"), await senders()], ["cloudflare", []]);
  });

  test("a domain that was in SES before keeps its own MAIL FROM", async () => {
    await db.prepare("DELETE FROM senders").run();
    asked = [];
    exists = true;
    identity = { ...verifiedIdentity, MailFromAttributes: { MailFromDomain: "mail.alpha.test", MailFromDomainStatus: "SUCCESS" } };
    assert.equal((await setRoute("ses", "ses")).ok, true);
    assert.ok(!asked.some((a) => a.endsWith("/mail-from")));
  });

  test("until the DNS records are found Cloudflare sends, without alarm; then SES does by itself", async () => {
    await setRoute("ses", "ses");
    await db.prepare("UPDATE senders SET status = 'pending', checked_at = 1").run();
    identity = verifiedIdentity;
    const first = await send();
    assert.equal((await stored(first.body.id)).fallback_reason, "pending");
    assert.doesNotMatch(await page("/campaigns/settings"), /instead of Amazon SES/);
    for (let i = 0; i < 40 && (await db.prepare("SELECT status FROM senders WHERE id = 's1'").first()).status !== "verified"; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal((await send()).body.sent_via, "ses");
  });

  test("Check again says what SES found; only for admins", async () => {
    await setRoute("ses", "ses");
    await db.prepare("UPDATE senders SET status = 'pending'").run();
    identity = verifiedIdentity;
    assert.ok([401, 403].includes((await call("admin", "checkMailboxSending", ["ses"], MEMBER)).status));
    assert.equal((await db.prepare("SELECT status FROM senders").first()).status, "pending");
    assert.equal((await call("admin", "checkMailboxSending", ["ses"])).data.status, "verified");
  });

  test("a domain that's gone from SES stops counting as verified, and Check again adds it back", async () => {
    await setRoute("ses", "ses");
    gone = true;
    answer = refuse(400, "MessageRejected", "Email address is not verified.");
    const status = async () => (await db.prepare("SELECT status FROM senders WHERE id = 's1'").first()).status;
    assert.equal((await send()).body.sent_via, "cloudflare");
    for (let i = 0; i < 40 && (await status()) === "verified"; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(await status(), "failed");
    identity = pendingIdentity;
    const r = await call("admin", "checkMailboxSending", ["ses"]);
    assert.equal(r.ok, true, r.error);
    assert.equal(r.data.status, "pending");
    assert.ok(asked.includes("POST /v2/email/identities"));
  });

  test("Check again starts over when the domain's MAIL FROM can't be set", async () => {
    await setRoute("ses", "ses");
    gone = refuseMailFrom = true;
    assert.equal((await call("admin", "checkMailboxSending", ["ses"])).ok, false);
    assert.ok(asked.includes("DELETE /v2/email/identities/alpha.test"));
    assert.equal((await db.prepare("SELECT identity_created FROM senders WHERE id = 's1'").first()).identity_created, 0);
  });

  test("a new sender on a domain that's gone from SES adds the domain back", async () => {
    gone = true;
    const r = await setRoute("cf", "ses");
    assert.equal(r.ok, true, r.error);
    assert.ok(asked.includes("POST /v2/email/identities"));
    assert.deepEqual((await db.prepare("SELECT status, identity_created FROM senders ORDER BY email").all()).results, [{ status: "verified", identity_created: 1 }, { status: "verified", identity_created: 1 }]);
  });

  test("a sender on a very long domain can be removed", async () => {
    const domain = "notifications.customer-support.my-long-company-name.test";
    await db.prepare("INSERT INTO senders (id, email, name, domain, status, dns, created_at, updated_at) VALUES ('long', ?, '', ?, 'verified', '[]', 1, 1)").bind(`a@${domain}`, domain).run();
    assert.equal((await call("senders", "removeSenderAction", ["long"])).ok, true);
  });

  test("the sender it makes is marked as the mailbox's, until an admin adds it as a sender", async () => {
    await db.prepare("DELETE FROM senders").run();
    await setRoute("ses", "ses");
    const mark = async () => (await db.prepare("SELECT for_mailbox FROM senders WHERE email = 'ses@alpha.test'").first()).for_mailbox;
    assert.equal(await mark(), 1);
    const add = (session) => call("senders", "createSenderAction", [form({ email: "ses@alpha.test", name: "News" })], session);
    assert.ok([401, 403].includes((await add(MEMBER)).status));
    assert.equal(await mark(), 1);
    assert.equal((await add()).ok, true);
    assert.equal(await mark(), 0);
    assert.equal((await add()).ok, false);
  });

  test("adding one mailbox's address as a sender leaves another mailbox's as its own", async () => {
    await db.prepare("DELETE FROM senders").run();
    await setRoute("ses", "ses");
    await setRoute("cf", "ses");
    assert.equal((await call("senders", "createSenderAction", [form({ email: "ses@alpha.test", name: "News" })])).ok, true);
    assert.deepEqual((await db.prepare("SELECT email, name, for_mailbox FROM senders ORDER BY email").all()).results, [
      { email: "cf@alpha.test", name: "Box cf", for_mailbox: 1 },
      { email: "ses@alpha.test", name: "News", for_mailbox: 0 },
    ]);
  });

  test("a domain counts as verified when one of its senders is, whichever was checked last", async () => {
    await setRoute("ses", "ses");
    await db.prepare("INSERT INTO senders (id, email, name, domain, status, dns, checked_at, created_at, updated_at) VALUES ('s2', 'late@alpha.test', '', 'alpha.test', 'failed', '[]', 99, 1, 1), ('s3', 'else@beta.test', '', 'beta.test', 'failed', '[]', 100, 1, 1)").run();
    assert.equal((await send()).status, 201);
    assert.equal(sent.length, 1, "through SES");
    assert.match((await page("/admin/mailboxes/ses/sending")).replaceAll("\\", ""), /"connected":true,"status":"verified"/);
  });

  test("deleting a mailbox says what still uses its sender, and only its own", async () => {
    await db.batch([
      db.prepare("INSERT INTO senders (id, email, name, domain, status, created_at, updated_at) VALUES ('s2', 'cf@alpha.test', '', 'alpha.test', 'verified', 1, 1)"),
      ...[["u1", "s1"], ["u2", "s1"], ["u3", "s2"]].map(([id, sender]) => db.prepare("INSERT INTO lists (id, name, sender_id, created_at, updated_at) VALUES (?, ?, ?, 1, 1)").bind(id, id, sender)),
      ...[["c1", 1, "draft"], ["c2", 2, "done"]].map(([id, number, status]) => db.prepare("INSERT INTO campaigns (id, number, name, sender_id, status, created_at, updated_at) VALUES (?, ?, ?, 's1', ?, 1, 1)").bind(id, number, id, status)),
    ]);
    assert.match(await page("/admin/mailboxes/ses"), /3 lists and campaigns use it/, "two lists and the draft, not the campaign that's done");
    assert.match(await page("/admin/mailboxes/cf"), /1 list or campaign uses it/);
    await db.batch(["DELETE FROM lists", "DELETE FROM campaigns"].map((s) => db.prepare(s)));
    assert.match(await page("/admin/mailboxes/cf"), /itself stays in SES/, "another sender is on the domain");
  });

  test("the last sender of a domain a mailbox sends from stays until the mailbox is back on Cloudflare", async () => {
    await setRoute("ses", "ses");
    assert.equal((await call("senders", "removeSenderAction", ["s1"])).ok, false);
    await setRoute("ses", "cloudflare");
    assert.equal((await call("senders", "removeSenderAction", ["s1"])).ok, true);
  });
});

describe("a mailbox's settings, in tabs", () => {
  const status = async (path, session) => (await request(path, { headers: session ? { Cookie: `kb_session=${session}` } : {} })).status;
  const html = async (path, session) => (await page(path, session)).replace(/<script[\s\S]*?<\/script>/g, "");

  test("in Admin, each tab has its own address and marks itself open; only admins get them", async () => {
    for (const [tab, shown] of [["", "Delete mailbox"], ["/signature", "Save signature"], ["/access", "Who can use this mailbox"], ["/sending", "How its mail is sent"]]) {
      const path = `/admin/mailboxes/ses${tab}`;
      const body = await html(path);
      assert.ok(body.includes(shown), path);
      assert.match(body, new RegExp(`href="${path}" aria-current="page"`), path);
      assert.equal(await status(path, MEMBER), 403, path);
      assert.equal(await status(path, null), 303, path);
      assert.equal(await status(`/admin/mailboxes/nope${tab}`, ADMIN), 404, path);
    }
  });

  test("the people who use it have theirs, not another mailbox's, and only admins a link to Admin's", async () => {
    for (const [tab, shown] of [["", "Sender name"], ["/blocked", "Nobody blocked."], ["/trusted", "Nobody trusted yet."]]) {
      const body = await html(`/mb/ses/settings${tab}`, MEMBER);
      assert.ok(body.includes(shown), tab);
      assert.ok(!body.includes("/admin/mailboxes/ses"), tab);
      assert.equal(await status(`/mb/cf/settings${tab}`, MEMBER), 403, tab);
      assert.equal(await status(`/mb/ses/settings${tab}`, null), 303, tab);
    }
    assert.ok((await html("/mb/ses/settings")).includes("/admin/mailboxes/ses/sending"));
  });

  test("saving one tab leaves the others' settings alone", async () => {
    const row = () => db.prepare("SELECT display_name, signature, active FROM mailboxes WHERE id = 'cf'").first();
    const save = (fields) => call("admin", "updateMailbox", [form({ id: "cf", ...fields })]);
    assert.equal((await save({ part: "signature", signature_fields: "1", signature_html: "<p>Bye</p>" })).ok, true);
    assert.deepEqual(await row(), { display_name: "Box cf", signature: "Bye", active: 1 });
    assert.equal((await save({ display_name: "Renamed" })).ok, true); // the switch, off
    assert.deepEqual(await row(), { display_name: "Renamed", signature: "Bye", active: 0 });
    await save({ part: "signature", signature_fields: "1", signature_html: "" });
    assert.equal((await row()).active, 0);
    await db.prepare("UPDATE mailboxes SET display_name = 'Box cf', active = 1 WHERE id = 'cf'").run();
  });
});

describe("creating and deleting a mailbox", () => {
  const create = (local, send_via, session) => call("admin", "createMailbox", [form({ local, domain: "alpha.test", display_name: "New one", ...(send_via && { send_via }) })], session);
  const remove = (id, address, ...rest) => call("admin", "deleteMailbox", [id, address, ...rest]);
  const exist = async (id) => !!(await db.prepare("SELECT 1 FROM mailboxes WHERE id = ?").bind(id).first());

  test("one call creates it all: the mailbox, its sender and its way out", async () => {
    const r = await create("step", "ses");
    assert.deepEqual([r.data.address, r.data.send_via, r.data.connected, r.data.status], ["step@alpha.test", "ses", true, "verified"]);
    assert.equal(await routeOf(r.data.id), "ses");
    assert.ok((await senders()).includes("step@alpha.test"));
    // Deleted with its sender: another one is still on the domain, so it stays in SES.
    asked = [];
    assert.equal((await remove(r.data.id, "step@alpha.test", true)).ok, true);
    assert.deepEqual(await senders(), ["ses@alpha.test"]);
    assert.ok(!asked.some((a) => a.startsWith("DELETE")));
  });

  test("bounce reports that can't be set up are said, not hidden behind the congratulations", async () => {
    await db.prepare("DELETE FROM senders").run();
    await db.prepare("DELETE FROM settings WHERE key LIKE '%event%'").run();
    const r = await create("noreports", "ses");
    assert.equal(r.ok, true, r.error);
    assert.match(r.message ?? "", /Bounce reports aren't set up/);
    await db.prepare("DELETE FROM senders").run();
    assert.match((await setRoute("cf", "ses")).message ?? "", /Bounce reports aren't set up/);
  });

  test("if the sender can't be made, there's no mailbox either; Cloudflare needs no sender", async () => {
    const made = async (local) => !!(await db.prepare("SELECT 1 FROM mailboxes WHERE address = ?").bind(`${local}@alpha.test`).first());
    await db.prepare("DELETE FROM senders").run();
    identity = null;
    assert.equal((await create("half", "ses")).ok, false);
    assert.deepEqual([await made("half"), await senders()], [false, []]);
    assert.equal((await create("half", "smtp")).ok, false);
    await db.prepare("DELETE FROM settings").run();
    assert.equal((await create("half", "ses")).ok, false);
    assert.equal(await made("half"), false);
    assert.ok([401, 403].includes((await create("half", "cloudflare", MEMBER)).status));
    assert.equal(await made("half"), false);
    const r = await create("plain", "cloudflare");
    assert.deepEqual([r.ok, r.data.send_via, r.data.connected, await senders()], [true, "cloudflare", false, []]);
  });

  test("a domain turned off while its mailbox is being made: no mailbox, no members, no sender left", async () => {
    const made = () => db.prepare("SELECT 1 FROM mailboxes WHERE address = 'race@alpha.test'").first();
    // Turned off while SES is asked for the sender, after the action checked the domain.
    meanwhile = (req) => req.url.includes("/identities") && db.prepare("UPDATE domains SET active = 0 WHERE name = 'alpha.test'").run();
    try {
      const r = await call("admin", "createMailbox", [form({ local: "race", domain: "alpha.test", send_via: "ses", members: "u2" })]);
      assert.equal(r.ok, false);
      assert.match(r.error ?? "", /unknown or turned off/);
    } finally {
      meanwhile = undefined;
      await db.prepare("UPDATE domains SET active = 1 WHERE name = 'alpha.test'").run();
    }
    assert.equal(await made(), null);
    assert.equal(await db.prepare("SELECT 1 FROM mailbox_members m LEFT JOIN mailboxes b ON b.id = m.mailbox_id WHERE b.id IS NULL").first(), null);
    assert.deepEqual(await senders(), ["ses@alpha.test"]);
    // Back on, the same mailbox can be made.
    assert.equal((await call("admin", "createMailbox", [form({ local: "race", domain: "alpha.test", send_via: "ses" })])).ok, true);
  });

  /** Runs `during` while the request asks SES about its sender, with the domain turned off meanwhile; puts the domain back after. */
  const offDuring = async (local, during, more = {}) => {
    meanwhile = async (req) => {
      if (!req.url.includes("/identities")) return;
      await db.prepare("UPDATE domains SET active = 0 WHERE name = 'alpha.test'").run();
      await during?.();
    };
    try {
      return await call("admin", "createMailbox", [form({ local, domain: "alpha.test", send_via: "ses", ...more })]);
    } finally {
      meanwhile = undefined;
      await db.prepare("UPDATE domains SET active = 1 WHERE name = 'alpha.test'").run();
    }
  };
  const senderOf = (email) => db.prepare("SELECT id FROM senders WHERE email = ?").bind(email).first();

  test("a refused creation keeps the sender that the same mailbox, tried again meanwhile, was made with", async () => {
    // The second try lands while the first one waits: the domain is back on, it finds the sender and makes the mailbox.
    const r = await offDuring("retry", () => db.prepare("INSERT INTO mailboxes (id, address, display_name, signature, active, created_at, send_via) VALUES ('retry', 'retry@alpha.test', 'Retry', '', 1, 1, 'ses')").run());
    assert.equal(r.ok, false);
    assert.ok(await senderOf("retry@alpha.test"), "the mailbox made meanwhile keeps its sender");
    await db.prepare("DELETE FROM mailboxes WHERE id = 'retry'").run();
  });

  test("a refused creation keeps a sender that a list or a campaign chose meanwhile", async () => {
    await db.batch([
      db.prepare("INSERT INTO lists (id, name, created_at, updated_at) VALUES ('pick', 'Pick', 1, 1)"),
      db.prepare("INSERT INTO campaigns (id, number, name, created_at, updated_at) VALUES ('pick', 9001, 'Pick', 1, 1)"),
      // Chosen in Campaigns as soon as it's saved: nothing asks SES after that, so a trigger stands in for the admin.
      db.prepare("CREATE TRIGGER sender_picked AFTER INSERT ON senders BEGIN UPDATE lists SET sender_id = NEW.id WHERE id = 'pick' AND NEW.email = 'listed@alpha.test'; UPDATE campaigns SET sender_id = NEW.id WHERE id = 'pick' AND NEW.email = 'chosen@alpha.test'; END"),
    ]);
    try {
      for (const [local, table] of [["listed", "lists"], ["chosen", "campaigns"]]) {
        assert.equal((await offDuring(local)).ok, false);
        const sender = await senderOf(`${local}@alpha.test`);
        assert.ok(sender, `the sender ${table} chose is kept`);
        assert.equal((await db.prepare(`SELECT sender_id FROM ${table} WHERE id = 'pick'`).first()).sender_id, sender.id);
      }
    } finally {
      await db.batch(["DROP TRIGGER sender_picked", "DELETE FROM lists WHERE id = 'pick'", "DELETE FROM campaigns WHERE id = 'pick'"].map((q) => db.prepare(q)));
    }
  });

  test("a mailbox that sends through SES isn't made once its sender is gone", async () => {
    // Its sender is deleted between being saved and the mailbox being saved (another admin removing it in Campaigns →
    // Senders): nothing is asked of SES in between, so a trigger stands in for them.
    await db.prepare("CREATE TRIGGER sender_gone AFTER INSERT ON senders WHEN NEW.email = 'late@alpha.test' BEGIN DELETE FROM senders WHERE id = NEW.id; END").run();
    try {
      const r = await call("admin", "createMailbox", [form({ local: "late", domain: "alpha.test", send_via: "ses" })]);
      assert.equal(r.ok, false);
      assert.match(r.error ?? "", /Try again/);
    } finally {
      await db.prepare("DROP TRIGGER sender_gone").run();
    }
    assert.equal(await db.prepare("SELECT 1 FROM mailboxes WHERE address = 'late@alpha.test'").first(), null);
    assert.equal((await call("admin", "createMailbox", [form({ local: "late", domain: "alpha.test", send_via: "ses" })])).ok, true);
  });

  test("a refused creation leaves its domain in SES, and keeps the sender, when that's the domain's last", async () => {
    // Taking the domain out of SES takes a while, and the same mailbox tried again meanwhile would rely on it: left to an admin.
    await db.prepare("DELETE FROM senders").run();
    const r = await offDuring("kept");
    assert.equal(r.ok, false);
    assert.match(r.error ?? "", /kept@alpha\.test, stays in Campaigns → Settings → Senders/);
    assert.ok(!asked.some((a) => a.startsWith("DELETE")), "SES is asked to delete nothing");
    const row = await db.prepare("SELECT identity_created FROM senders WHERE email = 'kept@alpha.test'").first();
    assert.equal(row?.identity_created, 1, "still known, so it's removed from SES with it later");
    // Another sender on the domain: this one can go at once, without SES.
    await db.prepare("INSERT INTO senders (id, email, name, domain, status, dns, identity_created, created_at, updated_at) VALUES ('s1', 'ses@alpha.test', '', 'alpha.test', 'verified', '[]', 1, 1, 1)").run();
    asked = [];
    const again = await offDuring("gone");
    assert.match(again.error ?? "", /^That domain is unknown or turned off\.$/);
    assert.equal(await senderOf("gone@alpha.test"), null);
    assert.ok(!asked.some((a) => a.startsWith("DELETE")));
  });

  test("the last sender goes with its domain in SES; without the tick, it stays", async () => {
    await db.prepare("DELETE FROM senders").run();
    const { data } = await create("last");
    await setRoute(data.id, "ses");
    assert.match(await page(`/admin/mailboxes/${data.id}`), /lastOnDomain|Remove its sender|removed from SES as well/);
    // SES refuses: nothing at all is deleted.
    refuseDelete = true;
    assert.equal((await remove(data.id, "last@alpha.test", true)).ok, false);
    assert.deepEqual([await exist(data.id), await senders()], [true, ["last@alpha.test"]]);
    refuseDelete = false;
    asked = [];
    assert.equal((await remove(data.id, "last@alpha.test", true)).ok, true);
    assert.deepEqual([await exist(data.id), await senders()], [false, []]);
    assert.ok(asked.includes("DELETE /v2/email/identities/alpha.test"));

    const other = (await create("kept")).data;
    await setRoute(other.id, "ses");
    assert.equal((await remove(other.id, "kept@alpha.test")).ok, true);
    assert.deepEqual([await exist(other.id), await senders()], [false, ["kept@alpha.test"]]);
  });

  test("not while another mailbox sends through SES with the domain's only sender", async () => {
    const { data } = await create("shared");
    await setRoute(data.id, "ses");
    await db.prepare("DELETE FROM senders WHERE email != 'shared@alpha.test'").run();
    await db.prepare("UPDATE mailboxes SET send_via = 'ses' WHERE id = 'cf'").run();
    assert.equal((await remove(data.id, "shared@alpha.test", true)).ok, false);
    assert.equal(await exist(data.id), true);
    assert.equal((await remove(data.id, "shared@alpha.test", false)).ok, true);
  });
});

describe("sending", () => {
  test("goes through SES, with every recipient in the envelope, no Bcc in the message, and SES's Message-ID kept", async () => {
    await setRoute("ses", "ses");
    const r = await send({ cc: "cy@example.org", bcc: "secret@example.org", attachments: [{ filename: "été.txt", content: "aGk=", content_type: "text/plain" }] });
    assert.deepEqual([r.status, r.body.sent_via], [201, "ses"]);
    assert.deepEqual(sent[0].Destination, { ToAddresses: ["ada@example.org"], CcAddresses: ["cy@example.org"], BccAddresses: ["secret@example.org"] });
    assert.doesNotMatch(sent[0].mime, /secret@example\.org/);
    assert.match(sent[0].mime, /filename\*=UTF-8''%C3%A9t%C3%A9\.txt/);
    const m = await stored(r.body.id);
    assert.deepEqual([m.message_id, m.sent_via, m.fallback_reason], ["0102-message-1@eu-west-1.amazonses.com", "ses", null]);
  });

  test("a reply to it lands in the same conversation, and an answer to that names it", async () => {
    await setRoute("ses", "ses");
    const first = await send({ subject: "Quote" });
    const raw = ["From: ada@example.org", "To: ses@alpha.test", "Subject: something else entirely", "Message-ID: <r1@example.org>", "In-Reply-To: <0102-message-1@eu-west-1.amazonses.com>", "", "Yes"].join("\r\n");
    const res = await mf.dispatchFetch(`${BASE}/cdn-cgi/local/email?from=ada@example.org&to=ses@alpha.test`, { method: "POST", body: raw });
    assert.equal(res.status, 200, await res.text());
    const reply = await db.prepare("SELECT * FROM messages WHERE direction = 'in'").first();
    assert.equal(reply.thread_id, first.body.thread_id);
    assert.equal((await send({ reply_to_message_id: reply.id, to: undefined, subject: undefined })).status, 201);
    assert.match(sent[1].mime, /In-Reply-To: <r1@example\.org>/);
  });

  test("a mailbox left on Cloudflare never calls SES, do-not-send list or not", async () => {
    await db.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES ('ada@example.org', 'bounce', '', 1)").run();
    const r = await send({ from: "cf@alpha.test" });
    assert.deepEqual([r.status, r.body.sent_via, sent.length], [201, "cloudflare", 0]);
  });

  test("an accented domain goes to SES in ASCII, and the do-not-send list knows both forms", async () => {
    await setRoute("ses", "ses");
    const r = await send({ to: "info@bücher.example" });
    assert.equal(r.body.sent_via, "ses", JSON.stringify(r.body));
    assert.deepEqual(sent[0].Destination.ToAddresses, ["info@xn--bcher-kva.example"]);
    assert.match(sent[0].mime, /^To: <info@xn--bcher-kva\.example>/m);
    await db.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES ('info@xn--bcher-kva.example', 'bounce', '', 1)").run();
    assert.equal((await send({ to: "info@bücher.example" })).status, 422);
  });

  test("over SES's rate it waits and tries again", async () => {
    await setRoute("ses", "ses");
    answer = (n) => (n < 3 ? json({ message: "Maximum sending rate exceeded." }, 429, "TooManyRequestsException") : json({ MessageId: "late" }));
    const r = await send();
    assert.deepEqual([r.body.sent_via, sent.length], ["ses", 3]);
  });
});

describe("the badge on sent mail", () => {
  test("Amazon SES, or Cloudflare when SES couldn't, in Sent and in the email; the usual way only in the email", async () => {
    const html = async (path) => (await page(path)).replace(/<script[\s\S]*?<\/script>/g, "");
    const usual = await send({ from: "cf@alpha.test" });
    await setRoute("ses", "ses");
    const ses = await send();
    for (const path of ["/mb/ses/sent", `/mb/ses/thread/${ses.body.thread_id}?f=sent`]) assert.match(await html(path), /Sent through Amazon SES/, path);
    assert.doesNotMatch(await html("/mb/cf/sent"), /Sent through/);
    assert.match(await html(`/mb/cf/thread/${usual.body.thread_id}?f=sent`), /Sent through Cloudflare</);
    await db.prepare("DELETE FROM messages").run();
    answer = refuse(503, "ServiceUnavailable", "down");
    await send();
    assert.match(await html("/mb/ses/sent"), /Sent through Cloudflare: Amazon SES couldn/);
  });
});

describe("when SES can't send", () => {
  for (const [reason, a] of [
    ["keys", refuse(403, "UnrecognizedClientException", "The security token is invalid.")],
    ["paused", refuse(400, "SendingPausedException", "Sending paused")],
    ["quota", refuse(429, "TooManyRequestsException", "Daily message quota exceeded.")],
    ["sandbox", refuse(400, "MessageRejected", "Email address is not verified. The following identities failed the check in region EU-WEST-1: ada@example.org")],
    ["unavailable", refuse(503, "ServiceUnavailable", "down")],
  ])
    test(`${reason}: Cloudflare sends it, and the message says so`, async () => {
      await setRoute("ses", "ses");
      answer = a;
      const r = await send();
      assert.deepEqual([r.status, r.body.sent_via, sent.length], [201, "cloudflare", 1]);
      assert.equal((await stored(r.body.id)).fallback_reason, reason);
    });

  test("disconnected, or the domain no longer verified: Cloudflare too", async () => {
    await setRoute("ses", "ses");
    await db.prepare("UPDATE senders SET status = 'failed'").run();
    assert.equal((await stored((await send()).body.id)).fallback_reason, "unverified");
    await call("sending", "disconnectSesAction", []);
    assert.equal((await stored((await send()).body.id)).fallback_reason, "not_connected");
    assert.equal(sent.length, 0);
  });

  test("keys saved but unreadable (an empty value) are a problem with the keys, not a disconnection", async () => {
    await setRoute("ses", "ses");
    const kept = await db.prepare("SELECT value FROM settings WHERE key = 'ses_keys'").first();
    assert.ok(kept, "SES is connected here");
    await db.prepare("UPDATE settings SET value = '' WHERE key = 'ses_keys'").run();
    try {
      assert.equal((await stored((await send()).body.id)).fallback_reason, "keys");
      assert.equal(sent.length, 0);
    } finally {
      await db.prepare("UPDATE settings SET value = ? WHERE key = 'ses_keys'").bind(kept.value).run();
    }
  });

  test("a message over 10 MB takes Cloudflare, without alarming anyone", async () => {
    await setRoute("ses", "ses");
    const r = await send({ attachments: [{ filename: "big.bin", content: Buffer.alloc(11 * 1024 * 1024).toString("base64") }] });
    assert.deepEqual([r.status, r.body.sent_via, sent.length], [201, "cloudflare", 0]);
    assert.equal((await stored(r.body.id)).fallback_reason, "too_large");
    assert.doesNotMatch(await page("/campaigns/settings"), /instead of Amazon SES/);
  });

  test("a lost answer never sends twice: SES said yes, or may have", async () => {
    await setRoute("ses", "ses");
    answer = () => new WorkerResponse('{"Mess');
    const yes = await send();
    assert.deepEqual([yes.status, yes.body.sent_via, sent.length], [201, "ses", 1]);
    // The connection breaks, but SES answers right after.
    answer = () => broken();
    const maybe = await send();
    assert.deepEqual([maybe.status, maybe.body.error?.code, sent.length, await count()], [422, "send_uncertain", 2, 1]);
  });

  test("bounce reports gone from SES: sent without them, and the settings ask to set them up again", async () => {
    await setRoute("ses", "ses");
    const events = { configurationSet: "gentlemail-x", topicArn: "arn:aws:sns:eu-west-1:1:x", endpoint: "https://x.test/hooks/ses", confirmed: true, complete: true, setUpAt: 1 };
    await db.prepare("INSERT INTO settings (key, value) VALUES ('ses_events', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(events)).run();
    const missing = refuse(404, "NotFoundException", "Configuration set <gentlemail-x> does not exist.");
    answer = () => (sent.at(-1).ConfigurationSetName ? missing() : json({ MessageId: "m1" }));
    assert.equal((await send()).body.sent_via, "ses");
    assert.deepEqual(sent.map((s) => s.ConfigurationSetName), ["gentlemail-x", undefined]);
    assert.equal(JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'ses_events'").first()).value).lost, true);
    // The domain's own default set is the missing one: Cloudflare sends, and the reason is the right one.
    answer = missing;
    const r = await send();
    assert.deepEqual([r.body.sent_via, (await stored(r.body.id)).fallback_reason], ["cloudflare", "reports"]);
  });

  test("a server error that may hide a sent message never sends it twice", async () => {
    await setRoute("ses", "ses");
    for (const status of [500, 502, 504]) {
      answer = refuse(status, "InternalFailure", "timeout");
      assert.equal((await send()).body.error?.code, "send_uncertain", String(status));
    }
    assert.deepEqual([sent.length, await count()], [3, 0]);
  });

  test("SES out of reach altogether: Cloudflare sends it", async () => {
    await setRoute("ses", "ses");
    down = true;
    const r = await send();
    assert.deepEqual([r.status, r.body.sent_via, (await stored(r.body.id)).fallback_reason], [201, "cloudflare", "unavailable"]);
  });

  test("a break that lasts a second or two isn't SES being down: never a second copy", async () => {
    await setRoute("ses", "ses");
    answer = () => {
      down = true;
      setTimeout(() => (down = false), 600);
      return broken();
    };
    const r = await send();
    assert.deepEqual([r.status, r.body.error?.code, sent.length, await count()], [422, "send_uncertain", 1, 0]);
  });

  test("why SES couldn't send: only admins see the state of the AWS account", async () => {
    await setRoute("ses", "ses");
    answer = refuse(400, "SendingPausedException", "paused");
    const { id } = (await send()).body;
    const url = `/mb/ses/sent?__rsc&__rsc_action_id=${encodeURIComponent("/src/app/actions/queries.ts#getMessageDetails")}&args=${encodeURIComponent(JSON.stringify([id]))}`;
    const reason = async (session) => {
      const res = await request(url, { headers: { Cookie: `kb_session=${session}`, "x-rsc-data-only": "true" } });
      return /"fallbackReason":"(\w+)"/.exec(await res.text())?.[1];
    };
    assert.deepEqual([await reason(ADMIN), await reason(MEMBER)], ["paused", "other"]);
  });

  test("the quoted message counts towards the 10 MB", async () => {
    await setRoute("ses", "ses");
    await db.prepare(`INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, message_id, from_addr, to_json, subject, snippet, text_body, html_key, size, has_attachments, is_read, date, created_at)
      VALUES ('long', 'ses', 'tl', 'inbox', 'in', 'long@x', 'ada@example.org', '[]', 'Long', '', 't', 'bodies/long.html', 1, 0, 1, 1, 1)`).run();
    await (await mf.getR2Bucket("MAIL_BUCKET")).put("bodies/long.html", `<p>${"x".repeat(4 * 1024 * 1024)}</p>`);
    const attachments = [{ filename: "a.bin", content: Buffer.alloc(8 * 1024 * 1024).toString("base64") }];
    const r = await send({ reply_to_message_id: "long", quote: true, attachments });
    assert.deepEqual([r.status, (await stored(r.body.id))?.fallback_reason, sent.length], [201, "too_large", 0], JSON.stringify(r.body));
  });

  test("one mailbox that works doesn't hide another that doesn't, nor show its failures", async () => {
    await setRoute("ses", "ses");
    await setRoute("cf", "ses");
    answer = refuse(503, "ServiceUnavailable", "down");
    await send();
    answer = () => json({ MessageId: "ok" });
    await new Promise((r) => setTimeout(r, 5));
    await send({ from: "cf@alpha.test" });
    assert.match(await page("/campaigns/settings"), /instead of Amazon SES/);
    assert.match(await page("/admin/mailboxes/ses/sending"), /instead of Amazon SES/);
    assert.doesNotMatch(await page("/admin/mailboxes/cf/sending"), /instead of Amazon SES/);
  });

  test("admins are told, until SES sends again", async () => {
    await setRoute("ses", "ses");
    answer = refuse(403, "UnrecognizedClientException", "The security token is invalid.");
    await send();
    await send();
    for (const path of ["/campaigns/settings", "/admin/mailboxes/ses/sending"]) assert.match(await page(path), /2 messages went out through Cloudflare instead of Amazon SES/, path);
    await new Promise((done) => setTimeout(done, 5));
    answer = () => json({ MessageId: "back" });
    await send();
    assert.doesNotMatch(await page("/campaigns/settings"), /instead of Amazon SES/);
  });
});

describe("when the message itself is refused", () => {
  test("SES rejects its content: not sent at all, nothing in Sent", async () => {
    await setRoute("ses", "ses");
    answer = refuse(400, "MessageRejected", "Message contains a virus.");
    const r = await send();
    assert.deepEqual([r.status, r.body.error?.code, await count()], [422, "message_rejected", 0]);
  });

  test("an address on the do-not-send list, even in Bcc: refused before SES or Cloudflare", async () => {
    await setRoute("ses", "ses");
    await db.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES ('gone@example.org', 'bounce', '', 1)").run();
    const r = await send({ bcc: "Gone@example.org" });
    assert.deepEqual([r.status, r.body.error?.code, sent.length, await count()], [422, "recipient_blocked", 0, 0]);
  });
});

test("the message SES gets: images with the HTML, files beside it, no header slipped in", () => {
  const bytes = (s) => new TextEncoder().encode(s).buffer;
  const raw = buildMailboxMime(
    {
      from: { address: "a@x.test", name: "Zoé" },
      to: [{ address: "b@x.test", name: "B\r\nBcc: evil@x.test" }],
      cc: [],
      subject: "Hi",
      text: "t",
      html: "<img src='cid:i1'>",
      headers: { "In-Reply-To": "<z@x.test>" },
      files: [
        { filename: "p.png", type: "image/png", content: bytes("png"), contentId: "i1" },
        { filename: 'a"\r\nX-Evil: 1.pdf', type: "application/pdf\r\nX-Evil: 2", content: bytes("pdf") },
      ],
    },
    { boundary: "B", date: new Date(0) },
  );
  assert.ok(raw.indexOf("multipart/mixed") < raw.indexOf("multipart/related") && raw.indexOf("multipart/related") < raw.indexOf("multipart/alternative"));
  assert.match(raw, /Content-ID: <i1>/);
  assert.match(raw, /In-Reply-To: <z@x\.test>/);
  assert.doesNotMatch(raw, /^(X-Evil|Bcc):/m);
  assert.ok(raw.split("\r\n").every((l) => l.length <= 998));
});

test("the message SES gets: conversations, long file names and file types arrive whole", () => {
  const file = (filename, type = "application/pdf") => ({ filename, type, content: new ArrayBuffer(3) });
  const mime = (o) => buildMailboxMime({ from: { address: "a@x.test" }, to: [{ address: "b@x.test" }], cc: [], subject: "Hi", text: "t", html: "t", files: [], ...o }, { boundary: "B", date: new Date(0) });
  // A folded header kept its tab.
  assert.match(mime({ headers: { References: "<a@b>\r\n\t<c@d>\t<é@f>" } }), /^References: <a@b> <c@d> < @f>\r$/m);
  const name = `${"漢".repeat(150)} (1).pdf`;
  const raw = mime({ files: [file(name), file("a\ud83d.pdf"), file("n".repeat(1200))] });
  assert.ok(raw.split("\r\n").every((l) => l.length <= 998));
  const pieces = [...raw.split("Content-Disposition")[1].matchAll(/filename\*\d+\*=(?:UTF-8'')?([^;\r]+)/g)].map((m) => m[1]);
  assert.ok(pieces.length > 1);
  assert.equal(decodeURIComponent(pieces.join("")), name);
  const invite = mime({ files: [file("i.ics", 'text/calendar; method=REQUEST; charset="utf-8"; name=x\r\nX-Evil: 1')] });
  assert.match(invite, /Content-Type: text\/calendar; method=REQUEST; charset="utf-8";\r\n name="i.ics"/);
  assert.doesNotMatch(invite, /^X-Evil/m);
});

test("no header line passes 998 characters, and nothing is lost but IDs too long to write", () => {
  const long = `https://example.com/${"a".repeat(1100)}`;
  const raw = buildMailboxMime({
    from: { address: "a@x.test", name: "n".repeat(1200) }, to: [{ address: "b@x.test" }], cc: [], subject: long, text: "", html: "", files: [],
    headers: { "In-Reply-To": `<${"i".repeat(1200)}@x>`, References: `<ok@x> <${"i".repeat(1200)}@x>` },
  });
  const head = raw.split("\r\n\r\n")[0];
  assert.ok(head.split("\r\n").every((l) => l.length <= 998));
  const subject = head.match(/^Subject: ([\s\S]*?)\r\n(?! )/m)[1];
  assert.equal([...subject.matchAll(/=\?UTF-8\?B\?(.*?)\?=/g)].map((m) => Buffer.from(m[1], "base64").toString()).join(""), long);
  assert.doesNotMatch(head, /^In-Reply-To/m);
  assert.match(head, /^References: <ok@x>$/m);
});

test("only rate limits are retried, only the message's own faults stop it", () => {
  const f = (type, message = "", status = 400, kind = "other") => routeFailure({ type, message, status, kind });
  assert.deepEqual(f("TooManyRequestsException", "Maximum sending rate exceeded.", 429), { retry: true, fallback: "rate" });
  assert.deepEqual(f("MessageRejected", "Message contains a virus."), { retry: false, fallback: null });
  assert.deepEqual(f("BadRequestException", "Illegal attachment"), { retry: false, fallback: null });
});

describe("each mailbox on its own", () => {
  const settings = (name, args, session = MEMBER) => call("mail", name, args, session, "/mb/ses/settings");
  const rules = async () => (await db.prepare("SELECT id, mailbox_id, sender, kind FROM sender_rules ORDER BY id").all()).results;
  const names = async () => (await db.prepare("SELECT id, display_name, signature FROM mailboxes WHERE id IN ('cf', 'ses') ORDER BY id").all()).results;
  const text = async (path, session = MEMBER) => (await page(path, session)).replace(/<script[\s\S]*?<\/script>/g, "");

  test("a mailbox's blocked and trusted senders are its own: listed, and removed, there only", async () => {
    await db.prepare("DELETE FROM sender_rules").run();
    for (const [id, mailbox, sender, kind, at] of [["r1", "ses", "spammer@bad.test", "block", 1], ["r2", "ses", "@friends.test", "allow", 2], ["r3", "cf", "other-spammer@bad.test", "block", 3], ["r4", "ses", "late@bad.test", "block", 4]])
      await db.prepare("INSERT INTO sender_rules (id, mailbox_id, sender, kind, created_at) VALUES (?, ?, ?, ?, ?)").bind(id, mailbox, sender, kind, at).run();
    const blocked = await text("/mb/ses/settings/blocked");
    assert.ok(blocked.indexOf("late@bad.test") > 0 && blocked.indexOf("late@bad.test") < blocked.indexOf("spammer@bad.test"), "the latest first");
    assert.ok(!blocked.includes("other-spammer@bad.test") && !blocked.includes("@friends.test"));
    assert.ok((await text("/mb/ses/settings/trusted")).includes("@friends.test"));
    const before = await rules();
    // Another mailbox's rule, named through one's own; one's own, by someone without the mailbox or signed out.
    assert.equal((await settings("removeSenderRule", ["ses", "r3"])).ok, true);
    assert.equal((await settings("removeSenderRule", ["cf", "r3"])).ok, false);
    assert.ok([303, 401].includes((await settings("removeSenderRule", ["ses", "r1"], null)).status));
    assert.deepEqual(await rules(), before);
    assert.equal((await settings("removeSenderRule", ["ses", "r1"])).ok, true);
    assert.deepEqual((await rules()).map((r) => r.id), ["r2", "r3", "r4"]);
  });

  test("blocking a sender is remembered for that mailbox, and its latest choice wins", async () => {
    await db.prepare("DELETE FROM sender_rules").run();
    const mail = async (id, mailbox, from) =>
      db.prepare("INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, to_json, cc_json, bcc_json, subject, snippet, date, created_at) VALUES (?, ?, ?, 'inbox', 'in', ?, '[]', '[]', '[]', 'Hi', '', 1, 1)").bind(id, mailbox, id, from).run();
    await mail("m1", "ses", "Pushy@Seller.test");
    await mail("m2", "cf", "pushy@seller.test");
    const act = (action, id, mailbox = "ses", session = MEMBER) => call("mail", "updateMessages", [{ mailboxId: mailbox, scope: "message", ids: [id], action }], session, "/mb/ses/inbox");
    assert.equal((await act("spam", "m1")).ok, true, "marked as spam");
    assert.deepEqual((await rules()).map((r) => [r.mailbox_id, r.sender, r.kind]), [["ses", "pushy@seller.test", "block"]]);
    assert.equal((await act("inbox", "m1")).ok, true, "back to the inbox");
    assert.deepEqual((await rules()).map((r) => [r.mailbox_id, r.sender, r.kind]), [["ses", "pushy@seller.test", "allow"]]);
    assert.equal((await act("spam", "m2", "cf")).ok, false, "not in a mailbox they can't open");
    assert.equal((await rules()).length, 1);
  });

  test("arriving mail follows its mailbox's rules: an address's own before its domain's, and never another mailbox's", async () => {
    await db.prepare("DELETE FROM sender_rules").run();
    for (const [id, mailbox, sender, kind] of [["d1", "ses", "@bad.test", "block"], ["d2", "ses", "friend@bad.test", "allow"], ["d3", "cf", "@good.test", "block"]])
      await db.prepare("INSERT INTO sender_rules (id, mailbox_id, sender, kind, created_at) VALUES (?, ?, ?, ?, 1)").bind(id, mailbox, sender, kind).run();
    const deliver = async (from) => {
      const raw = [`From: <${from}>`, "To: ses@alpha.test", `Subject: From ${from}`, `Message-ID: <${from.replace("@", ".")}@example.com>`, `Date: ${new Date().toUTCString()}`, "Content-Type: text/plain", "", "Hi"].join("\r\n");
      const res = await request(`/cdn-cgi/local/email?from=${encodeURIComponent(from)}&to=ses@alpha.test`, { method: "POST", body: raw });
      assert.ok(res.status < 300, String(res.status));
      return (await db.prepare("SELECT folder FROM messages WHERE mailbox_id = 'ses' AND subject = ?").bind(`From ${from}`).first())?.folder;
    };
    assert.equal(await deliver("friend@bad.test"), "inbox", "trusted by address, though its domain is blocked");
    assert.equal(await deliver("other@bad.test"), "spam");
    assert.equal(await deliver("someone@good.test"), "inbox", "blocked in another mailbox only");
  });

  test("renaming a mailbox from its settings changes that one only, and only for someone who can open it", async () => {
    const before = await names();
    const save = (mailbox_id, display_name, session = MEMBER) => settings("saveMailboxSettings", [form({ mailbox_id, display_name })], session);
    assert.equal((await save("cf", "Taken over")).ok, false);
    assert.ok([303, 401].includes((await save("ses", "Signed out", null)).status));
    assert.deepEqual(await names(), before);
    assert.equal((await save("ses", "Renamed by its member")).ok, true);
    assert.deepEqual((await names()).map((m) => m.display_name), ["Box cf", "Renamed by its member"]);
    assert.equal((await save("ses", "")).ok, true, "left empty: the name stays");
    assert.equal((await names())[1].display_name, "Renamed by its member");
    await db.prepare("UPDATE mailboxes SET display_name = 'Box ses' WHERE id = 'ses'").run();
  });

  test("the API finds a mailbox by its address, whatever its capitals, and only one its key can send from", async () => {
    assert.equal((await send({ from: "SES@Alpha.TEST" })).status, 201);
    assert.equal((await send({ from: "  ses@alpha.test " })).status, 201);
    assert.equal((await send({ from: "nobody@alpha.test" })).status, 403, "an address that is no mailbox");
    await db.prepare("UPDATE api_key_grants SET can_send = 0 WHERE key_id = 'k1' AND target_id = 'cf'").run();
    assert.equal((await send({ from: "cf@alpha.test" })).status, 403);
    await db.prepare("UPDATE api_key_grants SET can_send = 1 WHERE key_id = 'k1' AND target_id = 'cf'").run();
  });

  test("a member is offered only the mailboxes they can open: in the switcher, on Notifications, and from the home page", async () => {
    // cf has members too, just not this one.
    await db.prepare("INSERT OR IGNORE INTO mailbox_members (mailbox_id, user_id) VALUES ('cf', 'u1')").run();
    const inbox = await text("/mb/ses/inbox");
    assert.ok(inbox.includes("ses@alpha.test") && !inbox.includes("cf@alpha.test"), "the switcher");
    const notifications = await text("/account/notifications");
    assert.ok(notifications.includes("ses@alpha.test") && !notifications.includes("cf@alpha.test"), "Notifications");
    const home = await request("/", { headers: { Cookie: `kb_session=${MEMBER}` }, redirect: "manual" });
    assert.equal(home.headers.get("location"), "/mb/ses/inbox");
    await db.prepare("DELETE FROM mailbox_members WHERE mailbox_id = 'cf' AND user_id = 'u1'").run();
  });

  test("Notifications offers an admin every mailbox, telling them only about their own until they choose", async () => {
    await db.prepare("INSERT OR IGNORE INTO mailbox_members (mailbox_id, user_id) VALUES ('cf', 'u1')").run();
    const html = await page("/account/notifications");
    // Each mailbox's card, in order, with the mode chosen for it.
    const cards = [...payload(html).matchAll(/"children":"(cf|ses)@alpha\.test"[^]*?"defaultValue":"(all|important|none)"/g)].map((m) => `${m[1]}:${m[2]}`);
    assert.deepEqual([...new Set(cards)], ["cf:all", "ses:none"]);
    await db.prepare("DELETE FROM mailbox_members WHERE mailbox_id = 'cf' AND user_id = 'u1'").run();
  });
});
