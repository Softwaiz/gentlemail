/*
 * Sending campaigns (PRD 16, items 21–25). The engine (src/lib/campaigns/engine.ts) runs here directly against the
 * Worker's database with a fake Send, so every batch, retry and crash can be played out: nobody ever gets the same
 * campaign twice. Then the Worker itself: who may start, pause and cancel, its Durable Object really running a batch,
 * test sends, and replies coming back labelled.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";
import { FIELDS_GROUP_BYTES, cancelCampaign, fieldsReader, pauseCampaign, resumeCampaign, runBatch, startCampaign, taggedReplyTo, testSend, webVersion } from "../src/lib/campaigns/engine.ts";
import { campaignTag, isAutoReply, matchReply, recordReply } from "../src/lib/campaigns/replies.ts";

let mf, db, request;
const ADMIN = "session-sending-admin";
const CAMPAIGNER = "session-sending-campaigner";
const MEMBER = "session-sending-member";
const API_KEY = `gm_test_sending_${"k".repeat(24)}`;
const T0 = Date.UTC(2026, 11, 5, 9, 0);
const MIN = 60_000;

before(async () => {
  const t = Date.now();
  ({ mf, db, request } = await startWorker(
    [
      `INSERT INTO domains (id, name, active, created_at) VALUES ('d1', 'alpha.test', 1, ${t});`,
      `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mb1', 'hello@alpha.test', 'Hello', 1, ${t});`,
      `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mb2', 'other@alpha.test', 'Other', 1, ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('ua', 'admin@alpha.test', 'Ada', 'x', 'admin', ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, can_campaign, created_at) VALUES ('uc', 'camp@alpha.test', 'Cam', 'x', 'member', 1, ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('um', 'member@alpha.test', 'Mel', 'x', 'member', ${t});`,
      `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mb1', 'uc');`,
      ...[
        [ADMIN, "ua"],
        [CAMPAIGNER, "uc"],
        [MEMBER, "um"],
      ].map(([s, u]) => `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(s))}, '${u}', ${t + 3600e3}, ${t});`),
      `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at) VALUES ('k1', 'k1', 'gm_test', ${q(sha256(API_KEY))}, '', ${t});`,
      `INSERT INTO api_key_list_grants (key_id, list_id, can_read, can_write) VALUES ('k1', '', 1, 1);`,
      `INSERT INTO senders (id, email, name, domain, status, created_at, updated_at) VALUES ('s1', 'news@news.alpha.test', 'Alpha news', 'news.alpha.test', 'verified', ${t}, ${t});`,
      `INSERT INTO settings (key, value) VALUES ('campaign_postal_address', '1 Main Street
75001 Paris');`,
      `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('big', 'Product updates', '', 1, ${t}, ${t});`,
      `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('small', 'Events', '', 1, ${t}, ${t});`,
      // 1,000 people on "big", every tenth one in French.
      `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at)
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
       SELECT printf('p%04d', i), printf('person%04d@example.com', i), CASE WHEN i % 3 = 0 THEN '' ELSE 'Name' || i END, '', CASE WHEN i % 10 = 0 THEN 'fr' ELSE NULL END, '{}', ${t}, ${t} FROM n;`,
      `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at) SELECT 'big', id, 'subscribed', 'import', ${t}, ${t}, ${t} FROM subscribers;`,
      // Three people on "small", one of them also on "big".
      `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at) VALUES ('sa', 'anna@example.com', 'Anna', 'Diallo', 'fr', '{}', ${t}, ${t});`,
      `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at) VALUES ('sb', 'bob@example.com', '', '', NULL, '{}', ${t}, ${t});`,
      ...["sa", "sb", "p0001"].map((id) => `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at) VALUES ('small', '${id}', 'subscribed', 'manual', ${t}, ${t}, ${t});`),
    ].join("\n"),
    { bindings: { SETTINGS_KEY: "campaign-sending-test-key-0123456789abcdef" } },
  ));
});
after(() => mf?.dispose());

/* ---------- The engine, with a fake Send ---------- */

let number = 100;
/** A draft campaign ready to go, written directly. */
async function draft({ lists = ["big"], batch = 50, interval = 15, fr = true } = {}) {
  const id = `c${++number}`;
  await db.batch([
    db.prepare(
      `INSERT INTO campaigns (id, number, name, sender_id, reply_mailbox_id, default_language, batch_size, interval_minutes, created_at, updated_at)
       VALUES (?, ?, ?, 's1', 'mb1', 'en', ?, ?, ?, ?)`,
    ).bind(id, number, `Campaign ${number}`, batch, interval, T0, T0),
    db.prepare("INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at) VALUES (?, 'en', ?, '', ?, ?, '', '', ?)").bind(
      id,
      'Hello {{first_name | "there"}}',
      '<p style="margin:0">Hi {{first_name | "there"}}</p>',
      'Hi {{first_name | "there"}}',
      T0,
    ),
    ...(fr
      ? [db.prepare("INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at) VALUES (?, 'fr', 'Bonjour {{first_name}}', '', '<p>Salut</p>', 'Salut', '', '', ?)").bind(id, T0)]
      : []),
    ...lists.map((l) => db.prepare("INSERT INTO campaign_lists (campaign_id, list_id) VALUES (?, ?)").bind(id, l)),
  ]);
  return id;
}

/** The engine's world: a clock we move, SES limits we choose, and a fake Send that records what it was given. */
function world({ answer = () => ({ ok: true }), ses = { maxPerSecond: 14, remaining24h: 50_000 } } = {}) {
  const w = {
    clock: T0,
    sent: [],
    sleeps: [],
    deps: null,
  };
  let n = 0;
  w.deps = {
    db,
    now: () => w.clock,
    sleep: async (ms) => void w.sleeps.push(ms),
    send: async (mail) => {
      const a = await answer(mail, w.sent.length);
      if (a.ok) {
        w.sent.push(mail);
        return { ok: true, providerId: `ses-${++n}` };
      }
      return a;
    },
    base: BASE,
    unsubscribeUrl: async (c) => `${BASE}/u/${c.subscriberId}.${c.listId}.${c.campaignId}`,
    footer: (language, info) => ({
      reason: `${language === "fr" ? "FR" : "EN"}: you subscribed to ${info.listName}.`,
      sender: info.senderName,
      address: info.postalAddress,
      unsubscribeLabel: "Unsubscribe",
      unsubscribeUrl: info.unsubscribeUrl,
    }),
    ses: async () => ses,
  };
  return w;
}

const statusCounts = async (id) =>
  Object.fromEntries((await db.prepare("SELECT status, COUNT(*) AS n FROM campaign_sends WHERE campaign_id = ? GROUP BY status").bind(id).all()).results.map((r) => [r.status, r.n]));
const campaign = (id) => db.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first();
const setPace = (json) => db.prepare("INSERT INTO settings (key, value) VALUES ('campaign_pace', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(json).run();

describe("the engine", () => {
  beforeEach(() => setPace('{"pace":{"batchSize":50,"intervalMinutes":15},"limits":{"maxBatch":100,"minInterval":1}}'));

  test("1,000 people at 50 every 15 minutes: 50 per alarm, each person once, then done", async () => {
    const id = await draft();
    const started = await startCampaign(db, id, { at: T0, now: T0 });
    assert.deepEqual(started, { ok: true, recipients: 1000, status: "sending" });
    const w = world();
    let alarms = 0;
    for (let next = T0; next !== null; alarms++) {
      w.clock = next;
      const before = w.sent.length;
      const r = await runBatch(w.deps, id);
      assert.ok(w.sent.length - before <= 50, "never more than a batch");
      if (r.next !== null) {
        assert.equal(w.sent.length - before, 50);
        assert.equal(r.next, w.clock + 15 * MIN);
      }
      next = r.next;
    }
    assert.equal(alarms, 20);
    assert.equal(w.sent.length, 1000);
    assert.equal(new Set(w.sent.map((m) => m.to)).size, 1000, "each person once");
    assert.equal((await campaign(id)).status, "done");
    assert.deepEqual(await statusCounts(id), { sent: 1000 });
    // SES's per-second rate: 14 a second is one every 72 ms.
    assert.ok(w.sleeps.every((ms) => ms === 72));
    // A repeated alarm after the end sends nothing.
    assert.deepEqual(await runBatch(w.deps, id), { next: null, sent: 0, failed: 0, skipped: 0, unknown: 0 });
    assert.equal(w.sent.length, 1000);
  });

  test("each email: its person's version and details, a footer, List-Unsubscribe and a tagged Reply-To", async () => {
    const id = await draft({ lists: ["small", "big"] });
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    // Only "small" people come first? No: everyone, each once. Find Anna (French, on both lists) and Bob (no name).
    for (let next = T0; next !== null; ) next = (await runBatch(w.deps, id)).next;
    assert.equal(w.sent.length, 1002, "1,000 + Anna and Bob; person0001 is on both lists and counted once");
    const anna = w.sent.find((m) => m.to === "anna@example.com");
    const bob = w.sent.find((m) => m.to === "bob@example.com");
    const { number: n } = await campaign(id);
    assert.equal(anna.subject, "Bonjour Anna");
    assert.match(anna.html, /FR: you subscribed to Events/);
    assert.equal(bob.subject, "Hello there", "the default fills in");
    assert.match(bob.html, /EN: you subscribed to Events/);
    for (const m of [anna, bob]) {
      assert.deepEqual(m.from, { address: "news@news.alpha.test", name: "Alpha news" });
      assert.equal(m.replyTo, `hello+c${n}@alpha.test`);
      assert.match(m.headers["List-Unsubscribe"], /^<http:\/\/gentlemail\.test\/u\/s[ab]\.small\.c\d+>$/);
      assert.equal(m.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
      assert.match(m.headers["Message-ID"], new RegExp(`^<c${n}\\.s[ab]@news\\.alpha\\.test>$`));
      assert.match(m.html, /1 Main Street<br>75001 Paris/);
      assert.match(m.html, /Unsubscribe<\/a>/);
      assert.match(m.text, /Unsubscribe: http:\/\/gentlemail\.test\/u\//);
      assert.ok(!/\{\{|\}\}/.test(m.subject + m.html + m.text));
    }
    assert.equal(taggedReplyTo("hello@alpha.test", 7), "hello+c7@alpha.test");
  });

  test("the header image is loaded from the app's public address (or the address a campaign saved before uploads)", async () => {
    const id = await draft({ lists: ["small"], fr: false });
    await db.prepare("UPDATE campaigns SET header_image = 'f0000000-0000-4000-8000-000000000001' WHERE id = ?").bind(id).run();
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    for (let next = T0; next !== null; ) next = (await runBatch(w.deps, id)).next;
    assert.ok(w.sent.length > 0);
    for (const m of w.sent) assert.ok(m.html.includes(`<img src="${BASE}/campaign-image/${id}/f0000000-0000-4000-8000-000000000001"`));
    const old = await draft({ lists: ["small"], fr: false });
    await db.prepare("UPDATE campaigns SET header_image = 'https://example.com/header.png' WHERE id = ?").bind(old).run();
    await startCampaign(db, old, { at: T0, now: T0 });
    const w2 = world();
    for (let next = T0; next !== null; ) next = (await runBatch(w2.deps, old)).next;
    assert.ok(w2.sent.every((m) => m.html.includes('<img src="https://example.com/header.png"')));
  });

  test("a crash between the claim and the record never sends anyone twice: they're counted apart as unknown", async () => {
    const id = await draft({ batch: 10 });
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    // The Worker dies after its third email went out (sleep is where it was when it died).
    let calls = 0;
    w.deps.sleep = async () => {
      if (++calls === 3) throw new Error("the Worker was restarted");
    };
    await assert.rejects(runBatch(w.deps, id));
    assert.equal(w.sent.length, 3);
    assert.deepEqual(await statusCounts(id), { sending: 7, sent: 3, waiting: 990 });
    // The alarm is retried: the seven left "sending" are never sent again.
    w.deps.sleep = async () => {};
    const r = await runBatch(w.deps, id);
    assert.equal(r.unknown, 7);
    assert.equal(r.sent, 10);
    const counts = await statusCounts(id);
    assert.equal(counts.unknown, 7);
    assert.equal(counts.sent, 13);
    assert.equal(new Set(w.sent.map((m) => m.to)).size, w.sent.length);
    // The same alarm delivered twice in a row: the second takes the next people, nobody again.
    await runBatch(w.deps, id);
    await runBatch(w.deps, id);
    assert.equal(new Set(w.sent.map((m) => m.to)).size, w.sent.length);
    assert.equal(w.sent.length, 33);
  });

  test("pause, resume and cancel", async () => {
    const id = await draft({ batch: 100 });
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    await runBatch(w.deps, id);
    assert.equal(await pauseCampaign(db, id, T0), true);
    // An alarm that still fires after Pause sends nobody, and sets no next one.
    assert.equal((await runBatch(w.deps, id)).next, null);
    assert.equal(w.sent.length, 100);
    assert.equal(await resumeCampaign(db, id, T0), T0, "its next batch is due now");
    assert.equal((await runBatch(w.deps, id)).sent, 100);
    assert.equal(await cancelCampaign(db, id, T0), true);
    assert.equal((await runBatch(w.deps, id)).next, null);
    assert.equal(w.sent.length, 200);
    const counts = await statusCounts(id);
    assert.deepEqual(counts, { cancelled: 800, sent: 200 });
    assert.equal((await campaign(id)).status, "cancelled");
    assert.equal(await resumeCampaign(db, id, T0), null, "a cancelled campaign can't resume");
  });

  test("never faster than the admins' limits nor SES's quota", async () => {
    await setPace('{"pace":{"batchSize":20,"intervalMinutes":30},"limits":{"maxBatch":20,"minInterval":30}}');
    const id = await draft({ batch: 100, interval: 1 });
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    const r = await runBatch(w.deps, id);
    assert.equal(r.sent, 20);
    assert.equal(r.next, T0 + 30 * MIN);
    // SES has 7 left for the day: 7 go; with none left, the next try is in an hour.
    const quota = world({ ses: { maxPerSecond: 1, remaining24h: 7 } });
    quota.clock = T0;
    assert.equal((await runBatch(quota.deps, id)).sent, 7);
    assert.ok(quota.sleeps.every((ms) => ms === 1000), "1 a second");
    const none = world({ ses: { maxPerSecond: 1, remaining24h: 0 } });
    const r2 = await runBatch(none.deps, id);
    assert.equal(r2.sent, 0);
    assert.equal(r2.next, T0 + 60 * MIN);
    await cancelCampaign(db, id, T0);
  });

  test("people who left, bounced or were blocked since the start are skipped", async () => {
    const id = await draft({ lists: ["small"] });
    await startCampaign(db, id, { at: T0, now: T0 });
    await db.prepare("UPDATE list_members SET status = 'unsubscribed', left_at = ? WHERE list_id = 'small' AND subscriber_id = 'sa'").bind(T0).run();
    await db.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES ('bob@example.com', 'bounce', '', ?)").bind(T0).run();
    const w = world();
    const r = await runBatch(w.deps, id);
    assert.equal(r.skipped, 2);
    assert.deepEqual(w.sent.map((m) => m.to), ["person0001@example.com"]);
    assert.equal((await campaign(id)).status, "done");
    await db.prepare("UPDATE list_members SET status = 'subscribed', left_at = NULL WHERE list_id = 'small' AND subscriber_id = 'sa'").run();
    await db.prepare("DELETE FROM do_not_send WHERE email = 'bob@example.com'").run();
  });

  test("what SES answers: rejected fails, throttled waits again, unavailable is never retried, not connected stops", async () => {
    const id = await draft({ lists: ["small"] });
    await startCampaign(db, id, { at: T0, now: T0 });
    const answers = [{ ok: false, kind: "rejected", message: "Address blacklisted" }];
    const w = world({ answer: (_, i) => answers.shift() ?? { ok: true } });
    const r = await runBatch(w.deps, id);
    assert.equal(r.failed, 1);
    assert.equal(r.sent, 2);

    const t2 = await draft({ lists: ["small"] });
    await startCampaign(db, t2, { at: T0, now: T0 });
    const seq = [{ ok: true }, { ok: false, kind: "throttled", message: "slow down" }];
    const w2 = world({ answer: () => seq.shift() ?? { ok: true } });
    const r2 = await runBatch(w2.deps, t2);
    assert.equal(r2.sent, 1);
    assert.equal(r2.next, T0 + MIN, "a minute later");
    assert.deepEqual(await statusCounts(t2), { sent: 1, waiting: 2 }, "the throttled person and the rest wait");
    assert.equal((await runBatch(w2.deps, t2)).sent, 2);

    const t3 = await draft({ lists: ["small"] });
    await startCampaign(db, t3, { at: T0, now: T0 });
    const w3 = world({ answer: () => ({ ok: false, kind: "unavailable", message: "network" }) });
    const r3 = await runBatch(w3.deps, t3);
    assert.equal(r3.unknown, 1);
    assert.deepEqual(await statusCounts(t3), { unknown: 1, waiting: 2 });

    const t4 = await draft({ lists: ["small"] });
    await startCampaign(db, t4, { at: T0, now: T0 });
    const w4 = world({ answer: () => ({ ok: false, kind: "not_connected", message: "no SES" }) });
    assert.equal((await runBatch(w4.deps, t4)).next, null);
    const c4 = await campaign(t4);
    assert.equal(c4.status, "paused");
    assert.equal(c4.stopped_reason, "not_connected");
    assert.deepEqual(await statusCounts(t4), { waiting: 3 }, "nobody lost");
    // No SES at all: it stops before claiming anyone.
    await resumeCampaign(db, t4, T0);
    const w5 = world({ ses: null });
    w5.deps.ses = async () => null;
    await runBatch(w5.deps, t4);
    assert.equal((await campaign(t4)).stopped_reason, "not_connected");
  });

  test("a scheduled campaign waits for its time", async () => {
    const id = await draft({ lists: ["small"] });
    const r = await startCampaign(db, id, { at: T0 + 60 * MIN, now: T0 });
    assert.equal(r.status, "scheduled");
    const w = world();
    assert.equal((await runBatch(w.deps, id)).next, T0 + 60 * MIN, "an early alarm waits");
    assert.equal(w.sent.length, 0);
    w.clock = T0 + 60 * MIN;
    assert.equal((await runBatch(w.deps, id)).sent, 3);
  });

  test("without SETTINGS_KEY nothing is claimed and it stops; an email that can't be made fails alone", async () => {
    const id = await draft({ lists: ["small"] });
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    const sign = w.deps.unsubscribeUrl;
    w.deps.unsubscribeUrl = async () => {
      throw new Error("SETTINGS_KEY is needed to sign list links");
    };
    assert.equal((await runBatch(w.deps, id)).next, null);
    assert.equal((await campaign(id)).stopped_reason, "no_link_key");
    assert.deepEqual(await statusCounts(id), { waiting: 3 });
    await resumeCampaign(db, id, T0);
    w.deps.unsubscribeUrl = async (c) => {
      if (c.subscriberId === "sb") throw new Error("broken");
      return sign(c);
    };
    const r = await runBatch(w.deps, id);
    assert.equal(r.failed, 1);
    assert.equal(r.sent, 2);
  });

  test("campaigns never go through Cloudflare Email Service", () => {
    for (const f of ["src/lib/campaigns/engine.ts", "src/lib/campaigns/sender.ts", "src/app/actions/campaign-sending.ts"]) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
      assert.doesNotMatch(src, /env\.EMAIL|send_email|from "(\.\.?\/)+outbound"|@\/lib\/outbound|sendMessage/, f);
    }
    assert.match(readFileSync(new URL("../src/lib/campaigns/sender.ts", import.meta.url), "utf8"), /send: sendWithSes/);
  });
});

/* ---------- Replies ---------- */

describe("a campaign designed in the builder (PRD 36)", () => {
  beforeEach(() => setPace('{"pace":{"batchSize":50,"intervalMinutes":15},"limits":{"maxBatch":100,"minInterval":1}}'));
  const IMG = "f0000000-0000-4000-8000-0000000000aa";
  const design = {
    root: { props: { background: "#f4f4f2" } },
    content: [
      { type: "Image", props: { id: "hero", src: IMG, alt: "Spring" } },
      {
        type: "Row",
        props: {
          id: "r",
          layout: "1-1",
          one: [{ type: "Text", props: { id: "hello", text: '<p>Hi {{first_name | "there"}}</p>' } }],
          two: [{ type: "Button", props: { id: "cta", label: "Shop", href: "https://example.com/shop" } }],
        },
      },
    ],
  };
  const designed = async (doc = design, words = { hello: { text: "<p>Salut {{first_name}}</p>" }, cta: { label: "Acheter" } }) => {
    const id = await draft({ lists: ["small"] });
    await db.batch([
      db.prepare("UPDATE campaigns SET document = ? WHERE id = ?").bind(typeof doc === "string" ? doc : JSON.stringify(doc), id),
      db.prepare("UPDATE campaign_versions SET words = ? WHERE campaign_id = ? AND language = 'fr'").bind(JSON.stringify(words), id),
    ]);
    return id;
  };

  test("goes out from its document, in each person's words, with the footer", async () => {
    const id = await designed();
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    for (let next = T0; next !== null; ) next = (await runBatch(w.deps, id)).next;
    assert.equal(w.sent.length, 3);
    const anna = w.sent.find((m) => m.to === "anna@example.com");
    const bob = w.sent.find((m) => m.to === "bob@example.com");
    assert.equal(anna.subject, "Bonjour Anna", "the subject is still the version's");
    assert.match(anna.html, /Salut Anna/);
    assert.match(anna.html, />Acheter<\/a>/);
    assert.match(anna.html, /href="https:\/\/example.com\/shop"/, "the link is shared");
    assert.match(bob.html, /Hi there/);
    assert.match(bob.html, />Shop<\/a>/);
    for (const m of [anna, bob]) {
      assert.ok(!m.html.includes("<p>Salut</p>") && !m.html.includes("Hi Anna</p><p>"), "the old editor's text isn't used");
      assert.match(m.html, /class="gm-col"/);
      assert.ok(m.html.includes(`<img src="${BASE}/campaign-image/${id}/${IMG}"`));
      assert.match(m.html, /1 Main Street<br>75001 Paris/);
      assert.match(m.html, /Unsubscribe<\/a>/);
      assert.match(m.text, /Unsubscribe: http:\/\/gentlemail\.test\/u\//);
      assert.ok(m.headers["List-Unsubscribe"]);
    }
    assert.match(bob.text, /^Hi there\n\nShop: https:\/\/example.com\/shop/);
  });

  test("with opens recorded, the first uploaded image counts them; without one, an invisible image", async () => {
    const withImage = await designed();
    const without = await designed({ root: { props: {} }, content: [{ type: "Text", props: { id: "hello", text: "<p>Hi</p>" } }] });
    for (const id of [withImage, without]) {
      await db.prepare("UPDATE campaigns SET track_opens = 1 WHERE id = ?").bind(id).run();
      await startCampaign(db, id, { at: T0, now: T0 });
    }
    const asked = [];
    const w = world();
    w.deps.openUrl = async (c) => (asked.push(c), `${BASE}/o/${c.subscriberId}${c.image ? `.${c.image}` : ""}`);
    for (let next = T0; next !== null; ) next = (await runBatch(w.deps, withImage)).next;
    const bob = w.sent.find((m) => m.to === "bob@example.com");
    assert.ok(bob.html.includes(`<img src="${BASE}/o/sb.${IMG}"`), "the person's own address, naming the image");
    assert.ok(!bob.html.includes('width="1" height="1"'));
    assert.ok(asked.every((c) => c.image === IMG));
    w.sent.length = 0;
    for (let next = T0; next !== null; ) next = (await runBatch(w.deps, without)).next;
    assert.match(w.sent.find((m) => m.to === "bob@example.com").html, /<img src="http:\/\/gentlemail\.test\/o\/sb" alt="" width="1" height="1"/);
  });

  test("a document the renderer refuses stops the campaign before anyone is sent anything", async () => {
    const id = await designed({ root: { props: {} }, content: [{ type: "Script", props: { id: "x" } }] });
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    const r = await runBatch(w.deps, id);
    assert.equal(r.next, null);
    assert.equal(w.sent.length, 0);
    const c = await campaign(id);
    assert.equal(c.status, "paused");
    assert.equal(c.stopped_reason, "no_content");
    const deps = { db, base: BASE, footer: w.deps.footer, send: async () => assert.fail("nothing is sent") };
    assert.deepEqual(await testSend(deps, id, ["me@example.com"], `${BASE}/campaigns/${id}`), { ok: false, reason: "no_content" });
  });

  test("a translation whose words can't be read stops the campaign: nobody gets it in the default's words", async () => {
    const id = await designed();
    await db.prepare("UPDATE campaign_versions SET words = '{not json' WHERE campaign_id = ? AND language = 'fr'").bind(id).run();
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    const r = await runBatch(w.deps, id);
    assert.equal(r.next, null);
    assert.equal(w.sent.length, 0);
    const c = await campaign(id);
    assert.equal(c.status, "paused");
    assert.equal(c.stopped_reason, "words_invalid");
  });

  test("a test send shows the design, in the default language", async () => {
    const id = await designed();
    const got = [];
    const deps = { db, base: BASE, footer: world().deps.footer, send: async (m) => (got.push(m), { ok: true, providerId: "x" }) };
    assert.equal((await testSend(deps, id, ["me@example.com"], `${BASE}/campaigns/${id}`)).ok, true);
    assert.match(got[0].html, /Hi there/);
    assert.match(got[0].html, /class="gm-col"/);
    assert.match(got[0].subject, /^\[Test\] Hello there/);
  });
});

describe("fixes from review: the engine", () => {
  test("resumed before its scheduled time, a campaign waits for that time again", async () => {
    const id = await draft();
    const at = T0 + 3 * 24 * 60 * MIN;
    await startCampaign(db, id, { at, now: T0 });
    assert.equal(await pauseCampaign(db, id, T0 + MIN), true);
    assert.equal(await resumeCampaign(db, id, T0 + 2 * MIN), at);
    const c = await campaign(id);
    assert.deepEqual([c.status, c.next_batch_at, c.scheduled_at], ["scheduled", at, at]);
    const w = world();
    w.clock = T0 + 3 * MIN;
    assert.equal((await runBatch(w.deps, id)).next, at, "an early alarm waits");
    assert.equal(w.sent.length, 0);
    // Paused after its time has come, it goes on right away.
    w.clock = at + MIN;
    await runBatch(w.deps, id);
    assert.equal(await pauseCampaign(db, id, at + 2 * MIN), true);
    assert.equal(await resumeCampaign(db, id, at + 3 * MIN), at + 3 * MIN);
    assert.equal((await campaign(id)).status, "sending");
    await cancelCampaign(db, id, at);
  });

  test("cancelled while a batch is throttled, nobody is left waiting", async () => {
    const id = await draft({ batch: 10 });
    await startCampaign(db, id, { at: T0, now: T0 });
    // The user cancels while the third email is being sent, and SES throttles it.
    const w = world({
      answer: async (_mail, i) => {
        if (i < 2) return { ok: true };
        await cancelCampaign(db, id, T0);
        return { ok: false, kind: "throttled", message: "slow down" };
      },
    });
    assert.equal((await runBatch(w.deps, id)).next, null);
    const counts = await statusCounts(id);
    assert.equal(counts.waiting, undefined, JSON.stringify(counts));
    assert.equal(counts.sending, undefined);
    assert.deepEqual(counts, { sent: 2, cancelled: 998 });
  });

  test("a test send has no unsubscribe headers, and an error while sending is an answer, not a crash", async () => {
    const id = await draft({ lists: ["small"] });
    const got = [];
    const deps = { db, base: BASE, footer: world().deps.footer, send: async (m) => (got.push(m), { ok: true, providerId: "x" }) };
    const r = await testSend(deps, id, ["me@example.com"], `${BASE}/campaigns/${id}`);
    assert.equal(r.ok, true);
    assert.equal(got[0].headers["List-Unsubscribe"], undefined);
    assert.equal(got[0].headers["List-Unsubscribe-Post"], undefined);
    assert.match(got[0].subject, /^\[Test\] /);
    const broken = await testSend({ ...deps, send: async () => { throw new Error("network down"); } }, id, ["me@example.com"], `${BASE}/campaigns/${id}`);
    assert.equal(broken.ok, true);
    assert.deepEqual(broken.results, [{ ok: false, kind: "unavailable", message: "network down" }]);
  });
});

describe("test values in a test send (PRD 37)", () => {
  test("the email is made with the values given, in their language's version when the campaign has it", async () => {
    const id = await draft({ lists: ["small"] });
    const got = [];
    const deps = { db, base: BASE, footer: world().deps.footer, send: async (m) => (got.push(m), { ok: true, providerId: "x" }) };
    await testSend(deps, id, ["me@example.com"], `${BASE}/campaigns/${id}`);
    assert.equal(got[0].subject, "[Test] Hello there", "without values, nobody's details");
    await testSend(deps, id, ["me@example.com"], `${BASE}/campaigns/${id}`, { first_name: "Dana", plan: "team" });
    assert.equal(got[1].subject, "[Test] Hello Dana");
    assert.equal(got[1].to, "me@example.com", "it still goes to the address given");
    await testSend(deps, id, ["me@example.com"], `${BASE}/campaigns/${id}`, { first_name: "Dana", language: "fr" });
    assert.equal(got[2].subject, "[Test] Bonjour Dana");
    await testSend(deps, id, ["me@example.com"], `${BASE}/campaigns/${id}`, { first_name: "Dana", language: "de" });
    assert.equal(got[3].subject, "[Test] Hello Dana", "a language it isn't written in: the default's");
  });
});

describe("fixes from review: replies", () => {
  test("a Reply-To mailbox with a + in its address still gets its replies", () => {
    assert.equal(taggedReplyTo("support+news@alpha.test", 7), "support+news+c7@alpha.test");
    assert.deepEqual(campaignTag("support+news+c7@alpha.test"), { base: "support+news@alpha.test", number: 7 });
    assert.deepEqual(campaignTag("hello+c42@alpha.test"), { base: "hello@alpha.test", number: 42 });
    assert.equal(campaignTag("support+news@alpha.test"), null);
  });

  test("someone answering a forwarded copy isn't counted as the subscriber, and isn't labelled with them", async () => {
    const id = await draft({ lists: ["small"] });
    await startCampaign(db, id, { at: T0, now: T0 });
    await runBatch(world().deps, id);
    await db.prepare("UPDATE campaign_sends SET provider_id = '0100fwd' WHERE campaign_id = ? AND subscriber_id = 'sa'").bind(id).run();
    // Bob replies to Anna's newsletter, forwarded to him.
    const m = await matchReply(db, { mailboxId: "mb1", ids: ["0100fwd@eu-west-1.amazonses.com"], number: null, from: "bob.friend@example.org" });
    assert.equal(m.campaignId, id);
    assert.equal(m.fromSubscriber, false);
    await db.prepare("INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, to_json, cc_json, bcc_json, subject, snippet, date, created_at) VALUES ('fw1', 'mb1', 'fw1', 'inbox', 'in', 'bob.friend@example.org', '[]', '[]', '[]', 'Re', '', ?, ?)").bind(T0, T0).run();
    assert.equal(await recordReply(db, "fw1", m, false, T0), false);
    assert.equal((await campaign(id)).replies, 0);
    assert.deepEqual(await db.prepare("SELECT campaign_id, campaign_subscriber_id FROM messages WHERE id = 'fw1'").first(), { campaign_id: id, campaign_subscriber_id: null });
    assert.equal(await db.prepare("SELECT replied_at FROM campaign_sends WHERE campaign_id = ? AND subscriber_id = 'sa'").bind(id).first("replied_at"), null);
    // Anna herself, answering the same email: counted.
    const anna = await matchReply(db, { mailboxId: "mb1", ids: ["0100fwd@eu-west-1.amazonses.com"], number: null, from: "Anna@Example.com" });
    assert.equal(anna.fromSubscriber, true);
  });

  test("SES's ids are found through an index", async () => {
    const plan = (await db.prepare("EXPLAIN QUERY PLAN SELECT 1 FROM campaign_sends WHERE provider_id IN ('a', 'b')").all()).results.map((r) => r.detail).join(" ");
    assert.match(plan, /campaign_sends_by_provider_id/);
  });
});

describe("replies", () => {
  test("the tag and automatic replies are recognised", () => {
    assert.deepEqual(campaignTag("Hello+c42@Alpha.test"), { base: "hello@alpha.test", number: 42 });
    assert.equal(campaignTag("hello+news@alpha.test"), null);
    assert.equal(campaignTag("hello@alpha.test"), null);
    assert.equal(isAutoReply([{ key: "auto-submitted", value: "auto-replied" }]), true);
    assert.equal(isAutoReply([{ key: "Auto-Submitted", value: "no" }]), false);
    assert.equal(isAutoReply([{ key: "precedence", value: "auto_reply" }]), true);
    assert.equal(isAutoReply([{ key: "x-autoreply", value: "yes" }]), true);
    assert.equal(isAutoReply([{ key: "subject", value: "Out of office" }]), false);
  });

  test("matched by the tag or the message it answers, in the Reply-To mailbox only; automatic ones aren't counted", async () => {
    const id = await draft({ lists: ["small"] });
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    await runBatch(w.deps, id);
    const { number: n } = await campaign(id);
    const msg = async (mid) =>
      db.prepare("INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, to_json, cc_json, bcc_json, subject, snippet, date, created_at) VALUES (?, 'mb1', ?, 'inbox', 'in', 'anna@example.com', '[]', '[]', '[]', 'Re', '', ?, ?)").bind(mid, mid, T0, T0).run();
    // By the tag, from Anna.
    const m1 = await matchReply(db, { mailboxId: "mb1", ids: [], number: n, from: "Anna@example.com" });
    assert.equal(m1.subscriberId, "sa");
    assert.equal(m1.campaignId, id);
    // By the message it answers (SES's id), without the tag.
    await db.prepare("UPDATE campaign_sends SET provider_id = '0100abc' WHERE campaign_id = ? AND subscriber_id = 'sb'").bind(id).run();
    const m2 = await matchReply(db, { mailboxId: "mb1", ids: ["0100abc@eu-west-1.amazonses.com"], number: null, from: "someone@else.test" });
    assert.equal(m2.subscriberId, "sb");
    // Another mailbox, or a stranger with the tag: nothing.
    assert.equal(await matchReply(db, { mailboxId: "mb2", ids: [], number: n, from: "anna@example.com" }), null);
    assert.equal(await matchReply(db, { mailboxId: "mb1", ids: [], number: n, from: "stranger@example.com" }), null);

    await msg("r1");
    await msg("r2");
    assert.equal(await recordReply(db, "r1", m1, false, T0), true);
    assert.equal(await recordReply(db, "r2", m1, true, T0), false, "an out-of-office isn't counted");
    assert.equal((await campaign(id)).replies, 1);
    const labelled = (await db.prepare("SELECT campaign_id, campaign_subscriber_id FROM messages WHERE id IN ('r1', 'r2')").all()).results;
    assert.ok(labelled.every((r) => r.campaign_id === id && r.campaign_subscriber_id === "sa"));
    assert.ok((await db.prepare("SELECT replied_at FROM campaign_sends WHERE campaign_id = ? AND subscriber_id = 'sa'").bind(id).first()).replied_at);
  });
});

/* ---------- Through the Worker ---------- */

async function call(name, args, session = CAMPAIGNER, headers = {}) {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`/campaigns?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/campaign-sending.ts#${name}`)}`, {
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

const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

describe("sending from the webmail", () => {
  const sesConnected = () =>
    db
      .prepare("INSERT INTO settings (key, value) VALUES ('ses_account', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(JSON.stringify({ region: "eu-west-1", keyEnd: "TEST", production: true, sendingEnabled: true, max24h: 50000, maxPerSecond: 14, sent24h: 0, checkedAt: T0 }))
      .run();

  test("someone without the Campaigns right, an API key and a signed-out visitor get nothing, and nothing changes", async () => {
    const id = await draft({ lists: ["small"] });
    for (const [fn, args] of [
      ["startCampaignAction", [id, null]],
      ["testSendAction", [id, "me@example.com"]],
      ["pauseCampaignAction", [id]],
      ["resumeCampaignAction", [id]],
      ["cancelCampaignAction", [id]],
    ]) {
      assert.equal((await call(fn, args, MEMBER)).status, 403, fn);
      assert.ok([303, 401].includes((await call(fn, args, null)).status), fn);
      assert.ok([303, 401].includes((await call(fn, args, null, { Authorization: `Bearer ${API_KEY}` })).status), fn);
    }
    assert.equal((await campaign(id)).status, "draft");
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM campaign_sends WHERE campaign_id = ?").bind(id).first("n"), 0);
  });

  test("without a Reply-To mailbox (or SES) a campaign can't be sent", async () => {
    const id = await draft({ lists: ["small"] });
    await db.prepare("UPDATE campaigns SET reply_mailbox_id = NULL WHERE id = ?").bind(id).run();
    await sesConnected();
    const r = await call("startCampaignAction", [id, null]);
    assert.equal(r.ok, false);
    assert.equal((await campaign(id)).status, "draft");
    await db.prepare("DELETE FROM settings WHERE key = 'ses_account'").run();
    await db.prepare("UPDATE campaigns SET reply_mailbox_id = 'mb1' WHERE id = ?").bind(id).run();
    assert.equal((await call("startCampaignAction", [id, null])).ok, false, "SES isn't connected");
    assert.equal((await campaign(id)).status, "draft");
  });

  test("Start hands the campaign to its Durable Object, whose alarm runs a batch through SES", async () => {
    const id = await draft({ lists: ["small"] });
    await sesConnected();
    const r = await call("startCampaignAction", [id, null]);
    assert.equal(r.ok, true, JSON.stringify(r));
    // No SES keys here (sendWithSes says not_connected): the batch stops the campaign without losing anyone.
    assert.ok(await until(async () => (await campaign(id)).stopped_reason === "not_connected"), "the alarm ran");
    assert.equal((await campaign(id)).status, "paused");
    assert.deepEqual(await statusCounts(id), { waiting: 3 });
    // Resume sets the alarm again; Cancel stops it for good.
    assert.equal((await call("resumeCampaignAction", [id])).ok, true);
    assert.ok(await until(async () => (await campaign(id)).status === "paused"));
    assert.equal((await call("cancelCampaignAction", [id])).ok, true);
    assert.deepEqual(await statusCounts(id), { cancelled: 3 });
    assert.equal((await call("startCampaignAction", [id, null])).ok, false, "only a draft starts");
    // The page shows its progress.
    const html = await (await request(`/campaigns/${id}`, { headers: { Cookie: `kb_session=${CAMPAIGNER}` } })).text();
    assert.match(html, /0 of 3 sent/);
  });

  test("a test send goes through SES to a few addresses, and says when SES isn't ready", async () => {
    const id = await draft({ lists: ["small"] });
    assert.equal((await call("testSendAction", [id, "not an address"])).ok, false);
    assert.equal((await call("testSendAction", [id, "a@x.test, b@x.test, c@x.test, d@x.test, e@x.test, f@x.test"])).ok, false);
    const r = await call("testSendAction", [id, "me@example.com"]);
    assert.equal(r.ok, false);
    assert.match(r.error, /Amazon SES/);
  });

  test("SES's daily quota counts what campaigns sent since SES last answered: used up, the campaign waits", async () => {
    // SES can't be asked (no keys here): its last answer said 2 left, and 2 have gone out since.
    const now = Date.now();
    await db
      .prepare("INSERT INTO settings (key, value) VALUES ('ses_account', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(JSON.stringify({ region: "eu-west-1", keyEnd: "TEST", production: true, sendingEnabled: true, max24h: 10, maxPerSecond: 14, sent24h: 8, checkedAt: now - MIN }))
      .run();
    const before = await draft({ lists: ["small"] });
    await startCampaign(db, before, { at: T0, now: T0 });
    await db.prepare("UPDATE campaign_sends SET status = 'sent', sent_at = ? WHERE campaign_id = ? AND subscriber_id IN ('sa', 'sb')").bind(now, before).run();
    await cancelCampaign(db, before, T0);
    const id = await draft({ lists: ["small"] });
    assert.equal((await call("startCampaignAction", [id, null])).ok, true);
    assert.ok(await until(async () => (await campaign(id)).next_batch_at > now + 30 * MIN), "it waits for the quota");
    assert.equal((await campaign(id)).status, "sending");
    assert.deepEqual(await statusCounts(id), { waiting: 3 }, "nobody was claimed");
    await call("cancelCampaignAction", [id]);
    await db.prepare("UPDATE campaign_sends SET sent_at = 0 WHERE campaign_id = ?").bind(before).run();
  });

  test("the campaign page lists replies only from mailboxes the viewer can open", async () => {
    await sesConnected();
    const id = await draft({ lists: ["small"] });
    // Its replies go to other@, which the campaigner can't open.
    await db.prepare("UPDATE campaigns SET reply_mailbox_id = 'mb2' WHERE id = ?").bind(id).run();
    await startCampaign(db, id, { at: T0, now: T0 });
    await db.prepare("INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, from_name, to_json, cc_json, bcc_json, subject, snippet, date, created_at, campaign_id, campaign_subscriber_id) VALUES ('secret1', 'mb2', 'secret1', 'inbox', 'in', 'anna@example.com', 'Anna', '[]', '[]', '[]', 'Private matter', '', ?, ?, ?, 'sa')").bind(T0, T0, id).run();
    const page = async (session) => (await request(`/campaigns/${id}`, { headers: { Cookie: `kb_session=${session}` } })).text();
    assert.doesNotMatch(await page(CAMPAIGNER), /Private matter|secret1/);
    assert.match(await page(ADMIN), /Private matter/, "an admin, who can open it, sees it");
    await cancelCampaign(db, id, T0);
  });

  test("the cron wakes a campaign whose alarm was lost, and tidies people left claimed in a cancelled one", async () => {
    await sesConnected();
    const id = await draft({ lists: ["small"] });
    // Started, but its Durable Object never got the alarm (an outage): due an hour ago.
    await startCampaign(db, id, { at: T0, now: T0 });
    await db.prepare("UPDATE campaigns SET next_batch_at = ? WHERE id = ?").bind(Date.now() - 3600e3, id).run();
    const gone = await draft({ lists: ["small"] });
    await startCampaign(db, gone, { at: T0, now: T0 });
    await db.prepare("UPDATE campaign_sends SET status = 'sending', claimed_at = ? WHERE campaign_id = ? AND subscriber_id = 'sa'").bind(Date.now() - 3600e3, gone).run();
    await db.prepare("UPDATE campaigns SET status = 'cancelled', next_batch_at = NULL WHERE id = ?").bind(gone).run();
    // A cron run on a 5-minute mark just past (not on the hour, which also looks for updates).
    let mark = Math.floor(Date.now() / (5 * MIN)) * 5 * MIN;
    if (new Date(mark).getUTCMinutes() === 0) mark -= 5 * MIN;
    const at = new Date(mark);
    const worker = await mf.getWorker();
    await worker.scheduled({ cron: "* * * * *", scheduledTime: at });
    // Its batch ran (and stopped: SES can't send here).
    assert.ok(await until(async () => (await campaign(id)).stopped_reason === "not_connected"), "the alarm was set again");
    assert.equal(await db.prepare("SELECT status FROM campaign_sends WHERE campaign_id = ? AND subscriber_id = 'sa'").bind(gone).first("status"), "unknown");
    await cancelCampaign(db, id, T0);
  });

  test("a scheduled start waits; the campaign page shows when", async () => {
    const id = await draft({ lists: ["small"] });
    await sesConnected();
    const at = Date.now() + 3 * 3600e3;
    assert.equal((await call("startCampaignAction", [id, at])).ok, true);
    const c = await campaign(id);
    assert.equal(c.status, "scheduled");
    assert.equal(c.scheduled_at, at);
    assert.equal((await call("pauseCampaignAction", [id])).ok, true);
    assert.equal((await campaign(id)).status, "paused");
    // Resumed before its time, it's scheduled for that time again.
    const r = await call("resumeCampaignAction", [id]);
    assert.match(r.message, /starts at the time you chose/);
    assert.deepEqual([(await campaign(id)).status, (await campaign(id)).next_batch_at], ["scheduled", at]);
    await call("cancelCampaignAction", [id]);
  });
});

describe("Liquid in campaigns (PRD 37, phase 2)", () => {
  beforeEach(() => setPace('{"pace":{"batchSize":50,"intervalMinutes":15},"limits":{"maxBatch":100,"minInterval":1}}'));
  const t = Date.UTC(2026, 11, 1);
  before(async () => {
    const people = [
      ["lq1", "pro@example.com", "Ines", "fr", { plan: "pro", city: "Lyon", total: "42.5" }],
      ["lq2", "free@example.com", "", null, { plan: "free", city: "" }],
      ["lq3", "huge@example.com", "Hugo", null, { plan: "free", blob: "x".repeat(200_000) }],
    ];
    await db.batch([
      db.prepare("INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('liq', 'Liquid', '', 0, ?, ?)").bind(t, t),
      ...["plan", "city", "total", "blob"].map((k, i) => db.prepare("INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('liq', ?, ?, 'text', ?)").bind(k, k, i)),
      ...people.flatMap(([id, email, name, language, fields]) => [
        db.prepare("INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?, ?, ?)").bind(id, email, name, language, JSON.stringify(fields), t, t),
        db.prepare("INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at) VALUES ('liq', ?, 'subscribed', 'manual', ?, ?, ?)").bind(id, t, t, t),
      ]),
    ]);
  });
  const liquidDraft = async (html, { subject = "News", fr = "" } = {}) => {
    const id = await draft({ lists: ["liq"], fr: !!fr });
    await db.prepare("UPDATE campaign_versions SET subject = ?, html = ?, text = 'x' WHERE campaign_id = ? AND language = 'en'").bind(subject, html, id).run();
    if (fr) await db.prepare("UPDATE campaign_versions SET subject = ?, html = ? WHERE campaign_id = ? AND language = 'fr'").bind(subject, fr, id).run();
    return id;
  };

  test("each person gets their own version: conditions, filters and the version's language", async () => {
    const id = await liquidDraft(
      '<p>{% if plan == "pro" %}Thanks for being Pro, {{ first_name | upcase }}{% else %}Try Pro{% endif %}{% if city %} in {{ city }}{% endif %}.</p>',
      { subject: '{% if plan == "pro" %}Your Pro news{% else %}News{% endif %}', fr: "<p>{{ total | money: 'EUR' }}</p>" },
    );
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    for (let next = T0; next !== null; ) next = (await runBatch(w.deps, id)).next;
    const pro = w.sent.find((m) => m.to === "pro@example.com");
    const free = w.sent.find((m) => m.to === "free@example.com");
    assert.equal(pro.subject, "Your Pro news");
    assert.match(pro.html, /42,50\u00a0€/, "money in the French version's way");
    assert.equal(free.subject, "News");
    assert.match(free.html, /Try Pro\.<\/p>/, "an empty city is false: nothing about it");
    for (const m of w.sent) assert.ok(!/\{[{%]|[%}]\}/.test(m.subject + m.html + m.text), m.to);
  });

  test("a person whose data would make too big an email is skipped with the reason; the others get theirs", async () => {
    const id = await liquidDraft("<p>Hi {{ first_name }}{% for i in (1..60) %}{{ blob }}{% endfor %}</p>");
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    let failed = 0;
    for (let next = T0; next !== null; ) {
      const r = await runBatch(w.deps, id);
      failed += r.failed;
      next = r.next;
    }
    assert.equal(failed, 1);
    assert.deepEqual(w.sent.map((m) => m.to).sort(), ["free@example.com", "pro@example.com"]);
    const row = await db.prepare("SELECT status, error FROM campaign_sends WHERE campaign_id = ? AND subscriber_id = 'lq3'").bind(id).first();
    assert.equal(row.status, "failed");
    assert.match(row.error, /too_big/);
  });

  test("a mistake in its Liquid stops the send, and nothing changes until it's fixed", async () => {
    await db
      .prepare("INSERT INTO settings (key, value) VALUES ('ses_account', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(JSON.stringify({ region: "eu-west-1", keyEnd: "TEST", production: true, sendingEnabled: true, max24h: 50000, maxPerSecond: 14, sent24h: 0, checkedAt: T0 }))
      .run();
    for (const html of ["<p>{% if plan %}Pro</p>", "<p>{{ plan | shout }}</p>", "<p>{% if plna == 'pro' %}x{% endif %}</p>"]) {
      const id = await liquidDraft(html);
      const r = await call("startCampaignAction", [id, null]);
      assert.equal(r.ok, false, html);
      assert.equal((await campaign(id)).status, "draft", html);
    }
    const ok = await liquidDraft("<p>{% if plan == 'pro' %}Pro{% endif %}</p>");
    const r = await call("startCampaignAction", [ok, null]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.notEqual((await campaign(ok)).status, "draft");
  });

  test("a designed campaign whose translation can't be read can't be started", async () => {
    const id = await liquidDraft("<p>x</p>", { fr: "<p>y</p>" });
    await db.prepare("UPDATE campaigns SET document = ? WHERE id = ?").bind(JSON.stringify({ root: { props: {} }, content: [{ type: "Text", props: { id: "t", text: "<p>Hi</p>" } }] }), id).run();
    await db.prepare("UPDATE campaign_versions SET words = '{not json' WHERE campaign_id = ? AND language = 'fr'").bind(id).run();
    const r = await call("startCampaignAction", [id, null]);
    assert.equal(r.ok, false);
    assert.equal((await campaign(id)).status, "draft");
    await db.prepare("UPDATE campaign_versions SET words = '{}' WHERE campaign_id = ? AND language = 'fr'").bind(id).run();
    const fixed = await call("startCampaignAction", [id, null]);
    assert.equal(fixed.ok, true, JSON.stringify(fixed));
  });

  // Logic as blocks (PRD 37, amended): the engine sends each person the blocks their branch, their items and their
  // Show if give them, and an unfinished condition stops the send like a Liquid mistake.
  const designDraft = async (content) => {
    const id = await liquidDraft("<p>x</p>");
    await db.prepare("UPDATE campaigns SET document = ? WHERE id = ?").bind(JSON.stringify({ root: { props: {} }, content }), id).run();
    return id;
  };
  const para = (id, text) => ({ type: "Text", props: { id, text: `<p>${text}</p>` } });

  test("logic blocks: each person gets their branch, their items and the blocks shown to them", async () => {
    const id = await designDraft([
      {
        type: "If",
        props: {
          id: "by-plan",
          branches: [
            { id: "pro", when: { match: "all", rules: [{ field: "plan", op: "is", value: "pro" }] }, content: [para("pro-t", "PRO BRANCH for {{ first_name }}")] },
            { id: "rest", else: true, content: [para("rest-t", "FREE BRANCH")] },
          ],
        },
      },
      { type: "Repeat", props: { id: "rep", list: "tags", as: "tag", branches: [{ id: "each", content: [para("tag-t", "TAG {{ forloop.index }}={{ tag }}")] }, { id: "none", else: true, content: [para("none-t", "NO TAGS")] }] } },
      { type: "Text", props: { id: "lyon", text: "<p>LYON ONLY</p>", when: { match: "all", rules: [{ field: "city", op: "is", value: "Lyon" }] } } },
    ]);
    await db.prepare("UPDATE subscribers SET fields = json_set(fields, '$.tags', json('[\"a\",\"b<\"]')) WHERE id = 'lq1'").run();
    await startCampaign(db, id, { at: T0, now: T0 });
    const w = world();
    for (let next = T0; next !== null; ) next = (await runBatch(w.deps, id)).next;
    const pro = w.sent.find((m) => m.to === "pro@example.com");
    const free = w.sent.find((m) => m.to === "free@example.com");
    assert.ok(pro.html.includes("PRO BRANCH for Ines") && !pro.html.includes("FREE BRANCH"));
    assert.ok(pro.html.includes("TAG 1=a") && pro.html.includes("TAG 2=b&lt;"), "each item, escaped");
    assert.ok(pro.html.includes("LYON ONLY") && pro.text.includes("TAG 2=b<"));
    assert.ok(free.html.includes("FREE BRANCH") && free.html.includes("NO TAGS") && !free.html.includes("LYON ONLY"));
    for (const m of w.sent) assert.ok(!m.html.includes("data-branch"), "no builder marks in mail");
  });

  test("opens are counted with the first uploaded image drawn for each person, or the pixel when none is", async () => {
    const A = "a0000000-0000-4000-8000-00000000000a";
    const B = "b0000000-0000-4000-8000-00000000000b";
    const pro = { match: "all", rules: [{ field: "plan", op: "is", value: "pro" }] };
    const branchOnly = [{ type: "If", props: { id: "pro-img", branches: [{ id: "p", when: pro, content: [{ type: "Image", props: { id: "ia", src: A, alt: "A" } }] }] } }];
    const both = [...branchOnly, { type: "Image", props: { id: "ib", src: B, alt: "B" } }];
    const run = async (content) => {
      const id = await designDraft(content);
      await db.prepare("UPDATE campaigns SET track_opens = 1 WHERE id = ?").bind(id).run();
      await startCampaign(db, id, { at: T0, now: T0 });
      const w = world();
      w.deps.openUrl = async (c) => `${BASE}/o/${c.subscriberId}${c.image ? `.${c.image}` : ""}`;
      for (let next = T0; next !== null; ) next = (await runBatch(w.deps, id)).next;
      return (to) => w.sent.find((m) => m.to === to).html;
    };
    let html = await run(both);
    assert.ok(html("pro@example.com").includes(`<img src="${BASE}/o/lq1.${A}"`), "Pro: A, signed for A");
    assert.ok(html("pro@example.com").includes(`/campaign-image/`) && !html("pro@example.com").includes('width="1" height="1"'));
    assert.ok(html("free@example.com").includes(`<img src="${BASE}/o/lq2.${B}"`), "not Pro: B, signed for B, not A");
    assert.ok(!html("free@example.com").includes(A));
    html = await run(branchOnly);
    assert.match(html("free@example.com"), new RegExp(`<img src="${BASE}/o/lq2" alt="" width="1" height="1"`), "no image drawn: the pixel");
    assert.ok(!html("free@example.com").includes(".open.gentlemail.invalid") && !html("free@example.com").includes("gentlemail.invalid"));
  });

  test("logic blocks: an unfinished condition or a field nobody has stops the send", async () => {
    for (const when of [{ match: "all", rules: [{ field: "plan", op: "is", value: "" }] }, { match: "all", rules: [{ field: "shoe", op: "not_empty" }] }]) {
      const id = await designDraft([{ type: "If", props: { id: "i", branches: [{ id: "b", when, content: [para("t", "x")] }] } }]);
      const r = await call("startCampaignAction", [id, null]);
      assert.equal(r.ok, false, JSON.stringify(when));
      assert.equal((await campaign(id)).status, "draft");
    }
  });
});

describe("fixes from review: a test send in another language", () => {
  test("its footer and its View in browser link are in the language it was sent in", async () => {
    const id = await draft({ lists: ["small"] });
    const doc = { root: { props: { viewOnline: true } }, content: [{ type: "Text", props: { id: "t1", text: "<p>Hi</p>" } }] };
    await db.prepare("UPDATE campaigns SET document = ? WHERE id = ?").bind(JSON.stringify(doc), id).run();
    const got = [];
    const views = [];
    const deps = {
      db,
      base: BASE,
      footer: world().deps.footer,
      send: async (m) => (got.push(m), { ok: true, providerId: "x" }),
      viewUrl: async (c) => (views.push(c.subscriberId), `${BASE}/v/${c.subscriberId}`),
    };
    await testSend(deps, id, ["me@example.com"], `${BASE}/campaigns/${id}`, { first_name: "Dana", language: "fr" });
    assert.match(got[0].text, /FR: you subscribed/);
    assert.deepEqual(views, ["test:fr"]);
    await testSend(deps, id, ["me@example.com"], `${BASE}/campaigns/${id}`);
    assert.match(got[1].text, /EN: you subscribed/);
    assert.deepEqual(views, ["test:fr", "test"], "the default's link is as it always was");

    const viewDeps = { db, base: BASE, footer: world().deps.footer, eventUrl: async () => "#", unsubscribeUrl: async () => "#" };
    const fr = await webVersion(viewDeps, { campaignId: id, subscriberId: "test:fr" });
    assert.match(fr.subject, /^Bonjour/);
    assert.match(fr.text, /FR: you subscribed/);
    assert.match((await webVersion(viewDeps, { campaignId: id, subscriberId: "test" })).subject, /^Hello/);
    assert.equal(await webVersion(viewDeps, { campaignId: id, subscriberId: "test:de" }), null, "a version it doesn't have");
    assert.equal(await webVersion(viewDeps, { campaignId: id, subscriberId: "test:<x>" }), null);
  });
});

describe("fixes from review: each person's fields", () => {
  /** The database, counting the queries made through it. */
  const counted = () => {
    const c = { n: 0 };
    c.db = new Proxy(db, { get: (t, k) => (k === "prepare" ? (sql) => (c.n++, t.prepare(sql)) : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
    return c;
  };

  test("fields are read in a few queries, not one per person: their sizes, then groups that fit in memory", async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `p${String(i + 1).padStart(4, "0")}`);
    const small = counted();
    const read = await fieldsReader(small.db, ids);
    for (const id of ids) assert.equal(await read(id), "{}");
    assert.equal(small.n, 2, "50 small people: their sizes, then one group");

    const heavy = ids.slice(0, 10);
    const value = "h".repeat(1_900_000);
    for (const id of heavy) await db.prepare("UPDATE subscribers SET fields = ? WHERE id = ?").bind(JSON.stringify({ orders: value }), id).run();
    try {
      const big = counted();
      const readBig = await fieldsReader(big.db, heavy);
      for (const id of heavy) assert.equal(JSON.parse(await readBig(id)).orders.length, 1_900_000);
      const perGroup = Math.floor(FIELDS_GROUP_BYTES / 1_900_000);
      assert.equal(big.n, 1 + Math.ceil(10 / perGroup), `10 people of 1.9 MB: groups of ${perGroup}`);
      assert.equal(await readBig("nobody"), "{}");
    } finally {
      for (const id of heavy) await db.prepare("UPDATE subscribers SET fields = '{}' WHERE id = ?").bind(id).run();
    }
  });

  test("the engine fills each person's own fields, read one person at a time", async () => {
    await setPace('{"pace":{"batchSize":50,"intervalMinutes":15},"limits":{"maxBatch":100,"minInterval":1}}');
    await db.prepare("UPDATE subscribers SET fields = ? WHERE id = 'sa'").bind(JSON.stringify({ company: "Acme", orders: "o".repeat(500_000) })).run();
    await db.prepare("UPDATE subscribers SET fields = ? WHERE id = 'sb'").bind(JSON.stringify({ company: "Bolt" })).run();
    try {
      const id = await draft({ lists: ["small"], fr: false });
      await db.prepare("UPDATE campaign_versions SET html = '<p>At {{company}}</p>', text = 'At {{company}}' WHERE campaign_id = ?").bind(id).run();
      assert.equal((await startCampaign(db, id, { at: T0, now: T0 })).ok, true);
      const w = world();
      await runBatch(w.deps, id);
      const to = Object.fromEntries(w.sent.map((m) => [m.to, m.text]));
      assert.match(to["anna@example.com"], /At Acme/);
      assert.match(to["bob@example.com"], /At Bolt/);
      assert.doesNotMatch(to["person0001@example.com"], /Acme|Bolt/);
    } finally {
      await db.prepare("UPDATE subscribers SET fields = '{}' WHERE id IN ('sa', 'sb')").run();
    }
  });
});
