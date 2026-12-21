/*
 * Drafts: saved as people write, private to the writer, gone once sent or discarded.
 * Each case calls the composer's server functions as the webmail does, and reads the database.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

let mf, db, request;
const S1 = "session-drafts-1"; // a member of mb1
const S2 = "session-drafts-2"; // another member of mb1
const S3 = "session-drafts-3"; // not a member

before(async () => {
  const t = Date.now();
  ({ mf, db, request } = await startWorker(
    [
      `INSERT INTO domains (id, name, active, created_at) VALUES ('d1', 'alpha.test', 1, ${t});`,
      `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mb1', 'hello@alpha.test', 'Hello', 1, ${t});`,
      ...["u1", "u2", "u3"].map((u) => `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('${u}', '${u}@alpha.test', '${u}', 'x', 'member', ${t});`),
      ...[
        [S1, "u1"],
        [S2, "u2"],
        [S3, "u3"],
      ].map(([s, u]) => `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(s))}, '${u}', ${t + 3600e3}, ${t});`),
      `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mb1', 'u1');`,
      `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mb1', 'u2');`,
      `INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, message_id, from_addr, from_name, to_json, cc_json, bcc_json, subject, snippet, text_body, size, has_attachments, is_read, date, created_at)
       VALUES ('m1', 'mb1', 't1', 'inbox', 'in', 'm1@example.com', 'anna@example.com', 'Anna', '[{"address":"hello@alpha.test"}]', '[]', '[]', 'Lunch', 'Lunch?', 'Lunch on Friday?', 10, 0, 1, ${t}, ${t});`,
    ].join("\n"),
  ));
});
after(() => mf?.dispose());

/** Calls a server function of the composer and returns what it returned. It checks access itself, whatever the page. */
async function call(name, args, session = S1, path = "/mb/mb1/compose", file = "drafts") {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`${path}?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
    method: "POST",
    headers: {
      Cookie: `kb_session=${session}`,
      Origin: BASE,
      "Content-Type": multipart.headers.get("content-type"),
      "x-rsc-data-only": "true",
    },
    body: await multipart.arrayBuffer(),
  });
  assert.equal(res.status, 200, await res.clone().text());
  const payload = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return payload.actionResult;
}

/** Calls a server query read with GET, as the webmail does: the arguments go in the address. */
async function query(name, args, session = S1, path = "/mb/mb1/inbox", file = "composer") {
  const id = encodeURIComponent(`/src/app/actions/${file}.ts#${name}`);
  const res = await request(`${path}?__rsc&__rsc_action_id=${id}&args=${encodeURIComponent(JSON.stringify(args))}`, {
    headers: { Cookie: `kb_session=${session}`, "x-rsc-data-only": "true" },
  });
  assert.equal(res.status, 200, await res.clone().text());
  const payload = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return payload.actionResult;
}

const fields = (f = {}) => ({ to: "", cc: "", bcc: "", subject: "", html: "", body: "", signature: true, ...f });
const save = (f, opts = {}, session, path) =>
  call("saveDraft", [{ mailboxId: "mb1", id: null, version: null, mode: null, originalId: null, ...opts, fields: fields(f) }], session, path);

describe("saving", () => {
  test("a first save creates the draft, a second one updates it", async () => {
    const a = await save({ to: "bob@example.com", html: "<p>Hello <b>Bob</b></p>" });
    assert.equal(a.status, "saved");
    assert.ok(a.id);
    const b = await save({ to: "bob@example.com", subject: "Hi", html: "<p>Hello <b>Bob</b>, again</p>" }, { id: a.id, version: a.version });
    assert.equal(b.status, "saved");
    assert.equal(b.id, a.id);
    assert.equal(b.version, a.version + 1);
    const row = await db.prepare("SELECT * FROM drafts WHERE id = ?").bind(a.id).first();
    assert.equal(row.subject, "Hi");
    assert.equal(row.body, "Hello Bob, again");
    assert.match(row.html, /<strong>Bob<\/strong>/);
    assert.equal(row.user_id, "u1");
  });

  test("an empty draft is never kept", async () => {
    const a = await save({});
    assert.deepEqual(a, { status: "saved", id: null, version: null });
    const b = await save({ subject: "x" });
    const c = await save({ html: "<p><br></p>" }, { id: b.id, version: b.version });
    assert.equal(c.id, null);
    assert.equal(await db.prepare("SELECT id FROM drafts WHERE id = ?").bind(b.id).first(), null);
  });

  test("the formatting is cleaned as for sending", async () => {
    const a = await save({ html: `<p onclick="x()">Hi<script>alert(1)</script></p>` });
    const row = await db.prepare("SELECT html FROM drafts WHERE id = ?").bind(a.id).first();
    assert.ok(!/script|onclick/.test(row.html), row.html);
  });

  test("two windows never overwrite each other silently", async () => {
    const a = await save({ subject: "one" });
    const mine = await save({ subject: "two" }, { id: a.id, version: a.version });
    const other = await save({ subject: "three" }, { id: a.id, version: a.version });
    assert.equal(other.status, "conflict");
    assert.equal(other.theirs.subject, "two");
    assert.equal(other.theirs.version, mine.version);
    // Keeping this window's version is a choice.
    const forced = await save({ subject: "three" }, { id: a.id, version: a.version, force: true });
    assert.equal(forced.status, "saved");
    assert.equal((await db.prepare("SELECT subject FROM drafts WHERE id = ?").bind(a.id).first()).subject, "three");
  });

  test("an older window that empties the draft doesn't delete newer text", async () => {
    const a = await save({ subject: "first" });
    await save({ subject: "newer, from another window" }, { id: a.id, version: a.version });
    const stale = await save({}, { id: a.id, version: a.version });
    assert.equal(stale.status, "conflict");
    assert.equal((await db.prepare("SELECT subject FROM drafts WHERE id = ?").bind(a.id).first()).subject, "newer, from another window");
  });

  test("each save answers with the version it wrote", async () => {
    const a = await save({ subject: "v" });
    const b = await save({ subject: "v2" }, { id: a.id, version: a.version });
    assert.equal(b.version, a.version + 1);
    assert.equal((await db.prepare("SELECT version FROM drafts WHERE id = ?").bind(a.id).first()).version, b.version);
  });
});

describe("privacy", () => {
  test("another member of the mailbox can't read, change or discard it", async () => {
    const a = await save({ subject: "private" });
    const other = await save({ subject: "hijack" }, { id: a.id, version: a.version }, S2);
    assert.equal(other.status, "gone");
    assert.equal((await call("discardDraft", [{ mailboxId: "mb1", id: a.id }], S2)).status, "saved");
    assert.ok(await db.prepare("SELECT id FROM drafts WHERE id = ?").bind(a.id).first(), "still there");
    const page = await (await request(`/mb/mb1/compose?draft=${a.id}`, { headers: { Cookie: `kb_session=${S2}` } }));
    assert.equal(page.status, 303);
    const list = await (await request(`/mb/mb1/drafts`, { headers: { Cookie: `kb_session=${S2}` } })).text();
    assert.ok(!list.includes("private"));
    const mine = await (await request(`/mb/mb1/drafts`, { headers: { Cookie: `kb_session=${S1}` } })).text();
    assert.ok(mine.includes("private"));
  });

  test("someone without the mailbox can't save in it", async () => {
    // Posted from a page they can open: the function checks the mailbox itself.
    const r = await save({ subject: "nope" }, {}, S3, "/account/security");
    assert.equal(r.status, "error");
    assert.equal(await db.prepare("SELECT id FROM drafts WHERE subject = 'nope'").first(), null);
  });

  test("the API doesn't list drafts as messages", async () => {
    await save({ subject: "not a message" });
    assert.equal(await db.prepare("SELECT id FROM messages WHERE subject = 'not a message'").first(), null);
  });
});

describe("replies", () => {
  test("Reply opens the reply already being written in the conversation", async () => {
    const a = await save({ to: "anna@example.com", subject: "Re: Lunch", html: "<p>Yes!</p>" }, { mode: "reply", originalId: "m1" });
    const row = await db.prepare("SELECT thread_id, mode FROM drafts WHERE id = ?").bind(a.id).first();
    assert.deepEqual({ ...row }, { thread_id: "t1", mode: "reply" });
    const res = await request(`/mb/mb1/compose?reply=m1`, { headers: { Cookie: `kb_session=${S1}` } });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `/mb/mb1/compose?draft=${a.id}`);
    const thread = await (await request(`/mb/mb1/thread/t1`, { headers: { Cookie: `kb_session=${S1}` } })).text();
    assert.ok(thread.includes(`compose?draft=${a.id}`));
    // Another member replying starts their own.
    assert.equal((await request(`/mb/mb1/compose?reply=m1`, { headers: { Cookie: `kb_session=${S2}` } })).status, 200);
    await call("discardDraft", [{ mailboxId: "mb1", id: a.id }]);
  });

  test("a message from another mailbox can't be the one replied to", async () => {
    const a = await save({ subject: "x" }, { mode: "reply", originalId: "nowhere" });
    const row = await db.prepare("SELECT thread_id, mode, original_id FROM drafts WHERE id = ?").bind(a.id).first();
    assert.deepEqual({ ...row }, { thread_id: null, mode: null, original_id: null });
  });
});

/** Uploads files to a draft as the composer does. */
async function upload(draftId, files, session = S1) {
  const form = new FormData();
  form.set("mailbox_id", "mb1");
  form.set("draft_id", draftId ?? "");
  form.set("mode", "");
  form.set("original", "");
  for (const [name, text] of files) form.append("files", new File([text], name, { type: "text/plain" }));
  return call("addDraftFiles", [form], session);
}
const stored = async () => (await mf.getR2Bucket("MAIL_BUCKET")).list({ prefix: "drafts/" }).then((l) => l.objects.map((o) => o.key));

describe("files", () => {
  test("added files are kept with the draft, and go with it when it's discarded", async () => {
    const a = await upload(null, [["notes.txt", "hello"]]);
    assert.equal(a.status, "saved");
    assert.equal(a.files.length, 1);
    assert.equal(a.files[0].filename, "notes.txt");
    assert.equal((await stored()).filter((k) => k.includes(a.id)).length, 1);
    const b = await upload(a.id, [["more.txt", "world"]]);
    assert.equal(b.files.length, 2);
    const c = await call("removeDraftFile", [{ mailboxId: "mb1", id: a.id, fileId: a.files[0].id }]);
    assert.deepEqual(c.files.map((f) => f.filename), ["more.txt"]);
    assert.equal((await stored()).filter((k) => k.includes(a.id)).length, 1);
    await call("discardDraft", [{ mailboxId: "mb1", id: a.id }]);
    assert.equal((await stored()).filter((k) => k.includes(a.id)).length, 0);
    assert.equal(await db.prepare("SELECT id FROM drafts WHERE id = ?").bind(a.id).first(), null);
  });

  test("another member can't add files to it", async () => {
    const a = await save({ subject: "files" });
    assert.equal((await upload(a.id, [["x.txt", "x"]], S2)).status, "gone");
  });

  test("a file is removed only by the draft's writer, and only from that draft", async () => {
    const a = await upload(null, [["mine.txt", "mine"]]);
    const b = await upload(null, [["other.txt", "other"]]);
    const remove = (id, session) => call("removeDraftFile", [{ mailboxId: "mb1", id, fileId: a.files[0].id }], session);
    assert.equal((await remove(a.id, S2)).status, "gone");
    assert.deepEqual((await remove(b.id)).files.map((f) => f.filename), ["other.txt"]);
    assert.equal((await stored()).filter((k) => k.includes(a.id)).length, 1);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM draft_files WHERE draft_id = ?").bind(a.id).first()).n, 1);
  });

  test("an upload no draft holds is deleted a day later, not before", async () => {
    const bucket = await mf.getR2Bucket("MAIL_BUCKET");
    await bucket.put("drafts/mb1/none/orphan", "x");
    const worker = await mf.getWorker();
    const held = await upload(null, [["held.txt", "held"]]);
    const hour = 3600e3;
    const at = (ms) => worker.scheduled({ cron: "* * * * *", scheduledTime: new Date(Math.ceil(ms / hour) * hour) });
    const cursor = async () => (await db.prepare("SELECT value FROM settings WHERE key = 'draft_files_sweep_cursor'").first())?.value;
    // Where the last run stopped, kept in settings; one storage doesn't take any more is dropped.
    await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('draft_files_sweep_cursor', 'not-a-cursor')").run();
    await at(Date.now() + 2 * hour);
    assert.ok((await stored()).includes("drafts/mb1/none/orphan"), "kept: less than a day old");
    await at(Date.now() + 26 * hour);
    const left = await stored();
    assert.ok(!left.includes("drafts/mb1/none/orphan"), "deleted a day later");
    assert.equal(left.filter((k) => k.includes(held.id)).length, 1, "a draft's own file stays");
    assert.equal(await cursor(), "", "went through everything: the next run starts over");
  });
});

describe("sending", () => {
  async function send(draftId, extra = {}) {
    const form = new FormData();
    for (const [k, v] of Object.entries({ mailbox_id: "mb1", to: "bob@example.com", subject: "From a draft", html: "<p>Sent from a draft</p>", draft_id: draftId, ...extra }))
      form.set(k, v);
    const multipart = new Response(await encodeReply([form]));
    const res = await request(`/mb/mb1/compose?__rsc&__rsc_action_id=${encodeURIComponent("/src/app/actions/mail.ts#sendMessage")}`, {
      method: "POST",
      headers: { Cookie: `kb_session=${S1}`, Origin: BASE, "Content-Type": multipart.headers.get("content-type") },
      body: await multipart.arrayBuffer(),
    });
    assert.equal(res.status, 200);
  }

  test("sending removes the draft and sends its files", async () => {
    const a = await upload(null, [["report.txt", "the report"]]);
    await save({ to: "bob@example.com", subject: "From a draft", html: "<p>Sent from a draft</p>" }, { id: a.id, version: a.version });
    await send(a.id);
    const sent = await db.prepare("SELECT id, has_attachments FROM messages WHERE subject = 'From a draft' AND folder = 'sent'").first();
    assert.ok(sent, "sent");
    assert.equal(sent.has_attachments, 1);
    const atts = await db.prepare("SELECT filename FROM attachments WHERE message_id = ?").bind(sent.id).all();
    assert.deepEqual(atts.results.map((r) => r.filename), ["report.txt"]);
    assert.equal(await db.prepare("SELECT id FROM drafts WHERE id = ?").bind(a.id).first(), null);
    // Its files went with it (deleted once the response is sent).
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((await stored()).filter((k) => k.includes(a.id)).length, 0);
  });

  test("a failed send keeps the draft", async () => {
    const a = await save({ to: "not an address", subject: "kept" });
    await send(a.id, { to: "not an address", subject: "kept" });
    assert.ok(await db.prepare("SELECT id FROM drafts WHERE id = ?").bind(a.id).first());
  });

  test("someone else's draft id doesn't send their files or delete their draft", async () => {
    const a = await upload(null, [["secret.txt", "secret"]], S2);
    await send(a.id, { subject: "Not theirs" });
    const sent = await db.prepare("SELECT id FROM messages WHERE subject = 'Not theirs'").first();
    assert.ok(sent);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM attachments WHERE message_id = ?").bind(sent.id).first()).n, 0);
    assert.ok(await db.prepare("SELECT id FROM drafts WHERE id = ?").bind(a.id).first());
  });
});

describe("deleting from the list", () => {
  const del = (ids, session = S1, path = "/mb/mb1/drafts") => call("deleteDrafts", [{ mailboxId: "mb1", ids }], session, path);
  const undo = (ids, session = S1) => call("restoreDrafts", [{ mailboxId: "mb1", ids }], session, "/mb/mb1/drafts");
  const purgeAt = async (ms) => (await mf.getWorker()).scheduled({ cron: "* * * * *", scheduledTime: new Date(ms) });

  test("several drafts are hidden at once, and Undo brings them back", async () => {
    const a = await save({ subject: "delete a" });
    const b = await upload(null, [["b.txt", "b"]]);
    const r = await del([a.id, b.id]);
    assert.deepEqual([...r.ids].sort(), [a.id, b.id].sort());
    // Hidden everywhere: saving to it, adding files, opening it. A composer still open on it is told
    // it was deleted (not sent), so it doesn't quietly make a new draft of it.
    assert.equal((await save({ subject: "again" }, { id: a.id, version: a.version })).status, "deleted");
    assert.equal((await upload(b.id, [["c.txt", "c"]])).status, "deleted");
    const page = await request(`/mb/mb1/drafts`, { headers: { Cookie: `kb_session=${S1}` } });
    assert.ok(!(await page.text()).includes("delete a"));
    const back = await undo([a.id, b.id]);
    assert.equal(back.ids.length, 2);
    assert.equal((await save({ subject: "kept" }, { id: a.id, version: a.version })).status, "saved");
    assert.equal((await stored()).filter((k) => k.includes(b.id)).length, 1, "its file is still there");
  });

  test("only the writer's own drafts, in a mailbox they can open", async () => {
    const a = await save({ subject: "mine" });
    assert.deepEqual((await del([a.id], S2)).ids, [], "another member deletes nothing");
    assert.equal((await del([a.id], S3, "/account/security")).ok, false, "someone without the mailbox is refused");
    assert.ok(await db.prepare("SELECT id FROM drafts WHERE id = ? AND deleted_at IS NULL").bind(a.id).first());
  });

  test("removed for good with its files a few minutes later, and Undo can't bring it back then", async () => {
    const a = await upload(null, [["late.txt", "late"]]);
    await del([a.id]);
    await purgeAt(Date.now() + 60e3);
    assert.ok(await db.prepare("SELECT id FROM drafts WHERE id = ?").bind(a.id).first(), "kept for a while");
    await purgeAt(Date.now() + 11 * 60e3);
    assert.equal(await db.prepare("SELECT id FROM drafts WHERE id = ?").bind(a.id).first(), null);
    assert.equal((await stored()).filter((k) => k.includes(a.id)).length, 0);
    assert.deepEqual((await undo([a.id])).ids, []);
  });
});

describe("opening a composer (panel or conversation)", () => {
  const open = (input, session = S1, path = "/mb/mb1/inbox") => query("openComposer", [{ mailboxId: "mb1", ...input }], session, path);

  test("a new message, a reply addressed and quoted, a forward", async () => {
    const n = await open({});
    assert.equal(n.ok, true);
    assert.equal(n.data.from.address, "hello@alpha.test");
    assert.equal(n.data.draft.id, null);
    const r = await open({ reply: "m1", originalId: "m1" }, S2);
    assert.equal(r.data.mode, "reply");
    assert.match(r.data.to, /anna@example\.com/);
    assert.equal(r.data.subject, "Re: Lunch");
    assert.match(r.data.quote.text, /Lunch on Friday/);
    const f = await open({ forward: "m1" });
    assert.equal(f.data.mode, "forward");
    assert.equal(f.data.subject, "Fwd: Lunch");
  });

  test("Reply finds the reply already being written in the conversation", async () => {
    const d = await save({ to: "anna@example.com", subject: "Re: Lunch", body: "draft reply" }, { mode: "reply", originalId: "m1" }, S2);
    const r = await open({ reply: "m1" }, S2);
    assert.equal(r.data.draft.id, d.id);
    assert.equal(r.data.subject, "Re: Lunch");
    await call("discardDraft", [{ mailboxId: "mb1", id: d.id }], S2);
  });

  test("only the writer's own draft, in a mailbox they can open", async () => {
    const d = await save({ subject: "private" });
    assert.equal((await open({ draftId: d.id })).data.subject, "private");
    assert.deepEqual(await open({ draftId: d.id }, S2), { ok: false, reason: "gone" });
    assert.deepEqual(await open({ draftId: d.id }, S3, "/account/security"), { ok: false, reason: "missing" });
    assert.deepEqual(await open({ reply: "nope" }), { ok: false, reason: "missing" });
  });
});
