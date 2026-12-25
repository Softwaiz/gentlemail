/*
 * The email builder's saves (PRD 36, phase 2b): a draft's design and its words, its images, and who may change them.
 * Calls the server functions as the builder does, and reads the database and the bucket.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

let mf, db, request;
const ADMIN = "session-design-admin";
const CAMPAIGNER = "session-design-campaigner"; // the Campaigns right
const MEMBER = "session-design-member"; // no Campaigns right
const API_KEY = `gm_test_design_${"k".repeat(24)}`;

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
      `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at) VALUES ('k1', 'k1', 'gm_test', ${q(sha256(API_KEY))}, '', ${t});`,
    ].join("\n"),
  ));
});
after(() => mf?.dispose());

async function call(name, args, session = CAMPAIGNER, headers = {}) {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`/campaigns?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/campaigns.ts#${name}`)}`, {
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

const form = (fields) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};
const png = (extra = 0) => {
  const b = new Uint8Array(33 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 88, 0, 0, 0, 200]);
  return new File([b], "photo.png", { type: "image/png" });
};
const row = async (id) => db.prepare("SELECT document, status FROM campaigns WHERE id = ?").bind(id).first();
const wordsOf = async (id, language) => (await db.prepare("SELECT words FROM campaign_versions WHERE campaign_id = ? AND language = ?").bind(id, language).first())?.words;

async function newCampaign(name = "Designed") {
  const r = await call("createCampaignAction", [form({ name, template: "blank" })]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const id = r.redirect.split("/").pop().split("?")[0];
  // A French version too, as the editor adds one.
  await db.prepare("INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at) VALUES (?, 'fr', 'Salut', '', '', '', '', '', 0)").bind(id).run();
  return id;
}

const design = (text = "<p>Hello {{first_name}}</p>", extra = []) => ({
  root: { props: { background: "#f4f4f2" } },
  content: [{ type: "Text", props: { id: "t1", text } }, { type: "Button", props: { id: "b1", label: "Shop", href: "https://example.com/shop" } }, ...extra],
});

describe("saving a design", () => {
  test("a member without the Campaigns right, an API key and a signed-out visitor get nothing, and nothing changes", async () => {
    const id = await newCampaign("Guarded design");
    const attempts = [
      ["saveCampaignDesignQuery", [{ id, document: design() }]],
      ["uploadCampaignImageQuery", [form({ id, image: png() })]],
    ];
    for (const [fn, args] of attempts) {
      assert.equal((await call(fn, args, MEMBER)).status, 403, `member: ${fn}`);
      assert.ok([303, 401].includes((await call(fn, args, null)).status), `signed out: ${fn}`);
      assert.ok([303, 401].includes((await call(fn, args, null, { Authorization: `Bearer ${API_KEY}` })).status), `API key: ${fn}`);
    }
    assert.equal((await row(id)).document, null);
    assert.equal((await (await mf.getR2Bucket("MAIL_BUCKET")).list({ prefix: `campaigns/${id}/` })).objects.length, 0, "no image stored");
  });

  test("the design is saved cleaned, with each language's words; a language it isn't written in is ignored", async () => {
    const id = await newCampaign();
    const r = await call("saveCampaignDesignQuery", [
      {
        id,
        document: design('<p>Hi <script>alert(1)</script><strong onclick="x">there</strong></p>'),
        words: { fr: { t1: { text: "<p>Salut<img src=x onerror=alert(1)></p>" }, b1: { label: "Acheter" } }, de: { t1: { text: "<p>Hallo</p>" } } },
      },
    ]);
    assert.equal(r.ok, true, JSON.stringify(r));
    const saved = JSON.parse((await row(id)).document);
    const text = saved.content[0].props.text;
    assert.ok(!/script|onclick|alert/.test(text), text);
    assert.match(text, /<strong>there<\/strong>/);
    assert.equal(saved.root.props.background, "#f4f4f2");
    assert.equal(saved.content[1].props.size, "md", "settings filled in");
    const fr = JSON.parse(await wordsOf(id, "fr"));
    assert.equal(fr.b1.label, "Acheter");
    assert.ok(!/onerror|<img/.test(fr.t1.text), fr.t1.text);
    assert.equal(await wordsOf(id, "en"), null, "the default language's words are the document's");
    assert.equal(await wordsOf(id, "de"), undefined, "no German version was made");
    // Anyone with the right may change it: campaigns are shared.
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: design("<p>By Ada</p>") }], ADMIN)).ok, true);
  });

  test("a design it doesn't know, one too big, or a campaign that started is refused, and nothing changes", async () => {
    const id = await newCampaign();
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: design() }])).ok, true);
    const before = (await row(id)).document;
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: { root: {}, content: [{ type: "Script", props: { id: "x" } }] } }])).ok, false);
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: design("<p>" + "x".repeat(2_100_000) + "</p>") }])).ok, false);
    assert.equal((await call("saveCampaignDesignQuery", [{ id: "nope", document: design() }])).ok, false);
    assert.equal((await row(id)).document, before);
    await db.prepare("UPDATE campaigns SET status = 'sending' WHERE id = ?").bind(id).run();
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: design("<p>Too late</p>") }])).ok, false);
    assert.equal((await call("uploadCampaignImageQuery", [form({ id, image: png() })])).ok, false);
    assert.equal((await row(id)).document, before);
  });
});

describe("a design's images", () => {
  test("uploaded at once and served; only real images, up to 2 MB", async () => {
    const id = await newCampaign();
    const r = await call("uploadCampaignImageQuery", [form({ id, image: png() })]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(r.image, /^[0-9a-f-]{36}$/);
    assert.equal((await request(`/campaign-image/${id}/${r.image}`)).status, 200);
    const fake = new File([new TextEncoder().encode("<svg onload=alert(1)>")], "x.png", { type: "image/png" });
    assert.equal((await call("uploadCampaignImageQuery", [form({ id, image: fake })])).ok, false, "named .png, but not one");
    assert.equal((await call("uploadCampaignImageQuery", [form({ id, image: png(2 * 1024 * 1024) })])).ok, false, "over 2 MB");
    assert.equal((await call("uploadCampaignImageQuery", [form({ id })])).ok, false, "no file");
  });

  test("Duplicate copies the design with its own images; deleting a draft deletes every image it holds", async () => {
    const id = await newCampaign();
    const image = (await call("uploadCampaignImageQuery", [form({ id, image: png() })])).image;
    const doc = design("<p>Hi</p>", [{ type: "Image", props: { id: "i1", src: image, alt: "A chair" } }]);
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: doc, words: { fr: { b1: { label: "Acheter" } } } }])).ok, true);
    const copy = (await call("duplicateCampaignAction", [id])).redirect.split("/").pop();
    const copied = JSON.parse((await row(copy)).document);
    const src = copied.content[2].props.src;
    assert.match(src, /^[0-9a-f-]{36}$/);
    assert.notEqual(src, image, "its own copy");
    assert.equal(copied.content[2].props.alt, "A chair");
    assert.equal(JSON.parse(await wordsOf(copy, "fr")).b1.label, "Acheter", "words come along");
    assert.equal((await request(`/campaign-image/${copy}/${src}`)).status, 200);
    // Deleting the original takes its images, not the copy's.
    assert.equal((await call("deleteCampaignAction", [id])).ok, true);
    assert.equal((await request(`/campaign-image/${id}/${image}`)).status, 404);
    assert.equal((await (await mf.getR2Bucket("MAIL_BUCKET")).list({ prefix: `campaigns/${id}/` })).objects.length, 0);
    assert.equal((await request(`/campaign-image/${copy}/${src}`)).status, 200);
  });
});

describe("the builder's page", () => {
  const page = (id, session = CAMPAIGNER) => request(`/campaigns/${id}/design`, { headers: session ? { Cookie: `kb_session=${session}` } : {}, redirect: "manual" });

  test("only with the Campaigns right; a campaign that has started goes back to its page", async () => {
    const id = await newCampaign();
    const ok = await page(id);
    assert.equal(ok.status, 200);
    assert.equal((await page(id, MEMBER)).status, 403);
    assert.equal((await page(id, null)).status, 303, "signed out: to sign in");
    assert.equal((await page("nope")).status, 404);
    await db.prepare("UPDATE campaigns SET status = 'sending' WHERE id = ?").bind(id).run();
    const sent = await page(id);
    assert.equal(sent.status, 302);
    assert.equal(sent.headers.get("location"), `/campaigns/${id}`);
  });

  test("a campaign written before the builder opens as its blocks, and nothing is saved until it's changed", async () => {
    const id = await newCampaign();
    await db.prepare("UPDATE campaign_versions SET html = '<p>Written before</p>', button_label = 'Go', button_url = 'https://example.com/go' WHERE campaign_id = ? AND language = 'en'").bind(id).run();
    const html = await (await page(id)).text();
    assert.match(html, /Written before/);
    assert.match(html, /https:\/\/example.com\/go/);
    assert.equal((await row(id)).document, null);
  });

  test("the editor's preview draws the saved design, in the version's words", async () => {
    const id = await newCampaign();
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello</p>"), words: { fr: { t1: { text: "<p>Bonjour</p>" } } } }])).ok, true);
    const input = (language) => ({
      campaignId: id,
      language,
      defaultLanguage: "en",
      subscriberId: null,
      listName: "",
      senderName: "",
      versions: { en: { subject: "Hi", preview: "", html: "<p>Old message</p>", buttonLabel: "", buttonUrl: "" }, fr: { subject: "Salut", preview: "", html: "", buttonLabel: "", buttonUrl: "" } },
    });
    const en = await call("previewCampaignQuery", [input("en")]);
    assert.match(en.html, /Hello/);
    assert.match(en.html, /Shop/);
    assert.doesNotMatch(en.html, /Old message/, "the design, not the message written before");
    const fr = await call("previewCampaignQuery", [input("fr")]);
    assert.match(fr.html, /Bonjour/);
    assert.equal(fr.subject, "Salut");
    assert.equal((await call("previewCampaignQuery", [input("en")], MEMBER)).status, 403);
  });
});
