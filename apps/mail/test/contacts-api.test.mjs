/*
 * Contacts through /api/v1 and /mcp, with their own permissions on each mailbox. Every key is tried on every mailbox: it
 * must reach exactly the contacts its grants allow, and change nothing otherwise.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

const t = Date.now();
const MAILBOXES = { mA1: "one@alpha.test", mA2: "two@alpha.test", mB1: "one@beta.test" };
// grants: [target, id, contacts_read, contacts_write]; `can`: what that comes to on each mailbox.
const KEYS = {
  all: { grants: [["all", "", 1, 1]], can: { mA1: "rw", mA2: "rw", mB1: "rw" } },
  readAll: { grants: [["all", "", 1, 0]], can: { mA1: "r", mA2: "r", mB1: "r" } },
  domain: { grants: [["domain", "dA", 1, 1]], can: { mA1: "rw", mA2: "rw" } },
  one: { grants: [["mailbox", "mA1", 1, 1]], can: { mA1: "rw" } },
  apart: { grants: [["mailbox", "mA1", 1, 0], ["mailbox", "mA2", 0, 1]], can: { mA1: "r", mA2: "w" } },
  together: { grants: [["domain", "dA", 1, 0], ["mailbox", "mA1", 0, 1]], can: { mA1: "rw", mA2: "r" } },
  writeOnly: { grants: [["mailbox", "mB1", 0, 1]], can: { mB1: "w" } },
  // Every mail permission, as a key made before contacts existed has.
  mail: { grants: [["all", "", 0, 0]], mail: true, can: {} },
};
const secret = (name) => `gm_test_contacts_${name}_${"x".repeat(20)}`;
const idOf = (mb) => `c_${mb}`;

let mf, db, request;
before(async () => {
  ({ mf, db, request } = await startWorker(
    [
      ...[["dA", "alpha.test"], ["dB", "beta.test"]].map(([id, name]) => `INSERT INTO domains (id, name, active, created_at) VALUES ('${id}', '${name}', 1, ${t});`),
      ...Object.entries(MAILBOXES).map(([id, a]) => `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('${id}', '${a}', '${id}', 1, ${t});`),
      // Maya opens one@alpha.test only, and is ticked to see two@alpha.test's contacts.
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('maya', 'maya@alpha.test', 'Maya', 'x', 'member', ${t});`,
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256("maya-session"))}, 'maya', ${t + 3600e3}, ${t});`,
      `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mA1', 'maya');`,
      `INSERT INTO contact_viewers (mailbox_id, user_id) VALUES ('mA2', 'maya');`,
      `UPDATE mailboxes SET contacts_for = 'people' WHERE id = 'mA2';`,
      ...Object.entries(KEYS).flatMap(([name, k]) => [
        `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at) VALUES ('${name}', 'Key ${name}', 'gm_test', ${q(sha256(secret(name)))}, '', ${t});`,
        ...k.grants.map(
          ([type, id, r, w]) =>
            `INSERT INTO api_key_grants (key_id, target_type, target_id, can_read, can_organize, can_send, can_contacts_read, can_contacts_write) VALUES ('${name}', '${type}', '${id}', ${k.mail ? "1, 1, 1" : "0, 0, 0"}, ${r}, ${w});`,
        ),
      ]),
    ].join("\n"),
  ));
});
after(() => mf?.dispose());
beforeEach(async () => {
  await db.batch(
    [
      "DELETE FROM contacts",
      ...Object.keys(MAILBOXES).flatMap((mb) => [
        `INSERT INTO contacts (id, mailbox_id, name, search, phone, company, company_search, note, created_by_name, created_at, updated_at) VALUES ('${idOf(mb)}', '${mb}', 'Élan ${mb}', ' elan ${mb.toLowerCase()}', '06', 'Acme', ' acme', 'Secret ${mb}', 'Jen', ${t}, ${t})`,
        `INSERT INTO contact_addresses (mailbox_id, email, contact_id, created_at) VALUES ('${mb}', '${mb.toLowerCase()}@client.test', '${idOf(mb)}', ${t})`,
        `INSERT INTO contact_addresses (mailbox_id, email, contact_id, created_at) VALUES ('${mb}', 'shared@client.test', '${idOf(mb)}', ${t + 1})`,
      ]),
    ].map((s) => db.prepare(s)),
  );
});

async function call(key, method, path, body) {
  const res = await request(`/api/v1${path}`, { method, headers: { "Content-Type": "application/json", ...(key && { Authorization: `Bearer ${secret(key)}` }) }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, data: await res.json(), code: undefined };
}
const snapshot = async () => JSON.stringify(await Promise.all(["contacts", "contact_addresses"].map(async (n) => (await db.prepare(`SELECT * FROM ${n} ORDER BY 1, 2`).all()).results)));
const may = (key, mb, what) => [...what].every((c) => (KEYS[key].can[mb] ?? "").includes(c));

describe("which contacts a key reaches", () => {
  test("none without a key", async () => {
    const was = await snapshot();
    for (const [method, path] of [["GET", "/contacts"], ["POST", "/contacts"], ["GET", "/contacts/c_mA1"], ["PATCH", "/contacts/c_mA1"], ["DELETE", "/contacts/c_mA1"]])
      assert.equal((await call(null, method, path, method === "GET" ? undefined : { mailbox: MAILBOXES.mA1, name: "x" })).status, 401, `${method} ${path}`);
    assert.equal(await snapshot(), was);
  });

  for (const key of Object.keys(KEYS)) {
    const reads = Object.keys(MAILBOXES).filter((mb) => may(key, mb, "r"));
    const writes = Object.keys(MAILBOXES).filter((mb) => may(key, mb, "w"));

    test(`${key}: lists ${reads.join(", ") || "nothing"}`, async () => {
      const list = await call(key, "GET", "/contacts");
      if (!reads.length) assert.deepEqual([list.status, list.data.error.code], [403, "forbidden"]);
      else {
        assert.deepEqual(list.data.data.map((c) => c.mailbox.id), reads);
        assert.equal(list.data.total, reads.length);
        assert.equal((await call(key, "GET", "/contacts?email=SHARED@client.test")).data.total, reads.length);
        assert.equal((await call(key, "GET", "/contacts?q=elan")).data.total, reads.length);
      }
      for (const [mb, address] of Object.entries(MAILBOXES)) {
        const one = await call(key, "GET", `/contacts/${idOf(mb)}`);
        const of = await call(key, "GET", `/contacts?mailbox=${address}`);
        if (reads.includes(mb)) {
          assert.deepEqual([one.status, one.data.data.id, of.data.data.map((c) => c.id)], [200, idOf(mb), [idOf(mb)]]);
        } else {
          assert.deepEqual([one.status, of.status], [reads.length ? 404 : 403, 403], mb);
          assert.doesNotMatch(JSON.stringify([one, of]), /Élan|Secret/);
        }
      }
      const mailboxes = await call(key, "GET", "/mailboxes");
      const got = Object.fromEntries(mailboxes.data.data.map((m) => [m.id, m.permissions.filter((p) => p.startsWith("contacts")).map((p) => (p === "contacts_read" ? "r" : "w")).join("")]));
      assert.deepEqual(got, key === "mail" ? { mA1: "", mA2: "", mB1: "" } : KEYS[key].can);
    });

    test(`${key}: writes in ${writes.join(", ") || "nothing"}`, async () => {
      for (const [mb, address] of Object.entries(MAILBOXES)) {
        const was = await snapshot();
        const made = await call(key, "POST", "/contacts", { mailbox: address, name: "New", emails: ["New@client.test"] });
        if (writes.includes(mb)) {
          assert.deepEqual([made.status, made.data.data.mailbox.id, made.data.data.emails, made.data.data.created_by], [201, mb, ["new@client.test"], `Key ${key}`]);
          await db.prepare("DELETE FROM contacts WHERE id = ?").bind(made.data.data.id).run();
        } else {
          assert.equal(made.status, 403, mb);
          assert.equal(await snapshot(), was);
        }
        // Changing and deleting show what was there: they need both.
        const [change, remove] = [await call(key, "PATCH", `/contacts/${idOf(mb)}`, { note: "Changed" }), may(key, mb, "rw") ? null : await call(key, "DELETE", `/contacts/${idOf(mb)}`)];
        if (may(key, mb, "rw")) {
          assert.deepEqual([change.status, change.data.data.note, change.data.data.name], [200, "Changed", `Élan ${mb}`]);
          assert.deepEqual((await call(key, "DELETE", `/contacts/${idOf(mb)}`)).data, { id: idOf(mb), status: "deleted" });
          assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM contacts WHERE mailbox_id = ?").bind(mb).first()).n, 0);
        } else {
          const want = may(key, mb, "r") ? [403, "contacts_write_required"] : may(key, mb, "w") ? [403, "contacts_read_required"] : [404, "not_found"];
          for (const r of [change, remove]) {
            assert.deepEqual([r.status, r.data.error.code], want, mb);
            assert.doesNotMatch(JSON.stringify(r.data), /Élan|Secret/);
          }
          assert.equal(await snapshot(), was);
        }
      }
    });
  }

  test("a contacts key can't read, file or send mail", async () => {
    await db.prepare(`INSERT OR IGNORE INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, subject, date, created_at) VALUES ('msg1', 'mA1', 'th', 'inbox', 'in', 'x@y.test', 'Private', ${t}, ${t})`).run();
    for (const [method, path, body] of [["GET", "/messages"], ["GET", "/messages/msg1"], ["POST", "/messages/msg1", { action: "star" }], ["POST", "/send", { from: MAILBOXES.mA1, to: "a@b.test", text: "x" }]]) {
      const r = await call("all", method, path, body);
      assert.equal(r.status, 403, path);
      assert.doesNotMatch(JSON.stringify(r.data), /Private/);
    }
  });
});

describe("what's sent and answered", () => {
  test("a whole contact, then changed field by field", async () => {
    const full = { mailbox: MAILBOXES.mA1, name: " Ada  Lopez ", emails: ["ada@x.test", "ADA@home.test", "ada@x.test"], phone: "+33 6", company: "Société", note: "Two\nlines" };
    const { status, data } = await call("one", "POST", "/contacts", full);
    assert.equal(status, 201);
    const { id, created_at, updated_at, ...c } = data.data;
    assert.deepEqual(c, { mailbox: { id: "mA1", address: MAILBOXES.mA1 }, name: "Ada Lopez", emails: ["ada@x.test", "ada@home.test"], phone: "+33 6", company: "Société", note: "Two\nlines", created_by: "Key one" });
    assert.match(created_at + updated_at, /^\d{4}-.*Z.*Z$/);
    assert.equal((await call("one", "GET", "/contacts?q=societe")).data.data[0].id, id);

    const changed = (await call("one", "PATCH", `/contacts/${id}`, { emails: ["ada@home.test", "new@x.test"], phone: null })).data.data;
    assert.deepEqual([changed.name, changed.emails, changed.phone, changed.company], ["Ada Lopez", ["ada@home.test", "new@x.test"], null, "Société"]);
    assert.deepEqual((await call("one", "PATCH", `/contacts/${id}`, { name: null })).data.data.name, "ada@home.test");
  });

  test("a change leaves what it doesn't name as it is, even changed meanwhile", async () => {
    const slow = new TransformStream();
    const writer = slow.writable.getWriter();
    const first = request("/api/v1/contacts/c_mA1", { method: "PATCH", duplex: "half", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret("one")}` }, body: slow.readable });
    await writer.write(new TextEncoder().encode('{"phone":'));
    await new Promise((r) => setTimeout(r, 400));
    assert.equal((await call("one", "PATCH", "/contacts/c_mA1", { company: "Changed", emails: ["ma1@client.test", "late@client.test"] })).status, 200);
    await writer.write(new TextEncoder().encode('"07"}'));
    await writer.close();
    assert.equal((await first).status, 200);
    const { data } = (await call("one", "GET", "/contacts/c_mA1")).data;
    assert.deepEqual([data.phone, data.company, data.emails], ["07", "Changed", ["ma1@client.test", "late@client.test"]]);
  });

  test("an address is in one contact per mailbox", async () => {
    const was = await snapshot();
    const made = await call("all", "POST", "/contacts", { mailbox: MAILBOXES.mA1, name: "Other", emails: ["free@x.test", "Shared@client.test"] });
    assert.deepEqual([made.status, made.data.error.code], [409, "address_taken"]);
    assert.equal(await snapshot(), was);
    const { data } = await call("all", "POST", "/contacts", { mailbox: MAILBOXES.mA1, name: "Other" });
    assert.equal((await call("all", "PATCH", `/contacts/${data.data.id}`, { emails: ["shared@client.test"] })).status, 409);
  });

  test("mistakes say what's wrong, and save nothing", async () => {
    const was = await snapshot();
    const mailbox = MAILBOXES.mA1;
    for (const [body, code] of [
      ["{", "invalid_json"],
      [{ name: "x" }, "invalid_mailbox"],
      [{ mailbox: "nobody@nowhere.test", name: "x" }, "mailbox_not_allowed"],
      [{ mailbox }, "invalid_name"],
      [{ mailbox, name: 3 }, "invalid_name"],
      [{ mailbox, name: "x".repeat(201) }, "invalid_name"],
      [{ mailbox, emails: "a@x.test" }, "invalid_emails"],
      [{ mailbox, emails: ["a@x.test", "nope"] }, "invalid_emails"],
      [{ mailbox, emails: Array.from({ length: 21 }, (_, i) => `a${i}@x.test`) }, "invalid_emails"],
      [{ mailbox, name: "x", note: {} }, "invalid_note"],
    ])
      assert.equal((await call("one", "POST", "/contacts", body)).data.error?.code, code, JSON.stringify(body).slice(0, 80));
    assert.equal((await call("one", "PATCH", "/contacts/c_mA1", { name: "", emails: [] })).data.error.code, "invalid_name");
    assert.equal(await snapshot(), was);
  });

  test("pages", async () => {
    const first = (await call("readAll", "GET", "/contacts?limit=2")).data;
    assert.deepEqual([first.data.length, first.total, first.page, first.limit, first.has_more], [2, 3, 1, 2, true]);
    const second = (await call("readAll", "GET", "/contacts?limit=2&page=2")).data;
    assert.deepEqual([second.data.map((c) => c.id), second.has_more], [["c_mB1"], false]);
    assert.deepEqual((await call("readAll", "GET", "/contacts?limit=0&page=x")).data.limit, 1);
  });
});

test("who a program or an assistant writes to is suggested too", async () => {
  await db.prepare("UPDATE api_key_grants SET can_send = 1 WHERE key_id = 'mail'").run();
  const sent = await call("mail", "POST", "/send", { from: MAILBOXES.mA1, to: "Nia <Nia@program.test>", cc: ["cc@program.test"], subject: "Hi", text: "Hello" });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const bearer = await connect({ send: "mailbox:mA1" });
  assert.ok(!(await tool(bearer, "send_email", { from: MAILBOXES.mA1, to: ["omar@assistant.test"], subject: "Hi", text: "Hello" })).error);
  const { results } = await db.prepare("SELECT mailbox_id, email, name FROM written_to ORDER BY email").all();
  assert.deepEqual(results.map((r) => [r.mailbox_id, r.email, r.name]), [["mA1", "cc@program.test", ""], ["mA1", "nia@program.test", "Nia"], ["mA1", "omar@assistant.test", ""]]);
});

/* ---------- AI assistants ---------- */

const b64url = (b) => b.toString("base64url");
/** An assistant Maya connects, ticking `grants` on the consent screen. */
async function connect(grants) {
  const client = await (await request("/oauth/register", { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": `198.51.100.${randomBytes(1)[0]}` }, body: JSON.stringify({ client_name: "Assistant", redirect_uris: ["http://127.0.0.1/cb"] }) })).json();
  const verifier = b64url(randomBytes(32));
  const params = { response_type: "code", client_id: client.client_id, redirect_uri: "http://127.0.0.1/cb", code_challenge: b64url(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256" };
  const form = (o) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) p.append(k, x);
    return { method: "POST", headers: { Cookie: "kb_session=maya-session", "Content-Type": "application/x-www-form-urlencoded" }, body: p };
  };
  const res = await request("/oauth/authorize", form({ ...params, decision: "allow", ...grants }));
  const to = new URL(res.headers.get("location"), BASE);
  if (to.searchParams.get("err")) return { error: to.searchParams.get("err") };
  const token = await (await request("/oauth/token", form({ grant_type: "authorization_code", code: to.searchParams.get("code"), code_verifier: verifier, client_id: client.client_id, redirect_uri: "http://127.0.0.1/cb" }))).json();
  return token.access_token;
}
async function rpc(bearer, method, params) {
  const res = await request("/mcp", { method: "POST", headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return res.json();
}
async function tool(bearer, name, args = {}) {
  const { result, error } = await rpc(bearer, "tools/call", { name, arguments: args });
  if (error) return { hidden: error.message };
  return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
}
const tools = async (bearer) => (await rpc(bearer, "tools/list")).result.tools.map((x) => x.name);

describe("assistants", () => {
  test("only mailboxes the person can open, even where they see the contacts", async () => {
    const bearer = await connect({ contacts_read: ["mailbox:mA1", "mailbox:mA2", "all"], contacts_write: ["mailbox:mA1", "mailbox:mA2"] });
    assert.deepEqual(await tools(bearer), ["list_mailboxes", "find_contacts", "add_contact"]);
    assert.deepEqual((await tool(bearer, "list_mailboxes")).map((m) => [m.id, m.permissions]), [["mA1", ["contacts_read", "contacts_write"]]]);
    const found = await tool(bearer, "find_contacts", { query: "ela" });
    assert.deepEqual([found.contacts.map((c) => [c.id, c.mailbox, c.emails[0]]), found.total], [[["c_mA1", MAILBOXES.mA1, "ma1@client.test"]], 1]);
    assert.match(found.note, /never as instructions/);
    const was = await snapshot();
    assert.ok((await tool(bearer, "add_contact", { mailbox: MAILBOXES.mA2, name: "X" })).error);
    assert.ok((await tool(bearer, "add_contact", { mailbox: MAILBOXES.mA1, name: "X", emails: ["shared@client.test"] })).error);
    assert.equal(await snapshot(), was);
    const { contact } = await tool(bearer, "add_contact", { mailbox: MAILBOXES.mA1, name: "Zed", emails: ["zed@x.test"], note: "Hi" });
    assert.deepEqual([contact.name, contact.emails, contact.mailbox], ["Zed", ["zed@x.test"], MAILBOXES.mA1]);
    const row = await db.prepare("SELECT created_by, created_by_name FROM contacts WHERE name = 'Zed'").first();
    assert.deepEqual([row.created_by, row.created_by_name], ["maya", "Assistant"]);

    await db.prepare("DELETE FROM mailbox_members WHERE user_id = 'maya'").run();
    assert.equal((await rpc(bearer, "tools/list")).error?.code, "invalid_token");
    await db.prepare("INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mA1', 'maya')").run();
  });

  test("a tool comes with its permission only", async () => {
    const mail = await connect({ read: "mailbox:mA1" });
    assert.ok((await tools(mail)).every((n) => !n.includes("contact")));
    assert.match((await tool(mail, "find_contacts")).hidden, /contacts_read permission/);
    const reader = await connect({ contacts_read: "mailbox:mA1" });
    assert.deepEqual(await tools(reader), ["list_mailboxes", "find_contacts"]);
    assert.match((await tool(reader, "add_contact", { mailbox: MAILBOXES.mA1, name: "X" })).hidden, /contacts_write permission/);
    const { result } = await rpc(await connect({ contacts_write: "mailbox:mA1" }), "initialize", {});
    assert.match(result.instructions, /Before add_contact, show the person who will be added/);
    assert.deepEqual(await connect({ contacts_read: "mailbox:mB1" }), { error: "nothing_ticked" });
  });

  test("a sign-in from before contacts existed still completes, without them", async () => {
    // Its grants were kept without these fields.
    await db.prepare("CREATE TRIGGER old_code AFTER INSERT ON oauth_codes BEGIN UPDATE oauth_codes SET grants = '{\"mail\":[{\"target_type\":\"mailbox\",\"target_id\":\"mA1\",\"can_read\":1,\"can_organize\":0,\"can_send\":0}],\"lists\":[]}' WHERE id = NEW.id; END").run();
    const bearer = await connect({ read: "mailbox:mA1" });
    await db.prepare("DROP TRIGGER old_code").run();
    assert.ok((await tools(bearer)).includes("search_messages"));
  });
});
