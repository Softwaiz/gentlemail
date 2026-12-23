/*
 * Reading messages in the webmail: what a person sees of a mailbox's messages, and that nothing of another mailbox
 * comes through one they can open (by its id, or a conversation id both share). The API's and assistants' reads are in
 * api-access.test.mjs and mcp.test.mjs.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

let mf, db, request;
const MEMBER = "session-messages-member"; // can open "mine", not "other"
const OUTSIDER = "session-messages-outsider"; // can open neither
const KEY = "gm_messages_test_key";
const KEY2 = "gm_messages_test_key_two";
const t = Date.now();

/** A message: [id, mailbox, thread, folder, subject, text, is_read, minutes ago, raw_key, direction (in by default)]. */
const MESSAGES = [
  ["mA1", "mine", "tA", "inbox", "Lunch plans", "Meet at the zebra crossing", 1, 50, "raw/mA1.eml"],
  ["mA2", "mine", "tA", "inbox", "Lunch plans", "Friday works", 0, 40, null],
  ["mB1", "mine", "tB", "archive", "Archived note", "Kept for later", 1, 45, null],
  // A conversation with a message in Trash newer than the one left in the inbox.
  ["mT2", "mine", "tT", "inbox", "Kept part", "Still here", 1, 30, null],
  ["mT1", "mine", "tT", "trash", "Trashed part", "A zebra in the bin", 1, 20, null],
  ["mX1", "mine", "tX", "inbox", "To file", "File me", 1, 10, null],
  ["mX2", "mine", "tX", "trash", "Binned reply", "Leave me", 1, 9, null],
  // Another mailbox, with conversation ids that "mine" also has.
  ["mO1", "other", "tA", "inbox", "Other secret", "A zebra of theirs", 0, 35, "raw/mO1.eml"],
  ["mOX", "other", "tX", "inbox", "Other to file", "Not yours", 1, 8, null],
  ["mO2", "other", "tO", "inbox", "Only theirs", "Not yours either", 1, 5, null],
  // For marking and moving: unread ones, one sent, one in Trash to delete, and a conversation with unread mail in Trash and in another mailbox.
  ["mR1", "mine", "tR", "inbox", "Unread one", "Read me", 0, 4, null],
  ["mS1", "mine", "tS", "inbox", "Junk", "Buy now", 0, 3, null],
  ["mS2", "mine", "tS2", "sent", "Sent one", "Sent by us", 1, 3, null, "out"],
  ["mD1", "mine", "tD", "trash", "Delete me", "Gone soon", 1, 2, "raw/mD1.eml"],
  ["mU1", "mine", "tU", "inbox", "Unread thread", "First", 0, 2, null],
  ["mU2", "mine", "tU", "trash", "Unread thread", "Binned", 0, 1, null],
  ["mOU", "other", "tU", "inbox", "Their unread", "Theirs", 0, 1, null],
];

before(async () => {
  ({ mf, db, request } = await startWorker(
    [
      `INSERT INTO domains (id, name, active, created_at) VALUES ('d1', 'alpha.test', 1, ${t});`,
      ...["mine", "other"].map((id) => `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('${id}', '${id}@alpha.test', '${id}', 1, ${t});`),
      ...[
        ["u1", MEMBER],
        ["u2", OUTSIDER],
      ].flatMap(([id, session]) => [
        `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('${id}', '${id}@alpha.test', '${id}', 'x', 'member', ${t});`,
        `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(session))}, '${id}', ${t + 3600e3}, ${t});`,
      ]),
      `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mine', 'u1');`,
      ...MESSAGES.map(
        ([id, mb, thread, folder, subject, text, read, ago, raw, direction = "in"]) =>
          `INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, message_id, from_addr, from_name, to_json, cc_json, bcc_json, subject, snippet, text_body, size, has_attachments, is_read, raw_key, date, created_at)
           VALUES ('${id}', '${mb}', '${thread}', '${folder}', '${direction}', '${id}@example.com', 'anna@example.com', 'Anna', '[{"address":"${mb}@alpha.test"}]', '[]', '[]', ${q(subject)}, ${q(text)}, ${q(text)}, 10, 0, ${read}, ${q(raw)}, ${t - ago * 60e3}, ${t});`,
      ),
      ...[
        ["aA", "mA1", "mine.txt"],
        ["aO", "mO1", "theirs.txt"],
      ].map(([id, msg, name]) => `INSERT INTO attachments (id, message_id, filename, content_type, size, r2_key, created_at) VALUES ('${id}', '${msg}', '${name}', 'text/plain', 5, 'att/${id}', ${t});`),
      // A key that reads "mine", with a grant on "other" that allows nothing.
      `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at) VALUES ('k1', 'k1', 'gm_msgs', ${q(sha256(KEY))}, '', ${t});`,
      `INSERT INTO api_key_grants (key_id, target_type, target_id, can_read) VALUES ('k1', 'mailbox', 'mine', 1);`,
      `INSERT INTO api_key_grants (key_id, target_type, target_id) VALUES ('k1', 'mailbox', 'other');`,
      // A key that reads and files "mine".
      `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at) VALUES ('k2', 'k2', 'gm_msgs2', ${q(sha256(KEY2))}, '', ${t});`,
      `INSERT INTO api_key_grants (key_id, target_type, target_id, can_read, can_organize) VALUES ('k2', 'mailbox', 'mine', 1, 1);`,
    ].join("\n"),
  ));
  const bucket = await mf.getR2Bucket("MAIL_BUCKET");
  for (const key of ["att/aA", "att/aO", "raw/mA1.eml", "raw/mO1.eml", "raw/mD1.eml"]) await bucket.put(key, `bytes of ${key}`);
});
after(() => mf?.dispose());

const open = (path, session = MEMBER) => request(path, { headers: { Cookie: `kb_session=${session}` } });
const page = async (path, session) => (await open(path, session)).text();
/** The props a page sent to the browser, in one piece: the page cuts them into chunks anywhere, even inside a word. */
const payload = (html) => [...html.matchAll(/__FLIGHT_DATA\|\|=\[\]\)\.push\(("(?:[^"\\]|\\.)*")\)/g)].map((m) => JSON.parse(m[1])).join("");

/** Calls a server function as the webmail does, from a page of "mine". */
async function call(file, name, args, session = MEMBER, path = "/mb/mine/inbox") {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`${path}?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
    method: "POST",
    headers: { Cookie: `kb_session=${session}`, Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
    body: await multipart.arrayBuffer(),
  });
  if (res.status !== 200) return { status: res.status };
  return (await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } })).actionResult;
}
/** Calls a server query read with GET, as the webmail does: the arguments go in the address. */
async function query(file, name, args, session = MEMBER) {
  const id = encodeURIComponent(`/src/app/actions/${file}.ts#${name}`);
  const res = await request(`/mb/mine/inbox?__rsc&__rsc_action_id=${id}&args=${encodeURIComponent(JSON.stringify(args))}`, {
    headers: { Cookie: `kb_session=${session}`, "x-rsc-data-only": "true" },
  });
  assert.equal(res.status, 200, await res.clone().text());
  return (await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } })).actionResult;
}
const form = (fields) => Object.entries(fields).reduce((f, [k, v]) => (f.append(k, v), f), new FormData());
const row = (id) => db.prepare("SELECT folder, is_read, is_starred, spam_reason FROM messages WHERE id = ?").bind(id).first();
const act = (ids, action, extra = {}) => call("mail", "updateMessages", [{ mailboxId: "mine", ids, scope: "message", action, ...extra }]);
const folderOf = async (id) => (await db.prepare("SELECT folder FROM messages WHERE id = ?").bind(id).first()).folder;

describe("files", () => {
  test("an attachment or the original email downloads only for someone who can open its mailbox", async () => {
    const res = await open("/attachments/aA");
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "bytes of att/aA");
    assert.equal((await open("/raw/mA1")).status, 200);
    for (const [path, session] of [
      ["/attachments/aO", MEMBER],
      ["/raw/mO1", MEMBER],
      ["/attachments/aA", OUTSIDER],
      ["/raw/mA1", OUTSIDER],
    ])
      assert.equal((await open(path, session)).status, 404, `${path} for ${session}`);
  });
});

describe("a conversation", () => {
  test("opened through a mailbox, it shows that mailbox's messages only, even with a conversation id another shares", async () => {
    const html = await page("/mb/mine/thread/tA");
    assert.match(html, /Friday works/);
    assert.doesNotMatch(html, /Other secret|A zebra of theirs/);
    // One that only another mailbox has isn't there at all.
    const res = await open("/mb/mine/thread/tO");
    assert.doesNotMatch(await res.text(), /Only theirs/);
  });

  test("what's in Trash shows only when it's opened from Trash", async () => {
    const inbox = await page("/mb/mine/thread/tT?f=inbox");
    assert.match(inbox, /Still here/);
    assert.doesNotMatch(inbox, /A zebra in the bin/);
    const trash = await page("/mb/mine/thread/tT?f=trash");
    assert.match(trash, /Still here/);
    assert.match(trash, /A zebra in the bin/);
  });
});

describe("a folder", () => {
  test("lists its own conversations once each, even one whose newest message is in another folder", async () => {
    const html = await page("/mb/mine/inbox");
    assert.match(html, /Lunch plans/);
    assert.match(html, /Kept part/, "the inbox part of a conversation whose newest message is in Trash");
    assert.doesNotMatch(html, /Archived note|Trashed part|Other secret|Only theirs/);
  });

  test("a search finds this mailbox's messages outside Trash, not another mailbox's", async () => {
    const html = await page("/mb/mine/inbox?q=zebra");
    assert.match(html, /Meet at the zebra crossing|Lunch plans/);
    assert.doesNotMatch(html, /A zebra in the bin|Trashed part/);
    assert.doesNotMatch(html, /A zebra of theirs|Other secret/);
  });

  test("the unread counts are this mailbox's unread messages", async () => {
    // Each folder in the sidebar, with its badge when it has unread mail.
    const html = await page("/mb/mine/inbox");
    const badges = Object.fromEntries([...html.matchAll(/truncate">(Inbox|Sent|Archive|Spam|Trash)<\/span>(?:<span role="img" aria-label="(\d+) unread")?/g)].map((m) => [m[1], m[2] ?? null]));
    assert.deepEqual(badges, { Inbox: "4", Sent: null, Archive: null, Spam: null, Trash: "1" });
  });
});

describe("acting on messages", () => {
  test("a reply or forward only ever starts from a message of the mailbox it's written in", async () => {
    // Opening one: another mailbox's message isn't found, this mailbox's is quoted.
    assert.deepEqual(await query("composer", "openComposer", [{ mailboxId: "mine", reply: "mO1" }]), { ok: false, reason: "missing" });
    const mine = await query("composer", "openComposer", [{ mailboxId: "mine", reply: "mA1" }]);
    assert.equal(mine.ok, true);
    assert.match(mine.data.quote.text, /Meet at the zebra crossing/);
    // A forward with nothing written is allowed only when the original was found.
    const theirs = await call("mail", "sendMessage", [form({ mailbox_id: "mine", to: "bob@example.com", subject: "Fwd", body: "", mode: "forward", original: "mO1" })]);
    assert.equal(theirs.ok, false);
    assert.match(theirs.error, /Write a message or attach a file first/);
    // A draft answering another mailbox's message keeps nothing of it; one answering its own keeps both.
    const draft = (originalId) =>
      call("drafts", "saveDraft", [{ mailboxId: "mine", id: null, version: null, mode: "reply", originalId, fields: { to: "a@example.com", cc: "", bcc: "", subject: "Re", html: "", body: "Hi", signature: false } }]);
    const kept = async (id) => db.prepare("SELECT original_id, thread_id FROM drafts WHERE id = ?").bind(id).first();
    assert.deepEqual({ ...(await kept((await draft("mO1")).id)) }, { original_id: null, thread_id: null });
    assert.deepEqual({ ...(await kept((await draft("mA1")).id)) }, { original_id: "mA1", thread_id: "tA" });
  });

  test("marking or moving touches this mailbox's messages only, and a folder's part of a conversation only", async () => {
    // Another mailbox's message by its id: nothing happens to it.
    assert.equal((await call("mail", "updateMessages", [{ mailboxId: "mine", ids: ["mO2"], scope: "message", action: "trash" }])).ok, true);
    assert.equal(await folderOf("mO2"), "inbox");
    // A conversation both have, archived from the inbox: this mailbox's inbox part goes, its Trash part and the other's stay.
    assert.equal((await call("mail", "updateMessages", [{ mailboxId: "mine", ids: ["tX"], scope: "thread", folder: "inbox", action: "archive" }])).ok, true);
    assert.deepEqual([await folderOf("mX1"), await folderOf("mX2"), await folderOf("mOX")], ["archive", "trash", "inbox"]);
    // Someone who can't open the mailbox changes nothing, whatever page they post from.
    for (const path of ["/mb/mine/inbox", "/account/notifications"])
      assert.notEqual((await call("mail", "updateMessages", [{ mailboxId: "mine", ids: ["mA1"], scope: "message", action: "trash" }], OUTSIDER, path)).ok, true);
    assert.equal(await folderOf("mA1"), "inbox");
  });
});

describe("what each action does", () => {
  test("read and unread", async () => {
    await act(["mR1"], "read");
    assert.equal((await row("mR1")).is_read, 1);
    await act(["mR1"], "unread");
    assert.equal((await row("mR1")).is_read, 0);
  });

  test("marked as spam: read, with the reason; back out of it, without; sent mail goes back to Sent", async () => {
    await act(["mS1", "mS2"], "spam");
    for (const id of ["mS1", "mS2"])
      assert.deepEqual({ ...(await row(id)) }, { folder: "spam", is_read: 1, is_starred: 0, spam_reason: "You marked it as spam, so this sender is blocked." }, id);
    await act(["mS1", "mS2"], "inbox");
    assert.deepEqual([{ ...(await row("mS1")) }, { ...(await row("mS2")) }], [
      { folder: "inbox", is_read: 1, is_starred: 0, spam_reason: null },
      { folder: "sent", is_read: 1, is_starred: 0, spam_reason: null },
    ]);
  });

  test("opening a conversation marks it read: this mailbox's part, and what's in Trash only when opened from Trash", async () => {
    const unread = async () => Promise.all(["mU1", "mU2", "mOU"].map(async (id) => (await row(id)).is_read));
    await call("mail", "markThreadRead", [{ mailboxId: "mine", threadId: "tU", folder: "inbox" }]);
    assert.deepEqual(await unread(), [1, 0, 0]);
    await call("mail", "markThreadRead", [{ mailboxId: "mine", threadId: "tU", folder: "trash" }]);
    assert.deepEqual(await unread(), [1, 1, 0]);
  });

  test("deleting for good takes what's in Trash, its files with it, and leaves the rest", async () => {
    await act(["mD1", "mR1"], "delete");
    assert.equal(await db.prepare("SELECT 1 FROM messages WHERE id = 'mD1'").first(), null);
    assert.equal(await (await mf.getR2Bucket("MAIL_BUCKET")).head("raw/mD1.eml"), null);
    assert.ok(await row("mR1"), "an inbox message isn't deleted for good");
  });

  test("through the API, spam and inbox only move it: unread stays unread, with no reason given", async () => {
    const post = (id, action) => request(`/api/v1/messages/${id}`, { method: "POST", headers: { Authorization: `Bearer ${KEY2}`, "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
    await db.prepare("UPDATE messages SET folder = 'sent', is_read = 0, spam_reason = NULL WHERE id = 'mS2'").run();
    assert.equal((await post("mS2", "spam")).status, 200);
    assert.deepEqual({ ...(await row("mS2")) }, { folder: "spam", is_read: 0, is_starred: 0, spam_reason: null });
    assert.equal((await post("mS2", "inbox")).status, 200);
    assert.equal((await row("mS2")).folder, "sent");
  });
});

describe("the API", () => {
  test("lists only the mailboxes a key can do something on, not one whose grant allows nothing", async () => {
    const res = await request("/api/v1/mailboxes", { headers: { Authorization: `Bearer ${KEY}` } });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).data.map((m) => m.address), ["mine@alpha.test"]);
  });
});
