/*
 * Contacts: saving people from an email, who sees them, and the suggestions while composing.
 * Everything goes through the server functions, as the webmail does.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { readContactFile } from "../src/lib/contacts/files.ts";
import { APP, BASE, q, sha256, startWorker } from "./harness.mjs";

// Jen and Arthur open noreply@; Omar opens only sales@; Ada is an admin.
const t = Date.now();
const people = { ada: "admin", jen: "member", arthur: "member", omar: "member" };
const session = (who) => `session-contacts-${who}`;
/** Signed out, from a page anyone can open: the function itself has to refuse. */
const page = (who) => (who ? "/account/notifications" : "/login");
let mf, db, request;

const rows = [
  `INSERT INTO domains (id, name, active, created_at) VALUES ('d1', 'company.test', 1, ${t})`,
  ...["noreply", "sales"].map((m) => `INSERT INTO mailboxes (id, address, display_name, signature, active, created_at) VALUES ('${m}', '${m}@company.test', '${m}', '', 1, ${t})`),
  ...Object.entries(people).flatMap(([id, role]) => [
    `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('${id}', '${id}@company.test', '${id}', 'x', '${role}', ${t})`,
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(session(id)))}, '${id}', ${t + 3600e3}, ${t})`,
  ]),
  ...["jen", "arthur"].map((u) => `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('noreply', '${u}')`),
  `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('sales', 'omar')`,
];
const CONTACT_TABLES = ["contact_viewers", "contact_addresses", "contacts", "written_to"];

const all = async (sql, ...binds) => (await db.prepare(sql).bind(...binds).all()).results;
const snapshot = async () => JSON.stringify(await Promise.all([...CONTACT_TABLES, "mailboxes"].map((n) => all(`SELECT * FROM ${n} ORDER BY 1, 2`))));

async function call(who, name, args, file = "contacts") {
  const body = new Response(await encodeReply(args));
  const res = await request(`${page(who)}?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
    method: "POST",
    headers: { ...(who && { Cookie: `kb_session=${session(who)}` }), Origin: BASE, "Content-Type": body.headers.get("content-type"), "x-rsc-data-only": "true" },
    body: await body.arrayBuffer(),
  });
  if (res.status !== 200) return { status: res.status };
  const { actionResult } = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return actionResult?.__rw_action_response ?? actionResult;
}
/** A read, sent as the browser sends it. */
async function read(who, name, args) {
  const params = new URLSearchParams({ __rsc: "", __rsc_action_id: `/src/app/actions/contacts.ts#${name}`, args: JSON.stringify(args) });
  const res = await request(`${page(who)}?${params}`, { headers: { ...(who && { Cookie: `kb_session=${session(who)}` }), Origin: BASE, "x-rsc-data-only": "true" } });
  if (res.status !== 200) return { status: res.status };
  const { actionResult } = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return actionResult?.__rw_action_response ?? actionResult;
}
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
  const was = await snapshot();
  const r = await call(...args);
  assert.notEqual(r?.ok, true, JSON.stringify(r));
  assert.equal(await snapshot(), was);
  return r;
};
const save = (who, people, mailboxId = "noreply") => done(who, "addContacts", [{ mailboxId, people }]);
const idOf = async (name) => (await all("SELECT id FROM contacts WHERE name = ?", name))[0]?.id;
const suggested = async (who, typed) => (await read(who, "suggestRecipients", [typed])).map((s) => `${s.name} <${s.email}>${s.contactId ? " contact" : ""}`);

/** Runs the migration's copy of past mail into a table. */
const backfill = (table) => {
  const sql = readFileSync(join(APP, "migrations/0024_contacts.sql"), "utf8").replace(/--.*$/gm, "");
  return db.prepare(sql.match(new RegExp(`INSERT[A-Z ]* INTO ${table} [^;]*`))[0]).run();
};

const claire = { name: "Claire Élan", address: "Claire@client.test" };

before(async () => {
  ({ mf, db, request } = await startWorker(""));
  await db.batch(rows.map((s) => db.prepare(s)));
});
after(() => mf?.dispose());
beforeEach(async () => {
  await db.batch([...CONTACT_TABLES.map((n) => `DELETE FROM ${n}`), "UPDATE mailboxes SET contacts_for = 'members'"].map((s) => db.prepare(s)));
});

describe("saving people", () => {
  test("one person, with who saved them", async () => {
    await save("jen", [claire]);
    const [c] = await all("SELECT c.*, a.email FROM contacts c JOIN contact_addresses a ON a.contact_id = c.id");
    assert.deepEqual([c.mailbox_id, c.name, c.email, c.created_by, c.created_by_name], ["noreply", "Claire Élan", "claire@client.test", "jen", "jen"]);
  });

  test("several at once, one contact each; without a name, the address is the name", async () => {
    await save("jen", [claire, { name: "", address: "bob@client.test" }, { name: "Claire again", address: "claire@CLIENT.test" }]);
    assert.deepEqual((await all("SELECT name FROM contacts ORDER BY name")).map((r) => r.name), ["Claire again", "bob@client.test"]);
  });

  test("an address is in one contact per mailbox, and all are refused if one is taken", async () => {
    await save("jen", [claire]);
    await refused("arthur", "addContacts", [{ mailboxId: "noreply", people: [{ name: "New", address: "new@client.test" }, claire] }]);
    await save("omar", [claire], "sales");
  });

  test("an address added to a contact", async () => {
    await save("jen", [claire, { name: "Bob", address: "bob@client.test" }]);
    const id = await idOf("Claire Élan");
    await done("arthur", "addContactAddress", [id, "claire@home.test"]);
    assert.deepEqual((await all("SELECT email FROM contact_addresses WHERE contact_id = ? ORDER BY email", id)).map((r) => r.email), ["claire@client.test", "claire@home.test"]);
    await refused("jen", "addContactAddress", [id, "BOB@client.test"]);
    await refused("jen", "addContactAddress", [id, "not an address"]);
  });

  test("not from a mailbox they can't open, nor signed out, nor nobody", async () => {
    await refused("omar", "addContacts", [{ mailboxId: "noreply", people: [claire] }]);
    assert.equal((await refused(null, "addContacts", [{ mailboxId: "noreply", people: [claire] }])).status, 401);
    await refused("jen", "addContacts", [{ mailboxId: "noreply", people: [] }]);
  });
});

describe("who sees a mailbox's contacts", () => {
  beforeEach(() => save("jen", [claire]));

  test("by default, those who can open it, and admins", async () => {
    for (const who of ["jen", "arthur", "ada"]) assert.deepEqual(await suggested(who, "cla"), ["Claire Élan <claire@client.test> contact"], who);
    assert.deepEqual(await suggested("omar", "cla"), []);
    assert.equal((await read(null, "suggestRecipients", ["cla"])).status, 401);
  });

  test("everyone, when an admin says so", async () => {
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "everyone" })], "admin");
    assert.deepEqual(await suggested("omar", "cla"), ["Claire Élan <claire@client.test> contact"]);
  });

  test("the people an admin ticks, until they're not", async () => {
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "people", viewers: ["omar"] })], "admin");
    assert.equal((await suggested("omar", "cla")).length, 1);
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "people" })], "admin");
    assert.deepEqual(await suggested("omar", "cla"), []);
    // Ticked, then closed again: the old tick gives nothing.
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "people", viewers: ["omar"] })], "admin");
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "members", viewers: ["omar"] })], "admin");
    assert.deepEqual(await suggested("omar", "cla"), []);
    assert.deepEqual(await all("SELECT * FROM contact_viewers"), []);
  });

  test("choosing who sees one mailbox's contacts leaves another mailbox's choice alone", async () => {
    await done("ada", "setMailboxContacts", [form({ id: "sales", contacts_for: "people", viewers: ["omar"] })], "admin");
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "people", viewers: ["omar"] })], "admin");
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "members" })], "admin");
    assert.deepEqual(await all("SELECT mailbox_id, user_id FROM contact_viewers"), [{ mailbox_id: "sales", user_id: "omar" }]);
    assert.deepEqual(await all("SELECT id, contacts_for FROM mailboxes WHERE id IN ('noreply', 'sales') ORDER BY id"), [{ id: "noreply", contacts_for: "members" }, { id: "sales", contacts_for: "people" }]);
  });

  test("seeing a contact doesn't let someone change it, or open the mailbox", async () => {
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "everyone" })], "admin");
    await refused("omar", "addContactAddress", [await idOf("Claire Élan"), "omar@evil.test"]);
    assert.deepEqual(await read("omar", "searchEditableContacts", ["noreply", "cla"]), []);
    const res = await request("/mb/noreply/inbox", { headers: { Cookie: `kb_session=${session("omar")}` } });
    await res.text();
    assert.equal(res.status, 403);
  });

  test("only an admin changes it", async () => {
    for (const who of ["jen", "omar"]) assert.equal((await refused(who, "setMailboxContacts", [form({ id: "noreply", contacts_for: "everyone" })], "admin")).status, 403);
    await refused("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "anyone" })], "admin");
  });
});

describe("suggestions", () => {
  const send = (who, fields) => done(who, "sendMessage", [form({ mailbox_id: "noreply", subject: "Hi", body: "Hello", ...fields })], "mail");

  test("by any word of the name without its accents, or by the address", async () => {
    await save("jen", [claire]);
    for (const typed of ["cl", "elan", "ÉLAN", "claire e", "claire@"]) assert.equal((await suggested("jen", typed)).length, 1, typed);
    for (const typed of ["", " ", "lan", "%", "_laire"]) assert.deepEqual(await suggested("jen", typed), [], typed);
  });

  test("people written to, To, Cc and Bcc, after contacts; only for those who can open the mailbox", async () => {
    await save("jen", [{ name: "Zoe Client", address: "zoe@client.test" }]);
    await send("jen", { to: "Zac <zac@client.test>, zoe@client.test", cc: "zed@client.test", bcc: "zia@client.test" });
    const got = await suggested("arthur", "z");
    assert.equal(got[0], "Zoe Client <zoe@client.test> contact");
    assert.deepEqual(got.slice(1).sort(), [" <zed@client.test>", " <zia@client.test>", "Zac <zac@client.test>"]);
    // Contacts can be opened to everyone; who the mailbox wrote to never is.
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "everyone" })], "admin");
    assert.deepEqual(await suggested("omar", "z"), ["Zoe Client <zoe@client.test> contact"]);
  });

  test("a name stays when the address is typed alone later", async () => {
    await send("jen", { to: "Zac <zac@client.test>" });
    await send("jen", { to: "ZAC@client.test" });
    assert.deepEqual(await suggested("jen", "zac"), ["Zac <zac@client.test>"]);
  });

  test("mail sent before this update is remembered by the migration", async () => {
    await db.prepare("DELETE FROM messages").run();
    const sent = (id, dir, to, bcc = "[]") =>
      `INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, to_json, bcc_json, date, created_at) VALUES ('${id}', 'noreply', 'th', 'sent', '${dir}', 'x@y.test', ${q(to)}, ${q(bcc)}, ${t}, ${t})`;
    await db.batch(
      [
        sent("a", "out", '[{"name":"Old Friend","address":"Old@client.test"}]', '[{"address":"hidden@client.test"}]'),
        sent("b", "out", '[{"name":"","address":"old@client.test"}]'),
        sent("c", "in", '[{"name":"","address":"incoming@client.test"}]'),
        sent("d", "out", "not json"),
      ].map((s) => db.prepare(s)),
    );
    await backfill("written_to");
    assert.deepEqual(
      (await all("SELECT email, name FROM written_to ORDER BY email")).map((r) => [r.email, r.name]),
      [["hidden@client.test", ""], ["old@client.test", "Old Friend"]],
    );
  });
});

test("deleting a mailbox deletes its contacts; deleting a person keeps those they saved, with their name", async () => {
  const at = `INSERT INTO mailboxes (id, address, display_name, signature, active, created_at) VALUES ('old', 'old@company.test', 'old', '', 1, ${t})`;
  await db.batch([at, `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('tmp', 'tmp@company.test', 'Tom', 'x', 'member', ${t})`].map((s) => db.prepare(s)));
  await save("ada", [claire], "old");
  await save("jen", [claire]);
  await db.prepare("UPDATE contacts SET created_by = 'tmp', created_by_name = 'Tom' WHERE mailbox_id = 'noreply'").run();
  await done("ada", "deleteMailbox", ["old", "old@company.test"], "admin");
  await db.prepare("DELETE FROM users WHERE id = 'tmp'").run();
  assert.deepEqual(await all("SELECT mailbox_id, created_by, created_by_name FROM contacts"), [{ mailbox_id: "noreply", created_by: null, created_by_name: "Tom" }]);
  assert.equal((await all("SELECT * FROM contact_addresses")).length, 1);
});

/** A page as someone sees it, or its status. */
const get = async (who, path) => {
  const res = await request(path, { headers: who ? { Cookie: `kb_session=${session(who)}` } : {}, redirect: "manual" });
  return { status: res.status, html: await res.text() };
};
const fields = (f = {}) => ({ mailboxId: "noreply", name: "", emails: [], phone: "", company: "", note: "", ...f });
const addressesOf = async (id) => (await all("SELECT email FROM contact_addresses WHERE contact_id = ? ORDER BY created_at, rowid", id)).map((r) => r.email);

describe("the contacts page", () => {
  test("written by hand, changed, then deleted", async () => {
    const r = await done("jen", "saveContact", [fields({ name: " Zoé   Roux ", emails: ["Zoe@client.test", "", "zoe@client.test"], phone: "01 23", company: "Roux", note: "Two\nlines" })]);
    const id = await idOf("Zoé Roux");
    assert.equal(r.redirect, `/mb/noreply/contacts/${id}`);
    assert.deepEqual(await addressesOf(id), ["zoe@client.test"]);

    await done("arthur", "saveContact", [fields({ id, name: "Zoé Petit", emails: ["zoe@home.test", "zoe@client.test"] })]);
    const [c] = await all("SELECT * FROM contacts WHERE id = ?", id);
    assert.deepEqual([c.name, c.search, c.phone, c.note, c.created_by], ["Zoé Petit", " zoe petit", "", "", "jen"]);
    assert.deepEqual(await addressesOf(id), ["zoe@client.test", "zoe@home.test"]);
    await done("arthur", "saveContact", [fields({ id, name: "Zoé Petit", emails: ["zoe@home.test"] })]);
    assert.deepEqual(await addressesOf(id), ["zoe@home.test"]);

    await done("arthur", "deleteContact", [id]);
    assert.equal((await all("SELECT 1 FROM contact_addresses")).length + (await all("SELECT 1 FROM contacts")).length, 0);
  });

  test("a name or an address is needed, and an address is in one contact", async () => {
    await save("jen", [claire]);
    await refused("jen", "saveContact", [fields()]);
    await refused("jen", "saveContact", [fields({ name: "X", emails: ["nope"] })]);
    await refused("jen", "saveContact", [fields({ name: "X", emails: ["CLAIRE@client.test"] })]);
    await done("jen", "saveContact", [fields({ name: "By phone", phone: "01 23" })]);
  });

  test("only people who can open the mailbox change its contacts, even when they see them", async () => {
    await save("jen", [claire]);
    const id = await idOf(claire.name);
    await db.prepare("UPDATE mailboxes SET contacts_for = 'everyone'").run();
    for (const who of ["omar", null]) {
      await refused(who, "saveContact", [fields({ id, name: "Mine" })]);
      await refused(who, "saveContact", [fields({ id, name: "Mine", mailboxId: "sales" })]);
      await refused(who, "saveContact", [fields({ name: "New" })]);
      await refused(who, "deleteContact", [id]);
    }
  });

  test("the list: by name, accents aside, searched by name, address or company", async () => {
    await save("jen", [{ name: "Zed", address: "zed@client.test" }, { name: "Élan", address: "e@client.test" }, { name: "Fred", address: "fred@client.test" }]);
    await done("jen", "saveContact", [fields({ id: await idOf("Fred"), name: "Fred", emails: ["fred@client.test"], company: "La Société" })]);
    const names = async (who, typed, limit = 100) => {
      const r = await read(who, "listContacts", ["noreply", typed, limit]);
      return [r.total, ...r.contacts.map((c) => c.name)];
    };
    assert.deepEqual(await names("arthur", ""), [3, "Élan", "Fred", "Zed"]);
    assert.deepEqual(await names("arthur", "", 2), [3, "Élan", "Fred"]);
    assert.deepEqual(await names("arthur", "ela"), [1, "Élan"]);
    for (const typed of ["societe", "SOCIÉTÉ", "la soc"]) assert.deepEqual(await names("arthur", typed), [1, "Fred"], typed);
    assert.deepEqual(await names("arthur", "zed@"), [1, "Zed"]);
    assert.deepEqual(await names("arthur", "%"), [0]);
    assert.deepEqual(await names("omar", ""), [0]);
    assert.equal((await read(null, "listContacts", ["noreply", "", 100])).status, 401);
  });

  test("the pages, for those who can open the mailbox", async () => {
    await save("jen", [claire]);
    const id = await idOf(claire.name);
    assert.match((await get("arthur", "/mb/noreply/contacts")).html, /Claire Élan/);
    assert.match((await get("arthur", `/mb/noreply/contacts/${id}`)).html, /claire@client\.test/);
    for (const path of ["/mb/noreply/contacts", `/mb/noreply/contacts/${id}`]) {
      const omar = await get("omar", path);
      assert.equal(omar.status, 403);
      assert.doesNotMatch(omar.html, /Claire|claire@/);
      assert.equal((await get(null, path)).status, 303);
    }
    // Through a mailbox that isn't its own.
    const other = await get("omar", `/mb/sales/contacts/${id}`);
    assert.equal(other.status, 404);
    assert.doesNotMatch(other.html, /Claire|claire@/);
    assert.equal((await get("ada", `/mb/sales/contacts/${id}`)).status, 404);
  });

  test("a contact's emails: from or to any of their addresses, only in mailboxes the reader opens, never from Trash", async () => {
    await save("jen", [claire]);
    const id = await idOf(claire.name);
    await done("jen", "addContactAddress", [id, "claire@home.test"]);
    const mail = (n, mailbox, folder, from, to, cc = []) =>
      db
        .prepare("INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, to_json, cc_json, subject, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(`cm${n}`, mailbox, `ct${n}`, folder, folder === "sent" ? "out" : "in", from, JSON.stringify(to.map((address) => ({ name: "", address }))), JSON.stringify(cc.map((address) => ({ name: "", address }))), `Subject-${n}`, t + n, t);
    await db.batch([
      mail(1, "noreply", "inbox", "Claire@Client.test", ["noreply@company.test"]),
      mail(2, "noreply", "sent", "noreply@company.test", ["x@y.test"], ["claire@home.test"]),
      mail(3, "noreply", "trash", "claire@client.test", ["noreply@company.test"]),
      mail(4, "sales", "inbox", "claire@client.test", ["sales@company.test"]),
      mail(5, "noreply", "inbox", "eclaire@client.test", ["noreply@company.test"]),
      mail(6, "noreply", "sent", "noreply@company.test", ["eclaire@client.test"]),
    ]);
    // Kept on sending; here the mail is written straight into the database.
    await backfill("sent_to");
    const subjects = async (who) => [...new Set((await get(who, `/mb/noreply/contacts/${id}`)).html.match(/Subject-\d/g))].sort();
    assert.deepEqual(await subjects("jen"), ["Subject-1", "Subject-2"]);
    assert.deepEqual(await subjects("ada"), ["Subject-1", "Subject-2", "Subject-4"]);
    await db.prepare("DELETE FROM messages WHERE id LIKE 'cm%'").run();
  });

  test("mail just sent shows on the contact's page, Bcc too, until it's deleted for good", async () => {
    await save("jen", [claire]);
    const id = await idOf(claire.name);
    await done("jen", "sendMessage", [form({ mailbox_id: "noreply", subject: "Subject-9", body: "Hello", to: "x@y.test", bcc: "Claire@client.test" })], "mail");
    const shown = async () => /Subject-9/.test((await get("arthur", `/mb/noreply/contacts/${id}`)).html);
    assert.equal(await shown(), true);
    await db.prepare("DELETE FROM messages WHERE subject = 'Subject-9'").run();
    assert.equal(await shown(), false);
    assert.deepEqual(await all("SELECT * FROM sent_to WHERE email = 'x@y.test'"), []);
  });
});

describe("after sending", () => {
  test("says who isn't saved yet, Bcc too, and saves nobody by itself", async () => {
    await save("jen", [claire]);
    const r = await done("jen", "sendMessage", [form({ mailbox_id: "noreply", subject: "s", body: "Hello", to: "Claire@client.test, Bob <Bob@client.test>, noreply@company.test", cc: "bob@client.test", bcc: "zia@client.test" })], "mail");
    assert.deepEqual(r.data, { mailboxId: "noreply", people: [{ name: "Bob", address: "bob@client.test" }, { name: "", address: "zia@client.test" }] });
    assert.equal((await all("SELECT id FROM contacts")).length, 1);
    const again = await done("jen", "sendMessage", [form({ mailbox_id: "noreply", subject: "s", body: "Hello", to: "claire@client.test" })], "mail");
    assert.equal(again.data, undefined);
  });
});

describe("merging two contacts", () => {
  const blank = { mailboxId: "noreply", emails: [], phone: "", company: "", note: "" };
  const one = { ...blank, name: "Claire", emails: ["claire@client.test"], phone: "01", note: "Mine" };
  const two = { ...blank, name: "Claire Élan", emails: ["c.elan@home.test", "ce@old.test"], phone: "02", company: "Élan", note: "Theirs" };
  const both = async (mailboxOfTwo = "noreply", who = "jen") => {
    await done("jen", "saveContact", [one]);
    await done(who, "saveContact", [{ ...two, mailboxId: mailboxOfTwo }]);
    return { keep: await idOf("Claire"), other: await idOf("Claire Élan") };
  };

  test("the one kept has everything of both, its own address first", async () => {
    const ids = await both();
    await done("arthur", "mergeContacts", [{ ...ids, name: "Claire Élan" }]);
    const [c, ...none] = await all("SELECT * FROM contacts");
    assert.deepEqual([none, c.id, c.name, c.phone, c.company, c.note], [[], ids.keep, "Claire Élan", "01", "Élan", "Mine\n02\nTheirs"]);
    assert.deepEqual((await all("SELECT email FROM contact_addresses WHERE contact_id = ? ORDER BY created_at, rowid", ids.keep)).map((a) => a.email), ["claire@client.test", "c.elan@home.test", "ce@old.test"]);
    // Found by the name it took.
    assert.equal((await read("jen", "listContacts", ["noreply", "elan", 10])).total, 1);
  });

  test("only a name of theirs, and not with itself", async () => {
    const ids = await both();
    await refused("jen", "mergeContacts", [{ keep: ids.keep, other: ids.keep, name: "Claire" }]);
    await done("jen", "mergeContacts", [{ ...ids, name: "Somebody else" }]);
    assert.deepEqual((await all("SELECT name FROM contacts")).map((c) => c.name), ["Claire"]);
  });

  test("not by someone who can't open the mailbox, even when they see it, nor across mailboxes", async () => {
    const ids = await both();
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "everyone" })], "admin");
    for (const who of ["omar", null]) await refused(who, "mergeContacts", [{ ...ids, name: "Claire" }]);
    await db.prepare("DELETE FROM contacts").run();
    const apart = await both("sales", "omar");
    for (const who of ["jen", "omar", "ada"]) await refused(who, "mergeContacts", [{ ...apart, name: "Claire" }]);
  });

  test("not past the most addresses a contact holds", async () => {
    const many = (n, at) => Array.from({ length: n }, (_, i) => `p${i}@${at}.test`);
    await done("jen", "saveContact", [{ ...blank, name: "A", emails: many(12, "a") }]);
    await done("jen", "saveContact", [{ ...blank, name: "B", emails: many(9, "b") }]);
    await refused("jen", "mergeContacts", [{ keep: await idOf("A"), other: await idOf("B"), name: "A" }]);
  });
});

describe("importing and exporting", () => {
  const person = (name, emails, more = {}) => ({ name, emails, phone: "", company: "", note: "", ...more });
  const file = [person("Claire From File", ["claire@client.test", "claire@new.test"], { phone: "06", company: "Other" }), person("Bob", ["Bob@client.test"], { note: "Hi" }), person("Nameless", [], { phone: "01 02" })];
  const bring = async (who, people, mailboxId = "noreply") => (await done(who, "importContacts", [mailboxId, people])).data;

  test("new people are added, one already here is completed and keeps what was written", async () => {
    await done("jen", "saveContact", [{ mailboxId: "noreply", name: "Claire", emails: ["claire@client.test"], phone: "", company: "Mine", note: "" }]);
    const was = await snapshot();
    assert.deepEqual((await done("arthur", "previewImport", ["noreply", file])).data, ["completed", "new", "new"]);
    assert.equal(await snapshot(), was);
    assert.deepEqual(await bring("arthur", file), ["completed", "new", "new"]);
    const [c] = await all("SELECT * FROM contacts WHERE name = 'Claire'");
    assert.deepEqual([c.phone, c.company], ["06", "Mine"]);
    assert.deepEqual((await all("SELECT email FROM contact_addresses WHERE contact_id = ? ORDER BY email", c.id)).map((a) => a.email), ["claire@client.test", "claire@new.test"]);
    const [b] = await all("SELECT * FROM contacts WHERE name = 'Bob'");
    assert.deepEqual([b.note, b.created_by, b.mailbox_id], ["Hi", "arthur", "noreply"]);
    assert.equal((await read("jen", "listContacts", ["noreply", "bob@", 10])).total, 1);
  });

  test("twice adds nobody twice", async () => {
    await bring("jen", file);
    const was = await snapshot();
    assert.deepEqual(await bring("jen", file), ["same", "same", "same"]);
    assert.equal(await snapshot(), was);
  });

  test("an address shared by two people in a batch goes to the first", async () => {
    assert.deepEqual(await bring("jen", [person("A", ["shared@x.test"]), person("B", ["b@x.test", "shared@x.test"]), person("C", ["shared@x.test"])]), ["new", "new", "same"]);
    assert.equal((await all("SELECT * FROM contact_addresses")).length, 2);
  });

  test("several people of a batch matching one contact: nothing is lost, and it never holds more than 20 addresses", async () => {
    const had = Array.from({ length: 19 }, (_, i) => `a${i}@x.test`);
    await done("jen", "saveContact", [{ mailboxId: "noreply", name: "Full", emails: had, phone: "", company: "", note: "" }]);
    const rows = [person("Full", ["a0@x.test", "new1@x.test"], { phone: "06" }), person("Full", ["a1@x.test", "new2@x.test"], { company: "Acme" }), person("Full", ["a2@x.test"], { phone: "07" })];
    assert.deepEqual((await done("jen", "previewImport", ["noreply", rows])).data, ["completed", "partly", "same"]);
    assert.deepEqual(await bring("jen", rows), ["completed", "partly", "same"]);
    const [c] = await all("SELECT * FROM contacts");
    assert.deepEqual([c.phone, c.company], ["06", "Acme"]);
    const emails = (await all("SELECT email FROM contact_addresses")).map((a) => a.email);
    assert.deepEqual([emails.length, emails.includes("new1@x.test"), emails.includes("new2@x.test")], [20, true, false]);
  });

  test("teammates writing to one contact at the same moment: never more than 20 addresses, and each is told what was kept", async () => {
    const had = Array.from({ length: 17 }, (_, i) => `a${i}@x.test`);
    await done("jen", "saveContact", [{ mailboxId: "noreply", name: "Full", emails: had, phone: "", company: "", note: "" }]);
    const who = ["jen", "arthur"];
    const outcomes = (await Promise.all(Array.from({ length: 6 }, (_, i) => bring(who[i % 2], [person("Full", ["a0@x.test", `n${i}@x.test`], { phone: `0${i}` })])))).map(([o]) => o);
    const kept = (await all("SELECT email FROM contact_addresses WHERE email LIKE 'n%'")).map((a) => Number(a.email[1]));
    assert.equal(kept.length, 3);
    const [{ phone, id }] = await all("SELECT phone, id FROM contacts");
    outcomes.forEach((o, i) => assert.equal(o, kept.includes(i) ? "completed" : phone === `0${i}` ? "partly" : "full", `import ${i}`));

    // One place left, by hand this time.
    await db.prepare("DELETE FROM contact_addresses WHERE email = 'a1@x.test'").run();
    const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => call(who[i % 2], "addContactAddress", [id, `h${i}@x.test`])));
    assert.equal(answers.filter((r) => r.ok).length, 1, JSON.stringify(answers));
    assert.equal((await all("SELECT * FROM contact_addresses")).length, 20);

    // Merging while the other one grows.
    await db.prepare("DELETE FROM contact_addresses WHERE email IN ('a2@x.test', 'a3@x.test')").run();
    await done("jen", "saveContact", [{ mailboxId: "noreply", name: "Twin", emails: ["t1@x.test", "t2@x.test"], phone: "", company: "", note: "" }]);
    const [twin] = await all("SELECT id FROM contacts WHERE name = 'Twin'");
    await Promise.all([call("jen", "mergeContacts", [{ keep: id, other: twin.id, name: "Full" }]), ...[1, 2, 3].map((i) => call("arthur", "addContactAddress", [twin.id, `g${i}@x.test`]))]);
    for (const { n } of await all("SELECT COUNT(*) AS n FROM contact_addresses GROUP BY contact_id")) assert.ok(n <= 20, `${n} addresses`);
  });

  // Many pairs at once, or the reads and writes of two requests rarely cross.
  const PAIRS = Array.from({ length: 12 }, (_, i) => `${i}.`);

  test("teammates merging the same contacts at the same moment, in opposite directions: one is left, with everything", async () => {
    await bring("jen", PAIRS.flatMap((i) => [person(`${i}Left`, [], { phone: `${i}1` }), person(`${i}Right`, [], { phone: `${i}2` })]));
    const ids = Object.fromEntries((await all("SELECT name, id FROM contacts")).map((c) => [c.name, c.id]));
    const answers = await Promise.all(
      PAIRS.map((i) => {
        const [left, right] = [`${i}Left`, `${i}Right`];
        return Promise.all([call("jen", "mergeContacts", [{ keep: ids[left], other: ids[right], name: left }]), call("arthur", "mergeContacts", [{ keep: ids[right], other: ids[left], name: right }])]);
      }),
    );
    const rest = await all("SELECT name, phone, note FROM contacts");
    PAIRS.forEach((i, n) => {
      const left = rest.filter((c) => c.name.startsWith(i));
      assert.equal(left.length, 1, `pair ${i} ${left.length} contacts left, ${JSON.stringify(answers[n])}`);
      assert.deepEqual([left[0].phone, left[0].note].sort(), [`${i}1`, `${i}2`]);
      assert.equal(answers[n].filter((r) => r.ok).length, 1, JSON.stringify(answers[n]));
    });
  });

  test("a contact edited while it's merged: what was written stays, or the person is told why not", async () => {
    await bring("jen", PAIRS.flatMap((i) => [person(`${i}Left`, [`l${i}x@x.test`]), person(`${i}Right`, [`r${i}x@x.test`])]));
    const ids = Object.fromEntries((await all("SELECT name, id FROM contacts")).map((c) => [c.name, c.id]));
    const answers = await Promise.all(
      PAIRS.map((i) =>
        Promise.all([
          call("jen", "mergeContacts", [{ keep: ids[`${i}Left`], other: ids[`${i}Right`], name: `${i}Left` }]),
          call("arthur", "saveContact", [{ id: ids[`${i}Right`], mailboxId: "noreply", name: `${i}Right`, emails: [`r${i}x@x.test`], phone: "", company: "", note: "Just written" }]),
          call("arthur", "addContactAddress", [ids[`${i}Right`], `n${i}x@x.test`]),
        ]),
      ),
    );
    const rest = await all("SELECT c.name, c.note, (SELECT COUNT(*) FROM contact_addresses WHERE contact_id = c.id) AS addresses FROM contacts c");
    PAIRS.forEach((i, n) => {
      const [merged, edited, added] = answers[n];
      assert.equal(merged.ok, true, JSON.stringify(merged));
      const left = rest.filter((c) => c.name.startsWith(i));
      assert.equal(left.length, 1);
      assert.equal(left[0].note, edited.ok ? "Just written" : "", `pair ${i} ${JSON.stringify(answers[n])}`);
      for (const r of [edited, added]) if (!r.ok) assert.match(r.error ?? `status ${r.status}`, /no longer exists|already on .*Left's contact|already in this mailbox/);
    });
  });

  test("a whole batch at once", async () => {
    const people = Array.from({ length: 100 }, (_, i) => person(`P ${i}`, [`p${i}@x.test`, `q${i}@x.test`], { note: "é".repeat(2000) }));
    assert.equal((await bring("jen", people)).length, 100);
    assert.equal((await all("SELECT * FROM contact_addresses")).length, 200);
    await refused("jen", "importContacts", ["noreply", [...people, person("One more", ["more@x.test"])]]);
  });

  test("only into a mailbox they can open", async () => {
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "everyone" })], "admin");
    for (const who of ["omar", null]) for (const name of ["previewImport", "importContacts"]) await refused(who, name, ["noreply", file]);
    for (const bad of [null, "x", [null], [person("", [])]]) await refused("jen", "importContacts", ["noreply", bad]);
  });

  test("the files hold everyone in the mailbox, and only for those who can open it", async () => {
    const some = Array.from({ length: 100 }, (_, i) => person(`P ${String(i).padStart(3, "0")}`, [`p${i}@x.test`]));
    await bring("jen", some);
    await bring("jen", [...some.map((p) => person(`Q${p.name}`, [`q${p.emails[0]}`])).slice(0, 99), person("Ada Lopez", ["a@x.test", "b@x.test"], { phone: "+33 1", company: "Acme, Inc", note: "Two\nlines" })]);
    await bring("jen", [person("Last", ["last@x.test"])]);
    await save("omar", [claire], "sales");
    await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "everyone" })], "admin");
    for (const kind of ["csv", "vcf"]) {
      const path = `${BASE}/mb/noreply/contacts/export.${kind}`;
      const res = await request(path.slice(BASE.length), { headers: { Cookie: `kb_session=${session("arthur")}` } });
      assert.match(res.headers.get("content-disposition"), new RegExp(`contacts-noreply-company-test\\.${kind}`));
      const people = readContactFile(await res.arrayBuffer());
      assert.equal(people.length, 201);
      assert.deepEqual(people.find((p) => p.name === "Ada Lopez"), person("Ada Lopez", ["a@x.test", "b@x.test"], { phone: "+33 1", company: "Acme, Inc", note: "Two\nlines" }));
      assert.equal(people.some((p) => p.emails.includes("claire@client.test")), false);
      const omar = await request(path.slice(BASE.length), { headers: { Cookie: `kb_session=${session("omar")}` } });
      assert.equal(omar.status, 403);
      assert.doesNotMatch(await omar.text(), /@x\.test/);
      assert.equal((await request(path.slice(BASE.length), { redirect: "manual" })).status, 303);
    }
  });
});

test("the admin screen: who sees a mailbox's contacts, with the people who can't open it to choose from", async () => {
  await done("ada", "setMailboxContacts", [form({ id: "noreply", contacts_for: "people", viewers: "omar" })], "admin");
  const { status, html } = await get("ada", "/admin/mailboxes/noreply/access");
  assert.equal(status, 200);
  assert.match(html, /Who sees its contacts/);
  assert.match(html, /name="viewers"[^>]*value="omar"|value="omar"[^>]*name="viewers"/);
  assert.doesNotMatch(html, /name="viewers"[^>]*value="jen"|value="jen"[^>]*name="viewers"/);
  assert.equal((await get("jen", "/admin/mailboxes/noreply/access")).status, 403);
});
