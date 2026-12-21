/*
 * Notifications: mail delivered to the Worker's email handler reaches the devices of the people who
 * can open that mailbox, as Web Push requests the test decrypts like a browser would (RFC 8291),
 * signed with the server's VAPID key (RFC 8292). Rules, quiet hours, muting and access are checked
 * through the same server functions the webmail calls.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

let mf, db, request;
const S1 = "session-notify-1"; // member of mb1, English
const S2 = "session-notify-2"; // member of mb2 only
const S3 = "session-notify-3"; // admin, French, member of no mailbox
const S4 = "session-notify-4"; // u1 again, on a device that signs out
const S5 = "session-notify-5"; // u1 again, signing out while sending someone else's device

/** What the push services received: one entry per request. */
let pushes = [];
const FCM = "https://fcm.googleapis.com/fcm/send";

before(async () => {
  const t = Date.now();
  ({ mf, db, request } = await startWorker(
    [
      `INSERT INTO domains (id, name, active, created_at) VALUES ('d1', 'alpha.test', 1, ${t});`,
      `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mb1', 'hello@alpha.test', 'Hello', 1, ${t});`,
      `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mb2', 'sales@alpha.test', 'Sales', 1, ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('u1', 'u1@alpha.test', 'u1', 'x', 'member', ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('u2', 'u2@alpha.test', 'u2', 'x', 'member', ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at, language) VALUES ('u3', 'u3@alpha.test', 'u3', 'x', 'admin', ${t}, 'fr');`,
      ...[
        [S1, "u1"],
        [S2, "u2"],
        [S3, "u3"],
        [S4, "u1"],
        [S5, "u1"],
      ].map(([s, u]) => `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(s))}, '${u}', ${t + 3600e3}, ${t});`),
      `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mb1', 'u1');`,
      `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mb2', 'u2');`,
    ].join("\n"),
    {
      outbound: async (req) => {
        const url = new URL(req.url);
        if (url.hostname !== "fcm.googleapis.com") return new Response("not found", { status: 404 });
        pushes.push({ url: req.url, headers: Object.fromEntries(req.headers), body: Buffer.from(await req.arrayBuffer()) });
        if (url.pathname.endsWith("/gone")) return new Response("gone", { status: 410 });
        return new Response(null, { status: 201 });
      },
    },
  ));
});
after(() => mf?.dispose());
beforeEach(() => {
  pushes = [];
});

async function call(name, args, session = S1, path = "/account/notifications", file = "notifications") {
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

const form = (fields) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== false) f.set(k, v === true ? "on" : v);
  return f;
};

/** A browser: its key pair and auth secret, and the subscription it would send. */
function browser(path) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    auth,
    endpoint: `${FCM}/${path}`,
    json: { endpoint: `${FCM}/${path}`, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } },
  };
}

/** Decrypts an aes128gcm push body as the browser would. */
function decrypt(b, body) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const sealed = body.subarray(21 + idlen);
  const shared = b.ecdh.computeSecret(asPublic);
  const hk = (s, ikm, info, len) => Buffer.from(hkdfSync("sha256", ikm, s, info, len));
  const ikm = hk(b.auth, shared, Buffer.concat([Buffer.from("WebPush: info\0"), b.ecdh.getPublicKey(), asPublic]), 32);
  const cek = hk(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hk(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, "single last record");
  return JSON.parse(plain.subarray(0, plain.length - 1).toString());
}

let n = 0;
/** Delivers a message to the Worker's email handler, as Email Routing would. */
async function deliver(to, { from = "anna@example.com", name = "Anna", subject = "Hello", text = "Are you free on Friday?", headers = "" } = {}) {
  const id = `msg-${++n}@example.com`;
  const raw = [
    `From: ${name} <${from}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: <${id}>`,
    `Date: ${new Date().toUTCString()}`,
    headers,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
  ]
    .filter(Boolean)
    .concat("", text) // a blank line, then the body
    .join("\r\n");
  const res = await request(`/cdn-cgi/local/email?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { method: "POST", body: raw });
  assert.ok(res.status < 300, `delivered: ${res.status} ${await res.text()}`);
  return id;
}

/** The pushes sent to `endpoint`, waiting for the Worker's background work to finish. */
async function pushesTo(endpoint, expect = 1, match = () => true) {
  const mine = () => pushes.filter((p) => p.url === endpoint && match(p));
  // Up to 5 s: the whole suite runs at once, so the Worker's background work can be slow.
  for (let i = 0; i < 100 && mine().length < expect; i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 150)); // anything extra arrives too
  return mine();
}

const B1 = browser("device-u1");
const B2 = browser("device-u2");
const B3 = browser("device-u3");

describe("devices", () => {
  test("the server key is made once and stays the same", async () => {
    const a = await call("pushPublicKey", []);
    const b = await call("pushPublicKey", [], S2);
    assert.equal(a, b);
    assert.equal(Buffer.from(a, "base64url").length, 65);
  });

  test("a browser's subscription is saved for whoever is signed in", async () => {
    for (const [b, s] of [
      [B1, S1],
      [B2, S2],
      [B3, S3],
    ]) {
      const r = await call("registerDevice", [b.json], s);
      assert.equal(r.ok, true);
    }
    const row = await db.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?").bind(B1.endpoint).first();
    assert.equal(row.user_id, "u1");
    assert.equal(row.active, 1);
  });

  test("only push services' addresses are accepted", async () => {
    for (const endpoint of ["https://evil.example/collect", "http://fcm.googleapis.com/fcm/send/x", "javascript:alert(1)"]) {
      const r = await call("registerDevice", [{ ...B1.json, endpoint }]);
      assert.equal(r.ok, false, endpoint);
    }
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint NOT LIKE ?").bind(`${FCM}/%`).first("n"), 0);
  });

  test("signed out, nothing is saved", async () => {
    const multipart = new Response(await encodeReply([B1.json]));
    const res = await request(`/account/notifications?__rsc&__rsc_action_id=${encodeURIComponent("/src/app/actions/notifications.ts#registerDevice")}`, {
      method: "POST",
      headers: { Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
      body: await multipart.arrayBuffer(),
    });
    assert.notEqual(res.status, 200);
  });

  test("a test notification reaches the device, readable only with its keys", async () => {
    const id = (await db.prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?").bind(B1.endpoint).first()).id;
    const r = await call("sendTestNotification", [id]);
    assert.equal(r.ok, true, r.error);
    const [p] = await pushesTo(B1.endpoint);
    assert.equal(p.headers["content-encoding"], "aes128gcm");
    const payload = decrypt(B1, p.body);
    assert.equal(payload.title, "Notifications are on");
    assert.equal(payload.badge, undefined, "a test leaves the app badge alone");
  });

  test("someone else's device can't be paused, removed or tested", async () => {
    const id = (await db.prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?").bind(B1.endpoint).first()).id;
    assert.equal((await call("setDeviceActive", [id, false], S2)).ok, false);
    await call("removeDevice", [id], S2);
    assert.equal((await call("sendTestNotification", [id], S2)).ok, false);
    const row = await db.prepare("SELECT active FROM push_subscriptions WHERE id = ?").bind(id).first();
    assert.equal(row?.active, 1);
  });
});

describe("a device stays as the person left it", () => {
  const rowOf = (b) => db.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?").bind(b.endpoint).first();

  test("a visit checks the device without writing: a delivery error stays shown", async () => {
    const b = browser("visit-check");
    const { id } = await call("registerDevice", [b.json]);
    await db.prepare("UPDATE push_subscriptions SET last_error = 'HTTP 500' WHERE id = ?").bind(id).run();
    assert.deepEqual(await call("checkDevice", [b.json]), { status: "ok", id });
    assert.equal((await rowOf(b)).last_error, "HTTP 500");
  });

  test("a device removed from the list isn't added back by a visit", async () => {
    const b = browser("removed");
    const { id } = await call("registerDevice", [b.json]);
    assert.equal((await call("removeDevice", [id])).ok, true);
    // The browser still holds its subscription and visits again: the server says it doesn't know it.
    assert.deepEqual(await call("checkDevice", [b.json]), { status: "unknown" });
    assert.equal(await rowOf(b), null);
  });

  test("new keys from the browser are reported, not saved, until it turns notifications on", async () => {
    const b = browser("rekeyed");
    const { id } = await call("registerDevice", [b.json]);
    const c = browser("rekeyed");
    assert.deepEqual(await call("checkDevice", [c.json]), { status: "stale", id });
    assert.equal((await rowOf(b)).p256dh, b.json.keys.p256dh);
    await call("registerDevice", [c.json]);
    assert.equal((await rowOf(b)).p256dh, c.json.keys.p256dh);
  });

  test("someone else's device is unknown to a visit", async () => {
    assert.deepEqual(await call("checkDevice", [B2.json], S1), { status: "unknown" });
    assert.equal((await rowOf(B2)).user_id, "u2");
  });

  const signOut = (session, endpoint) => {
    const body = new URLSearchParams(endpoint ? { push_endpoint: endpoint } : {});
    return request("/logout", {
      method: "POST",
      headers: { Cookie: `kb_session=${session}`, Origin: BASE, "Content-Type": "application/x-www-form-urlencoded" },
      body,
      redirect: "manual",
    });
  };

  test("signing out turns notifications off on that device", async () => {
    const b = browser("signs-out");
    assert.equal((await call("registerDevice", [b.json], S4)).ok, true);
    const res = await signOut(S4, b.endpoint);
    assert.equal(res.status, 303);
    assert.equal(await rowOf(b), null);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE id = ?").bind(sha256(S4)).first("n"), 0);
  });

  test("signing out forgets only one's own device, and only when signed in", async () => {
    await signOut(S5, B2.endpoint);
    assert.equal((await rowOf(B2)).user_id, "u2", "someone else's device stays");
    await signOut("no-such-session", B1.endpoint);
    assert.equal((await rowOf(B1)).user_id, "u1", "a signed-out visitor removes nothing");
  });

  after(async () => {
    // Only the three browsers of the tests below stay.
    await db.prepare("DELETE FROM push_subscriptions WHERE endpoint NOT IN (?, ?, ?)").bind(B1.endpoint, B2.endpoint, B3.endpoint).run();
  });
});

describe("new mail", () => {
  test("an admin isn't told about a mailbox they aren't a member of, until they choose it", async () => {
    await deliver("hello@alpha.test", { subject: "Before" });
    assert.equal((await pushesTo(B1.endpoint)).length, 1, "the member is told");
    assert.equal((await pushesTo(B3.endpoint, 0)).length, 0, "the admin isn't, by default");
    const r = await call("saveNotificationRule", [form({ mailbox_id: "mb1", mode: "all", replies: true })], S3);
    assert.equal(r.ok, true);
    pushes = [];
    await deliver("hello@alpha.test", { subject: "After" });
    assert.equal((await pushesTo(B3.endpoint)).length, 1, "chosen: the admin is told");
    await pushesTo(B1.endpoint);
  });

  test("reaches the members of the mailbox and admins who chose it, signed with the server key", async () => {
    await deliver("hello@alpha.test", { subject: "Lunch", text: "Are you free on Friday?" });
    const [p1] = await pushesTo(B1.endpoint);
    const [p3] = await pushesTo(B3.endpoint);
    assert.equal((await pushesTo(B2.endpoint, 0)).length, 0, "not a member of mb1");

    const m = decrypt(B1, p1.body);
    assert.equal(m.title, "Anna");
    assert.match(m.body, /^Lunch\nAre you free on Friday\?/);
    assert.match(m.url, /^\/mb\/mb1\/thread\/.+/, "a path, opened on the webmail's own origin");
    assert.match(m.tag, /^thread-/);
    const unread = await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE mailbox_id = 'mb1' AND folder = 'inbox' AND is_read = 0").first("n");
    assert.equal(m.badge, unread, "the inbox unread count of u1's mailboxes");

    // VAPID: a JWT for the push service's origin, signed with the key browsers subscribed with.
    const [, jwt, k] = p1.headers.authorization.match(/^vapid t=([^,]+), k=(.+)$/);
    const [h, c, s] = jwt.split(".");
    assert.equal(JSON.parse(Buffer.from(c, "base64url")).aud, "https://fcm.googleapis.com");
    assert.equal(k, await call("pushPublicKey", []));
    const raw = Buffer.from(k, "base64url");
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") }, format: "jwk" });
    assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));

    // In the person's language.
    assert.equal(decrypt(B3, p3.body).title, "Anna");
  });

  test("spam doesn't notify", async () => {
    await db.prepare("INSERT INTO sender_rules (id, mailbox_id, sender, kind, created_at) VALUES ('r1', 'mb1', 'spammer@example.com', 'block', 0)").run();
    await deliver("hello@alpha.test", { from: "spammer@example.com" });
    assert.equal((await pushesTo(B1.endpoint, 0)).length, 0);
  });

  test("with the preview off, only the mailbox shows, in the person's language", async () => {
    assert.equal((await call("saveNotificationPrefs", [form({ preview: false })], S3)).ok, true);
    await deliver("hello@alpha.test", { subject: "Secret" });
    const [p] = await pushesTo(B3.endpoint);
    const m = decrypt(B3, p.body);
    assert.equal(m.title, "Nouveau message dans hello@alpha.test");
    assert.equal(m.body, "");
    await call("saveNotificationPrefs", [form({ preview: true })], S3);
  });

  test("a paused device gets nothing; turned back on, it does", async () => {
    const id = (await db.prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?").bind(B1.endpoint).first()).id;
    assert.equal((await call("setDeviceActive", [id, false])).ok, true);
    await deliver("hello@alpha.test");
    assert.equal((await pushesTo(B1.endpoint, 0)).length, 0);
    await call("setDeviceActive", [id, true]);
    await deliver("hello@alpha.test");
    assert.equal((await pushesTo(B1.endpoint)).length, 1);
  });

  test("a device that moved to another account is paused and resumed only by its new owner", async () => {
    const shared = browser("device-shared");
    const { id } = await call("registerDevice", [shared.json], S1);
    assert.equal((await call("registerDevice", [shared.json], S2)).id, id, "the same device, now the other person's");
    const active = () => db.prepare("SELECT active FROM push_subscriptions WHERE id = ?").bind(id).first("active");
    const missing = await call("setDeviceActive", [id, false], S1);
    assert.deepEqual([missing.ok, missing.error, await active()], [false, "That device isn't set up any more.", 1]);
    assert.equal((await call("setDeviceActive", [id, false], S2)).ok, true);
    assert.equal(await active(), 0);
    assert.equal((await call("setDeviceActive", [id, true], S1)).ok, false);
    assert.equal(await active(), 0);
    // Pausing twice is still a yes: the device is there.
    assert.equal((await call("setDeviceActive", [id, false], S2)).ok, true);
    assert.equal((await call("removeDevice", [id], S2)).ok, true);
  });

  test("a test to all devices reaches one's own that aren't paused", async () => {
    const second = browser("device-u1-second");
    const { id } = await call("registerDevice", [second.json]);
    const isTest = (b) => (p) => decrypt(b, p.body).test === true;
    assert.equal((await call("sendTestNotification", [null])).ok, true);
    assert.deepEqual([(await pushesTo(B1.endpoint, 1, isTest(B1))).length, (await pushesTo(second.endpoint, 1, isTest(second))).length], [1, 1]);
    assert.equal((await pushesTo(B2.endpoint, 0, isTest(B2))).length, 0, "nobody else's");
    pushes = [];
    await call("setDeviceActive", [id, false]);
    assert.equal((await call("sendTestNotification", [null])).ok, true);
    assert.equal((await pushesTo(B1.endpoint, 1, isTest(B1))).length, 1);
    assert.equal((await pushesTo(second.endpoint, 0)).length, 0, "paused");
    assert.equal((await call("removeDevice", [id])).ok, true);
  });

  test("a device the browser dropped is forgotten", async () => {
    const gone = browser("gone");
    await call("registerDevice", [gone.json], S2);
    await deliver("sales@alpha.test");
    await pushesTo(gone.endpoint);
    await pushesTo(B2.endpoint);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?").bind(gone.endpoint).first("n"), 0);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?").bind(B2.endpoint).first("n"), 1);
  });
});

describe("rules", () => {
  const rule = (fields, session = S1) => call("saveNotificationRule", [form({ mailbox_id: "mb1", replies: true, ...fields })], session);

  test("only important: senders and words in the subject", async () => {
    assert.equal((await rule({ mode: "important", senders: "boss@example.com\n@bank.example", keywords: "Invoice" })).ok, true);
    await deliver("hello@alpha.test", { from: "someone@example.com", subject: "Newsletter" });
    assert.equal((await pushesTo(B1.endpoint, 0)).length, 0, "not important");
    await deliver("hello@alpha.test", { from: "boss@example.com", subject: "Hi" });
    await deliver("hello@alpha.test", { from: "alerts@bank.example", subject: "Statement" });
    await deliver("hello@alpha.test", { from: "shop@example.com", subject: "Your INVOICE 42" });
    const got = await pushesTo(B1.endpoint, 3);
    assert.equal(got.length, 3);
    assert.ok(got.every((p) => p.headers.urgency === "high"), "important mail asks to wake the device");
  });

  test("nothing: no notification at all", async () => {
    await rule({ mode: "none" });
    await deliver("hello@alpha.test", { from: "boss@example.com" });
    assert.equal((await pushesTo(B1.endpoint, 0)).length, 0);
  });

  test("the rule is only for that person", async () => {
    await deliver("hello@alpha.test", { from: "nobody@example.com", subject: "Only for u1" });
    // Counted by subject: a push still on its way from an earlier test doesn't count.
    const got = await pushesTo(B3.endpoint, 1, (p) => decrypt(B3, p.body).body.startsWith("Only for u1"));
    assert.equal(got.length, 1, "the admin keeps their own rule");
    await rule({ mode: "all" });
  });

  test("Notifications shows one's own rules, and nobody else's", async () => {
    await rule({ mode: "important", senders: "only-u1@example.com", keywords: "Payslip" });
    const page = async (session) => (await request("/account/notifications", { headers: { Cookie: `kb_session=${session}` } })).text();
    const [mine, theirs] = [await page(S1), await page(S3)];
    assert.ok(mine.includes("only-u1@example.com") && mine.includes("payslip"));
    assert.ok(theirs.includes("hello@alpha.test") && !theirs.includes("only-u1@example.com") && !theirs.includes("payslip"));
    await rule({ mode: "all" });
  });

  test("a mailbox the person can't open can't have a rule", async () => {
    const r = await call("saveNotificationRule", [form({ mailbox_id: "mb2", mode: "none" })], S1);
    assert.equal(r.ok, false);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM notification_rules WHERE mailbox_id = 'mb2'").first("n"), 0);
  });

  test("an unknown mode is refused", async () => {
    assert.equal((await rule({ mode: "loud" })).ok, false);
  });
});

describe("quiet hours", () => {
  const hm = (d) => `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;

  test("hold back ordinary mail, not important mail", async () => {
    const now = Date.now();
    const r = await call("saveNotificationPrefs", [
      form({ preview: true, quiet: true, quiet_start: hm(new Date(now - 3600e3)), quiet_end: hm(new Date(now + 3600e3)), time_zone: "UTC" }),
    ]);
    assert.equal(r.ok, true, r.error);
    await call("saveNotificationRule", [form({ mailbox_id: "mb1", mode: "all", senders: "boss@example.com", replies: true })]);
    await deliver("hello@alpha.test", { from: "someone@example.com" });
    assert.equal((await pushesTo(B1.endpoint, 0)).length, 0);
    await deliver("hello@alpha.test", { from: "boss@example.com" });
    assert.equal((await pushesTo(B1.endpoint)).length, 1);
  });

  test("outside them, everything notifies", async () => {
    const now = Date.now();
    await call("saveNotificationPrefs", [
      form({ preview: true, quiet: true, quiet_start: hm(new Date(now + 2 * 3600e3)), quiet_end: hm(new Date(now + 3 * 3600e3)), time_zone: "UTC" }),
    ]);
    await deliver("hello@alpha.test", { from: "someone@example.com" });
    assert.equal((await pushesTo(B1.endpoint)).length, 1);
  });

  test("need a start and an end that differ", async () => {
    assert.equal((await call("saveNotificationPrefs", [form({ quiet: true, quiet_start: "22:00", quiet_end: "22:00" })])).ok, false);
    assert.equal((await call("saveNotificationPrefs", [form({ quiet: true, quiet_start: "25:00", quiet_end: "07:00" })])).ok, false);
    await call("saveNotificationPrefs", [form({ preview: true })]);
  });
});

describe("muted conversations", () => {
  test("a muted conversation doesn't notify; unmuted, it does again", async () => {
    await deliver("hello@alpha.test", { from: "chatty@example.com", subject: "Plans" });
    await pushesTo(B1.endpoint);
    const thread = (await db.prepare("SELECT thread_id FROM messages WHERE from_addr = 'chatty@example.com'").first()).thread_id;
    assert.equal((await call("muteThread", [{ mailboxId: "mb1", threadId: thread, muted: true }])).ok, true);
    pushes = [];

    await deliver("hello@alpha.test", { from: "chatty@example.com", subject: "Re: Plans", headers: "In-Reply-To: <msg-" + n + "@example.com>" });
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE thread_id = ?").bind(thread).first("n")), 2, "same conversation");
    assert.equal((await pushesTo(B1.endpoint, 0)).length, 0, "muted for u1");
    assert.equal((await pushesTo(B3.endpoint)).length, 1, "not muted for the admin");

    await call("muteThread", [{ mailboxId: "mb1", threadId: thread, muted: false }]);
    pushes = [];
    await deliver("hello@alpha.test", { from: "chatty@example.com", subject: "Re: Plans", headers: "In-Reply-To: <msg-" + n + "@example.com>" });
    assert.equal((await pushesTo(B1.endpoint)).length, 1);
  });

  test("a conversation in a mailbox the person can't open can't be muted", async () => {
    const thread = (await db.prepare("SELECT thread_id FROM messages WHERE mailbox_id = 'mb1' LIMIT 1").first()).thread_id;
    assert.equal((await call("muteThread", [{ mailboxId: "mb1", threadId: thread, muted: true }], S2)).ok, false);
    assert.equal((await call("muteThread", [{ mailboxId: "mb2", threadId: thread, muted: true }], S2)).ok, false);
  });
});

describe("the migration", () => {
  test("applies again over a server that ran this before it was numbered 0021", async () => {
    const devices = await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").first("n");
    const sql = readFileSync(new URL("../migrations/0021_notifications.sql", import.meta.url), "utf8").replace(/--.*$/gm, "");
    for (const statement of sql.split(";").map((x) => x.trim()).filter(Boolean)) await db.prepare(statement).run();
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").first("n"), devices, "nothing lost");
  });
});

describe("before the migration is applied", () => {
  test("a conversation still opens", async () => {
    const thread = (await db.prepare("SELECT thread_id FROM messages WHERE mailbox_id = 'mb1' LIMIT 1").first()).thread_id;
    await db.prepare("ALTER TABLE muted_threads RENAME TO muted_threads_away").run();
    try {
      const res = await request(`/mb/mb1/thread/${thread}`, { headers: { Cookie: `kb_session=${S1}` } });
      assert.equal(res.status, 200);
    } finally {
      await db.prepare("ALTER TABLE muted_threads_away RENAME TO muted_threads").run();
    }
  });
});

describe("install", () => {
  test("the manifest carries the app's name and icons", async () => {
    const res = await request("/manifest.webmanifest");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /application\/manifest\+json/);
    const m = await res.json();
    assert.equal(m.display, "standalone");
    assert.ok(m.icons.some((i) => i.purpose === "maskable"));
  });

  test("the notifications page needs a signed-in person", async () => {
    assert.equal((await request("/account/notifications")).status, 303);
    const res = await request("/account/notifications", { headers: { Cookie: `kb_session=${S1}` } });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /hello@alpha\.test/);
  });
});

describe("a reset by an admin", () => {
  // A person who lost their phone: the admin resets their password or two-step, and the phone stops showing their mail.
  const lost = (who) => db.batch([
    db.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, 'x', 'member', ?)").bind(who, `${who}@alpha.test`, who, Date.now()),
    db.prepare("INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, 'k', 'a', ?)").bind(`dev-${who}`, who, `${FCM}/${who}`, Date.now()),
  ]);
  const devices = (who) => db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").bind(who).first("n");

  test("a new password turns off notifications on every device of that person, and nobody else's", async () => {
    await lost("lostpw");
    const before = await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id <> 'lostpw'").first("n");
    const r = await call("updateUserAction", [form({ id: "lostpw", name: "lostpw", email: "lostpw@alpha.test", role: "member", password: "a-new-password-1" })], S3, "/admin/users", "admin");
    assert.equal(r.ok, true);
    assert.equal(await devices("lostpw"), 0);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id <> 'lostpw'").first("n"), before);
  });

  test("saving the person without a new password keeps their devices", async () => {
    await lost("samepw");
    await call("updateUserAction", [form({ id: "samepw", name: "Same", email: "samepw@alpha.test", role: "member" })], S3, "/admin/users", "admin");
    assert.equal(await devices("samepw"), 1);
  });

  test("resetting two-step turns them off too; a member can't do it", async () => {
    await lost("lostmfa");
    assert.notEqual((await call("resetUserMfaAction", ["lostmfa"], S1, "/account/notifications", "security"))?.ok, true);
    assert.equal(await devices("lostmfa"), 1);
    assert.equal((await call("resetUserMfaAction", ["lostmfa"], S3, "/admin/users", "security")).ok, true);
    assert.equal(await devices("lostmfa"), 0);
  });
});
