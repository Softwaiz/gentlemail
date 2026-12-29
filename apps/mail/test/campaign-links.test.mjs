/*
 * The public links of designed campaign emails (PRD 36, phase 5): View in browser (/v/<token>) and an Event block's
 * calendar file (/e/<token>.ics). The engine runs against the Worker's database with a fake Send and tokens signed as
 * the Worker signs them; /v/ and /e/ are the Worker's. A link opens only its own email or event: a made-up, changed or
 * other kind of token, another person, someone it wasn't sent to, or a deleted campaign gets nothing.
 */
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { BASE, startWorker } from "./harness.mjs";
import { runBatch, startCampaign } from "../src/lib/campaigns/engine.ts";

let mf, db, request;
const KEY = "campaign-links-test-key-0123456789abcdef";
const T0 = Date.UTC(2026, 11, 5, 9, 0);

before(async () => {
  const t = Date.now();
  ({ mf, db, request } = await startWorker(
    [
      `INSERT INTO domains (id, name, active, created_at) VALUES ('d1', 'alpha.test', 1, ${t});`,
      `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mb1', 'hello@alpha.test', 'Hello', 1, ${t});`,
      `INSERT INTO senders (id, email, name, domain, status, created_at, updated_at) VALUES ('s1', 'news@news.alpha.test', 'Alpha news', 'news.alpha.test', 'verified', ${t}, ${t});`,
      `INSERT INTO settings (key, value) VALUES ('campaign_postal_address', '1 Main Street');`,
      `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('news', 'Newsletter', '', 0, ${t}, ${t});`,
      `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at) VALUES ('sa', 'ana@example.com', 'Ana', '', NULL, '{}', ${t}, ${t});`,
      `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at) VALUES ('sb', 'ben@example.com', 'Ben', '', 'fr', '{}', ${t}, ${t});`,
      `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at) VALUES ('sz', 'zoe@example.com', 'Zoe', '', NULL, '{}', ${t}, ${t});`,
      ...["sa", "sb"].map((id) => `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at) VALUES ('news', '${id}', 'subscribed', 'manual', ${t}, ${t}, ${t});`),
    ].join("\n"),
    { bindings: { SETTINGS_KEY: KEY } },
  ));
});
after(() => mf?.dispose());

/* Tokens signed as src/lib/lists/links.ts signs them, with the same key. */
const enc = new TextEncoder();
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
async function hmac() {
  const base = await webcrypto.subtle.importKey("raw", enc.encode(KEY), "HKDF", false, ["deriveKey"]);
  return webcrypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: enc.encode("gentlemail list links") }, base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
}
async function sign(parts) {
  const body = b64url(enc.encode(parts.map((x) => x.replace(/%/g, "%25").replace(/\./g, "%2E")).join(".")));
  return `${body}.${b64url(new Uint8Array(await webcrypto.subtle.sign("HMAC", await hmac(), enc.encode(body))))}`;
}
const viewToken = (campaignId, subscriberId) => sign(["view", campaignId, subscriberId]);
const eventToken = (campaignId, blockId, language) => sign(["event", campaignId, blockId, language]);

const design = (viewOnline = true) => ({
  root: { props: { viewOnline } },
  content: [
    { type: "Text", props: { id: "t1", text: "<p>Hello {{first_name}}</p>" } },
    {
      type: "Event",
      props: { id: "ev.1", heading: "Open house", start: "2027-01-15T18:00", end: "2027-01-15T20:00", timezone: "Europe/Paris", location: "12 rue des Copeaux, Lyon", details: "Wine; cheese, and chairs", label: "Add to calendar" },
    },
  ],
});

/** A designed draft to the newsletter, in English and French, written directly. */
async function draft(doc = design()) {
  const id = crypto.randomUUID();
  await db.batch([
    db
      .prepare(
        `INSERT INTO campaigns (id, number, name, sender_id, reply_mailbox_id, default_language, header_image, track_opens, created_at, updated_at, document)
         VALUES (?, ?, 'Links', 's1', 'mb1', 'en', '', 0, ?, ?, ?)`,
      )
      .bind(id, Math.floor(Math.random() * 1e9), T0, T0, JSON.stringify(doc)),
    db.prepare("INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at) VALUES (?, 'en', 'December', '', '', '', '', '', ?)").bind(id, T0),
    db
      .prepare("INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at, words) VALUES (?, 'fr', 'Décembre', '', '', '', '', '', ?, ?)")
      .bind(id, T0, JSON.stringify({ t1: { text: "<p>Bonjour {{first_name}}</p>" }, "ev.1": { heading: "Portes ouvertes", details: "Vin et fromage" } })),
    db.prepare("INSERT INTO campaign_lists (campaign_id, list_id) VALUES (?, 'news')").bind(id),
  ]);
  return id;
}

/** Sends a campaign to everyone with a fake Send, with links signed as the Worker signs them; returns what was sent. */
async function send(id) {
  await startCampaign(db, id, { at: T0, now: T0 });
  const sent = [];
  const deps = {
    db,
    now: () => T0,
    sleep: async () => {},
    send: async (mail) => (sent.push(mail), { ok: true, providerId: `ses-${sent.length}` }),
    base: BASE,
    openUrl: async () => "",
    unsubscribeUrl: async (c) => `${BASE}/u/${c.subscriberId}`,
    viewUrl: async (c) => `${BASE}/v/${await viewToken(c.campaignId, c.subscriberId)}`,
    eventUrl: async (c) => `${BASE}/e/${await eventToken(c.campaignId, c.blockId, c.language)}.ics`,
    footer: () => ({ reason: "You subscribed.", sender: "Alpha", address: "1 Main Street", unsubscribeLabel: "Unsubscribe", unsubscribeUrl: "#", viewLabel: "View it in your browser" }),
    ses: async () => ({ maxPerSecond: 14, remaining24h: 1000 }),
  };
  for (let next = T0; next !== null; ) next = (await runBatch(deps, id)).next;
  return sent;
}

const linkIn = (html, kind) => html.match(new RegExp(`href="http://gentlemail\\.test(/${kind}/[^"]+)"`))?.[1];

describe("View in browser", () => {
  test("each email links to its own web version, which shows that person's email and counts nothing", async () => {
    const id = await draft();
    const sent = await send(id);
    const ana = sent.find((m) => m.to === "ana@example.com");
    const ben = sent.find((m) => m.to === "ben@example.com");
    const anaPath = linkIn(ana.html, "v");
    const benPath = linkIn(ben.html, "v");
    assert.ok(anaPath && benPath && anaPath !== benPath, "a link of their own");
    assert.match(ana.text, /View it in your browser: http/);

    const page = await request(anaPath);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy"), /default-src 'none'/);
    assert.match(page.headers.get("x-robots-tag"), /noindex/);
    assert.equal(page.headers.get("set-cookie"), null);
    const html = await page.text();
    assert.match(html, /Hello Ana/);
    assert.match(html, /<title>December<\/title>/);
    assert.doesNotMatch(html, /Ben/);
    const french = await (await request(benPath)).text();
    assert.match(french, /Bonjour Ben/, "their version");
    assert.match(french, /Portes ouvertes/);
  });

  test("off unless the design asks for it", async () => {
    const id = await draft(design(false));
    const [m] = await send(id);
    assert.equal(linkIn(m.html, "v"), undefined);
    assert.doesNotMatch(m.text, /View it in your browser/);
  });

  test("a made-up, changed or other kind of token, someone it wasn't sent to, a draft and a deleted campaign get nothing", async () => {
    const id = await draft();
    await send(id);
    const good = await viewToken(id, "sa");
    const [body, sig] = good.split(".");
    const notSent = await draft();
    const gone = await draft();
    await send(gone);
    const goneToken = await viewToken(gone, "sa");
    await db.prepare("DELETE FROM campaigns WHERE id = ?").bind(gone).run();
    for (const path of [
      `/v/${body}.${sig.slice(0, -2)}AA`,
      `/v/${await viewToken(id, "sb").then((x) => x.split(".")[0])}.${sig}`,
      `/v/${await viewToken(id, "sz")}`, // never sent to them
      `/v/${await viewToken(notSent, "sa")}`, // still a draft: nobody got it
      `/v/${await sign(["unsubscribe", "sa", "news", id])}`,
      `/v/${await eventToken(id, "ev.1", "en")}`,
      `/v/${goneToken}`,
      "/v/nonsense",
    ]) {
      const r = await request(path);
      assert.equal(r.status, 404, path);
      assert.doesNotMatch(await r.text(), /Ana|Hello/);
    }
  });

  test("a test send's link shows it with no one's details", async () => {
    const id = await draft();
    const r = await request(`/v/${await viewToken(id, "test")}`);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /Hello/);
    assert.doesNotMatch(html, /Ana|Ben/);
  });
});

describe("Event block", () => {
  test("the email shows the event in the person's language, with a calendar link to its own .ics", async () => {
    const id = await draft();
    const sent = await send(id);
    const ana = sent.find((m) => m.to === "ana@example.com");
    const ben = sent.find((m) => m.to === "ben@example.com");
    assert.match(ana.html, /Open house/);
    assert.match(ana.html, /Friday, 15 January 2027, 18:00 – 20:00/);
    assert.match(ben.html, /vendredi 15 janvier 2027/);
    const path = linkIn(ana.html, "e");
    assert.ok(path?.endsWith(".ics"));
    const r = await request(path);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /text\/calendar/);
    const ics = await r.text();
    assert.match(ics, /BEGIN:VEVENT/);
    assert.match(ics, /DTSTART:20270115T170000Z/, "18:00 in Paris is 17:00 UTC in January");
    assert.match(ics, /DTEND:20270115T190000Z/);
    assert.match(ics, /SUMMARY:Open house/);
    assert.match(ics, /DESCRIPTION:Wine\\; cheese\\, and chairs/, "escaped");
    assert.match(ics, new RegExp(`UID:${id}-ev\\.1@gentlemail`));
    const french = await (await request(linkIn(ben.html, "e"))).text();
    assert.match(french, /SUMMARY:Portes ouvertes/);
  });

  test("a changed token, another campaign's block, or a deleted campaign gets nothing", async () => {
    const id = await draft();
    const other = await draft();
    const good = await eventToken(id, "ev.1", "en");
    assert.equal((await request(`/e/${good}.ics`)).status, 200);
    const [body, sig] = good.split(".");
    for (const path of [
      `/e/${body}.${sig.slice(0, -2)}AA.ics`,
      `/e/${await eventToken(id, "t1", "en")}.ics`, // a block that isn't an event
      `/e/${await eventToken(id, "nope", "en")}.ics`,
      `/e/${(await eventToken(other, "ev.1", "en")).split(".")[0]}.${sig}.ics`,
      `/e/${await viewToken(id, "sa")}.ics`,
    ])
      assert.equal((await request(path)).status, 404, path);
    await db.prepare("DELETE FROM campaigns WHERE id = ?").bind(id).run();
    assert.equal((await request(`/e/${good}.ics`)).status, 404);
  });
});

describe("fixes from review: the calendar file and Liquid", () => {
  test("its title, place and details are filled as for no one: a variable's default shows, Liquid never does", async () => {
    const doc = design();
    doc.content[1].props = { ...doc.content[1].props, heading: 'Dinner for {{ first_name | "friends" }}', location: "{% if city %}{{ city }}{% endif %}Lyon", details: "See you {{ first_name }}!" };
    const id = await draft(doc);
    await db.prepare("UPDATE campaign_versions SET words = '{}' WHERE campaign_id = ? AND language = 'fr'").bind(id).run();
    const ics = await (await request(`/e/${await eventToken(id, "ev.1", "en")}.ics`)).text();
    assert.match(ics, /SUMMARY:Dinner for friends/);
    assert.match(ics, /LOCATION:Lyon/);
    assert.match(ics, /DESCRIPTION:See you !/);
    assert.doesNotMatch(ics, /\{\{|\{%/);
  });
});
