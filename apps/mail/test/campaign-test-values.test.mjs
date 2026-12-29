/*
 * Test values (PRD 37, amendment 2): what an email reads from a person, the values typed in the builder, the sets kept
 * with a campaign and who may keep them, and how fast the email follows a change of values.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";
import { parseDocument } from "../src/lib/campaigns/document/index.ts";
import { renderDocumentEmail } from "../src/lib/campaigns/document/render.ts";
import { pathsIn } from "../src/lib/campaigns/liquid.ts";
import { MAX_TEST_SETS, blankOf, checkValues, personOf, setName, shapeOf, valuesOf, withValue } from "../src/lib/campaigns/test-values.ts";

const text = (id, t, when) => ({ type: "Text", props: { id, text: t, ...(when ? { when } : {}) } });
const rule = (field, op, value = "") => ({ match: "all", rules: [{ field, op, value }] });
const doc = (content) => {
  const d = parseDocument({ root: { props: {} }, content });
  if (!d.ok) throw new Error(d.error);
  return d.value;
};
const imageUrl = (id) => `https://example.com/${id}`;

const LOGIC = doc([
  text("hi", "<p>Hello {{ first_name | default: 'there' }}</p>"),
  { type: "If", props: { id: "plan", branches: [{ id: "pro", when: rule("plan", "is", "pro"), content: [text("p1", "<p>Pro: {{ address.city }}</p>")] }, { id: "else", else: true, content: [text("p2", "<p>Go Pro</p>")] }] } },
  {
    type: "Repeat",
    props: {
      id: "orders",
      list: "orders",
      as: "o",
      branches: [
        { id: "each", content: [text("line", "<p>{{ forloop.index }}. {{ o.item }} {% for t in o.tags %}#{{ t }}{% endfor %}</p>")], when: undefined },
        { id: "none", else: true, content: [text("empty", "<p>No orders</p>")] },
      ],
    },
  },
  { type: "Switch", props: { id: "city", field: "city", branches: [{ id: "paris", values: ["Paris"], content: [text("pa", "<p>Paris!</p>")] }, { id: "def", else: true, content: [] }] } },
  text("big", "<p>Big spender</p>", rule("total", "gt", "50")),
]);

describe("what an email reads", () => {
  test("pathsIn: outputs, conditions and loops, a loop's item as its list's, assigns followed, forloop and ranges left out", () => {
    const paths = (src, loops) => pathsIn(src, "text", loops).map((p) => p.join("."));
    assert.deepEqual(paths("{{ a.b }} {% if c > 1 %}{{ d | default: e }}{% endif %}"), ["a.b", "c", "e", "d"]);
    assert.deepEqual(paths("{% for o in orders %}{{ o.item }}{{ forloop.index }}{% endfor %}"), ["orders", "orders.[].item"]);
    assert.deepEqual(paths("{% assign x = orders.first %}{{ x.item }} {{ orders.size }} {{ orders[0].price }}"), ["orders.[]", "orders.[].item", "orders", "orders.[].price"]);
    assert.deepEqual(paths("{% for i in (1..3) %}{{ i }}{% endfor %}"), []);
    assert.deepEqual(paths("{{ o.name }}", new Map([["o", ["favourites", "[]"]]])), ["favourites.[].name"]);
    assert.deepEqual(paths("{% if %}"), [], "a template with a mistake reads nothing");
  });

  test("shapeOf: the person's own details first, groups, lists of items (with their keys), conditions, Switch, Repeat and the subject", () => {
    const shape = shapeOf(LOGIC, [{ language: "en", subject: "News for {{ last_name }}", preview: "", words: null }], "en");
    assert.deepEqual(Object.keys(shape.keys), ["first_name", "last_name", "address", "orders", "plan", "city", "total"]);
    assert.deepEqual(shape.keys.address, { kind: "group", keys: { city: { kind: "value" } } });
    assert.deepEqual(shape.keys.orders, { kind: "list", item: { kind: "group", keys: { item: { kind: "value" }, tags: { kind: "list", item: { kind: "value" } } } } });
    assert.deepEqual(shape.keys.plan, { kind: "value" });
    assert.deepEqual(shapeOf(doc([text("t", "<p>Nobody's details</p>")]), [], "en"), { kind: "group", keys: {} });
  });
});

describe("test values", () => {
  test("a person as values and back: their own details stay theirs, the rest are fields", () => {
    const person = { email: "anna@example.com", first_name: "Anna", language: "fr", fields: { plan: "pro", orders: [{ item: "Chair" }] } };
    const values = valuesOf(person);
    assert.deepEqual(values, { first_name: "Anna", email: "anna@example.com", language: "fr", plan: "pro", orders: [{ item: "Chair" }] });
    assert.deepEqual(personOf(values, "me@example.com"), { email: "anna@example.com", first_name: "Anna", last_name: "", language: "fr", fields: { plan: "pro", orders: [{ item: "Chair" }] } });
    assert.equal(personOf({ plan: "team" }, "me@example.com").email, "me@example.com", "without an email, the one it goes to");
  });

  test("checked: an object, at most 64 KB of JSON, 8 levels deep; a name is one trimmed line of 60 characters", () => {
    assert.deepEqual(checkValues([]), { ok: false, error: "not_object" });
    assert.deepEqual(checkValues("plan"), { ok: false, error: "not_object" });
    assert.deepEqual(checkValues({ a: "x".repeat(70_000) }), { ok: false, error: "too_big" });
    assert.deepEqual(checkValues({ a: { b: { c: { d: { e: { f: { g: { h: { i: 1 } } } } } } } } }), { ok: false, error: "too_deep" });
    assert.deepEqual(checkValues({ plan: "pro", orders: [{ item: "Chair" }] }), { ok: true, values: { plan: "pro", orders: [{ item: "Chair" }] } });
    assert.equal(setName("  Pro \n in   Paris "), "Pro in Paris");
    assert.equal(setName("x".repeat(80)).length, 60);
  });

  test("changing one value leaves the others as they were; a row is added blank and removed by its index", () => {
    const v = { plan: "pro", orders: [{ item: "Chair" }, { item: "Lamp" }] };
    const changed = withValue(v, ["orders", 1, "item"], "Desk");
    assert.deepEqual(changed, { plan: "pro", orders: [{ item: "Chair" }, { item: "Desk" }] });
    assert.equal(changed.orders[0], v.orders[0], "untouched parts are the same objects");
    assert.deepEqual(v.orders[1], { item: "Lamp" }, "the original is unchanged");
    assert.deepEqual(withValue(v, ["orders", 0], undefined).orders, [{ item: "Lamp" }]);
    assert.deepEqual(withValue({}, ["address", "city"], "Lyon"), { address: { city: "Lyon" } });
    const shape = shapeOf(LOGIC, [], "en");
    assert.deepEqual(blankOf(shape.keys.orders.item), { item: "", tags: [] });
  });

  test("the email follows the values: the If's branch, the Repeat's items, the Switch's case, Show if", () => {
    const html = (values) => renderDocumentEmail({ subject: "", preview: "", document: LOGIC, imageUrl }, personOf(values, "me@example.com")).html;
    const pro = html({ first_name: "Dana", plan: "pro", address: { city: "Lyon" }, orders: [{ item: "Chair", tags: ["oak", "new"] }], city: "Paris", total: "60" });
    for (const s of ["Hello Dana", "Pro: Lyon", "1. Chair #oak#new", "Paris!", "Big spender"]) assert.ok(pro.includes(s), s);
    const free = html({ plan: "free", orders: [], total: "10" });
    for (const s of ["Hello there", "Go Pro", "No orders"]) assert.ok(free.includes(s), s);
    for (const s of ["Paris!", "Big spender", "Pro:"]) assert.ok(!free.includes(s), s);
  });

  test("fast: with a 100-block email, drawing it again for new values takes under 16 ms", () => {
    const content = [];
    for (let i = 0; i < 25; i++)
      content.push(
        text(`t${i}`, `<p>Hello {{ first_name }}, {% if plan == "pro" %}your code is PRO{{ total }}{% else %}go Pro{% endif %}</p>`),
        { type: "If", props: { id: `i${i}`, branches: [{ id: `a${i}`, when: rule("city", "is", "Paris"), content: [text(`pa${i}`, "<p>Paris</p>")] }, { id: `b${i}`, else: true, content: [text(`el${i}`, "<p>Elsewhere</p>")] }] } },
        { type: "Repeat", props: { id: `r${i}`, list: "orders", as: "o", limit: 5, branches: [{ id: `e${i}`, content: [text(`l${i}`, "<p>{{ o.item }}: {{ o.price | money: 'EUR' }}</p>")] }, { id: `n${i}`, else: true, content: [] }] } },
        { type: "Button", props: { id: `b${i}x`, label: "Shop {{ city }}", href: "https://example.com/?plan={{ plan }}" } },
      );
    const big = doc(content);
    const orders = [1, 2, 3].map((n) => ({ item: `Piece ${n}`, price: n * 40 }));
    const draw = (plan) => renderDocumentEmail({ subject: "", preview: "", document: big, imageUrl }, personOf({ first_name: "Dana", plan, city: "Paris", total: "60", orders }, "me@example.com")).html;
    for (let i = 0; i < 5; i++) draw(i % 2 ? "pro" : "team"); // the templates are read once, then kept
    const times = [];
    for (let i = 0; i < 31; i++) {
      const at = performance.now();
      draw(`plan-${i}`);
      times.push(performance.now() - at);
    }
    times.sort((a, b) => a - b);
    const median = times[15];
    assert.ok(median < 16, `median ${median.toFixed(2)} ms`);
  });
});

/* ---------- Kept sets, through the server functions ---------- */

let mf, db, request;
const CAMPAIGNER = "session-tv-campaigner"; // the Campaigns right
const MEMBER = "session-tv-member"; // no Campaigns right
const API_KEY = `gm_test_tvals_${"k".repeat(24)}`;

before(async () => {
  const t = Date.now();
  ({ mf, db, request } = await startWorker(
    [
      `INSERT INTO users (id, email, name, password_hash, role, can_campaign, created_at) VALUES ('uc', 'camp@alpha.test', 'Cam', 'x', 'member', 1, ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('um', 'member@alpha.test', 'Mel', 'x', 'member', ${t});`,
      ...[
        [CAMPAIGNER, "uc"],
        [MEMBER, "um"],
      ].map(([s, u]) => `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(s))}, '${u}', ${t + 3600e3}, ${t});`),
      `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at) VALUES ('k1', 'k1', 'gm_test', ${q(sha256(API_KEY))}, '', ${t});`,
    ].join("\n"),
  ));
});
after(() => mf?.dispose());

async function call(file, name, args, session = CAMPAIGNER, headers = {}) {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`/campaigns?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
    method: "POST",
    headers: {
      ...(session && { Cookie: `kb_session=${session}` }),
      Origin: BASE,
      "Content-Type": multipart.headers.get("content-type"),
      "x-rsc-data-only": "true",
      ...headers,
    },
    body: await multipart.arrayBuffer(),
  });
  if (res.status !== 200) return { status: res.status };
  const payload = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return payload.actionResult;
}
const save = (input, session, headers) => call("campaign-test-sets", "saveTestSetQuery", [input], session, headers);
const remove = (input, session, headers) => call("campaign-test-sets", "deleteTestSetQuery", [input], session, headers);
const setsOf = async (id) => (await db.prepare("SELECT id, name, data, created_by FROM campaign_test_sets WHERE campaign_id = ? ORDER BY created_at, id").bind(id).all()).results;

async function newCampaign(name = "Tried") {
  const form = new FormData();
  form.append("name", name);
  form.append("template", "blank");
  const r = await call("campaigns", "createCampaignAction", [form]);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.redirect.split("/").pop().split("?")[0];
}

describe("kept test value sets", () => {
  test("a member without the Campaigns right, an API key and a signed-out visitor can't keep, change or delete one, nor test with it", async () => {
    const id = await newCampaign();
    const kept = await save({ campaignId: id, name: "Pro", values: { plan: "pro" } });
    assert.equal(kept.ok, true, JSON.stringify(kept));
    const before = JSON.stringify(await setsOf(id));
    for (const [session, headers] of [
      [MEMBER, {}],
      [null, {}],
      [null, { Authorization: `Bearer ${API_KEY}` }],
    ]) {
      assert.notEqual((await save({ campaignId: id, name: "Theirs", values: { plan: "x" } }, session, headers)).ok, true);
      assert.notEqual((await save({ campaignId: id, id: kept.set.id, name: "Changed", values: { plan: "x" } }, session, headers)).ok, true);
      assert.notEqual((await remove({ campaignId: id, id: kept.set.id }, session, headers)).ok, true);
      assert.notEqual((await call("campaign-sending", "testSendAction", [id, "me@example.com", { set: kept.set.id }], session, headers)).ok, true);
    }
    assert.equal(JSON.stringify(await setsOf(id)), before, "nothing changed");
  });

  test("one campaign's set can't be changed, deleted or tested with through another", async () => {
    const a = await newCampaign("A");
    const b = await newCampaign("B");
    const kept = await save({ campaignId: a, name: "Pro", values: { plan: "pro" } });
    const before = JSON.stringify(await setsOf(a));
    const changed = await save({ campaignId: b, id: kept.set.id, name: "Mine now", values: { plan: "x" } });
    assert.equal(changed.ok, false);
    assert.match(changed.error, /no longer exists/);
    assert.equal((await remove({ campaignId: b, id: kept.set.id })).ok, false);
    const sent = await call("campaign-sending", "testSendAction", [b, "me@example.com", { set: kept.set.id }]);
    assert.equal(sent.ok, false);
    assert.match(sent.error, /no longer exists/);
    assert.equal(JSON.stringify(await setsOf(a)), before);
    assert.deepEqual(await setsOf(b), []);
  });

  test("kept with a name and checked values, changed, deleted; at most 20; copied with the campaign", async () => {
    const id = await newCampaign();
    assert.match((await save({ campaignId: id, name: "  ", values: { plan: "pro" } })).error, /name/);
    assert.match((await save({ campaignId: id, name: "List", values: [1, 2] })).error, /JSON object/);
    assert.match((await save({ campaignId: id, name: "Big", values: { a: "x".repeat(70_000) } })).error, /64 KB/);
    assert.deepEqual(await setsOf(id), []);

    const kept = await save({ campaignId: id, name: " Pro  in Paris ", values: { plan: "pro", city: "Paris", orders: [{ item: "Chair", price: 240 }] } });
    assert.equal(kept.ok, true);
    assert.equal(kept.set.name, "Pro in Paris");
    const [row] = await setsOf(id);
    assert.deepEqual(JSON.parse(row.data), { plan: "pro", city: "Paris", orders: [{ item: "Chair", price: 240 }] });
    assert.equal(row.created_by, "uc");

    const changed = await save({ campaignId: id, id: kept.set.id, name: "Team in Paris", values: { plan: "team", city: "Paris" } });
    assert.equal(changed.ok, true);
    assert.deepEqual((await setsOf(id)).map((r) => [r.name, JSON.parse(r.data).plan]), [["Team in Paris", "team"]]);

    for (let i = 1; i < MAX_TEST_SETS; i++) assert.equal((await save({ campaignId: id, name: `Set ${i}`, values: { n: i } })).ok, true);
    const tooMany = await save({ campaignId: id, name: "One more", values: {} });
    assert.equal(tooMany.ok, false);
    assert.match(tooMany.error, /20 sets/);
    assert.equal((await setsOf(id)).length, MAX_TEST_SETS);

    const copy = await call("campaigns", "duplicateCampaignAction", [id]);
    assert.equal(copy.ok, true, JSON.stringify(copy));
    const copyId = copy.redirect.split("/").pop();
    const copied = await setsOf(copyId);
    assert.equal(copied.length, MAX_TEST_SETS);
    assert.equal(copied[0].name, "Team in Paris");
    assert.notEqual(copied[0].id, kept.set.id, "ids of their own");

    assert.equal((await remove({ campaignId: id, id: kept.set.id })).ok, true);
    assert.equal((await setsOf(id)).length, MAX_TEST_SETS - 1);
    assert.equal((await setsOf(copyId)).length, MAX_TEST_SETS, "the copy keeps its own");

    assert.equal((await call("campaigns", "deleteCampaignAction", [copyId])).ok, true);
    assert.deepEqual(await setsOf(copyId), [], "deleted with their campaign");
  });

  test("a test send checks typed values like a kept set's", async () => {
    const id = await newCampaign();
    const bad = await call("campaign-sending", "testSendAction", [id, "me@example.com", { values: { a: "x".repeat(70_000) } }]);
    assert.equal(bad.ok, false);
    assert.match(bad.error, /64 KB/);
  });
});
