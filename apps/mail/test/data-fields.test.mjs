/*
 * Data fields (PRD 37, phase 1): a list field of type "data" holds any JSON (a person's orders, products picked for
 * them), written only through the API, replaced whole, never merged; kept out of forms, CSV imports and exports,
 * webhooks and campaign variables; and reached by exactly the keys that reach its list.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";
import { conditionsWhere } from "../src/lib/campaigns/conditions.ts";
import { fill } from "../src/lib/campaigns/render.ts";
import { prettyHead } from "../src/lib/lists/pretty.ts";

let mf, db, request;
const CAMPAIGNER = "data-campaigner";
const KEYS = { all: [["", 1, 1]], readL1: [["l1", 1, 0]], writeL1: [["l1", 0, 1]], allL2: [["l2", 1, 1]] };
const secretOf = (name) => `gm_test_${name}_${"x".repeat(24)}`;

const ORDERS = [
  { id: "A-1042", date: "2026-12-01", total: 42.5, paid: true, items: ["Beeswax candle", "Card"], gift: { to: "Léa", note: "Joyeux Noël 🎄" } },
  { id: "A-0987", date: "2026-11-12", total: 18, paid: false, items: [], gift: null },
];

before(async () => {
  const t = Date.now();
  const rows = [
    `INSERT INTO users (id, email, name, password_hash, role, can_campaign, created_at) VALUES ('${CAMPAIGNER}', 'c@example.test', 'C', 'x', 'member', 1, ${t});`,
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(CAMPAIGNER))}, '${CAMPAIGNER}', ${t + 3600e3}, ${t});`,
    `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('l1', 'Shop', '', 0, ${t}, ${t});`,
    `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('l2', 'Events', '', 0, ${t}, ${t});`,
    `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l1', 'company', 'Company', 'text', 0);`,
    `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l1', 'orders', 'Orders', 'data', 1);`,
    `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l1', 'picks', 'Picks', 'data', 2);`,
    `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l2', 'tickets', 'Tickets', 'data', 0);`,
    `INSERT INTO webhooks (id, name, url, secret, events, active, created_at) VALUES ('wh', 'Signups', 'https://hooks.test/x', 'whsec_x', 'subscriber.subscribed', 1, ${t});`,
  ];
  for (const [name, grants] of Object.entries(KEYS)) {
    rows.push(`INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at) VALUES (${q(name)}, ${q(name)}, 'gm_test', ${q(sha256(secretOf(name)))}, '', ${t});`);
    for (const [list, r, w] of grants) rows.push(`INSERT INTO api_key_list_grants (key_id, list_id, can_read, can_write) VALUES (${q(name)}, ${q(list)}, ${r}, ${w});`);
  }
  ({ mf, db, request } = await startWorker(rows.join("\n"), { outbound: () => new Response("ok") }));
});
after(() => mf?.dispose());

async function api(key, method, path, body) {
  const res = await request(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secretOf(key)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, data: type.includes("application/json") ? await res.json() : await res.text() };
}
const put = (body, key = "all", list = "l1") => api(key, "PUT", `/api/v1/lists/${list}/subscribers`, body);
const fieldsOf = async (email) => JSON.parse((await db.prepare("SELECT fields FROM subscribers WHERE email = ?").bind(email).first("fields")) ?? "null");

/** Calls a server function. Returns its result, or { status } when the guard refused. */
async function action(file, name, args, session = CAMPAIGNER) {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`/lists?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
    method: "POST",
    headers: { Cookie: `kb_session=${session}`, Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
    body: await multipart.arrayBuffer(),
  });
  if (res.status !== 200) return { status: res.status };
  const payload = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return payload.actionResult?.__rw_action_response ?? payload.actionResult;
}

describe("Data fields through the API", () => {
  test("any JSON goes in and comes back as it was sent", async () => {
    const r = await put({ email: "anna@example.test", fields: { company: "Acme", orders: ORDERS, picks: "just text" } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.deepEqual(r.data.subscriber.fields, { company: "Acme", orders: ORDERS, picks: "just text" });
    const one = await api("all", "GET", "/api/v1/lists/l1/subscribers/anna@example.test");
    assert.deepEqual(one.data.fields.orders, ORDERS);
    // Kept as JSON in the row, not as text holding JSON: campaign logic reads it as it is.
    assert.deepEqual((await fieldsOf("anna@example.test")).orders, ORDERS);
    for (const v of [true, 0, ["a", ["b", { c: 1 }]], { deep: { deeper: { deepest: [1, 2, 3] } } }]) {
      assert.equal((await put({ email: "anna@example.test", fields: { picks: v } })).status, 200);
      assert.deepEqual((await fieldsOf("anna@example.test")).picks, v);
    }
  });

  test("a new value replaces the one before, whole; null removes it; other fields stay", async () => {
    await put({ email: "bea@example.test", fields: { company: "B", orders: { a: 1, b: { x: 1, y: 2 } } } });
    await put({ email: "bea@example.test", fields: { orders: { b: { x: 9 } } } });
    assert.deepEqual(await fieldsOf("bea@example.test"), { company: "B", orders: { b: { x: 9 } } }, "not merged into the old object");
    // PATCH replaces too.
    await api("all", "PATCH", "/api/v1/lists/l1/subscribers/bea@example.test", { fields: { orders: { c: 3 } } });
    assert.deepEqual(await fieldsOf("bea@example.test"), { company: "B", orders: { c: 3 } });
    await put({ email: "bea@example.test", fields: { orders: null } });
    assert.deepEqual(await fieldsOf("bea@example.test"), { company: "B" });
  });

  test("in a call of many, each person's data is their own: one replacing theirs never touches another's", async () => {
    await put({ subscribers: [{ email: "c1@example.test", fields: { orders: { keep: 1 } } }, { email: "c2@example.test", fields: { orders: { old: 1 } } }] });
    const r = await put({ subscribers: [{ email: "c1@example.test", fields: { company: "C" } }, { email: "c2@example.test", fields: { orders: { fresh: 1 } } }] });
    assert.equal(r.status, 200);
    assert.deepEqual(await fieldsOf("c1@example.test"), { orders: { keep: 1 }, company: "C" });
    assert.deepEqual(await fieldsOf("c2@example.test"), { orders: { fresh: 1 } });
  });

  test("no limit of ours: big data lands, a call of several big people lands; only past a database row is it refused", async () => {
    const big = Array.from({ length: 3000 }, (_, i) => ({ sku: `SKU-${i}`, name: "A rather long product name ".repeat(4), price: i / 100 }));
    const size = JSON.stringify(big).length;
    assert.ok(size > 300_000, `${size} bytes`);
    const r = await put({ subscribers: Array.from({ length: 5 }, (_, i) => ({ email: `big${i}@example.test`, fields: { picks: big } })) });
    assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
    for (let i = 0; i < 5; i++) assert.equal((await fieldsOf(`big${i}@example.test`)).picks.length, 3000);

    const huge = "x".repeat(2_000_000);
    const before = await db.prepare("SELECT COUNT(*) AS n FROM subscribers").first("n");
    const refused = await put({ email: "huge@example.test", fields: { picks: huge } });
    assert.equal(refused.status, 413);
    assert.equal(refused.data.error.code, "too_large");
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM subscribers").first("n"), before, "nothing written");
    const patched = await api("all", "PATCH", "/api/v1/lists/l1/subscribers/anna@example.test", { fields: { picks: huge } });
    assert.equal(patched.status, 413);
    assert.notEqual((await fieldsOf("anna@example.test")).picks, huge);
  });

  test("a text field still takes only text or a number", async () => {
    const r = await put({ email: "anna@example.test", fields: { company: { name: "Acme" } } });
    assert.equal(r.status, 422);
    assert.equal(r.data.error.code, "invalid_field");
  });

  test("access: only a key that writes the list writes its data, and only one that reads it reads it", async () => {
    await put({ email: "dee@example.test", fields: { orders: { mine: 1 } } });
    const before = await fieldsOf("dee@example.test");
    // Read only: can't write.
    assert.equal((await put({ email: "dee@example.test", fields: { orders: { stolen: 1 } } }, "readL1")).status, 403);
    // Another list's key: this list doesn't exist for it.
    assert.equal((await put({ email: "dee@example.test", fields: { orders: { stolen: 1 } } }, "allL2")).status, 404);
    assert.deepEqual(await fieldsOf("dee@example.test"), before, "unchanged");
    // Write only: gets back only what it sent, never the data already there.
    const w = await put({ email: "dee@example.test", fields: { company: "D" } }, "writeL1");
    assert.equal(w.status, 200);
    assert.equal(w.data.subscriber.fields.orders, undefined);
    assert.equal((await api("writeL1", "GET", "/api/v1/lists/l1/subscribers/dee@example.test")).status, 403);
    // On l2, a field of l1 doesn't exist: it can't be written from there.
    await put({ email: "dee@example.test" }, "allL2", "l2");
    const other = await put({ email: "dee@example.test", fields: { orders: { stolen: 1 } } }, "allL2", "l2");
    assert.equal(other.status, 422);
    assert.equal(other.data.error.code, "unknown_field");
    // And l2 reading the same person shows none of l1's data.
    const l2 = await api("allL2", "GET", "/api/v1/lists/l2/subscribers/dee@example.test");
    assert.deepEqual(l2.data.fields, {});
  });

  test("webhooks leave Data fields out", async () => {
    await put({ email: "hook@example.test", fields: { company: "H", orders: ORDERS } });
    const d = await db.prepare("SELECT payload FROM webhook_deliveries WHERE payload LIKE '%hook@example.test%'").first("payload");
    assert.ok(d, "delivered");
    assert.deepEqual(JSON.parse(d).data.fields, { company: "H" });
  });
});

describe("nothing else writes or spreads Data fields", () => {
  test("the app's Edit form keeps a person's data as it is", async () => {
    await put({ email: "form@example.test", fields: { company: "F", orders: ORDERS } });
    const id = await db.prepare("SELECT id FROM subscribers WHERE email = 'form@example.test'").first("id");
    const f = new FormData();
    for (const [k, v] of Object.entries({ list_id: "l1", subscriber_id: id, email: "form@example.test", first_name: "Fay", field_company: "G", field_orders: "[]" })) f.append(k, v);
    assert.equal((await action("lists", "updateSubscriberAction", [f])).ok, true);
    assert.deepEqual(await fieldsOf("form@example.test"), { company: "G", orders: ORDERS }, "a typed value for a Data field is ignored");
  });

  test("a CSV import can't put a column into a Data field, and the export has none", async () => {
    const mapped = await action("list-csv", "importCsv", ["l1", [{ row: 2, values: ["csv@example.test", '{"stolen":1}'] }], ["email", "field:orders"], true]);
    assert.equal(mapped.code, "mapping_changed");
    assert.ok(!mapped.fields.some((f) => f.key === "orders"));
    assert.equal(await fieldsOf("csv@example.test"), null, "nobody added");
    const res = await request("/lists/l1/export.csv", { headers: { Cookie: `kb_session=${CAMPAIGNER}` } });
    const csv = await res.text();
    assert.equal(res.status, 200);
    assert.match(csv.split("\r\n")[0], /company/);
    assert.doesNotMatch(csv, /orders|A-1042/);
  });

  test("as a campaign variable a list or an object prints nothing; a fallback is only for an empty one, as in Liquid", () => {
    const person = { email: "a@x.test", first_name: "Anna", fields: { orders: ORDERS, picks: { a: 1 }, none: [], flag: true } };
    assert.equal(fill("Hi {{first_name}} {{orders}}{{picks | \"none\"}} {{flag}}", person, false), "Hi Anna  true");
    assert.equal(fill("{{none | \"no picks\"}}", person, false), "no picks");
  });

  test("a segment can ask whether there is data; an empty list or object is none", async () => {
    await put({ subscribers: [
      { email: "seg-full@example.test", fields: { picks: [1] } },
      { email: "seg-empty@example.test", fields: { picks: [] } },
      { email: "seg-obj@example.test", fields: { picks: {} } },
      { email: "seg-none@example.test" },
    ] });
    const fields = [{ key: "picks", label: "Picks", type: "data" }];
    const who = async (op) => {
      const { sql, binds } = conditionsWhere([{ field: "picks", op, value: "" }], fields);
      const { results } = await db.prepare(`SELECT email FROM subscribers s WHERE s.email LIKE 'seg-%' AND ${sql} ORDER BY email`).bind(...binds).all();
      return results.map((r) => r.email);
    };
    assert.deepEqual(await who("not_empty"), ["seg-full@example.test"]);
    assert.deepEqual(await who("empty"), ["seg-empty@example.test", "seg-none@example.test", "seg-obj@example.test"]);
    // Nothing but empty or not: comparing inside data is what campaign logic is for.
    assert.equal(conditionsWhere([{ field: "picks", op: "contains", value: "1" }], fields).sql, conditionsWhere([], fields).sql);
  });

  test("the database takes the new type and still refuses one it doesn't know", async () => {
    await db.prepare("INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l2', 'extra', 'Extra', 'data', 9)").run();
    await assert.rejects(db.prepare("INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l2', 'odd', 'Odd', 'blob', 9)").run());
  });

  test("the app can make a Data field", async () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ list_id: "l2", label: "Past orders", type: "data" })) f.append(k, v);
    assert.equal((await action("lists", "addFieldAction", [f])).ok, true);
    assert.equal(await db.prepare("SELECT type FROM list_fields WHERE list_id = 'l2' AND key = 'past_orders'").first("type"), "data");
  });
});

describe("fixes from review: Data fields", () => {
  const form = (o) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.append(k, v);
    return f;
  };

  test("a PUT that would make a person's fields too big together is refused as too_large, and nobody in the call is saved", async () => {
    const half = "y".repeat(1_200_000);
    assert.equal((await put({ email: "full@example.test", fields: { picks: half } })).status, 201);
    const before = await db.prepare("SELECT COUNT(*) AS n FROM subscribers").first("n");
    const r = await put({ subscribers: [{ email: "fresh@example.test", fields: { company: "F" } }, { email: "full@example.test", fields: { orders: "z".repeat(1_000_000) } }] });
    assert.equal(r.status, 413, JSON.stringify(r.data).slice(0, 200));
    assert.equal(r.data.error.code, "too_large");
    assert.match(r.data.error.message, /^subscribers\[1\]: /);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM subscribers").first("n"), before, "nobody added");
    assert.equal((await fieldsOf("full@example.test")).orders, undefined);
    // Replacing the big value with one as big fits: what's replaced isn't counted twice.
    assert.equal((await put({ email: "full@example.test", fields: { picks: "w".repeat(1_200_000) } })).status, 200);
  });

  test("a variable is Data on every list or on none", async () => {
    const data = await action("lists", "addFieldAction", [form({ list_id: "l2", label: "Company", type: "data" })]);
    assert.equal(data.ok, false);
    assert.match(data.error, /Another list has company/);
    const text = await action("lists", "addFieldAction", [form({ list_id: "l2", label: "Orders", type: "text" })]);
    assert.equal(text.ok, false);
    assert.match(text.error, /as a Data field/);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM list_fields WHERE list_id = 'l2' AND key IN ('company', 'orders')").first("n"), 0);
    // The same kind on another list is fine.
    assert.equal((await action("lists", "addFieldAction", [form({ list_id: "l2", label: "Orders", type: "data" })])).ok, true);
  });

  test("an object or a list left under a variable that isn't Data never leaves through webhooks, the export or the list page", async () => {
    const t = Date.now();
    await db.batch([
      db.prepare("INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('l1', 'legacy', 'Legacy', 'text', 9)"),
      db.prepare("INSERT INTO subscribers (id, email, first_name, last_name, fields, created_at, updated_at) VALUES ('left1', 'left@example.test', '', '', ?, ?, ?)").bind(
        JSON.stringify({ legacy: { secret: "LEFT-BEHIND" } }),
        t,
        t,
      ),
    ]);
    assert.equal((await put({ email: "left@example.test", fields: { company: "L" } })).status, 201);
    const d = await db.prepare("SELECT payload FROM webhook_deliveries WHERE payload LIKE '%left@example.test%'").first("payload");
    assert.deepEqual(JSON.parse(d).data.fields, { company: "L" });
    const csv = await (await request("/lists/l1/export.csv", { headers: { Cookie: `kb_session=${CAMPAIGNER}` } })).text();
    assert.match(csv, /left@example\.test/);
    assert.doesNotMatch(csv, /LEFT-BEHIND/);
  });

  test("the list page shows such a value read-only, as a short preview, and saving the Edit form keeps it", async () => {
    const t = Date.now();
    const long = { secret: "KEPT", filler: "z".repeat(50_000) };
    await db.prepare("INSERT INTO subscribers (id, email, first_name, last_name, fields, created_at, updated_at) VALUES ('left2', 'left2@example.test', '', '', ?, ?, ?)").bind(JSON.stringify({ legacy: long }), t, t).run();
    assert.equal((await put({ email: "left2@example.test", fields: { company: "L2" } })).status, 201);
    const page = await (await request("/lists/l1?q=left2", { headers: { Cookie: `kb_session=${CAMPAIGNER}` } })).text();
    assert.match(page, /KEPT/, "shown");
    assert.doesNotMatch(page, /z{5000}/, "as a preview, not all of it");
    const f = new FormData();
    for (const [k, v] of Object.entries({ list_id: "l1", subscriber_id: "left2", email: "left2@example.test", first_name: "Lou", field_company: "L2", field_legacy: "" })) f.append(k, v);
    assert.equal((await action("lists", "updateSubscriberAction", [f])).ok, true);
    const after = await fieldsOf("left2@example.test");
    assert.deepEqual(after.legacy, long, "an empty box sent for it doesn't remove it");
  });

  test("PATCH and PUT keep the same value: an object's null members are left out at every level, a list's are kept", async () => {
    await put({ email: "nulls@example.test", fields: { orders: { a: 1 } } });
    const sent = { gift: null, a: 1, b: { c: null, d: 2 }, list: [null, { e: null }] };
    const kept = { a: 1, b: { d: 2 }, list: [null, { e: null }] };
    assert.equal((await api("all", "PATCH", "/api/v1/lists/l1/subscribers/nulls@example.test", { fields: { orders: sent } })).status, 200);
    assert.deepEqual((await fieldsOf("nulls@example.test")).orders, kept);
    assert.deepEqual((await api("all", "GET", "/api/v1/lists/l1/subscribers/nulls@example.test")).data.fields.orders, kept);
    // A later PUT of something else leaves it as it is.
    await put({ email: "nulls@example.test", fields: { company: "N" } });
    assert.deepEqual((await fieldsOf("nulls@example.test")).orders, kept);
    await put({ email: "nulls@example.test", fields: { orders: sent } });
    assert.deepEqual((await fieldsOf("nulls@example.test")).orders, kept, "PUT stores the same");
  });

  test("a Data value nested past 500 levels is refused, by PUT and PATCH, and nothing changes", async () => {
    const nest = (n) => {
      let v = 1;
      for (let i = 0; i < n; i++) v = [v];
      return v;
    };
    assert.equal((await put({ email: "deep@example.test", fields: { picks: nest(500) } })).status, 201);
    const r = await put({ email: "deep2@example.test", fields: { picks: nest(1100) } });
    assert.equal(r.status, 422);
    assert.equal(r.data.error.code, "invalid_field");
    assert.match(r.data.error.message, /at most 500 levels/);
    assert.equal(await fieldsOf("deep2@example.test"), null);
    const p = await api("all", "PATCH", "/api/v1/lists/l1/subscribers/deep@example.test", { fields: { picks: nest(1100) } });
    assert.equal(p.status, 422);
    // Still readable by SQL, as segments and sending read it.
    assert.equal(await db.prepare("SELECT json_type(fields, '$.picks') AS t FROM subscribers WHERE email = 'deep@example.test'").first("t"), "array");
  });
});

describe("fixes from review: reading many people at once", () => {
  test("a big Data value is never read whole for the list page or the export, only its start and size", async () => {
    const huge = Array.from({ length: 4000 }, (_, i) => ({ sku: `BIG-${i}`, name: "x".repeat(100) }));
    assert.equal((await put({ email: "heavy@example.test", fields: { company: "Heavy", orders: huge } })).status, 201);
    const page = await (await request("/lists/l1?q=heavy", { headers: { Cookie: `kb_session=${CAMPAIGNER}` } })).text();
    assert.match(page, /BIG-0/, "its start is shown");
    assert.doesNotMatch(page, /BIG-3999/, "not all of it");
    assert.match(page, /Heavy/, "short values whole");
    const csv = await (await request("/lists/l1/export.csv", { headers: { Cookie: `kb_session=${CAMPAIGNER}` } })).text();
    assert.match(csv, /heavy@example\.test.*Heavy/);
    assert.doesNotMatch(csv, /BIG-/);
  });

  test("the API answers a page too big to read with page_too_large, and a call too big with call_too_large", async () => {
    // 11 people with 1.9 MB of fields each: over 20 MB together.
    const near = "q".repeat(1_890_000);
    for (let i = 0; i < 11; i++) assert.equal((await put({ email: `wide${i}@example.test`, fields: { tickets: near } }, "all", "l2")).status, 201);
    const r = await api("all", "GET", "/api/v1/lists/l2/subscribers?limit=100");
    assert.equal(r.status, 413);
    assert.equal(r.data.error.code, "page_too_large");
    // At most 5 MB a page: two of them fit, three don't.
    assert.equal((await api("all", "GET", "/api/v1/lists/l2/subscribers?limit=3")).status, 413);
    const fewer = await api("all", "GET", "/api/v1/lists/l2/subscribers?limit=2");
    assert.equal(fewer.status, 200);
    assert.equal(fewer.data.data.length, 2);
    const big = await put({ subscribers: Array.from({ length: 11 }, (_, i) => ({ email: `call${i}@example.test`, fields: { tickets: near } })) }, "all", "l2");
    assert.equal(big.status, 413);
    assert.equal(big.data.error.code, "call_too_large");
    assert.equal(await fieldsOf("call0@example.test"), null);
  });

  test("a PUT of 100 people is checked for size in one statement: the one too big, far down the call, is still found", async () => {
    assert.equal((await put({ email: "late@example.test", fields: { picks: "p".repeat(1_200_000) } })).status, 201);
    const people = Array.from({ length: 100 }, (_, i) => ({ email: `crowd${i}@example.test`, fields: { company: `C${i}` } }));
    people[87] = { email: "late@example.test", fields: { orders: "o".repeat(1_000_000) } };
    const r = await put({ subscribers: people });
    assert.equal(r.status, 413);
    assert.match(r.data.error.message, /^subscribers\[87\]: /);
    assert.equal(await fieldsOf("crowd0@example.test"), null, "nobody saved");
    people[87] = { email: "late@example.test", fields: { company: "Late" } };
    assert.equal((await put({ subscribers: people })).status, 200);
    assert.equal((await fieldsOf("late@example.test")).company, "Late");
    assert.equal((await fieldsOf("crowd99@example.test")).company, "C99");
  });

  test("a PUT whose answer would be too big to read back is refused before anything is saved", async () => {
    // Three people who hold 1.9 MB each already: their answer would be over 5 MB, though the call gives only names.
    const near = "r".repeat(1_890_000);
    for (let i = 0; i < 3; i++) assert.equal((await put({ email: `heavy-answer${i}@example.test`, fields: { tickets: near } }, "all", "l2")).status, 201);
    const r = await put({ subscribers: [0, 1, 2].map((i) => ({ email: `heavy-answer${i}@example.test`, first_name: "Renamed" })) }, "all", "l2");
    assert.equal(r.status, 413, JSON.stringify(r.data).slice(0, 200));
    assert.equal(r.data.error.code, "call_too_large");
    const names = await db.prepare("SELECT first_name FROM subscribers WHERE email LIKE 'heavy-answer%'").all();
    assert.ok(names.results.every((n) => n.first_name !== "Renamed"), "nobody was renamed");
    // Two at a time fit.
    assert.equal((await put({ subscribers: [0, 1].map((i) => ({ email: `heavy-answer${i}@example.test`, first_name: "Renamed" })) }, "all", "l2")).status, 200);
  });

  test("a value read only in part is still laid out as JSON", () => {
    assert.equal(prettyHead('{"a":[1,{"b":"x,y"}],"c":{}}'), JSON.stringify({ a: [1, { b: "x,y" }], c: {} }, null, 2));
    assert.equal(prettyHead('{"a":[1,2'), '{\n  "a": [\n    1,\n    2');
  });
});
