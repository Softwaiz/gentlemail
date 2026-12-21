/*
 * Lists and subscribers: who may see and manage them, and the rule that someone who left a list is never put back
 * on it by the operator. Each case calls the server functions as the webmail does, and reads the database.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

let mf, db, request;
const ADMIN = "session-lists-admin";
const CAMPAIGNER = "session-lists-campaigner"; // a member with the Campaigns right
const MEMBER = "session-lists-member"; // a member without it

before(async () => {
  const t = Date.now();
  ({ mf, db, request } = await startWorker(
    [
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('ua', 'admin@alpha.test', 'Ada', 'x', 'admin', ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, can_campaign, created_at) VALUES ('uc', 'camp@alpha.test', 'Cam', 'x', 'member', 1, ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('um', 'member@alpha.test', 'Mel', 'x', 'member', ${t});`,
      ...[
        [ADMIN, "ua"],
        [CAMPAIGNER, "uc"],
        [MEMBER, "um"],
      ].map(([s, u]) => `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(s))}, '${u}', ${t + 3600e3}, ${t});`),
      `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('l1', 'Product updates', '', 1, ${t}, ${t});`,
      `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('l2', 'Events', '', 0, ${t}, ${t});`,
      `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l1', 'company', 'Company', 'text', 0);`,
      `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l1', 'seats', 'Seats', 'number', 1);`,
    ].join("\n"),
  ));
});
after(() => mf?.dispose());

/** Calls a server function in actions/lists.ts. Returns its result, or { status } when the guard refused. */
async function call(name, args, session = CAMPAIGNER, path = "/lists") {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`${path}?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/lists.ts#${name}`)}`, {
    method: "POST",
    headers: {
      ...(session && { Cookie: `kb_session=${session}` }),
      Origin: BASE,
      "Content-Type": multipart.headers.get("content-type"),
      "x-rsc-data-only": "true",
    },
    body: await multipart.arrayBuffer(),
  });
  if (res.status !== 200) return { status: res.status };
  const payload = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return payload.actionResult;
}

const form = (fields) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};
const add = (fields, session) => call("addSubscriberAction", [form({ list_id: "l1", consent: "on", ...fields })], session);
const member = (email, list = "l1") =>
  db
    .prepare("SELECT s.*, lm.status, lm.source, lm.left_via FROM subscribers s JOIN list_members lm ON lm.subscriber_id = s.id WHERE s.email = ? AND lm.list_id = ?")
    .bind(email, list)
    .first();
const count = async (sql, ...binds) => (await db.prepare(sql).bind(...binds).first()).n;

describe("who may manage lists", () => {
  test("a member without the Campaigns right gets nothing, and nothing changes", async () => {
    const before = await count("SELECT COUNT(*) AS n FROM lists");
    for (const [name, args] of [
      ["createListAction", [form({ name: "Sneaky" })]],
      ["addSubscriberAction", [form({ list_id: "l1", consent: "on", email: "x@example.com" })]],
      ["deleteListAction", ["l1", "Product updates"]],
      ["addFieldAction", [form({ list_id: "l1", label: "Plan" })]],
    ]) {
      assert.equal((await call(name, args, MEMBER)).status, 403, name);
    }
    assert.equal(await count("SELECT COUNT(*) AS n FROM lists"), before);
    assert.equal(await count("SELECT COUNT(*) AS n FROM subscribers WHERE email = 'x@example.com'"), 0);
    assert.equal(await count("SELECT COUNT(*) AS n FROM list_fields WHERE key = 'plan'"), 0);
  });

  test("a signed-out visitor gets nothing", async () => {
    // Sent to sign in; the function never runs.
    assert.equal((await call("createListAction", [form({ name: "Sneaky" })], null)).status, 303);
    assert.equal(await count("SELECT COUNT(*) AS n FROM lists WHERE name = 'Sneaky'"), 0);
  });

  test("the pages are restricted the same way", async () => {
    const page = (path, session) => request(path, { headers: session ? { Cookie: `kb_session=${session}` } : {} });
    assert.equal((await page("/lists", MEMBER)).status, 403);
    assert.equal((await page("/lists/l1", MEMBER)).status, 403);
    // A list that doesn't exist answers the same as one that does: nothing is learned.
    assert.equal((await page("/lists/nope", MEMBER)).status, 403);
    assert.equal((await page("/lists", null)).status, 303);
    assert.equal((await page("/lists", CAMPAIGNER)).status, 200);
    assert.equal((await page("/lists", ADMIN)).status, 200);
    assert.equal((await page("/lists/nope", CAMPAIGNER)).status, 404);
    const html = await (await page("/lists/l1", CAMPAIGNER)).text();
    assert.match(html, /Product updates/);
  });

  test("an admin gives or takes the right from a member", async () => {
    const f = form({ id: "um", name: "Mel", email: "member@alpha.test", role: "member", can_campaign: "on" });
    const r = await (async () => {
      const multipart = new Response(await encodeReply([f]));
      return request(`/admin?__rsc&__rsc_action_id=${encodeURIComponent("/src/app/actions/admin.ts#updateUserAction")}`, {
        method: "POST",
        headers: { Cookie: `kb_session=${ADMIN}`, Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
        body: await multipart.arrayBuffer(),
      });
    })();
    assert.equal(r.status, 200);
    assert.equal((await db.prepare("SELECT can_campaign FROM users WHERE id = 'um'").first()).can_campaign, 1);
    assert.equal((await request("/lists", { headers: { Cookie: `kb_session=${MEMBER}` } })).status, 200);
    await db.prepare("UPDATE users SET can_campaign = 0 WHERE id = 'um'").run();
    assert.equal((await request("/lists", { headers: { Cookie: `kb_session=${MEMBER}` } })).status, 403);
  });
});

describe("lists", () => {
  test("creating one opens it; its settings save", async () => {
    const r = await call("createListAction", [form({ name: "  Monthly   news ", description: "Once a month", confirm: "on" })]);
    assert.equal(r.ok, true);
    const row = await db.prepare("SELECT * FROM lists WHERE name = 'Monthly news'").first();
    assert.ok(row);
    assert.equal(r.redirect, `/lists/${row.id}`);
    assert.equal(row.confirm, 1);
    assert.equal((await call("updateListAction", [form({ id: row.id, name: "Monthly news", description: "" })])).ok, true);
    assert.equal((await db.prepare("SELECT confirm FROM lists WHERE id = ?").bind(row.id).first()).confirm, 0, "confirmation turned off");
    assert.equal((await call("createListAction", [form({ name: "  " })])).ok, false);
  });

  test("fields: the variable comes from the name; reserved and duplicate names are refused", async () => {
    assert.equal((await call("addFieldAction", [form({ list_id: "l2", label: "Company size", type: "number" })])).ok, true);
    assert.deepEqual(await db.prepare("SELECT key, type FROM list_fields WHERE list_id = 'l2'").first(), { key: "company_size", type: "number" });
    assert.equal((await call("addFieldAction", [form({ list_id: "l2", label: "Size", key: "company_size" })])).ok, false);
    assert.equal((await call("addFieldAction", [form({ list_id: "l2", label: "Mail", key: "email" })])).ok, false);
    assert.equal((await call("addFieldAction", [form({ list_id: "l2", label: "Bad", key: "Bad Key" })])).ok, false);
    assert.equal((await call("removeFieldAction", ["l2", "company_size"])).ok, true);
    assert.equal(await count("SELECT COUNT(*) AS n FROM list_fields WHERE list_id = 'l2'"), 0);
  });

  test("saving one, and removing its field, leaves the others and its sender alone", async () => {
    await db.batch([
      db.prepare(`INSERT INTO senders (id, email, name, domain, status, dns, created_at, updated_at) VALUES ('s1', 'news@alpha.test', 'News', 'alpha.test', 'verified', '[]', 1, 1)`),
      ...["x1", "x2"].map((id) => db.prepare("INSERT INTO lists (id, name, description, confirm, sender_id, created_at, updated_at) VALUES (?, ?, 'About', 1, 's1', 1, 1)").bind(id, id)),
      ...["x1", "x2"].map((id) => db.prepare("INSERT INTO list_fields (list_id, key, label, type, position) VALUES (?, 'city', 'City', 'text', 0)").bind(id)),
    ]);
    const list = (id) => db.prepare("SELECT * FROM lists WHERE id = ?").bind(id).first();
    const other = await list("x2");
    assert.equal((await call("updateListAction", [form({ id: "x1", name: "Renamed", description: "New" })])).ok, true);
    const { updated_at, ...saved } = await list("x1");
    assert.deepEqual(saved, { id: "x1", name: "Renamed", description: "New", confirm: 0, sender_id: "s1", created_at: 1 });
    assert.ok(updated_at > 1);
    assert.equal((await call("updateListAction", [form({ id: "x1", name: "Renamed", sender_id: "none" })])).ok, false, "the sender is an admin's to choose");
    assert.equal((await list("x1")).sender_id, "s1");
    assert.equal((await call("updateListAction", [form({ id: "x1", name: "Renamed", sender_id: "none" })], ADMIN)).ok, true);
    assert.equal((await list("x1")).sender_id, null);
    assert.equal((await call("removeFieldAction", ["x1", "city"])).ok, true);
    assert.deepEqual((await db.prepare("SELECT list_id FROM list_fields WHERE key = 'city'").all()).results, [{ list_id: "x2" }]);
    assert.deepEqual(await list("x2"), other);
    await db.batch([db.prepare("DELETE FROM lists WHERE id IN ('x1', 'x2')"), db.prepare("DELETE FROM senders WHERE id = 's1'")]);
  });

  test("deleting needs the name typed, and removes people on no other list", async () => {
    await call("createListAction", [form({ name: "Temporary" })]);
    const { id } = await db.prepare("SELECT id FROM lists WHERE name = 'Temporary'").first();
    await call("addSubscriberAction", [form({ list_id: id, consent: "on", email: "only-here@example.com" })]);
    await call("addSubscriberAction", [form({ list_id: id, consent: "on", email: "both@example.com" })]);
    await call("addSubscriberAction", [form({ list_id: "l2", consent: "on", email: "both@example.com" })]);
    assert.equal((await call("deleteListAction", [id, "wrong"])).ok, false);
    assert.equal((await call("deleteListAction", [id, "temporary"])).ok, true);
    assert.equal(await count("SELECT COUNT(*) AS n FROM lists WHERE id = ?", id), 0);
    assert.equal(await count("SELECT COUNT(*) AS n FROM subscribers WHERE email = 'only-here@example.com'"), 0);
    assert.ok(await member("both@example.com", "l2"), "still on the other list");
  });
});

describe("subscribers", () => {
  test("added by hand only with consent ticked, subscribed at once, with their fields as their type", async () => {
    assert.equal((await call("addSubscriberAction", [form({ list_id: "l1", email: "anna@example.com" })])).ok, false, "no consent");
    assert.equal(await member("anna@example.com"), null);
    const r = await add({ email: " Anna@Example.com ", first_name: "Anna", last_name: "Diallo", language: "fr", field_company: "Acme", field_seats: "12" });
    assert.equal(r.ok, true);
    const m = await member("anna@example.com");
    assert.equal(m.status, "subscribed");
    assert.equal(m.source, "manual");
    assert.equal(m.first_name, "Anna");
    assert.equal(m.language, "fr");
    assert.deepEqual(JSON.parse(m.fields), { company: "Acme", seats: 12 });
  });

  test("a field that isn't its type is refused, and an unknown one ignored", async () => {
    assert.equal((await add({ email: "bad@example.com", field_seats: "twelve" })).ok, false);
    assert.equal(await member("bad@example.com"), null);
    await add({ email: "extra@example.com", field_secret: "x" });
    assert.deepEqual(JSON.parse((await member("extra@example.com")).fields), {});
  });

  test("adding someone already there updates them", async () => {
    await add({ email: "bob@example.com", first_name: "Bob" });
    const r = await add({ email: "bob@example.com", first_name: "Robert" });
    assert.equal(r.ok, true);
    assert.equal((await member("bob@example.com")).first_name, "Robert");
    assert.equal(await count("SELECT COUNT(*) AS n FROM list_members lm JOIN subscribers s ON s.id = lm.subscriber_id WHERE s.email = 'bob@example.com'"), 1);
  });

  test("someone who unsubscribed is never put back by the operator", async () => {
    await add({ email: "carol@example.com" });
    const { id } = await member("carol@example.com");
    assert.equal((await call("unsubscribeAction", ["l1", id])).ok, true);
    let m = await member("carol@example.com");
    assert.equal(m.status, "unsubscribed");
    assert.equal(m.left_via, "manual");
    // Added again by hand: details update, status doesn't.
    const r = await add({ email: "carol@example.com", first_name: "Carol" });
    assert.equal(r.ok, true);
    m = await member("carol@example.com");
    assert.equal(m.status, "unsubscribed");
    assert.equal(m.first_name, "Carol");
    // Editing them doesn't either, and they can't be unsubscribed twice.
    await call("updateSubscriberAction", [form({ list_id: "l1", subscriber_id: id, email: "carol@example.com", first_name: "C" })]);
    assert.equal((await member("carol@example.com")).status, "unsubscribed");
    assert.equal((await call("unsubscribeAction", ["l1", id])).ok, false);
    // Another list is another choice.
    await call("addSubscriberAction", [form({ list_id: "l2", consent: "on", email: "carol@example.com" })]);
    assert.equal((await member("carol@example.com", "l2")).status, "subscribed");
  });

  test("a pending subscriber the operator vouches for becomes subscribed", async () => {
    await add({ email: "dan@example.com" });
    const { id } = await member("dan@example.com");
    await db.prepare("UPDATE list_members SET status = 'pending', joined_at = NULL WHERE subscriber_id = ?").bind(id).run();
    await add({ email: "dan@example.com" });
    assert.equal((await member("dan@example.com")).status, "subscribed");
  });

  test("editing: the address can change unless someone else has it", async () => {
    await add({ email: "eve@example.com" });
    const { id } = await member("eve@example.com");
    assert.equal((await call("updateSubscriberAction", [form({ list_id: "l1", subscriber_id: id, email: "bob@example.com" })])).ok, false);
    assert.equal((await call("updateSubscriberAction", [form({ list_id: "l1", subscriber_id: id, email: "eve2@example.com", language: "none" })])).ok, true);
    assert.ok(await member("eve2@example.com"));
    // Only someone on this list can be edited from it.
    assert.equal((await call("updateSubscriberAction", [form({ list_id: "l2", subscriber_id: id, email: "eve3@example.com" })])).ok, false);
    assert.ok(await member("eve2@example.com"));
  });

  test("erasing needs the address typed, removes them everywhere, and they can't be added again", async () => {
    await add({ email: "frank@example.com", first_name: "Frank" });
    await call("addSubscriberAction", [form({ list_id: "l2", consent: "on", email: "frank@example.com" })]);
    const { id } = await member("frank@example.com");
    assert.equal((await call("eraseSubscriberAction", ["l1", id, "nope@example.com"])).ok, false);
    assert.equal((await call("eraseSubscriberAction", ["l1", id, "FRANK@example.com"])).ok, true);
    assert.equal(await count("SELECT COUNT(*) AS n FROM subscribers WHERE email = 'frank@example.com'"), 0);
    assert.equal(await count("SELECT COUNT(*) AS n FROM list_members WHERE subscriber_id = ?", id), 0);
    const again = await add({ email: "Frank@example.com" });
    assert.equal(again.ok, false);
    assert.equal(await count("SELECT COUNT(*) AS n FROM subscribers WHERE email = 'frank@example.com'"), 0);
    // Nothing readable is kept: the hash isn't the address.
    const { email_hash } = await db.prepare("SELECT email_hash FROM erased_subscribers").first();
    assert.ok(!email_hash.includes("frank"));
  });

  test("someone is changed or erased only from a list they're on", async () => {
    await call("addSubscriberAction", [form({ list_id: "l2", consent: "on", email: "elsewhere@example.com", first_name: "Eli" })]);
    const { id } = await member("elsewhere@example.com", "l2");
    assert.equal((await call("updateSubscriberAction", [form({ list_id: "l1", subscriber_id: id, email: "elsewhere@example.com", first_name: "Changed" })])).ok, false);
    assert.equal((await call("eraseSubscriberAction", ["l1", id, "elsewhere@example.com"])).ok, false);
    assert.equal((await call("unsubscribeAction", ["l1", id])).ok, false);
    // Nor by their address in place of their id, even on their own list.
    const email = "elsewhere@example.com";
    assert.equal((await call("updateSubscriberAction", [form({ list_id: "l2", subscriber_id: email, email, first_name: "Changed" })])).ok, false);
    assert.equal((await call("eraseSubscriberAction", ["l2", email, email])).ok, false);
    assert.equal((await call("unsubscribeAction", ["l2", email])).ok, false);
    const row = await member("elsewhere@example.com", "l2");
    assert.deepEqual([row.first_name, row.status], ["Eli", "subscribed"]);
  });

  test("the list page searches and filters", async () => {
    const page = (qs) => request(`/lists/l1${qs}`, { headers: { Cookie: `kb_session=${CAMPAIGNER}` } }).then((r) => r.text());
    assert.match(await page("?q=anna"), /anna@example\.com/);
    assert.doesNotMatch(await page("?q=anna"), /bob@example\.com/);
    const left = await page("?status=unsubscribed");
    assert.match(left, /carol@example\.com/);
    assert.doesNotMatch(left, /anna@example\.com/);
    // % and _ are searched as typed.
    assert.doesNotMatch(await page("?q=%25"), /anna@example\.com/);
  });
});

describe("fixes from review", () => {
  test("adding someone known from another list keeps what the form leaves blank", async () => {
    await add({ email: "kept@example.com", first_name: "Kim", last_name: "Lee", language: "fr", field_company: "Acme", field_seats: "4" });
    // Only the address, on another list: the name, language and l1's fields stay.
    assert.equal((await call("addSubscriberAction", [form({ list_id: "l2", consent: "on", email: "kept@example.com", first_name: "", last_name: "", language: "none" })])).ok, true);
    const m = await member("kept@example.com", "l2");
    assert.equal(m.first_name, "Kim");
    assert.equal(m.last_name, "Lee");
    assert.equal(m.language, "fr");
    assert.deepEqual(JSON.parse(m.fields), { company: "Acme", seats: 4 });
    // On the same list, a blank field keeps its value; a typed one changes it.
    await add({ email: "kept@example.com", field_company: "", field_seats: "5" });
    assert.deepEqual(JSON.parse((await member("kept@example.com")).fields), { company: "Acme", seats: 5 });
  });

  test("two adds of the same new address at once: one person, no error", async () => {
    const [a, b] = await Promise.all([add({ email: "twice@example.com", first_name: "Tia" }), add({ email: "twice@example.com" })]);
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(b.ok, true, JSON.stringify(b));
    assert.equal(await count("SELECT COUNT(*) AS n FROM subscribers WHERE email = 'twice@example.com'"), 1);
    assert.equal((await member("twice@example.com")).first_name, "Tia");
  });

  test("numbers are plain decimals and dates are days that exist", async () => {
    await call("addFieldAction", [form({ list_id: "l1", label: "Renewal", type: "date" })]);
    for (const [seats, ok] of [["3,5", true], ["-2", true], ["1,234.5", false], ["1,234,5", false], ["0x10", false], ["1e3", false]])
      assert.equal((await add({ email: `n${ok}@example.com`, field_seats: seats })).ok, ok, seats);
    assert.equal(JSON.parse((await member("ntrue@example.com")).fields).seats, -2);
    for (const [day, ok] of [["2028-02-29", true], ["2026-02-29", false], ["2026-02-31", false], ["2026-13-01", false]])
      assert.equal((await add({ email: `d@example.com`, field_renewal: day })).ok, ok, day);
  });

  test("a field can't be named after what every JavaScript object has", async () => {
    // "constructor" is the one such name a variable can take (the others have capitals or underscores in front).
    assert.equal((await call("addFieldAction", [form({ list_id: "l2", label: "Constructor" })])).ok, false);
    assert.equal((await call("addFieldAction", [form({ list_id: "l2", label: "Value of" })])).ok, true, "value_of is fine");
  });

  test("a field added after one was removed goes last", async () => {
    await call("createListAction", [form({ name: "Ordered" })]);
    const { id } = await db.prepare("SELECT id FROM lists WHERE name = 'Ordered'").first();
    for (const label of ["A", "B", "C"]) await call("addFieldAction", [form({ list_id: id, label })]);
    await call("removeFieldAction", [id, "a"]);
    await call("addFieldAction", [form({ list_id: id, label: "Aa" })]);
    const keys = (await db.prepare("SELECT key FROM list_fields WHERE list_id = ? ORDER BY position, key").bind(id).all()).results.map((r) => r.key);
    assert.deepEqual(keys, ["b", "c", "aa"]);
  });

  test("a page past the end shows the last page", async () => {
    const res = await request("/lists/l1?page=99", { headers: { Cookie: `kb_session=${CAMPAIGNER}` } });
    const html = await res.text();
    assert.doesNotMatch(html, /Nobody matches/);
    assert.match(html, /kept@example\.com/);
  });
});

describe("fixes from the second review", () => {
  test("saving on one list keeps a value another list gave the same variable with another type", async () => {
    await call("addFieldAction", [form({ list_id: "l2", label: "Tier", type: "text" })]);
    await call("createListAction", [form({ name: "Typed" })]);
    const { id } = await db.prepare("SELECT id FROM lists WHERE name = 'Typed'").first();
    await call("addFieldAction", [form({ list_id: id, label: "Tier", type: "number" })]);
    await call("addSubscriberAction", [form({ list_id: "l2", consent: "on", email: "tier@example.com", field_tier: "pro" })]);
    await call("addSubscriberAction", [form({ list_id: id, consent: "on", email: "tier@example.com" })]);
    const s = await member("tier@example.com", id);
    // The edit form shows "pro" as text, and saving it unchanged keeps it.
    const r = await call("updateSubscriberAction", [form({ list_id: id, subscriber_id: s.id, email: "tier@example.com", first_name: "Tia", last_name: "", language: "none", field_tier: "pro" })]);
    assert.equal(r.ok, true, JSON.stringify(r));
    const after = await member("tier@example.com", "l2");
    assert.equal(after.first_name, "Tia");
    assert.deepEqual(JSON.parse(after.fields), { tier: "pro" });
  });

  test("a field name with no Latin letters asks for a variable", async () => {
    const r = await call("addFieldAction", [form({ list_id: "l2", label: "Компания" })]);
    assert.equal(r.ok, false);
    assert.match(r.error ?? JSON.stringify(r), /variable/i);
    assert.equal((await call("addFieldAction", [form({ list_id: "l2", label: "Компания", key: "company_ru" })])).ok, true);
  });

  test("numbers longer than 15 digits are refused", async () => {
    assert.equal((await add({ email: "long@example.com", field_seats: "12345678901234567890" })).ok, false);
    assert.equal((await add({ email: "long@example.com", field_seats: "123456789012345" })).ok, true);
  });

  test("an address change to one taken meanwhile says it's taken", async () => {
    await add({ email: "first@example.com" });
    await add({ email: "second@example.com" });
    const s = await member("second@example.com");
    const r = await call("updateSubscriberAction", [form({ list_id: "l1", subscriber_id: s.id, email: "first@example.com", first_name: "", last_name: "", language: "none" })]);
    assert.equal(r.ok, false);
  });
});

test("the first list's page congratulates; the next ones just open", async () => {
  await db.prepare("DELETE FROM lists").run();
  const first = await call("createListAction", [form({ name: "First" })]);
  assert.match(first.redirect, /^\/lists\/[^/?]+\?first=1$/);
  assert.equal(first.message, undefined, "no notice on top of it");
  const second = await call("createListAction", [form({ name: "Second" })]);
  assert.match(second.redirect, /^\/lists\/[^/?]+$/);
});
