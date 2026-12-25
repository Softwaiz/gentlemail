import { test } from "node:test";
import assert from "node:assert/strict";
import { GentleMail, GentleMailError } from "../dist/index.js";

/** A fake fetch that records requests and answers from a queue. */
function fake(...answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, ...init, json: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
    const a = answers.shift() ?? { status: 200, body: {} };
    return new Response(typeof a.body === "string" ? a.body : JSON.stringify(a.body), {
      status: a.status ?? 200,
      headers: { "Content-Type": a.type ?? "application/json" },
    });
  };
  return { fetch, calls };
}

test("needs a url and a key", () => {
  assert.throws(() => new GentleMail({ apiKey: "gm_x" }), /url/);
  assert.throws(() => new GentleMail({ url: "https://m.test" }), /apiKey/);
});

test("send: base URL, auth header, JSON body, attachments as base64", async () => {
  const f = fake({ status: 201, body: { id: "m1", thread_id: "t1", from: "a@x.test", status: "sent" } });
  const mail = new GentleMail({ url: "https://m.test/", apiKey: "gm_key", fetch: f.fetch });
  const r = await mail.send({
    from: "a@x.test",
    to: ["Ada <ada@y.test>"],
    subject: "Hi",
    text: "Hello",
    attachments: [
      { filename: "a.txt", content: new TextEncoder().encode("héllo") },
      { filename: "b.bin", content: new Uint8Array([0, 255, 1]).buffer, content_type: "application/octet-stream" },
      { filename: "c.txt", content: "YWJj" },
    ],
  });
  assert.deepEqual(r, { id: "m1", thread_id: "t1", from: "a@x.test", status: "sent" });
  const c = f.calls[0];
  assert.equal(c.url, "https://m.test/api/v1/send");
  assert.equal(c.method, "POST");
  assert.equal(c.headers.Authorization, "Bearer gm_key");
  assert.equal(c.headers["Content-Type"], "application/json");
  assert.equal(Buffer.from(c.json.attachments[0].content, "base64").toString(), "héllo");
  assert.deepEqual([...Buffer.from(c.json.attachments[1].content, "base64")], [0, 255, 1]);
  assert.equal(c.json.attachments[1].content_type, "application/octet-stream");
  assert.equal(c.json.attachments[2].content, "YWJj");
  assert.equal("content_type" in c.json.attachments[0], false);
});

test("large attachments encode without overflowing", async () => {
  const f = fake({ status: 201, body: {} });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "k", fetch: f.fetch });
  const big = new Uint8Array(3 * 1024 * 1024).map((_, i) => i % 251);
  await mail.send({ from: "a@x.test", to: "b@y.test", text: "x", attachments: [{ filename: "big", content: big }] });
  assert.ok(Buffer.from(f.calls[0].json.attachments[0].content, "base64").equals(Buffer.from(big)));
});

test("messages.list builds the query; since accepts a Date", async () => {
  const f = fake({ body: { data: [{ id: "m1" }] } }, { body: { data: [] } });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "k", fetch: f.fetch });
  const list = await mail.messages.list({ mailbox: "s@x.test", folder: "all", unread: true, since: new Date(1700000000000), limit: 10 });
  assert.deepEqual(list, [{ id: "m1" }]);
  assert.equal(f.calls[0].url, "https://m.test/api/v1/messages?mailbox=s%40x.test&folder=all&unread=true&since=1700000000000&limit=10");
  await mail.messages.list();
  assert.equal(f.calls[1].url, "https://m.test/api/v1/messages");
  assert.equal(f.calls[1].body, undefined);
});

test("get, update, mailboxes", async () => {
  const f = fake({ body: { data: { id: "a/b", html: null } } }, { body: { id: "a/b", action: "archive", status: "ok" } }, { body: { data: [{ address: "s@x.test", permissions: ["read"] }] } });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "k", fetch: f.fetch });
  assert.equal((await mail.messages.get("a/b")).id, "a/b");
  assert.equal(f.calls[0].url, "https://m.test/api/v1/messages/a%2Fb");
  assert.equal(await mail.messages.update("a/b", "archive"), undefined);
  assert.deepEqual(f.calls[1].json, { action: "archive" });
  assert.deepEqual((await mail.mailboxes.list())[0].permissions, ["read"]);
  assert.equal(f.calls[2].url, "https://m.test/api/v1/mailboxes");
});

test("messages.reply sends from the message's mailbox, in its thread", async () => {
  const f = fake({ status: 201, body: { id: "r1" } });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "k", fetch: f.fetch });
  await mail.messages.reply({ id: "m9", mailbox: { id: "b", address: "support@x.test" } }, { text: "On it" });
  assert.deepEqual(f.calls[0].json, { text: "On it", from: "support@x.test", reply_to_message_id: "m9" });
});

test("attachments.download takes an id or a url, returns the response", async () => {
  const f = fake({ body: "PDFDATA", type: "application/pdf" }, { body: "X", type: "text/plain" });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "k", fetch: f.fetch });
  const r = await mail.attachments.download("att1");
  assert.equal(await r.text(), "PDFDATA");
  assert.equal(f.calls[0].url, "https://m.test/api/v1/attachments/att1");
  await mail.attachments.download("https://m.test/api/v1/attachments/att2");
  assert.equal(f.calls[1].url, "https://m.test/api/v1/attachments/att2");
});

test("API errors become GentleMailError with status and code", async () => {
  const f = fake(
    { status: 403, body: { error: { code: "mailbox_not_allowed", message: "This key can't send from x." } } },
    { status: 502, body: "<html>Bad gateway</html>", type: "text/html" },
    { status: 404, body: { error: { code: "not_found", message: "No such attachment." } } },
  );
  const mail = new GentleMail({ url: "https://m.test", apiKey: "k", fetch: f.fetch });
  await assert.rejects(mail.send({ from: "x", to: "y@z.test", text: "t" }), (e) => {
    assert.ok(e instanceof GentleMailError);
    assert.equal(e.status, 403);
    assert.equal(e.code, "mailbox_not_allowed");
    assert.equal(e.message, "This key can't send from x.");
    return true;
  });
  await assert.rejects(mail.mailboxes.list(), (e) => e.status === 502 && e.code === "http_error");
  await assert.rejects(mail.attachments.download("a"), (e) => e.code === "not_found");
});

test("lists and subscribers: paths, methods, bodies and query", async () => {
  const sub = { id: "s1", email: "ana@x.test", status: "subscribed" };
  const f = fake(
    { body: { data: [{ id: "l1" }] } },
    { body: { id: "l1", fields: [] } },
    { body: { data: [sub], total: 1, page: 2, limit: 10, has_more: false } },
    { status: 201, body: { result: "added", subscriber: sub } },
    { body: { data: [{ email: "ana@x.test", result: "not_resubscribed", subscriber: sub }] } },
    { body: sub },
    { body: sub },
    { body: { ...sub, status: "unsubscribed" } },
  );
  const mail = new GentleMail({ url: "https://m.test", apiKey: "gm_key", fetch: f.fetch });
  assert.deepEqual(await mail.lists.list(), [{ id: "l1" }]);
  assert.equal((await mail.lists.get("l1")).id, "l1");
  assert.equal((await mail.subscribers.list("l1", { status: "subscribed", q: "ana", page: 2, limit: 10 })).total, 1);
  assert.equal((await mail.subscribers.add("l1", { email: "ana@x.test", fields: { company: "Acme" } })).result, "added");
  assert.equal((await mail.subscribers.addMany("l1", [{ email: "ana@x.test" }]))[0].result, "not_resubscribed");
  await mail.subscribers.get("l1", "ana@x.test");
  await mail.subscribers.update("l1", "s1", { first_name: "Ana" });
  assert.equal((await mail.subscribers.unsubscribe("l 1", "ana+news@x.test")).status, "unsubscribed");

  const seen = f.calls.map((c) => [c.method, c.url, c.json]);
  assert.deepEqual(seen, [
    ["GET", "https://m.test/api/v1/lists", undefined],
    ["GET", "https://m.test/api/v1/lists/l1", undefined],
    ["GET", "https://m.test/api/v1/lists/l1/subscribers?status=subscribed&q=ana&page=2&limit=10", undefined],
    ["PUT", "https://m.test/api/v1/lists/l1/subscribers", { email: "ana@x.test", fields: { company: "Acme" } }],
    ["PUT", "https://m.test/api/v1/lists/l1/subscribers", { subscribers: [{ email: "ana@x.test" }] }],
    ["GET", "https://m.test/api/v1/lists/l1/subscribers/ana%40x.test", undefined],
    ["PATCH", "https://m.test/api/v1/lists/l1/subscribers/s1", { first_name: "Ana" }],
    ["DELETE", "https://m.test/api/v1/lists/l%201/subscribers/ana%2Bnews%40x.test", undefined],
  ]);
});

test("subscribers.add: an erased person is an error with its code", async () => {
  const f = fake({ status: 409, body: { error: { code: "erased", message: "This person asked to be erased." } } });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "gm_key", fetch: f.fetch });
  await assert.rejects(mail.subscribers.add("l1", { email: "gone@x.test" }), (e) => e instanceof GentleMailError && e.status === 409 && e.code === "erased");
});

test("contacts: paths, methods, bodies and query", async () => {
  const ada = { id: "c1", name: "Ada", emails: ["ada@x.test"] };
  const page = { data: [ada], total: 1, page: 2, limit: 10, has_more: false };
  const f = fake({ body: page }, { body: page }, { body: { data: ada } }, { status: 201, body: { data: ada } }, { body: { data: ada } }, { body: { id: "c1", status: "deleted" } });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "gm_key", fetch: f.fetch });
  assert.deepEqual(await mail.contacts.list(), page);
  await mail.contacts.list({ mailbox: "support@x.test", q: "ada", email: "ada+1@x.test", page: 2, limit: 10 });
  assert.deepEqual(await mail.contacts.get("c 1"), ada);
  assert.deepEqual(await mail.contacts.create({ mailbox: "support@x.test", name: "Ada", emails: ["ada@x.test"] }), ada);
  assert.deepEqual(await mail.contacts.update("c1", { phone: null }), ada);
  assert.equal(await mail.contacts.delete("c1"), undefined);
  assert.deepEqual(f.calls.map((c) => [c.method, c.url, c.json]), [
    ["GET", "https://m.test/api/v1/contacts", undefined],
    ["GET", "https://m.test/api/v1/contacts?mailbox=support%40x.test&q=ada&email=ada%2B1%40x.test&page=2&limit=10", undefined],
    ["GET", "https://m.test/api/v1/contacts/c%201", undefined],
    ["POST", "https://m.test/api/v1/contacts", { mailbox: "support@x.test", name: "Ada", emails: ["ada@x.test"] }],
    ["PATCH", "https://m.test/api/v1/contacts/c1", { phone: null }],
    ["DELETE", "https://m.test/api/v1/contacts/c1", undefined],
  ]);
});

test("contacts.create: an address already there is an error with its code", async () => {
  const f = fake({ status: 409, body: { error: { code: "address_taken", message: "ada@x.test is already in a contact of this mailbox." } } });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "gm_key", fetch: f.fetch });
  await assert.rejects(mail.contacts.create({ mailbox: "support@x.test", emails: ["ada@x.test"] }), (e) => e instanceof GentleMailError && e.status === 409 && e.code === "address_taken");
});

test("campaigns: paths, methods, bodies; an image goes as multipart", async () => {
  const c = { id: "c1", name: "News", status: "draft" };
  const page = { data: [c], total: 1, page: 2, has_more: false };
  const f = fake({ body: page }, { body: c }, { status: 201, body: c }, { body: c }, { body: { sent: ["a@x.test"] } }, { status: 201, body: { image: "i1", url: "https://m.test/campaign-image/c1/i1" } });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "gm_key", fetch: f.fetch });
  assert.deepEqual(await mail.campaigns.list({ page: 2 }), page);
  assert.deepEqual(await mail.campaigns.get("c 1"), c);
  const document = { content: [{ type: "Text", props: { id: "t1", text: "<p>Hi</p>" } }] };
  assert.deepEqual(await mail.campaigns.create({ name: "News", template: "products", document }), c);
  assert.deepEqual(await mail.campaigns.update("c1", { from: null }), c);
  assert.deepEqual(await mail.campaigns.test("c1", "a@x.test"), { sent: ["a@x.test"] });
  assert.deepEqual(await mail.campaigns.uploadImage("c1", new Uint8Array([1, 2, 3]), "a.png"), { image: "i1", url: "https://m.test/campaign-image/c1/i1" });
  assert.deepEqual(f.calls.slice(0, 5).map((x) => [x.method, x.url, x.json]), [
    ["GET", "https://m.test/api/v1/campaigns?page=2", undefined],
    ["GET", "https://m.test/api/v1/campaigns/c%201", undefined],
    ["POST", "https://m.test/api/v1/campaigns", { name: "News", template: "products", document }],
    ["PATCH", "https://m.test/api/v1/campaigns/c1", { from: null }],
    ["POST", "https://m.test/api/v1/campaigns/c1/test", { to: "a@x.test" }],
  ]);
  const up = f.calls[5];
  assert.equal(up.url, "https://m.test/api/v1/campaigns/images");
  assert.equal(up.headers.Authorization, "Bearer gm_key");
  assert.ok(up.body instanceof FormData);
  assert.equal(up.body.get("campaign"), "c1");
  assert.equal(up.body.get("image").name, "a.png");
});

test("campaigns.update: a campaign that started is an error with its code", async () => {
  const f = fake({ status: 409, body: { error: { code: "not_draft", message: "This campaign has started." } } });
  const mail = new GentleMail({ url: "https://m.test", apiKey: "gm_key", fetch: f.fetch });
  await assert.rejects(mail.campaigns.update("c1", { name: "x" }), (e) => e instanceof GentleMailError && e.status === 409 && e.code === "not_draft");
});
