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

describe("a video's picture", () => {
  test("only with the Campaigns right, on a draft; a link that isn't YouTube or Vimeo is never fetched", async () => {
    const id = await newCampaign();
    assert.equal((await call("videoThumbnailQuery", [{ id, url: "https://youtu.be/dQw4w9WgXcQ" }], MEMBER)).status, 403);
    assert.equal((await call("videoThumbnailQuery", [{ id, url: "https://youtu.be/dQw4w9WgXcQ" }], null)).status !== 200, true);
    const other = await call("videoThumbnailQuery", [{ id, url: "http://169.254.169.254/latest/meta-data" }]);
    assert.equal(other.ok, false);
    assert.match(other.error, /YouTube and Vimeo/);
    await db.prepare("UPDATE campaigns SET status = 'sending' WHERE id = ?").bind(id).run();
    assert.equal((await call("videoThumbnailQuery", [{ id, url: "https://youtu.be/dQw4w9WgXcQ" }])).ok, false);
    assert.equal((await (await mf.getR2Bucket("MAIL_BUCKET")).list({ prefix: `campaigns/${id}/` })).objects.length, 0, "nothing stored");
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

  test("the editor gets this site's full address, so the images it draws in the email show", async () => {
    const id = await newCampaign();
    const html = await (await page(id)).text();
    // The email drops an image whose address isn't full (http/https), as an inbox would: a relative one never showed.
    assert.match(html, /origin\\?"\s*:\s*\\?"http:\/\/gentlemail\.test\\?"/);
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

describe("templates", () => {
  test("a ready template starts as a design in the brand last saved", async () => {
    const id = await newCampaign();
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: { ...design(), root: { props: { background: "#101820", accent: "#ff5a36" } } } }])).ok, true);
    const r = await call("createCampaignAction", [form({ name: "News", template: "newsletter" })]);
    const doc = JSON.parse((await row(r.redirect.split("/").pop().split("?")[0])).document);
    assert.ok(doc.content.length > 2, "the newsletter's blocks");
    assert.equal(doc.root.props.background, "#101820", "the brand's background");
  });

  test("Save as template keeps the design with its own images; a campaign from it gets copies; deleting it takes its images only", async () => {
    const id = await newCampaign();
    const image = (await call("uploadCampaignImageQuery", [form({ id, image: png() })])).image;
    await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hi</p>", [{ type: "Image", props: { id: "i1", src: image, alt: "A chair" } }]) }]);
    assert.equal((await call("saveAsTemplateAction", [id, "  "])).ok, false, "a name is needed");
    assert.equal((await call("saveAsTemplateAction", [id, "Chairs"])).ok, true);
    const tpl = await db.prepare("SELECT id, document FROM campaign_templates WHERE name = 'Chairs'").first();
    const tplSrc = JSON.parse(tpl.document).content[2].props.src;
    assert.notEqual(tplSrc, image, "the template's own copy");
    const bucket = await mf.getR2Bucket("MAIL_BUCKET");
    assert.equal((await bucket.list({ prefix: `campaigns/${tpl.id}/` })).objects.length, 1);

    const r = await call("createCampaignAction", [form({ name: "From Chairs", template: tpl.id })]);
    const made = r.redirect.split("/").pop().split("?")[0];
    const src = JSON.parse((await row(made)).document).content[2].props.src;
    assert.notEqual(src, tplSrc);
    assert.equal((await request(`/campaign-image/${made}/${src}`)).status, 200);

    assert.equal((await call("deleteTemplateAction", [tpl.id], MEMBER)).status, 403, "only with the Campaigns right");
    assert.ok(await db.prepare("SELECT 1 FROM campaign_templates WHERE id = ?").bind(tpl.id).first());
    assert.equal((await call("deleteTemplateAction", [tpl.id])).ok, true);
    assert.equal(await db.prepare("SELECT 1 FROM campaign_templates WHERE id = ?").bind(tpl.id).first(), null);
    assert.equal((await bucket.list({ prefix: `campaigns/${tpl.id}/` })).objects.length, 0);
    assert.equal((await request(`/campaign-image/${made}/${src}`)).status, 200, "the campaign keeps its copy");
  });
});

describe("saved blocks", () => {
  const card = (src) => ({ type: "Card", props: { id: "c1", src, alt: "Lamp", heading: "Lamp", text: "<p>Warm</p>", label: "Buy", href: "https://example.com/lamp" } });

  test("only with the Campaigns right; nothing is kept for a member, a key or a visitor", async () => {
    const id = await newCampaign();
    const before = (await db.prepare("SELECT COUNT(*) AS n FROM campaign_blocks").first()).n;
    for (const session of [MEMBER, null]) {
      const r = await call("saveBlockQuery", [{ campaignId: id, name: "Lamp", item: card("") }], session);
      assert.notEqual(r.ok, true);
    }
    const key = await call("saveBlockQuery", [{ campaignId: id, name: "Lamp", item: card("") }], null, { Authorization: `Bearer ${API_KEY}` });
    assert.notEqual(key.ok, true);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM campaign_blocks").first()).n, before);
  });

  test("saved with its own images, dropped in with new copies and new ids, then deleted with its images", async () => {
    const id = await newCampaign();
    const image = (await call("uploadCampaignImageQuery", [form({ id, image: png() })])).image;
    assert.equal((await call("saveBlockQuery", [{ campaignId: id, name: "", item: card(image) }])).ok, false, "a name is needed");
    assert.equal((await call("saveBlockQuery", [{ campaignId: id, name: "Lamp", item: { type: "Nope", props: {} } }])).ok, false, "a block it doesn't know");
    const saved = await call("saveBlockQuery", [{ campaignId: id, name: "Lamp", item: card(image) }]);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const keptSrc = saved.block.item.props.src;
    assert.notEqual(keptSrc, image, "the block's own copy");

    const other = await newCampaign("Other");
    assert.equal((await call("placeBlockQuery", [{ campaignId: other, blockId: saved.block.id }], MEMBER)).status, 403);
    const placed = await call("placeBlockQuery", [{ campaignId: other, blockId: saved.block.id }]);
    assert.equal(placed.ok, true);
    assert.notEqual(placed.item.props.id, "c1", "a new id");
    assert.notEqual(placed.item.props.src, keptSrc);
    assert.equal((await request(`/campaign-image/${other}/${placed.item.props.src}`)).status, 200);

    await db.prepare("UPDATE campaigns SET status = 'done' WHERE id = ?").bind(other).run();
    assert.equal((await call("placeBlockQuery", [{ campaignId: other, blockId: saved.block.id }])).ok, false, "not into a campaign that started");

    assert.equal((await call("deleteBlockQuery", [saved.block.id], MEMBER)).status, 403);
    assert.equal((await call("deleteBlockQuery", [saved.block.id])).ok, true);
    assert.equal(await db.prepare("SELECT 1 FROM campaign_blocks WHERE id = ?").bind(saved.block.id).first(), null);
    const bucket = await mf.getR2Bucket("MAIL_BUCKET");
    assert.equal((await bucket.list({ prefix: `campaigns/${saved.block.id}/` })).objects.length, 0);
    assert.equal((await call("placeBlockQuery", [{ campaignId: id, blockId: saved.block.id }])).ok, false, "gone");
  });
});

describe("fixes from review: changing the default language", () => {
  test("the new default takes its words into the design, and the old one keeps its own, in the app as in the API", async () => {
    const id = await newCampaign("Switched in the app");
    const saved = await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello</p>"), words: { fr: { t1: { text: "<p>Bonjour</p>" }, b1: { label: "Acheter" } } } }]);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const settings = (defaultLanguage) => {
      const f = new FormData();
      for (const [k, v] of [["id", id], ["name", "Switched in the app"], ["languages", "en"], ["languages", "fr"], ["default_language", defaultLanguage], ["sender_id", "none"], ["reply_mailbox_id", "none"], ["batch_size", ""], ["interval_minutes", ""], ["subject_en", "Hi"], ["subject_fr", "Salut"]]) f.append(k, v);
      return f;
    };
    const r = await call("saveCampaignAction", [settings("fr")]);
    assert.equal(r.ok, true, JSON.stringify(r));
    const doc = JSON.parse((await row(id)).document);
    assert.match(doc.content.find((b) => b.props.id === "t1").props.text, /Bonjour/);
    assert.equal(doc.content.find((b) => b.props.id === "b1").props.label, "Acheter");
    const en = JSON.parse(await wordsOf(id, "en"));
    assert.match(en.t1.text, /Hello/);
    assert.equal(en.b1.label, "Shop");
    assert.equal((await call("saveCampaignAction", [settings("en")])).ok, true);
    assert.match(JSON.parse((await row(id)).document).content.find((b) => b.props.id === "t1").props.text, /Hello/, "and back");
    assert.equal(JSON.parse(await wordsOf(id, "fr")).b1.label, "Acheter");
  });
});

describe("fixes from review: saves that would lose words", () => {
  const settings = (id, defaultLanguage) =>
    form({ id, name: "Switch", languages: "en", default_language: defaultLanguage, sender_id: "none", reply_mailbox_id: "none", batch_size: "", interval_minutes: "", subject_en: "Hi", subject_fr: "Salut" });
  const withFr = (id, defaultLanguage) => {
    const f = settings(id, defaultLanguage);
    f.append("languages", "fr");
    return f;
  };

  test("a builder tab opened before the default language changed can't save over the design", async () => {
    const id = await newCampaign("Stale tab");
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello</p>"), words: { fr: { t1: { text: "<p>Bonjour</p>" } } }, defaultLanguage: "en" }])).ok, true);
    assert.equal((await call("saveCampaignAction", [withFr(id, "fr")])).ok, true);
    const before = await row(id);
    const enBefore = await wordsOf(id, "en");
    // The old tab still thinks English is the default: it would put English words in the French design.
    const r = await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello again</p>"), words: { fr: {} }, defaultLanguage: "en" }]);
    assert.equal(r.ok, false);
    assert.match(r.error, /default language changed/i);
    assert.equal((await row(id)).document, before.document, "the design is unchanged");
    assert.equal(await wordsOf(id, "en"), enBefore, "and so are the words");
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: design("<p>Bonjour encore</p>"), defaultLanguage: "fr" }])).ok, true, "a tab that knows saves");
  });

  test("a language left out of a save keeps its words", async () => {
    const id = await newCampaign("Left out");
    await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello</p>"), words: { fr: { t1: { text: "<p>Bonjour</p>" } } } }]);
    assert.equal((await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello there</p>"), words: {} }])).ok, true);
    assert.match(JSON.parse(await wordsOf(id, "fr")).t1.text, /Bonjour/);
  });

  test("a new default whose words would make the design too big is refused, and the campaign stays as it was", async () => {
    const id = await newCampaign("Too big to switch");
    const texts = Array.from({ length: 15 }, (_, i) => ({ type: "Text", props: { id: `x${i}`, text: `<p>${"a".repeat(100_000)}</p>` } }));
    await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello</p>", texts) }]);
    // Each fits, but once French is the design, the English words (1.5 MB) and the French ones (0.9 MB) are too big.
    const fr = Object.fromEntries(texts.map((b) => [b.props.id, { text: `<p>${"b".repeat(60_000)}</p>` }]));
    await db.prepare("UPDATE campaign_versions SET words = ? WHERE campaign_id = ? AND language = 'fr'").bind(JSON.stringify(fr), id).run();
    const r = await call("saveCampaignAction", [withFr(id, "fr")]);
    assert.equal(r.ok, false);
    assert.match(r.error, /too long/i, "says why, not that it started");
    const c = await db.prepare("SELECT default_language, status FROM campaigns WHERE id = ?").bind(id).first();
    assert.deepEqual({ ...c }, { default_language: "en", status: "draft" });
  });

  test("a new default whose words can't be read is refused, in the app as in the API", async () => {
    const id = await newCampaign("Unreadable words");
    await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello</p>") }]);
    await db.prepare("UPDATE campaign_versions SET words = '{not json' WHERE campaign_id = ? AND language = 'fr'").bind(id).run();
    const r = await call("saveCampaignAction", [withFr(id, "fr")]);
    assert.equal(r.ok, false);
    assert.match(r.error, /can't be read/i);
    const c = await db.prepare("SELECT default_language, document FROM campaigns WHERE id = ?").bind(id).first();
    assert.equal(c.default_language, "en");
    assert.match(c.document, /Hello/);
  });

  test("the builder opens even when a saved block or a translation can't be read", async () => {
    const id = await newCampaign("Broken bits");
    await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello</p>") }]);
    await db.prepare("UPDATE campaign_versions SET words = '{not json' WHERE campaign_id = ? AND language = 'fr'").bind(id).run();
    await db.prepare("INSERT INTO campaign_blocks (id, name, item, created_at) VALUES ('broken-block', 'Broken', '{nope', 0), ('good-block', 'Good block', ?, 1)").bind(JSON.stringify({ type: "Text", props: { id: "x1", text: "<p>Saved</p>" } })).run();
    const res = await request(`/campaigns/${id}/design`, { headers: { Cookie: `kb_session=${CAMPAIGNER}` } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Good block/);
    await db.prepare("DELETE FROM campaign_blocks WHERE id IN ('broken-block', 'good-block')").run();
  });
});

describe("fixes from review: what the builder opens with", () => {
  test("a campaign written before the builder opens with its text cleaned: markup the builder doesn't write isn't shown as words", async () => {
    const id = crypto.randomUUID();
    const t = Date.now();
    await db.batch([
      db.prepare("INSERT INTO campaigns (id, number, name, default_language, created_at, updated_at) VALUES (?, ?, 'Before the builder', 'en', ?, ?)").bind(id, 90_000 + Math.floor(Math.random() * 1e6), t, t),
      db.prepare("INSERT INTO campaign_versions (campaign_id, language, subject, preview, html, text, button_label, button_url, updated_at) VALUES (?, 'en', 'Old', '', ?, '', '', '', ?)").bind(
        id,
        '<div class="wrap"><p>Hello <span style="color:red">old friend</span></p><script>alert(1)</script></div>',
        t,
      ),
    ]);
    const res = await request(`/campaigns/${id}/design`, { headers: { Cookie: `kb_session=${CAMPAIGNER}` } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /old friend/);
    assert.doesNotMatch(html, /color:red|class=\\?"wrap|alert\(1\)/);
  });

  test("the people to see it as carry at most 2 MB of fields together: someone past that isn't offered", async () => {
    const t = Date.now();
    const id = await newCampaign("Big data people");
    await db.batch([
      db.prepare("INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('sample-list', 'Sample', '', 0, ?, ?)").bind(t, t),
      ...[
        ["sample-a", "a-small@example.test", JSON.stringify({ note: "x".repeat(100_000) })],
        ["sample-b", "b-big@example.test", JSON.stringify({ orders: "y".repeat(1_950_000) })],
      ].flatMap(([sid, email, fields]) => [
        db.prepare("INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at) VALUES (?, ?, '', '', NULL, ?, ?, ?)").bind(sid, email, fields, t, t),
        db.prepare("INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at) VALUES ('sample-list', ?, 'subscribed', 'manual', ?, ?, ?)").bind(sid, t, t, t),
      ]),
      db.prepare("INSERT INTO campaign_lists (campaign_id, list_id) VALUES (?, 'sample-list')").bind(id),
    ]);
    const res = await request(`/campaigns/${id}/design`, { headers: { Cookie: `kb_session=${CAMPAIGNER}` } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /a-small@example\.test/);
    assert.doesNotMatch(html, /b-big@example\.test/);
    assert.ok(html.length < 1_900_000, `the page stays small (${html.length})`);
  });
});

describe("fixes from review: words kept on save", () => {
  test("a save keeps only the words of blocks still in the design", async () => {
    const id = await newCampaign("Pruned");
    const stale = Object.fromEntries(Array.from({ length: 320 }, (_, i) => [`gone${i}`, { text: "<p>Old</p>" }]));
    const r = await call("saveCampaignDesignQuery", [{ id, document: design("<p>Hello</p>"), words: { fr: { ...stale, t1: { text: "<p>Bonjour</p>" } } } }]);
    assert.equal(r.ok, true, JSON.stringify(r));
    const fr = JSON.parse(await wordsOf(id, "fr"));
    assert.deepEqual(Object.keys(fr), ["t1"], "the newest translation isn't cut by 320 words of deleted blocks");
    assert.match(fr.t1.text, /Bonjour/);
  });
});
