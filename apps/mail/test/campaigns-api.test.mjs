/*
 * Campaigns through the public API (PRD 36, phase 4): only keys with the Campaigns permission reach them, only drafts
 * change, a design is checked as the builder's saves are (blocks GentleMail knows, images of that campaign), and
 * sending to the lists isn't possible from here.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

let mf, db, request;
const secretOf = (name) => `gm_test_${name}_${"c".repeat(24)}`;
const ADMIN = "session-campaigns-api-admin";
/* Each key: whether it has the Campaigns permission, a mail grant, a Lists grant, or is revoked. */
const KEYS = {
  campaigns: { campaigns: 1 },
  mailAndLists: { campaigns: 0, mail: true, lists: true },
  revoked: { campaigns: 1, revoked: true },
};

before(async () => {
  const t = Date.now();
  const rows = [
    `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('ua', 'admin@alpha.test', 'Ada', 'x', 'admin', ${t});`,
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(ADMIN))}, 'ua', ${t + 3600e3}, ${t});`,
    `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('l1', 'Product updates', '', 0, ${t}, ${t});`,
    `INSERT INTO senders (id, email, name, domain, status, created_at, updated_at) VALUES ('s1', 'news@news.alpha.test', 'Alpha news', 'news.alpha.test', 'verified', ${t}, ${t});`,
    `INSERT INTO senders (id, email, name, domain, status, created_at, updated_at) VALUES ('s2', 'new@beta.test', 'Beta', 'beta.test', 'pending', ${t}, ${t});`,
  ];
  for (const [name, k] of Object.entries(KEYS)) {
    rows.push(
      `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, can_campaign, created_by, created_at, revoked_at) VALUES (${q(name)}, ${q(name)}, 'gm_test', ${q(sha256(secretOf(name)))}, '', ${k.campaigns}, 'ua', ${t}, ${k.revoked ? t : "NULL"});`,
    );
    if (k.mail) rows.push(`INSERT INTO api_key_grants (key_id, target_type, target_id, can_read, can_organize, can_send) VALUES (${q(name)}, 'all', '', 1, 1, 1);`);
    if (k.lists) rows.push(`INSERT INTO api_key_list_grants (key_id, list_id, can_read, can_write) VALUES (${q(name)}, '', 1, 1);`);
  }
  ({ mf, db, request } = await startWorker(rows.join("\n")));
});
after(() => mf?.dispose());

async function call(key, method, path, body) {
  const headers = {};
  if (key) headers.Authorization = `Bearer ${KEYS[key] ? secretOf(key) : key}`;
  let payload;
  if (body instanceof FormData) {
    // Sent as bytes: Miniflare doesn't serialize Node's FormData itself.
    const encoded = new Response(body);
    headers["Content-Type"] = encoded.headers.get("content-type");
    payload = await encoded.arrayBuffer();
  }
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await request(path, { method, headers, body: payload });
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, data: type.includes("application/json") ? await res.json() : await res.text() };
}

const png = () => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 88, 0, 0, 0, 200]);
  return new File([b], "photo.png", { type: "image/png" });
};
const count = async () => (await db.prepare("SELECT COUNT(*) AS n FROM campaigns").first()).n;
const design = (extra = []) => ({
  root: { props: { background: "#f4f4f2" } },
  content: [{ type: "Text", props: { id: "t1", text: "<p>Hello {{first_name}}</p><script>alert(1)</script>" } }, { type: "Button", props: { id: "b1", label: "Shop", href: "https://example.com/shop" } }, ...extra],
});

describe("who reaches campaigns", () => {
  test("no key, an unknown or revoked key, and a key with mail and lists but not Campaigns get nothing, and nothing is made", async () => {
    const before = await count();
    for (const key of [null, "gm_not_a_real_key", "revoked"]) {
      assert.equal((await call(key, "GET", "/api/v1/campaigns")).status, 401, String(key));
      assert.equal((await call(key, "POST", "/api/v1/campaigns", { name: "No" })).status, 401, String(key));
    }
    const r = await call("mailAndLists", "POST", "/api/v1/campaigns", { name: "No" });
    assert.equal(r.status, 403);
    assert.equal(r.data.error.code, "forbidden");
    const form = new FormData();
    form.append("campaign", "x");
    form.append("image", png());
    assert.equal((await call("mailAndLists", "POST", "/api/v1/campaigns/images", form)).status, 403);
    assert.equal(await count(), before);
  });

  test("Admin gives and takes the Campaigns permission; it's apart from mail and lists", async () => {
    async function admin(name, args) {
      const multipart = new Response(await encodeReply(args));
      const res = await request(`/admin/api?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/admin.ts#${name}`)}`, {
        method: "POST",
        headers: { Cookie: `kb_session=${ADMIN}`, Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
        body: await multipart.arrayBuffer(),
      });
      return (await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } })).actionResult;
    }
    const f = (pairs) => {
      const x = new FormData();
      for (const [k, v] of pairs) x.append(k, v);
      return x;
    };
    const made = await admin("createKeyAction", [f([["name", "Writer"], ["campaigns", "on"]])]);
    assert.equal(made.ok, true, JSON.stringify(made));
    assert.equal((await call(made.data.key, "GET", "/api/v1/campaigns")).status, 200);
    assert.equal((await call(made.data.key, "GET", "/api/v1/mailboxes")).status, 403, "no mail");
    assert.equal((await call(made.data.key, "GET", "/api/v1/lists")).status, 403, "no lists");
    const { id } = await db.prepare("SELECT id FROM api_keys WHERE name = 'Writer'").first();
    assert.equal((await admin("updateKeyAccessAction", [id, f([["read", "all"]])])).ok, true);
    assert.equal((await call(made.data.key, "GET", "/api/v1/campaigns")).status, 403, "taken away");
  });
});

describe("writing drafts", () => {
  test("a draft is made with its sender, lists, languages and design, cleaned; the key's maker made it", async () => {
    const r = await call("campaigns", "POST", "/api/v1/campaigns", {
      name: "  API newsletter ",
      from: "news@news.alpha.test",
      list_ids: ["l1"],
      default_language: "en",
      languages: [
        { language: "en", subject: "Hello\nthere", preview: "Our news" },
        { language: "fr", subject: "Bonjour", words: { t1: { text: "<p>Bonjour</p>" }, b1: { label: "Acheter" } } },
      ],
      document: design(),
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const c = r.data;
    assert.equal(c.name, "API newsletter");
    assert.equal(c.status, "draft");
    assert.equal(c.from, "news@news.alpha.test");
    assert.deepEqual(c.list_ids, ["l1"]);
    assert.equal(c.languages.find((v) => v.language === "en").subject, "Hello there", "one line");
    assert.equal(c.languages.find((v) => v.language === "fr").words.b1.label, "Acheter");
    assert.doesNotMatch(JSON.stringify(c.document), /script/, "text cleaned as the builder's is");
    assert.equal((await db.prepare("SELECT created_by FROM campaigns WHERE id = ?").bind(c.id).first()).created_by, "ua");

    const read = await call("campaigns", "GET", `/api/v1/campaigns/${c.id}`);
    assert.equal(read.status, 200);
    assert.equal(read.data.document.content[1].props.label, "Shop");
    const list = await call("campaigns", "GET", "/api/v1/campaigns");
    assert.ok(list.data.data.some((x) => x.id === c.id && x.designed));
  });

  test("a change keeps what isn't given; a language's words stay unless new ones come", async () => {
    const { data: c } = await call("campaigns", "POST", "/api/v1/campaigns", {
      name: "Kept",
      languages: [{ language: "en", subject: "One" }, { language: "fr", subject: "Un", words: { b1: { label: "Acheter" } } }],
      document: design(),
    });
    const r = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { name: "Kept, renamed", languages: [{ language: "en" }, { language: "fr", subject: "Un deux" }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.name, "Kept, renamed");
    assert.equal(r.data.languages.find((v) => v.language === "en").subject, "One");
    assert.equal(r.data.languages.find((v) => v.language === "fr").subject, "Un deux");
    assert.equal(r.data.languages.find((v) => v.language === "fr").words.b1.label, "Acheter", "words kept");
    // Leaving a language out removes it, as in the editor.
    const fewer = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { languages: [{ language: "en" }] });
    assert.deepEqual(fewer.data.languages.map((v) => v.language), ["en"]);
  });

  test("what isn't right is refused with its reason, and nothing changes", async () => {
    const before = await count();
    const cases = [
      [{}, "invalid_name"],
      [{ name: "x", document: { content: [{ type: "Marquee", props: { id: "m" } }] } }, "invalid_document"],
      [{ name: "x", from: "new@beta.test" }, "invalid_from"],
      [{ name: "x", list_ids: ["nope"] }, "unknown_list"],
      [{ name: "x", languages: [{ language: "de" }] }, "invalid_language"],
      [{ name: "x", default_language: "fr", languages: [{ language: "en" }] }, "default_missing"],
      [{ name: "x", template: "nope" }, "unknown_template"],
      [{ name: "x", languages: [{ language: "en", words: { b1: { label: "Hi" } } }] }, "words_without_document"],
      // An uploaded image must be one of this campaign's: a new campaign has none yet.
      [{ name: "x", document: design([{ type: "Image", props: { id: "i1", src: "11111111-2222-4333-8444-555555555555", alt: "x" } }]) }, "unknown_image"],
    ];
    for (const [body, code] of cases) {
      const r = await call("campaigns", "POST", "/api/v1/campaigns", body);
      assert.equal(r.data.error?.code, code, `${JSON.stringify(body)} → ${JSON.stringify(r.data)}`);
      assert.ok(r.status >= 400 && r.status < 500);
    }
    assert.equal(await count(), before, "nothing half-made is left");
  });

  test("only drafts change; a campaign that started is refused, and one that doesn't exist is not found", async () => {
    const { data: c } = await call("campaigns", "POST", "/api/v1/campaigns", { name: "Started" });
    await db.prepare("UPDATE campaigns SET status = 'sending' WHERE id = ?").bind(c.id).run();
    const r = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { name: "Changed" });
    assert.equal(r.status, 409);
    assert.equal(r.data.error.code, "not_draft");
    assert.equal((await db.prepare("SELECT name FROM campaigns WHERE id = ?").bind(c.id).first()).name, "Started");
    assert.equal((await call("campaigns", "GET", "/api/v1/campaigns/nope")).status, 404);
    assert.equal((await call("campaigns", "PATCH", "/api/v1/campaigns/nope", { name: "x" })).status, 404);
    // There's no way to send it to the lists from here.
    assert.equal((await call("campaigns", "POST", `/api/v1/campaigns/${c.id}/start`, {})).status, 404);
  });

  test("a ready template starts it as a design", async () => {
    const r = await call("campaigns", "POST", "/api/v1/campaigns", { name: "Grid", template: "products" });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.ok(r.data.document.content.length > 2);
  });
});

describe("fixes from review: the campaigns API", () => {
  const twoLanguages = async (name) =>
    (
      await call("campaigns", "POST", "/api/v1/campaigns", {
        name,
        default_language: "en",
        languages: [{ language: "en", subject: "Hi" }, { language: "fr", subject: "Salut", words: { t1: { text: "<p>Bonjour</p>" }, b1: { label: "Acheter" } } }],
        document: design(),
      })
    ).data;

  test("another default language takes its words into the design, and the old default keeps its own: nothing is lost", async () => {
    const c = await twoLanguages("Switched");
    const r = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { default_language: "fr" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.default_language, "fr");
    const blocks = r.data.document.content;
    assert.match(blocks.find((b) => b.props.id === "t1").props.text, /Bonjour/);
    assert.equal(blocks.find((b) => b.props.id === "b1").props.label, "Acheter");
    const en = r.data.languages.find((v) => v.language === "en").words;
    assert.match(en.t1.text, /Hello/);
    assert.equal(en.b1.label, "Shop");
    // And back: the same email as before.
    const back = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { default_language: "en" });
    assert.match(back.data.document.content.find((b) => b.props.id === "t1").props.text, /Hello/);
    assert.equal(back.data.languages.find((v) => v.language === "fr").words.b1.label, "Acheter");
  });

  test("a PATCH refused for its design changes nothing else either", async () => {
    const c = await twoLanguages("Untouched");
    const big = design(Array.from({ length: 15 }, (_, i) => ({ type: "Text", props: { id: `huge${i}`, text: `<p>${"x".repeat(150_000)}</p>` } })));
    const r = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { name: "Renamed", list_ids: [], document: big });
    assert.equal(r.status, 413);
    const bad = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { name: "Renamed", document: { content: [{ type: "Script", props: { id: "x" } }] } });
    assert.equal(bad.status, 400);
    const row = await db.prepare("SELECT name FROM campaigns WHERE id = ?").bind(c.id).first();
    assert.equal(row.name, "Untouched");
  });
});

describe("images and tests", () => {
  test("an image uploaded for a draft can be used in its design, and only there", async () => {
    const { data: c } = await call("campaigns", "POST", "/api/v1/campaigns", { name: "Pictures" });
    const { data: other } = await call("campaigns", "POST", "/api/v1/campaigns", { name: "Other" });
    const form = new FormData();
    form.append("campaign", c.id);
    form.append("image", png());
    const up = await call("campaigns", "POST", "/api/v1/campaigns/images", form);
    assert.equal(up.status, 201, JSON.stringify(up.data));
    assert.match(up.data.image, /^[0-9a-f-]{36}$/);
    assert.ok(up.data.url.endsWith(`/campaign-image/${c.id}/${up.data.image}`));
    assert.equal((await request(`/campaign-image/${c.id}/${up.data.image}`)).status, 200);
    const img = [{ type: "Image", props: { id: "i1", src: up.data.image, alt: "A chair" } }];
    assert.equal((await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { document: design(img) })).status, 200);
    const there = await call("campaigns", "PATCH", `/api/v1/campaigns/${other.id}`, { document: design(img) });
    assert.equal(there.data.error.code, "unknown_image", "not another campaign's image");

    const fake = new FormData();
    fake.append("campaign", c.id);
    fake.append("image", new File([new TextEncoder().encode("<svg onload=alert(1)>")], "x.png", { type: "image/png" }));
    assert.equal((await call("campaigns", "POST", "/api/v1/campaigns/images", fake)).data.error.code, "invalid_image");
  });

  test("a test needs addresses, at most 5, and a sender", async () => {
    const { data: c } = await call("campaigns", "POST", "/api/v1/campaigns", { name: "Tested", document: design() });
    assert.equal((await call("campaigns", "POST", `/api/v1/campaigns/${c.id}/test`, { to: "not an address" })).data.error.code, "invalid_to");
    assert.equal((await call("campaigns", "POST", `/api/v1/campaigns/${c.id}/test`, { to: ["a@x.test", "b@x.test", "c@x.test", "d@x.test", "e@x.test", "f@x.test"] })).data.error.code, "too_many");
    assert.equal((await call("campaigns", "POST", `/api/v1/campaigns/${c.id}/test`, { to: "a@x.test" })).data.error.code, "no_sender");
  });
});

describe("fixes from review: more of the campaigns API", () => {
  const twoLanguages = async (name) =>
    (
      await call("campaigns", "POST", "/api/v1/campaigns", {
        name,
        default_language: "en",
        languages: [{ language: "en", subject: "Hi" }, { language: "fr", subject: "Salut", words: { t1: { text: "<p>Bonjour</p>" }, b1: { label: "Acheter" } } }],
        document: design(),
      })
    ).data;

  test("a new document with a new default language keeps the old default's words", async () => {
    const c = await twoLanguages("Both at once");
    const fr = design();
    fr.content = fr.content.map((b) => (b.props.id === "t1" ? { ...b, props: { ...b.props, text: "<p>Bonjour à tous</p>" } } : b));
    const r = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { default_language: "fr", document: fr });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.document.content.find((b) => b.props.id === "t1").props.text, /Bonjour à tous/);
    const en = r.data.languages.find((v) => v.language === "en").words;
    assert.match(en?.t1?.text ?? "", /Hello/, "English keeps the words the design had");
  });

  test("a new default whose saved words can't be read is refused", async () => {
    const c = await twoLanguages("Unreadable");
    await db.prepare("UPDATE campaign_versions SET words = '{not json' WHERE campaign_id = ? AND language = 'fr'").bind(c.id).run();
    const r = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { default_language: "fr" });
    assert.equal(r.status, 409);
    assert.equal(r.data.error.code, "words_invalid");
    assert.equal((await db.prepare("SELECT default_language FROM campaigns WHERE id = ?").bind(c.id).first()).default_language, "en");
  });

  test("a new document leaves a translation whose words can't be read as it is, rather than saving it empty", async () => {
    const c = await twoLanguages("Unreadable kept");
    await db.prepare("UPDATE campaign_versions SET words = '{not json' WHERE campaign_id = ? AND language = 'fr'").bind(c.id).run();
    const next = design();
    next.content = next.content.map((b) => (b.props.id === "t1" ? { ...b, props: { ...b.props, text: "<p>Hello again</p>" } } : b));
    const r = await call("campaigns", "PATCH", `/api/v1/campaigns/${c.id}`, { document: next });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await db.prepare("SELECT words FROM campaign_versions WHERE campaign_id = ? AND language = 'fr'").bind(c.id).first()).words, "{not json");
  });

  describe("a key sends only from the addresses its creator may use", () => {
    const MEMBER_KEY = `gm_test_memberkey_${"m".repeat(24)}`;
    const ORPHAN_KEY = `gm_test_orphankey_${"o".repeat(24)}`;
    before(async () => {
      const t = Date.now();
      await db.batch([
        db.prepare("INSERT INTO users (id, email, name, password_hash, role, can_campaign, created_at) VALUES ('um', 'mel@alpha.test', 'Mel', 'x', 'member', 1, ?)").bind(t),
        db.prepare("INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mb-team', 'team@alpha.test', 'Team', 1, ?)").bind(t),
        db.prepare("INSERT INTO senders (id, email, name, domain, status, for_mailbox, created_at, updated_at) VALUES ('s-team', 'team@alpha.test', 'Team', 'alpha.test', 'verified', 1, ?, ?)").bind(t, t),
        db.prepare("INSERT INTO api_keys (id, name, prefix, key_hash, scopes, can_campaign, created_by, created_at) VALUES ('memberkey', 'memberkey', 'gm_test', ?, '', 1, 'um', ?)").bind(sha256(MEMBER_KEY), t),
        db.prepare("INSERT INTO api_keys (id, name, prefix, key_hash, scopes, can_campaign, created_by, created_at) VALUES ('orphankey', 'orphankey', 'gm_test', ?, '', 1, NULL, ?)").bind(sha256(ORPHAN_KEY), t),
      ]);
    });

    test("a mailbox's own address is refused for a key whose creator can't open it, or who was removed", async () => {
      for (const key of [MEMBER_KEY, ORPHAN_KEY]) {
        const r = await call(key, "POST", "/api/v1/campaigns", { name: "From the team", from: "team@alpha.test" });
        assert.equal(r.status, 403, JSON.stringify(r.data));
        assert.equal(r.data.error.code, "sender_not_allowed");
      }
      assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM campaigns WHERE name = 'From the team'").first()).n, 0, "nothing was created");
      const c = (await call(MEMBER_KEY, "POST", "/api/v1/campaigns", { name: "From news" })).data;
      const patch = await call(MEMBER_KEY, "PATCH", `/api/v1/campaigns/${c.id}`, { from: "team@alpha.test" });
      assert.equal(patch.status, 403);
      assert.equal((await db.prepare("SELECT sender_id FROM campaigns WHERE id = ?").bind(c.id).first()).sender_id, null, "and nothing changed");
      // A sender that belongs to no mailbox is fine.
      assert.equal((await call(MEMBER_KEY, "PATCH", `/api/v1/campaigns/${c.id}`, { from: "news@news.alpha.test" })).status, 200);
    });

    test("a change that sends back the sender it already has isn't refused, as in the app", async () => {
      const c = (await call("campaigns", "POST", "/api/v1/campaigns", { name: "Kept sender", from: "team@alpha.test" })).data;
      const r = await call(MEMBER_KEY, "PATCH", `/api/v1/campaigns/${c.id}`, { name: "Kept sender, renamed", from: "team@alpha.test" });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal((await db.prepare("SELECT name, sender_id FROM campaigns WHERE id = ?").bind(c.id).first()).sender_id, "s-team");
    });

    test("once its creator may open the mailbox, the key may use it; a test from a sender they can't use is refused", async () => {
      // An admin's key sets the team address; the member's key can't send a test from it.
      const c = (await call("campaigns", "POST", "/api/v1/campaigns", { name: "Team test", from: "team@alpha.test" })).data;
      assert.ok(c.id, JSON.stringify(c));
      const test1 = await call(MEMBER_KEY, "POST", `/api/v1/campaigns/${c.id}/test`, { to: "me@example.test" });
      assert.equal(test1.status, 403);
      assert.equal(test1.data.error.code, "sender_not_allowed");
      await db.prepare("INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mb-team', 'um')").run();
      const r = await call(MEMBER_KEY, "POST", "/api/v1/campaigns", { name: "Team now", from: "team@alpha.test" });
      assert.equal(r.status, 201, JSON.stringify(r.data));
    });
  });
});
