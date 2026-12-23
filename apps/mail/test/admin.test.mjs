/*
 * What admins change in the Admin section: domains, who can open which mailbox, users, keys and webhooks.
 * Each change goes through its server function; a member and a signed-out visitor are refused, and nothing changes.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { Response as WorkerResponse } from "miniflare";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

const ADMIN = "session-admin-ada", MEMBER = "session-admin-mia";
const t = Date.now();
let mf, db, request, received = [];

const person = (id, role, session) => [
  `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('${id}', '${id}@alpha.test', '${id}', 'x', '${role}', ${t});`,
  `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(session))}, '${id}', ${t + 3600e3}, ${t});`,
];
const key = (id, userId = null) =>
  `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at, user_id) VALUES ('${id}', '${id}', 'gm_test', ${q(sha256(id))}, '', ${t}, ${q(userId)});`;
const grant = (keyId, type, target) =>
  `INSERT INTO api_key_grants (key_id, target_type, target_id, can_read, can_organize, can_send) VALUES ('${keyId}', '${type}', '${target}', 1, 0, 0);`;

/** Put back before each test, so none depends on another. */
const rows = [
  ...person("ada", "admin", ADMIN),
  ...person("mia", "member", MEMBER),
  ...person("noe", "member", "session-admin-noe"),
  ...["alpha", "empty"].map((n) => `INSERT INTO domains (id, name, active, created_at) VALUES ('${n}', '${n}.test', 1, ${t});`),
  ...["one", "two", "three"].map((n) => `INSERT INTO mailboxes (id, address, display_name, signature, active, created_at) VALUES ('${n}', '${n}@alpha.test', '${n}', '', 1, ${t});`),
  `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('one', 'mia');`,
  `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('two', 'mia');`,
  key("k1"),
  key("k2"),
  key("assistant", "mia"),
  grant("k1", "domain", "empty"),
  grant("k2", "domain", "alpha"),
  ...["h1", "h2"].map((h) => `INSERT INTO webhooks (id, name, url, secret, mailbox_id, events, active, created_at) VALUES ('${h}', '${h}', 'https://hooks.test/${h}', 'secret-${h}', NULL, 'message.received', 1, ${t});`),
  ...["h1", "h2"].map((h) => `INSERT INTO webhook_deliveries (id, webhook_id, event, payload, status, attempts, created_at) VALUES ('d-${h}', '${h}', 'ping', '{}', 'failed', 3, ${t});`),
];
const TABLES = ["webhook_deliveries", "webhooks", "api_key_grants", "api_keys", "mailbox_members", "mailboxes", "domains", "sessions", "users"];

const all = async (sql, ...binds) => (await db.prepare(sql).bind(...binds).all()).results;
const one = (sql, ...binds) => db.prepare(sql).bind(...binds).first();
const snapshot = async () => Object.fromEntries(await Promise.all(TABLES.map(async (n) => [n, await all(`SELECT * FROM ${n} ORDER BY 1, 2`)])));
const members = async () => (await all("SELECT mailbox_id, user_id FROM mailbox_members ORDER BY 1, 2")).map((r) => `${r.mailbox_id}:${r.user_id}`);

async function call(name, args, session = ADMIN, page = "/admin/mailboxes") {
  const body = new Response(await encodeReply(args));
  const res = await request(`${page}?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/admin.ts#${name}`)}`, {
    method: "POST",
    headers: { ...(session && { Cookie: `kb_session=${session}` }), Origin: BASE, "Content-Type": body.headers.get("content-type"), "x-rsc-data-only": "true" },
    body: await body.arrayBuffer(),
  });
  if (res.status !== 200) return { status: res.status };
  const { actionResult } = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return actionResult?.__rw_action_response ?? actionResult;
}
/** A form; a list of values is one field given several times, as ticked boxes are. */
const form = (fields) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const done = async (...args) => {
  const r = await call(...args);
  assert.equal(r?.ok, true, JSON.stringify(r));
  return r;
};
const refused = async (...args) => {
  const before = await snapshot();
  const r = await call(...args);
  assert.equal(r?.ok, false, JSON.stringify(r));
  assert.deepEqual(await snapshot(), before);
};
/** The answer a person gets when they open a mailbox. */
const opens = async (session, mailbox) => {
  const res = await request(`/mb/${mailbox}/inbox`, { headers: { Cookie: `kb_session=${session}` } });
  await res.text();
  return res.status;
};

const html = async (path, session = ADMIN) => {
  const res = await request(path, { headers: { Cookie: `kb_session=${session}` } });
  assert.equal(res.status, 200, path);
  return res.text();
};

before(async () => {
  ({ mf, db, request } = await startWorker("", {
    outbound: async (req) => {
      received.push({ url: req.url, event: req.headers.get("x-gentlemail-event") });
      return new WorkerResponse("ok");
    },
  }));
});
after(() => mf?.dispose());
beforeEach(async () => {
  received = [];
  await db.batch([...TABLES.map((n) => `DELETE FROM ${n}`), ...rows].map((s) => db.prepare(s)));
});

describe("who can open a mailbox", () => {
  test("replacing its members gives access to the new ones and takes it from the others", async () => {
    assert.deepEqual([await opens(MEMBER, "one"), await opens("session-admin-noe", "one")], [200, 403]);
    await done("setMailboxMembers", [form({ id: "one", members: ["noe"] })]);
    assert.deepEqual([await opens(MEMBER, "one"), await opens("session-admin-noe", "one")], [403, 200]);
    // The member's other mailbox is untouched.
    assert.deepEqual(await members(), ["one:noe", "two:mia"]);
  });

  test("several at once; nobody ticked leaves nobody", async () => {
    await done("setMailboxMembers", [form({ id: "three", members: ["mia", "noe"] })]);
    assert.deepEqual(await members(), ["one:mia", "three:mia", "three:noe", "two:mia"]);
    await done("setMailboxMembers", [form({ id: "three" })]);
    assert.deepEqual(await members(), ["one:mia", "two:mia"]);
  });

  test("admins and unknown people aren't added; an unknown mailbox is refused", async () => {
    await done("setMailboxMembers", [form({ id: "one", members: ["ada", "nobody", "noe"] })]);
    assert.deepEqual(await members(), ["one:noe", "two:mia"]);
    await refused("setMailboxMembers", [form({ id: "gone", members: ["noe"] })]);
  });
});

describe("users", () => {
  const lea = { name: "Lea", email: "Lea@alpha.test", password: "long-enough-1", role: "member" };
  const created = () => one("SELECT * FROM users WHERE email = 'lea@alpha.test'");

  test("a new member opens the mailboxes chosen, and only those", async () => {
    await done("createUserAction", [form({ ...lea, mailboxes: ["one", "three"] })]);
    const user = await created();
    assert.deepEqual([user.name, user.role, user.can_campaign], ["Lea", "member", 0]);
    assert.deepEqual((await all("SELECT mailbox_id FROM mailbox_members WHERE user_id = ? ORDER BY 1", user.id)).map((r) => r.mailbox_id), ["one", "three"]);
    await db.prepare("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").bind(sha256("session-lea"), user.id, t + 3600e3, t).run();
    assert.deepEqual([await opens("session-lea", "one"), await opens("session-lea", "two"), await opens("session-lea", "three")], [200, 403, 200]);
    // Nobody else's access changed.
    assert.equal(await opens(MEMBER, "one"), 200);
  });

  test("the Campaigns right is saved; an admin needs no mailbox of their own", async () => {
    await done("createUserAction", [form({ ...lea, can_campaign: "on" })]);
    assert.equal((await created()).can_campaign, 1);
    await done("createUserAction", [form({ ...lea, email: "max@alpha.test", role: "admin", mailboxes: ["one"] })]);
    assert.equal((await one("SELECT role FROM users WHERE email = 'max@alpha.test'")).role, "admin");
    assert.deepEqual(await members(), ["one:mia", "two:mia"]);
  });

  test("an email already used or a short password is refused", async () => {
    await refused("createUserAction", [form({ ...lea, email: "mia@alpha.test" })]);
    await refused("createUserAction", [form({ ...lea, password: "short" })]);
  });

  test("removing someone ends their access and keeps the mailboxes; not yourself", async () => {
    await done("deleteUserAction", ["mia"]);
    assert.equal(await one("SELECT 1 FROM users WHERE id = 'mia'"), null);
    assert.deepEqual(await members(), []);
    assert.notEqual(await opens(MEMBER, "one"), 200);
    assert.equal((await one("SELECT COUNT(*) AS n FROM mailboxes")).n, 3);
    await refused("deleteUserAction", ["ada"]);
  });
});

describe("domains", () => {
  const domain = (name) => one("SELECT id, active FROM domains WHERE name = ?", name);

  test("added once, on, and only if it's a domain name", async () => {
    const r = await done("createDomain", [form({ name: "@New.test" })]);
    const row = await domain("new.test");
    assert.equal(row.active, 1);
    assert.equal(r.redirect, `/admin/domains/${row.id}`);
    await refused("createDomain", [form({ name: "NEW.test" })]);
    await refused("createDomain", [form({ name: "not a domain" })]);
  });

  test("turned off and on, alone", async () => {
    await done("setDomainActive", ["empty", false]);
    assert.deepEqual([(await domain("empty.test")).active, (await domain("alpha.test")).active], [0, 1]);
    await done("setDomainActive", ["empty", true]);
    assert.equal((await domain("empty.test")).active, 1);
  });

  test("removed with what keys were given on it, unless it still has mailboxes", async () => {
    await done("deleteDomain", ["empty"]);
    assert.equal(await domain("empty.test"), null);
    assert.deepEqual((await all("SELECT key_id, target_id FROM api_key_grants")).map((g) => `${g.key_id}:${g.target_id}`), ["k2:alpha"]);
    await refused("deleteDomain", ["alpha"]);
  });

  test("turned off, it takes no new mailbox and sends nothing; the others still do", async () => {
    await db.prepare("UPDATE api_key_grants SET can_send = 1 WHERE key_id = 'k2'").run();
    const send = async () => {
      const body = JSON.stringify({ from: "one@alpha.test", to: "someone@elsewhere.test", subject: "Hi", text: "Hi" });
      const res = await request("/api/v1/send", { method: "POST", headers: { Authorization: "Bearer k2", "Content-Type": "application/json" }, body });
      return { ok: res.ok, text: await res.text() };
    };
    const sent = await send();
    assert.ok(sent.ok, sent.text);
    await done("setDomainActive", ["alpha", false]);
    assert.match((await send()).text, /Sending from alpha\.test is disabled/);
    await refused("createMailbox", [form({ local: "new", domain: "alpha.test" })]);
    await refused("createMailbox", [form({ local: "new", domain: "unknown.test" })]);
    await done("createMailbox", [form({ local: "new", domain: "empty.test" })]);
    assert.ok(await one("SELECT 1 FROM mailboxes WHERE address = 'new@empty.test'"));
  });

  test("Admin counts each one's mailboxes, and its page lists its own", async () => {
    await db.prepare("INSERT INTO mailboxes (id, address, display_name, signature, active, created_at) VALUES ('lone', 'lone@empty.test', 'Lone', '', 1, 0)").run();
    const list = await html("/admin/domains");
    assert.match(list, /alpha\.test[^]*?3 mailboxes[^]*?empty\.test[^]*?1 mailbox\b/);
    const links = (page) => [...new Set([...page.matchAll(/href="\/admin\/mailboxes\/(\w+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(links(await html("/admin/domains/alpha")), ["one", "three", "two"]);
    assert.deepEqual(links(await html("/admin/domains/empty")), ["lone"]);
  });

  test("someone's Security page names the domains their assistants were given, and no other", async () => {
    await db.prepare(grant("assistant", "domain", "alpha")).run();
    const page = await html("/account/security", MEMBER);
    assert.match(page, /All of alpha\.test/);
    assert.ok(!page.includes("empty.test"));
  });

  test("someone's Security page names the mailboxes their assistants were given, and no other", async () => {
    await db.prepare("INSERT OR IGNORE INTO mailboxes (id, address, display_name, signature, active, created_at) VALUES ('lone', 'lone@empty.test', 'Lone', '', 1, 0)").run();
    await db.prepare(grant("assistant", "mailbox", "three")).run();
    const page = await html("/account/security", MEMBER);
    assert.match(page, /three@alpha\.test/);
    assert.ok(!page.includes("lone@empty.test"), "nor one no grant is on");
  });
});

describe("API keys", () => {
  test("a revoked key stops working; the others, and people's assistants, don't", async () => {
    const asks = async (k) => (await request("/api/v1/mailboxes", { headers: { Authorization: `Bearer ${k}` } })).status;
    assert.deepEqual([await asks("k1"), await asks("k2")], [200, 200]);
    await done("revokeKeyAction", ["k1"]);
    assert.deepEqual([await asks("k1"), await asks("k2")], [401, 200]);
    await call("revokeKeyAction", ["assistant"]);
    assert.equal((await one("SELECT revoked_at FROM api_keys WHERE id = 'assistant'")).revoked_at, null);
  });
});

describe("webhooks", () => {
  const hook = (id) => one("SELECT * FROM webhooks WHERE id = ?", id);
  const fields = { name: "Shop", url: "https://hooks.test/shop", events: ["message.received", "message.sent"], mailbox_id: "one" };

  test("added with its own secret, for the mailbox and events chosen", async () => {
    const r = await done("createWebhookAction", [form(fields)]);
    const row = await hook(r.redirect.split("/").pop());
    assert.deepEqual([row.name, row.url, row.events, row.mailbox_id, row.active], ["Shop", fields.url, "message.received,message.sent", "one", 1]);
    assert.ok(row.secret.length > 20);
    await refused("createWebhookAction", [form({ ...fields, url: "http://hooks.test/shop" })]);
    await refused("createWebhookAction", [form({ ...fields, mailbox_id: "gone" })]);
  });

  test("saving changes that one and keeps its secret; a new secret changes nothing else", async () => {
    const other = await hook("h2");
    await done("updateWebhookAction", [form({ ...fields, id: "h1", mailbox_id: "all" })]); // the switch, off
    const saved = await hook("h1");
    assert.deepEqual([saved.name, saved.url, saved.events, saved.mailbox_id, saved.active, saved.secret], ["Shop", fields.url, "message.received,message.sent", null, 0, "secret-h1"]);
    await done("rotateSecretAction", ["h1"]);
    const { secret, ...rest } = await hook("h1");
    assert.notEqual(secret, "secret-h1");
    assert.deepEqual({ ...rest, secret: "secret-h1" }, saved);
    assert.deepEqual(await hook("h2"), other);
  });

  test("a test event and a retry go to that webhook; a delivery of another one is refused", async () => {
    await done("testWebhookAction", ["h1"]);
    assert.deepEqual(received, [{ url: "https://hooks.test/h1", event: "ping" }]);
    await done("retryDeliveryAction", ["h1", "d-h1"]);
    assert.equal((await one("SELECT status FROM webhook_deliveries WHERE id = 'd-h1'")).status, "success");
    received = [];
    await refused("retryDeliveryAction", ["h1", "d-h2"]);
    assert.deepEqual(received, []);
  });

  test("Admin lists them newest first, with how many deliveries failed; each page shows its own last 30", async () => {
    await db.batch([
      db.prepare("UPDATE webhooks SET created_at = created_at + 1 WHERE id = 'h2'"),
      ...Array.from({ length: 32 }, (_, i) => db.prepare(`INSERT INTO webhook_deliveries (id, webhook_id, event, payload, status, attempts, created_at) VALUES ('n${i}', 'h1', 'event-${i}.', '{}', ?, 1, ${t + 1 + i})`).bind(i ? "success" : "failed")),
    ]);
    const list = await html("/admin/api/webhooks");
    assert.deepEqual([...list.matchAll(/href="\/admin\/webhooks\/(\w+)"/g)].map((m) => m[1]), ["h2", "h1"]);
    assert.deepEqual([...list.matchAll(/>(\d+)(?:<!-- -->)? failed</g)].map((m) => m[1]), ["1", "2"]);
    const shown = (page) => [...page.matchAll(/>(event-\d+\.|ping)</g)].map((m) => m[1]);
    assert.deepEqual(shown(await html("/admin/webhooks/h1")), Array.from({ length: 30 }, (_, i) => `event-${31 - i}.`));
    assert.deepEqual(shown(await html("/admin/webhooks/h2")), ["ping"]);
  });

  test("deleted with its deliveries, and no other", async () => {
    await done("deleteWebhookAction", ["h1"]);
    assert.deepEqual((await all("SELECT id FROM webhooks")).map((r) => r.id), ["h2"]);
    assert.deepEqual((await all("SELECT id FROM webhook_deliveries")).map((r) => r.id), ["d-h2"]);
  });
});

describe("a page for one record", () => {
  const status = async (path, session = ADMIN) => {
    const res = await request(path, { headers: { Cookie: `kb_session=${session}` } });
    await res.text();
    return res.status;
  };

  test("one that exists opens; one that doesn't is a 404, for each kind", async () => {
    for (const [kind, id] of [["domains", "alpha"], ["mailboxes", "one"], ["webhooks", "h1"]]) {
      assert.equal(await status(`/admin/${kind}/${id}`), 200, kind);
      assert.equal(await status(`/admin/${kind}/nope`), 404, kind);
    }
    // Ids are the record's own: a domain's id doesn't open a mailbox's page, and the other way round.
    assert.equal(await status("/admin/mailboxes/alpha"), 404);
    assert.equal(await status("/admin/domains/one"), 404);
  });

  test("a member gets neither, whether it exists or not", async () => {
    for (const path of ["/admin/domains/alpha", "/admin/domains/nope", "/admin/webhooks/h1", "/admin/mailboxes/one"]) assert.equal(await status(path, MEMBER), 403, path);
  });
});

describe("without being an admin", () => {
  const hook = { name: "x", url: "https://hooks.test/x", events: "message.received" };
  for (const [name, ...args] of [
    ["setMailboxMembers", form({ id: "three", members: ["mia"] })],
    ["createUserAction", form({ name: "x", email: "x@alpha.test", password: "long-enough-1", role: "admin" })],
    ["deleteUserAction", "noe"],
    ["createDomain", form({ name: "new.test" })],
    ["setDomainActive", "empty", false],
    ["deleteDomain", "empty"],
    ["revokeKeyAction", "k1"],
    ["createWebhookAction", form(hook)],
    ["updateWebhookAction", form({ ...hook, id: "h1" })],
    ["testWebhookAction", "h1"],
    ["retryDeliveryAction", "h1", "d-h1"],
    ["rotateSecretAction", "h1"],
    ["deleteWebhookAction", "h1"],
  ])
    // Asked from a page each of them can open, so it's the function that refuses, not the page.
    test(`${name} is refused and changes nothing`, async () => {
      const before = await snapshot();
      assert.deepEqual([(await call(name, args, MEMBER, "/mb/two/inbox")).status, (await call(name, args, null, "/login")).status], [403, 401]);
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(received, []);
    });
});
