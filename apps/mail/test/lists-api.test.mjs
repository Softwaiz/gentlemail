/*
 * Lists through the public API: API keys reach exactly the lists their Lists grants allow, mail keys reach no
 * list and lists keys no mail, someone who left is never subscribed again by a call, and webhooks hear who joined
 * and who left. What each key may do is written out by hand in KEYS: the test states the rules.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

let mf, db, request;
const hooks = []; // what webhooks received

/* Each key: its mailbox grants and its Lists grants ([list id or "" for all, read, write]). */
const KEYS = {
  mailOnly: { mail: [["all", "", 1, 1, 1]], lists: [] },
  allLists: { mail: [], lists: [["", 1, 1]] },
  readL1: { mail: [], lists: [["l1", 1, 0]] },
  writeL1: { mail: [], lists: [["l1", 0, 1]] },
  // A grant on all lists that allows nothing.
  nothing: { mail: [], lists: [["", 0, 0]] },
  revoked: { mail: [], lists: [["", 1, 1]], revoked: true },
};
const secretOf = (name) => `gm_test_${name}_${"x".repeat(24)}`;
const ADMIN = "session-keys-admin";

before(async () => {
  const t = Date.now();
  const rows = [
    `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('ua', 'admin@alpha.test', 'Ada', 'x', 'admin', ${t});`,
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(ADMIN))}, 'ua', ${t + 3600e3}, ${t});`,
    `INSERT INTO domains (id, name, active, created_at) VALUES ('dA', 'alpha.test', 1, ${t});`,
    `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mA1', 'one@alpha.test', 'One', 1, ${t});`,
    `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('l1', 'Product updates', 'Monthly', 1, ${t}, ${t});`,
    `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('l2', 'Events', '', 0, ${t}, ${t});`,
    `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l1', 'company', 'Company', 'text', 0);`,
    `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l1', 'seats', 'Seats', 'number', 1);`,
    `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l1', 'since', 'Customer since', 'date', 2);`,
    // Someone on l2 only: no key with grants on l1 alone may see them.
    `INSERT INTO subscribers (id, email, first_name, last_name, fields, created_at, updated_at) VALUES ('s_l2', 'events@x.test', 'Eve', '', '{}', ${t}, ${t});`,
    `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at) VALUES ('l2', 's_l2', 'subscribed', 'manual', ${t}, ${t}, ${t});`,
    // A webhook narrowed to a mailbox still gets subscriber events; one for mail only gets none.
    `INSERT INTO webhooks (id, name, url, secret, mailbox_id, events, active, created_at) VALUES ('wh1', 'Signups', 'https://hooks.test/lists', 'whsec_x', 'mA1', 'subscriber.subscribed,subscriber.unsubscribed', 1, ${t});`,
    `INSERT INTO webhooks (id, name, url, secret, mailbox_id, events, active, created_at) VALUES ('wh2', 'Mail', 'https://hooks.test/mail', 'whsec_y', NULL, 'message.received', 1, ${t});`,
  ];
  for (const [name, k] of Object.entries(KEYS)) {
    rows.push(
      `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at, revoked_at) VALUES (${q(name)}, ${q(name)}, 'gm_test', ${q(sha256(secretOf(name)))}, '', ${t}, ${k.revoked ? t : "NULL"});`,
    );
    for (const [type, id, r, o, s] of k.mail)
      rows.push(`INSERT INTO api_key_grants (key_id, target_type, target_id, can_read, can_organize, can_send) VALUES (${q(name)}, ${q(type)}, ${q(id)}, ${r}, ${o}, ${s});`);
    for (const [list, r, w] of k.lists)
      rows.push(`INSERT INTO api_key_list_grants (key_id, list_id, can_read, can_write) VALUES (${q(name)}, ${q(list)}, ${r}, ${w});`);
  }
  ({ mf, db, request } = await startWorker(rows.join("\n"), {
    outbound: async (req) => {
      hooks.push({ url: req.url, event: req.headers.get("x-gentlemail-event"), body: JSON.parse(await req.text()) });
      return new Response("ok");
    },
  }));
});
after(() => mf?.dispose());

async function call(key, method, path, body) {
  const headers = { "Content-Type": "application/json" };
  if (key) headers.Authorization = `Bearer ${key.startsWith("gm_") ? key : secretOf(key)}`;
  const res = await request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, data: type.includes("application/json") ? await res.json() : await res.text() };
}
const put = (body, key = "allLists", list = "l1") => call(key, "PUT", `/api/v1/lists/${list}/subscribers`, body);
const row = (email, list = "l1") =>
  db
    .prepare("SELECT s.*, lm.status, lm.source, lm.left_via FROM subscribers s JOIN list_members lm ON lm.subscriber_id = s.id AND lm.list_id = ? WHERE s.email = ?")
    .bind(list, email)
    .first();
/** Deliveries recorded for the signups webhook, by event, for this address. */
const deliveries = async (email) =>
  (await db.prepare("SELECT event, payload FROM webhook_deliveries WHERE webhook_id = 'wh1' ORDER BY rowid").all()).results
    .map((d) => ({ event: d.event, data: JSON.parse(d.payload).data }))
    .filter((d) => d.data.email === email);

describe("lists API access", () => {
  const endpoints = [
    ["GET", "/api/v1/lists"],
    ["GET", "/api/v1/lists/l1"],
    ["GET", "/api/v1/lists/l1/subscribers"],
    ["PUT", "/api/v1/lists/l1/subscribers", { email: "nobody@x.test" }],
    ["GET", "/api/v1/lists/l2/subscribers/s_l2"],
    ["PATCH", "/api/v1/lists/l2/subscribers/s_l2", { first_name: "Hacked" }],
    ["DELETE", "/api/v1/lists/l2/subscribers/s_l2"],
  ];

  test("no key, a revoked key or a token from signing in: refused everywhere", async () => {
    for (const [method, path, body] of endpoints) {
      assert.equal((await call(null, method, path, body)).status, 401, `no key: ${method} ${path}`);
      assert.equal((await call("revoked", method, path, body)).status, 401, `revoked: ${method} ${path}`);
      assert.equal((await call("gm_at_whatever", method, path, body)).status, 401, `unknown: ${method} ${path}`);
    }
  });

  test("a mail key reaches no list, and a lists key no mail", async () => {
    for (const [method, path, body] of endpoints) assert.equal((await call("mailOnly", method, path, body)).status, 403, `mail key: ${method} ${path}`);
    for (const key of ["nothing"]) for (const [method, path, body] of endpoints) assert.equal((await call(key, method, path, body)).status, 403, `${key}: ${method} ${path}`);
    for (const path of ["/api/v1/mailboxes", "/api/v1/messages"]) assert.equal((await call("allLists", "GET", path)).status, 403, `lists key: ${path}`);
    assert.equal((await call("allLists", "POST", "/api/v1/send", { from: "one@alpha.test", to: "a@b.test", text: "hi" })).status, 403);
    // Nothing changed for the person on l2.
    assert.equal((await row("events@x.test", "l2")).first_name, "Eve");
    assert.equal((await row("events@x.test", "l2")).status, "subscribed");
  });

  test("a key on one list sees that list only; another is as if it didn't exist", async () => {
    const all = await call("readL1", "GET", "/api/v1/lists");
    assert.equal(all.status, 200);
    assert.deepEqual(
      all.data.data.map((l) => l.id),
      ["l1"],
    );
    for (const [method, path, body] of endpoints.slice(4)) assert.equal((await call("readL1", method, path, body)).status, method === "GET" ? 404 : 403, `${method} ${path}`);
    assert.equal((await call("readL1", "GET", "/api/v1/lists/l2")).status, 404);
    assert.equal((await call("writeL1", "GET", "/api/v1/lists/l2")).status, 403, "a write-only key has no read on any list");
    assert.equal((await call("writeL1", "PUT", "/api/v1/lists/l2/subscribers", { email: "a@x.test" })).status, 404);
    assert.equal(await row("a@x.test", "l2"), null);
  });

  test("read can't write, and write can't read", async () => {
    const r = await put({ email: "readonly@x.test" }, "readL1");
    assert.equal(r.status, 403, "no write on any list");
    assert.equal(await row("readonly@x.test"), null);

    const w = await put({ email: "signup@x.test", first_name: "Sam" }, "writeL1");
    assert.equal(w.status, 201);
    assert.equal((await row("signup@x.test")).status, "subscribed");
    assert.equal((await call("writeL1", "GET", "/api/v1/lists")).status, 403);
    assert.equal((await call("writeL1", "GET", "/api/v1/lists/l1/subscribers/signup@x.test")).status, 403);
  });

  test("every list, now and later: a list created after the key is reachable", async () => {
    const t = Date.now();
    await db.prepare(`INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('l3', 'Later', '', 0, ${t}, ${t})`).run();
    assert.equal((await call("allLists", "GET", "/api/v1/lists/l3")).status, 200);
    assert.equal((await call("readL1", "GET", "/api/v1/lists/l3")).status, 404);
  });
});

describe("adding and updating through the API", () => {
  beforeEach(() => (hooks.length = 0));

  test("one person: added, then updated; fields typed; mistakes refused", async () => {
    const a = await put({ email: " Ana@Example.TEST ", first_name: "Ana", language: "fr", fields: { company: "Acme", seats: "12", since: "2026-01-15" } });
    assert.equal(a.status, 201);
    assert.equal(a.data.result, "added");
    assert.equal(a.data.subscriber.email, "ana@example.test");
    assert.deepEqual(a.data.subscriber.fields, { company: "Acme", seats: 12, since: "2026-01-15" });
    assert.equal(a.data.subscriber.source, "api");
    assert.equal(a.data.subscriber.list.id, "l1");

    const b = await put({ email: "ana@example.test", last_name: "Diallo", fields: { seats: "" } });
    assert.equal(b.status, 200);
    assert.equal(b.data.result, "updated");
    assert.equal(b.data.subscriber.first_name, "Ana", "what isn't given is kept");
    assert.equal(b.data.subscriber.last_name, "Diallo");
    assert.deepEqual(b.data.subscriber.fields, { company: "Acme", since: "2026-01-15" }, "an empty value removes it");

    for (const [body, code] of [
      [{ email: "not an address" }, "invalid_email"],
      [{ first_name: "No email" }, "invalid_email"],
      [{ email: "x@x.test", language: "de" }, "invalid_language"],
      [{ email: "x@x.test", fields: { plan: "pro" } }, "unknown_field"],
      [{ email: "x@x.test", fields: { seats: "many" } }, "invalid_field"],
      [{ email: "x@x.test", fields: { since: "15/01/2026" } }, "invalid_field"],
      [{ email: "x@x.test", first_name: 3 }, "invalid_first_name"],
    ]) {
      const r = await put(body);
      assert.equal(r.status, 422, JSON.stringify(body));
      assert.equal(r.data.error.code, code, JSON.stringify(body));
    }
    assert.equal((await put([1, 2])).status, 400);
    assert.equal(await row("x@x.test"), null);
  });

  test("someone who left is never subscribed again by a call, whatever it says", async () => {
    await put({ email: "leaver@x.test", first_name: "Lee" });
    const del = await call("allLists", "DELETE", "/api/v1/lists/l1/subscribers/leaver@x.test");
    assert.equal(del.status, 200);
    assert.equal(del.data.status, "unsubscribed");
    assert.equal(del.data.left_via, "api");
    assert.equal((await call("allLists", "DELETE", "/api/v1/lists/l1/subscribers/leaver@x.test")).status, 200, "twice is fine");

    const again = await put({ email: "leaver@x.test", first_name: "Leo", status: "subscribed" });
    assert.equal(again.status, 200);
    assert.equal(again.data.result, "not_resubscribed");
    assert.equal(again.data.subscriber.status, "unsubscribed");
    assert.equal(again.data.subscriber.first_name, "Leo", "their details are still updated");
    const patched = await call("allLists", "PATCH", "/api/v1/lists/l1/subscribers/leaver@x.test", { status: "subscribed", last_name: "L" });
    assert.equal(patched.data.status, "unsubscribed");
    assert.equal((await row("leaver@x.test")).status, "unsubscribed");

    // Another list is another choice.
    assert.equal((await put({ email: "leaver@x.test" }, "allLists", "l2")).data.result, "added");
  });

  test("up to 100 at once, each with its own result", async () => {
    await db.prepare("INSERT INTO erased_subscribers (email_hash, erased_at) VALUES (?, ?)").bind(sha256("erased:gone@x.test"), Date.now()).run();
    await put({ email: "batch-left@x.test" });
    await call("allLists", "DELETE", "/api/v1/lists/l1/subscribers/batch-left@x.test");
    await put({ email: "batch-there@x.test", first_name: "Old" });

    const r = await put({
      subscribers: [
        { email: "batch-new@x.test", fields: { company: "New" } },
        { email: "batch-there@x.test", first_name: "New" },
        { email: "batch-left@x.test" },
        { email: "gone@x.test" },
        { email: "nope" },
      ],
    });
    assert.equal(r.status, 200);
    assert.deepEqual(
      r.data.data.map((x) => x.result),
      ["added", "updated", "not_resubscribed", "erased", "invalid_email"],
    );
    assert.equal(r.data.data[3].subscriber, null);
    assert.equal((await row("batch-there@x.test")).first_name, "New");
    assert.equal((await row("batch-left@x.test")).status, "unsubscribed");
    assert.equal(await row("gone@x.test"), null);

    const many = Array.from({ length: 100 }, (_, i) => ({ email: `bulk${i}@x.test` }));
    const big = await put({ subscribers: many });
    assert.equal(big.status, 200);
    assert.equal(big.data.data.filter((x) => x.result === "added").length, 100);
    assert.equal((await put({ subscribers: [...many, { email: "one-more@x.test" }] })).data.error.code, "too_many");
    assert.equal((await put({ subscribers: [{ email: "d@x.test" }, { email: "D@x.test" }] })).data.error.code, "duplicate_email");
    assert.equal((await put({ subscribers: [{ email: "ok@x.test" }, { email: "ok2@x.test", language: "xx" }] })).status, 422);
    assert.equal(await row("ok@x.test"), null, "a refused batch saves nobody");
  });

  test("reading: a page of subscribers by status, and one by id or address", async () => {
    const page = await call("readL1", "GET", "/api/v1/lists/l1/subscribers?status=unsubscribed&limit=2");
    assert.equal(page.status, 200);
    assert.ok(page.data.data.every((s) => s.status === "unsubscribed"));
    assert.equal(page.data.limit, 2);
    assert.equal(page.data.has_more, page.data.total > 2);
    const one = await call("readL1", "GET", "/api/v1/lists/l1/subscribers/ana%40example.test");
    assert.equal(one.data.first_name, "Ana");
    assert.equal((await call("readL1", "GET", `/api/v1/lists/l1/subscribers/${one.data.id}`)).data.email, "ana@example.test");
    assert.equal((await call("readL1", "GET", "/api/v1/lists/l1/subscribers/events@x.test")).status, 404, "on another list");
    for (const qs of ["status=gone", "limit=0", "limit=101", "page=0"]) assert.equal((await call("readL1", "GET", `/api/v1/lists/l1/subscribers?${qs}`)).status, 422, qs);
    const list = await call("readL1", "GET", "/api/v1/lists/l1");
    assert.deepEqual(
      list.data.fields.map((f) => f.key),
      ["company", "seats", "since"],
    );
    assert.equal(list.data.counts.subscribed + list.data.counts.unsubscribed > 100, true);
  });

  test("someone on two lists is answered as each list has them", async () => {
    for (const list of ["l1", "l2"]) await put({ email: "two@x.test" }, "allLists", list);
    await call("allLists", "DELETE", "/api/v1/lists/l1/subscribers/two@x.test");
    const statuses = [];
    for (const list of ["l1", "l2"]) statuses.push((await put({ email: "two@x.test" }, "allLists", list)).data.subscriber.status);
    assert.deepEqual(statuses, ["unsubscribed", "subscribed"]);
  });

  test("PATCH changes only what's given; an address someone else has is refused", async () => {
    await put({ email: "pat@x.test", first_name: "Pat", last_name: "Lee", fields: { company: "A" } });
    const r = await call("allLists", "PATCH", "/api/v1/lists/l1/subscribers/pat@x.test", { last_name: "Kim", fields: { seats: 3 } });
    assert.equal(r.status, 200);
    assert.equal(r.data.first_name, "Pat");
    assert.equal(r.data.last_name, "Kim");
    assert.deepEqual(r.data.fields, { company: "A", seats: 3 });
    const taken = await call("allLists", "PATCH", "/api/v1/lists/l1/subscribers/pat@x.test", { email: "ana@example.test" });
    assert.equal(taken.status, 409);
    assert.equal((await call("allLists", "PATCH", "/api/v1/lists/l1/subscribers/nobody@x.test", { first_name: "N" })).status, 404);
  });

  test("webhooks hear who joined and who left, not who was only updated", async () => {
    await put({ email: "hook@x.test" });
    await put({ email: "hook@x.test", first_name: "Again" });
    await call("allLists", "DELETE", "/api/v1/lists/l1/subscribers/hook@x.test");
    await put({ email: "hook@x.test" });
    const seen = await deliveries("hook@x.test");
    assert.deepEqual(
      seen.map((d) => d.event),
      ["subscriber.subscribed", "subscriber.unsubscribed"],
    );
    assert.equal(seen[0].data.list.id, "l1");
    assert.equal(seen[1].data.left_via, "api");
    // Delivered to the signups webhook (narrowed to a mailbox), never to the mail one.
    assert.ok(hooks.some((h) => h.url === "https://hooks.test/lists" && h.event === "subscriber.subscribed"));
    assert.ok(!hooks.some((h) => h.url === "https://hooks.test/mail"));
    const mailDeliveries = await db.prepare("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE webhook_id = 'wh2'").first();
    assert.equal(mailDeliveries.n, 0);
  });
});

describe("the Lists permission in Admin", () => {
  /** Calls a server function in actions/admin.ts as the admin. */
  async function admin(name, args) {
    const multipart = new Response(await encodeReply(args));
    const res = await request(`/admin/api?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/admin.ts#${name}`)}`, {
      method: "POST",
      headers: { Cookie: `kb_session=${ADMIN}`, Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
      body: await multipart.arrayBuffer(),
    });
    assert.equal(res.status, 200);
    return (await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } })).actionResult;
  }
  const form = (pairs) => {
    const f = new FormData();
    for (const [k, v] of pairs) f.append(k, v);
    return f;
  };

  test("a key with only Lists can be created, and reaches only its list", async () => {
    const r = await admin("createKeyAction", [form([["name", "Signups"], ["list_write", "list:l2"], ["list_read", "list:gone"]])]);
    assert.equal(r.ok, true, JSON.stringify(r));
    const grants = (await db.prepare("SELECT g.list_id, g.can_read, g.can_write FROM api_key_list_grants g JOIN api_keys k ON k.id = g.key_id WHERE k.name = 'Signups'").all()).results;
    assert.deepEqual(grants, [{ list_id: "l2", can_read: 0, can_write: 1 }], "a list that doesn't exist is dropped");
    assert.equal((await call(r.data.key, "PUT", "/api/v1/lists/l2/subscribers", { email: "from-admin@x.test" })).status, 201);
    assert.equal((await call(r.data.key, "PUT", "/api/v1/lists/l1/subscribers", { email: "from-admin@x.test" })).status, 404);
    assert.equal((await call(r.data.key, "GET", "/api/v1/mailboxes")).status, 403);
  });

  test("a key with nothing ticked is refused; editing replaces the Lists grants; deleting a list removes them", async () => {
    const none = await admin("createKeyAction", [form([["name", "Empty"]])]);
    assert.equal(none.ok, false);
    const k = await admin("createKeyAction", [form([["name", "Both"], ["read", "all"], ["list_read", "all"]])]);
    const { id } = await db.prepare("SELECT id FROM api_keys WHERE name = 'Both'").first();
    await admin("updateKeyAccessAction", [id, form([["read", "all"], ["list_read", "list:l1"], ["list_write", "list:l1"]])]);
    assert.deepEqual((await db.prepare("SELECT list_id, can_read, can_write FROM api_key_list_grants WHERE key_id = ?").bind(id).all()).results, [
      { list_id: "l1", can_read: 1, can_write: 1 },
    ]);
    assert.equal((await call(k.data.key, "GET", "/api/v1/lists/l2")).status, 404);
    assert.equal((await call(k.data.key, "GET", "/api/v1/mailboxes")).status, 200, "its mail access is kept");
  });
});

describe("fixes from review", () => {
  test("a person's values for other lists never show on this one", async () => {
    await db.prepare("INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l2', 'ticket', 'Ticket', 'text', 0)").run();
    await put({ email: "shared@x.test", fields: { ticket: "VIP-7" } }, "allLists", "l2");
    // A key for l1 only adds the same person: it sees their l1 fields, not l2's ticket.
    const a = await put({ email: "shared@x.test", fields: { company: "Acme" } }, "writeL1");
    assert.equal(a.status, 201);
    assert.deepEqual(a.data.subscriber.fields, { company: "Acme" });
    for (const r of [await call("readL1", "GET", "/api/v1/lists/l1/subscribers/shared@x.test"), await call("readL1", "GET", "/api/v1/lists/l1/subscribers?q=shared")]) {
      assert.equal(r.status, 200);
      assert.doesNotMatch(JSON.stringify(r.data), /VIP-7/);
    }
    const hook = (await deliveries("shared@x.test")).at(-1);
    assert.deepEqual(hook.data.fields, { company: "Acme" }, "webhooks too");
    // Still kept for l2.
    assert.deepEqual(JSON.parse((await row("shared@x.test", "l2")).fields), { ticket: "VIP-7", company: "Acme" });
  });

  test("only a key for all lists changes an address", async () => {
    await put({ email: "moving@x.test" });
    const r = await call("writeL1", "PATCH", "/api/v1/lists/l1/subscribers/moving@x.test", { email: "moved@x.test" });
    assert.equal(r.status, 403);
    assert.equal(r.data.error.code, "all_lists_required");
    assert.ok(await row("moving@x.test"));
    assert.equal((await call("writeL1", "PATCH", "/api/v1/lists/l1/subscribers/moving@x.test", { email: "Moving@X.test", first_name: "Mo" })).status, 200, "the same address is fine");
    assert.equal((await call("allLists", "PATCH", "/api/v1/lists/l1/subscribers/moving@x.test", { email: "moved@x.test" })).status, 200);
    assert.ok(await row("moved@x.test"));
  });

  test("a field value is a string, a number or null", async () => {
    for (const v of [true, { a: 1 }, ["x"]]) {
      const r = await put({ email: "typed@x.test", fields: { company: v } });
      assert.equal(r.status, 422, JSON.stringify(v));
      assert.equal(r.data.error.code, "invalid_field");
    }
    assert.equal(await row("typed@x.test"), null);
  });

  test("a bulk call never writes someone erased, and the same bad address twice is just invalid", async () => {
    await put({ email: "gone-too@x.test", first_name: "Gone" });
    const { id } = await row("gone-too@x.test");
    await db.batch([
      db.prepare("DELETE FROM list_members WHERE subscriber_id = ?").bind(id),
      db.prepare("DELETE FROM subscribers WHERE id = ?").bind(id),
      db.prepare("INSERT INTO erased_subscribers (email_hash, erased_at) VALUES (?, ?)").bind(sha256("erased:gone-too@x.test"), Date.now()),
    ]);
    const r = await put({ subscribers: [{ email: "gone-too@x.test", first_name: "Back" }, { email: "not-an-address" }, { email: "not-an-address" }, { email: "fine@x.test" }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.data.map((x) => x.result), ["erased", "invalid_email", "invalid_email", "added"]);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE email = 'gone-too@x.test'").first("n"), 0);
  });

  test("100 people in one call, some known, take a handful of statements and all land", async () => {
    await put({ email: "known-0@x.test", first_name: "Known", fields: { company: "Old" } });
    const people = Array.from({ length: 100 }, (_, i) => (i % 2 ? { email: `bulk-${i}@x.test`, first_name: `P${i}` } : { email: `known-${i}@x.test`, fields: { seats: i } }));
    const r = await put({ subscribers: people });
    assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
    assert.equal(r.data.data.length, 100);
    assert.ok(r.data.data.every((x) => x.subscriber?.id));
    const k = await row("known-0@x.test");
    assert.equal(k.first_name, "Known", "what isn't given is kept");
    assert.deepEqual(JSON.parse(k.fields), { company: "Old", seats: 0 });
    assert.equal((await row("bulk-99@x.test")).first_name, "P99");
  });

  test("two calls adding the same new address at once make one person", async () => {
    const [a, b] = await Promise.all([put({ email: "race@x.test", first_name: "Ra" }), put({ email: "race@x.test", last_name: "Ce" })]);
    // Both succeed (each may say "added": they looked before either wrote).
    assert.ok([200, 201].includes(a.status) && [200, 201].includes(b.status), `${a.status} ${b.status}`);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE email = 'race@x.test'").first("n"), 1);
  });
});

describe("fixes from the second review", () => {
  async function listsAction(name, args) {
    const multipart = new Response(await encodeReply(args));
    const res = await request(`/lists?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/lists.ts#${name}`)}`, {
      method: "POST",
      headers: { Cookie: `kb_session=${ADMIN}`, Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
      body: await multipart.arrayBuffer(),
    });
    return (await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } })).actionResult;
  }

  test("a page past the end is empty, so a client paging through stops", async () => {
    const first = await call("readL1", "GET", "/api/v1/lists/l1/subscribers?limit=100");
    const r = await call("readL1", "GET", `/api/v1/lists/l1/subscribers?limit=100&page=${Math.ceil(first.data.total / 100) + 1}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.data, []);
    assert.equal(r.data.has_more, false);
  });

  test("erasing someone removes the webhook deliveries about them", async () => {
    const a = await put({ email: "forget-me@x.test", first_name: "Fay" });
    assert.ok((await deliveries("forget-me@x.test")).length > 0);
    const r = await listsAction("eraseSubscriberAction", ["l1", a.data.subscriber.id, "forget-me@x.test"]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(await deliveries("forget-me@x.test"), []);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE payload LIKE '%forget-me%'").first("n"), 0);
  });

  test("a key for one list adding someone known elsewhere gets back only what it sent", async () => {
    await put({ email: "private@x.test", first_name: "Jane", last_name: "Doe", language: "fr" }, "allLists", "l2");
    const r = await put({ email: "private@x.test", last_name: "D." }, "writeL1");
    assert.equal(r.status, 201);
    assert.equal(r.data.result, "added");
    assert.equal(r.data.subscriber.first_name, null);
    assert.equal(r.data.subscriber.last_name, "D.");
    assert.equal(r.data.subscriber.language, null);
    assert.doesNotMatch(JSON.stringify(r.data), /Jane/);
  });

  test("events tried at once aren't due for the cron straight away", async () => {
    const before = Date.now();
    await put({ email: "once@x.test" });
    const d = await db.prepare("SELECT status, next_attempt_at FROM webhook_deliveries WHERE payload LIKE '%once@x.test%'").first();
    assert.ok(d.status === "delivered" || d.next_attempt_at > before + 60_000, JSON.stringify(d));
  });

  test("two calls adding the same new address at once: only one says added", async () => {
    const [a, b] = await Promise.all([put({ email: "dbl@x.test" }), put({ email: "dbl@x.test" })]);
    assert.deepEqual([a.data.result, b.data.result].sort(), ["added", "updated"]);
    const subscribed = (await deliveries("dbl@x.test")).filter((d) => d.event === "subscriber.subscribed");
    assert.equal(subscribed.length, 1);
  });
});

describe("fixes from the third review", () => {
  test("a key with Write but not Read on a list learns nothing it didn't send about people already there", async () => {
    await put({ email: "known@x.test", first_name: "Kim", last_name: "Kay", language: "fr", fields: { company: "Acme", seats: 4 } });
    const leaks = /Kim|Kay|Acme|"fr"|joined_at":"/;
    // Adding someone already there: the outcome, and only what this call sent.
    const p = await put({ email: "known@x.test", fields: { seats: 5 } }, "writeL1");
    assert.equal(p.status, 200);
    assert.equal(p.data.result, "updated");
    assert.deepEqual(p.data.subscriber.fields, { seats: 5 });
    assert.equal(p.data.subscriber.created_at, null);
    assert.doesNotMatch(JSON.stringify(p.data), leaks);
    // Changing and unsubscribing them: the same.
    const c = await call("writeL1", "PATCH", "/api/v1/lists/l1/subscribers/known@x.test", { fields: { seats: 6 } });
    assert.equal(c.status, 200);
    assert.deepEqual(c.data.fields, { seats: 6 });
    assert.doesNotMatch(JSON.stringify(c.data), leaks);
    const d = await call("writeL1", "DELETE", "/api/v1/lists/l1/subscribers/known@x.test");
    assert.equal(d.status, 200);
    assert.equal(d.data.status, "unsubscribed");
    assert.doesNotMatch(JSON.stringify(d.data), leaks);
    // A key that may read the list still sees everything.
    const r = await call("readL1", "GET", "/api/v1/lists/l1/subscribers/known@x.test");
    assert.equal(r.data.first_name, "Kim");
    assert.equal(r.data.fields.company, "Acme");
  });

  test("a delivery about someone who no longer exists is dropped, not sent", async () => {
    const t = Date.now() - 1000;
    const payload = JSON.stringify({ id: "dl_ghost", event: "subscriber.subscribed", created_at: new Date(t).toISOString(), data: { id: "s_ghost", email: "ghost@x.test" } });
    await db
      .prepare("INSERT INTO webhook_deliveries (id, webhook_id, event, message_id, payload, status, attempts, next_attempt_at, created_at) VALUES ('dl_ghost', 'wh1', 'subscriber.subscribed', NULL, ?, 'pending', 0, ?, ?)")
      // Due before anything else waiting, so this cron run takes it.
      .bind(payload, 1, t)
      .run();
    const sent = hooks.length;
    await (await mf.getWorker()).scheduled({ cron: "* * * * *", scheduledTime: new Date() });
    assert.equal(hooks.slice(sent).filter((h) => h.body.data?.email === "ghost@x.test").length, 0, "not sent");
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE id = 'dl_ghost'").first("n"), 0, "and not kept");
  });

  test("a page number past what the database can take is refused, not an error", async () => {
    for (const page of ["1e20", "1000001"]) {
      const r = await call("readL1", "GET", `/api/v1/lists/l1/subscribers?page=${page}`);
      assert.equal(r.status, 422, page);
      assert.equal(r.data.error.code, "invalid_page");
    }
  });

  test("adding someone already on the list marks their entry as changed", async () => {
    await put({ email: "touch@x.test" });
    await db.prepare("UPDATE list_members SET updated_at = 1 WHERE list_id = 'l1' AND subscriber_id = (SELECT id FROM subscribers WHERE email = 'touch@x.test')").run();
    await put({ email: "touch@x.test", first_name: "Tom" });
    const lm = await db.prepare("SELECT lm.updated_at FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id WHERE lm.list_id = 'l1' AND s.email = 'touch@x.test'").first();
    assert.ok(lm.updated_at > 1);
  });

  test("a key for some lists can't change a name or language every list shares; it only fills in empty ones", async () => {
    await put({ email: "shared@x.test", first_name: "Sara", language: "fr" }, "allLists", "l2");
    await put({ email: "shared@x.test" }, "allLists", "l1");
    for (const body of [{ first_name: "X" }, { first_name: null }, { language: "en" }, { language: null }]) {
      const r = await call("writeL1", "PATCH", "/api/v1/lists/l1/subscribers/shared@x.test", body);
      assert.equal(r.status, 403, JSON.stringify(body));
      assert.equal(r.data.error.code, "all_lists_required");
    }
    // The same values as now, filling in an empty one, or only list fields, are fine.
    assert.equal((await call("writeL1", "PATCH", "/api/v1/lists/l1/subscribers/shared@x.test", { first_name: "Sara", last_name: "Smith", fields: { seats: 2 } })).status, 200);
    assert.equal((await call("writeL1", "PATCH", "/api/v1/lists/l1/subscribers/shared@x.test", { last_name: "Jones" })).status, 403, "now it's set");
    // Adding again with other details: the name and language stay.
    await put({ email: "shared@x.test", first_name: "Other", last_name: "Other", language: "en" }, "writeL1");
    const s = await db.prepare("SELECT first_name, last_name, language FROM subscribers WHERE email = 'shared@x.test'").first();
    assert.deepEqual({ ...s }, { first_name: "Sara", last_name: "Smith", language: "fr" });
    // Through PUT too, an empty one is filled in.
    await put({ email: "blank@x.test" });
    await put({ email: "blank@x.test", first_name: "Bo", language: "en" }, "writeL1");
    assert.deepEqual({ ...(await db.prepare("SELECT first_name, language FROM subscribers WHERE email = 'blank@x.test'").first()) }, { first_name: "Bo", language: "en" });
    // A key for all lists still changes them.
    assert.equal((await call("allLists", "PATCH", "/api/v1/lists/l1/subscribers/shared@x.test", { first_name: "Sarah" })).status, 200);
    assert.equal((await row("shared@x.test")).first_name, "Sarah");
  });
});
