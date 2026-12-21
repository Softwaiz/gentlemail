/*
 * Segments (PRD 19): a campaign sent only to the people on its lists whose fields match its conditions. The SQL is
 * run directly on the database; saving, duplicating, the editor's count and who may do it go through the server
 * functions as the webmail calls them.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";
import { conditionsWhere, readConditions } from "../src/lib/campaigns/conditions.ts";
import { countRecipients, someRecipients } from "../src/lib/campaigns/recipients.ts";
import { startCampaign } from "../src/lib/campaigns/engine.ts";

let mf, db, request;
const CAMPAIGNER = "session-segments-campaigner";
const MEMBER = "session-segments-member";

before(async () => {
  const t = Date.now();
  const sub = (id, email, fields, language = null) =>
    `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at) VALUES ('${id}', '${email}', '', '', ${q(language)}, ${q(JSON.stringify(fields))}, ${t}, ${t});`;
  const member = (list, id, status = "subscribed") =>
    `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at) VALUES ('${list}', '${id}', '${status}', 'manual', ${t}, ${t}, ${t});`;
  ({ mf, db, request } = await startWorker(
    [
      `INSERT INTO users (id, email, name, password_hash, role, can_campaign, created_at) VALUES ('uc', 'camp@alpha.test', 'Cam', 'x', 'member', 1, ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('um', 'member@alpha.test', 'Mel', 'x', 'member', ${t});`,
      ...[
        [CAMPAIGNER, "uc"],
        [MEMBER, "um"],
      ].map(([s, u]) => `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(s))}, '${u}', ${t + 3600e3}, ${t});`),
      `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('cust', 'Customers', '', 0, ${t}, ${t});`,
      `INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES ('news', 'News', '', 0, ${t}, ${t});`,
      ...[
        ["gender", "Gender", "text"],
        ["plan", "Plan", "text"],
        ["seats", "Seats", "number"],
        ["signed_up", "Signed up", "date"],
      ].map(([k, l, ty], i) => `INSERT INTO list_fields (list_id, key, label, type, position) VALUES ('cust', '${k}', '${l}', '${ty}', ${i});`),
      // Women: three, written three ways.
      sub("w1", "ana@acme.test", { gender: "female", plan: "pro", seats: 12, signed_up: "2026-07-01" }, "fr"),
      sub("w2", "bea@beta.test", { gender: "Female ", plan: "team", seats: 3, signed_up: "2026-05-10" }, "en"),
      sub("w3", "cleo@acme.test", { gender: "FEMALE", plan: "free", signed_up: "2026-09-12" }),
      // Men, and someone with no gender.
      sub("m1", "dan@acme.test", { gender: "male", plan: "pro", seats: 40, signed_up: "2026-08-20" }, "fr"),
      sub("m2", "eli@beta.test", { gender: "male", plan: "Pro" }, "en"),
      sub("n1", "fay@other.test", { plan: "team", seats: 2 }),
      ...["w1", "w2", "w3", "m1", "m2", "n1"].map((id) => member("cust", id)),
      // A woman who'd match but left, and one on the do-not-send list: never counted.
      sub("w4", "gone@acme.test", { gender: "female" }),
      member("cust", "w4", "unsubscribed"),
      sub("w5", "blocked@acme.test", { gender: "female" }),
      member("cust", "w5"),
      `INSERT INTO do_not_send (email, reason, detail, created_at) VALUES ('blocked@acme.test', 'complaint', '', ${t});`,
      // On the other list only, which has no fields.
      sub("x1", "zoe@acme.test", { gender: "female" }),
      member("news", "x1"),
    ].join("\n"),
  ));
});
after(() => mf?.dispose());

const n = (conditions, lists = ["cust"]) => countRecipients(db, lists, conditions);

describe("conditions", () => {
  test("text compares without case or spaces at the ends", async () => {
    assert.equal(await n([]), 6);
    assert.equal(await n([{ field: "gender", op: "is", value: "female" }]), 3);
    assert.equal(await n([{ field: "gender", op: "is", value: " FEMALE " }]), 3);
    // Someone without a value isn't male either.
    assert.equal(await n([{ field: "gender", op: "is_not", value: "male" }]), 4);
    assert.equal(await n([{ field: "plan", op: "one_of", value: ["pro", "team"] }]), 5);
    assert.equal(await n([{ field: "plan", op: "contains", value: "ea" }]), 2);
    assert.equal(await n([{ field: "gender", op: "empty", value: "" }]), 1);
    assert.equal(await n([{ field: "seats", op: "not_empty", value: "" }]), 4);
  });

  test("numbers and dates compare as such; all conditions must match", async () => {
    assert.equal(await n([{ field: "seats", op: "more", value: "10" }]), 2);
    assert.equal(await n([{ field: "seats", op: "less", value: "3,5" }]), 2);
    assert.equal(await n([{ field: "seats", op: "is", value: "12" }]), 1);
    assert.equal(await n([{ field: "signed_up", op: "after", value: "2026-06-01" }]), 3);
    assert.equal(await n([{ field: "signed_up", op: "before", value: "2026-06-01" }]), 1);
    assert.equal(
      await n([
        { field: "plan", op: "one_of", value: ["pro", "team"] },
        { field: "signed_up", op: "after", value: "2026-06-01" },
      ]),
      2,
    );
  });

  test("language, and the email address as text", async () => {
    assert.equal(await n([{ field: "@language", op: "is", value: "fr" }]), 2);
    assert.equal(await n([{ field: "@language", op: "is_not", value: "fr" }]), 4);
    assert.equal(await n([{ field: "@email", op: "ends_with", value: "@Beta.test" }]), 2);
    assert.equal(await n([{ field: "@email", op: "not_ends_with", value: "@beta.test" }]), 4);
    assert.equal(await n([{ field: "@email", op: "contains", value: "ACME" }]), 3);
    assert.equal(await n([{ field: "@email", op: "is", value: " Ana@Acme.test " }]), 1);
    assert.equal(await n([{ field: "@email", op: "is_not", value: "ana@acme.test" }]), 5);
    assert.equal(await n([{ field: "@email", op: "one_of", value: ["ana@acme.test", "DAN@acme.test"] }]), 2);
  });

  test("unsubscribed and do-not-send people stay out, whatever matches", async () => {
    const people = await someRecipients(db, ["cust"], 20, [{ field: "gender", op: "is", value: "female" }]);
    assert.deepEqual(people.map((p) => p.id).sort(), ["w1", "w2", "w3"]);
  });

  test("a condition on a field the lists don't have is ignored, and so is one that doesn't fit its type", async () => {
    // News has no fields: "gender" isn't on it, so everyone on it counts.
    assert.equal(await n([{ field: "gender", op: "is", value: "female" }], ["news"]), 1);
    assert.equal(await n([{ field: "seats", op: "more", value: "lots" }]), 6);
    assert.equal(await n([{ field: "signed_up", op: "contains", value: "2026" }]), 6);
    assert.equal(await n([{ field: "gender", op: "is", value: "" }]), 6);
  });

  test("nothing typed reaches the SQL: field names and values are bound", () => {
    const fields = [{ key: "gender", label: "Gender", type: "text" }];
    const evil = "female') OR 1=1 --";
    const { sql, binds } = conditionsWhere([{ field: "gender", op: "is", value: evil }], fields);
    assert.ok(!sql.includes("female") && !sql.includes("gender"), sql);
    assert.ok(binds.includes(evil.toLowerCase()));
    // A made-up field never becomes SQL at all.
    assert.equal(conditionsWhere([{ field: "x') OR 1=1 --", op: "is", value: "a" }], fields).sql, "");
  });

  test("what's stored is shaped and capped: known operators, at most 10", () => {
    assert.deepEqual(readConditions([{ field: "plan", op: "one_of", value: "Pro, team ,, pro" }]), [{ field: "plan", op: "one_of", value: ["pro", "team"] }]);
    assert.deepEqual(readConditions([{ field: "plan", op: "drop table", value: "x" }, null, "x"]), []);
    assert.equal(readConditions(Array.from({ length: 30 }, () => ({ field: "plan", op: "is", value: "pro" }))).length, 10);
  });
});

/* ---------- Through the server functions ---------- */

const action = (file) => async (name, args, session = CAMPAIGNER) => {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`/campaigns?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
    method: "POST",
    headers: { Cookie: `kb_session=${session}`, Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
    body: await multipart.arrayBuffer(),
  });
  if (res.status !== 200) return { status: res.status };
  return (await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } })).actionResult;
};
const call = action("campaigns");

async function query(name, args, session = CAMPAIGNER) {
  const id = encodeURIComponent(`/src/app/actions/campaigns.ts#${name}`);
  const res = await request(`/campaigns?__rsc&__rsc_action_id=${id}&args=${encodeURIComponent(JSON.stringify(args))}`, {
    headers: { Cookie: `kb_session=${session}`, "x-rsc-data-only": "true" },
  });
  if (res.status !== 200) return { status: res.status };
  return (await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } })).actionResult;
}

const form = (fields) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  return f;
};

async function newCampaign(name) {
  const r = await call("createCampaignAction", [form({ name, template: "blank" })]);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.redirect.split("/").pop().split("?")[0]; // the first one has ?first=1
}

const save = (id, conditions, session) =>
  call(
    "saveCampaignAction",
    [
      form({
        id,
        name: "Women only",
        languages: ["en"],
        default_language: "en",
        sender_id: "none",
        reply_mailbox_id: "none",
        batch_size: "",
        interval_minutes: "",
        list_ids: ["cust"],
        conditions: JSON.stringify(conditions),
        subject_en: "Hello",
        preview_en: "",
        html_en: "<p>Hi</p>",
        button_label_en: "",
        button_url_en: "",
      }),
    ],
    session,
  );

const stored = async (id) =>
  (await db.prepare("SELECT field, operator, value FROM campaign_conditions WHERE campaign_id = ? ORDER BY position").bind(id).all()).results;

describe("campaigns with conditions", () => {
  test("saved with the campaign, copied by Duplicate, and only matching people are in line when it starts", async () => {
    const id = await newCampaign("Women only");
    const r = await save(id, [{ field: "gender", op: "is", value: "female" }]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(await stored(id), [{ field: "gender", operator: "is", value: '"female"' }]);

    const dup = await call("duplicateCampaignAction", [id]);
    assert.equal(dup.ok, true);
    assert.deepEqual(await stored(dup.redirect.split("/").pop()), await stored(id));

    const started = await startCampaign(db, id, { at: Date.now(), now: Date.now() });
    assert.equal(started.ok && started.recipients, 3);
    const inLine = (await db.prepare("SELECT subscriber_id FROM campaign_sends WHERE campaign_id = ? ORDER BY subscriber_id").bind(id).all()).results.map((r) => r.subscriber_id);
    assert.deepEqual(inLine, ["w1", "w2", "w3"]);
    // Started: its conditions don't change any more.
    assert.equal((await save(id, [])).ok, false);
    assert.equal((await stored(id)).length, 1);
  });

  test("a condition left without a valid value stops the send instead of being ignored", async () => {
    const id = await newCampaign("Half written");
    await save(id, [{ field: "seats", op: "more", value: "" }]);
    const html = await (await request(`/campaigns/${id}`, { headers: { Cookie: `kb_session=${CAMPAIGNER}` } })).text();
    assert.ok(html.includes("Give every condition a value, or remove it."));
    await save(id, [{ field: "seats", op: "more", value: "10" }]);
    const fixed = await (await request(`/campaigns/${id}`, { headers: { Cookie: `kb_session=${CAMPAIGNER}` } })).text();
    assert.ok(!fixed.includes("Give every condition a value, or remove it."));
  });

  test("a condition on a field these lists don't have any more stops the send", async () => {
    const id = await newCampaign("Field gone");
    const r = await call("saveCampaignAction", [
      form({ id, name: "Field gone", languages: ["en"], default_language: "en", sender_id: "none", reply_mailbox_id: "none", batch_size: "", interval_minutes: "",
        list_ids: ["news"], conditions: JSON.stringify([{ field: "gender", op: "is", value: "female" }]), subject_en: "Hello", preview_en: "", html_en: "<p>Hi</p>", button_label_en: "", button_url_en: "" }),
    ]);
    assert.equal(r.ok, true, JSON.stringify(r));
    const html = await (await request(`/campaigns/${id}`, { headers: { Cookie: `kb_session=${CAMPAIGNER}` } })).text();
    assert.ok(html.includes("Remove the conditions on fields these lists"), "blocked");
    // Kept, not lost: it's still saved until removed.
    assert.equal((await stored(id)).length, 1);
  });

  test("the editor's count follows the conditions, with the people to preview as", async () => {
    const r = await query("countRecipientsQuery", [["cust"], [{ field: "plan", op: "one_of", value: "pro, team" }]]);
    assert.equal(r.recipients, 5);
    assert.equal(r.onLists, 6);
    assert.equal(r.people.length, 5);
    assert.ok(!r.people.some((p) => p.value === "w3"));
  });

  test("someone without the Campaigns right can't count, save or read conditions, and nothing changes", async () => {
    const id = await newCampaign("Guarded");
    await save(id, [{ field: "plan", op: "is", value: "pro" }]);
    const before = await stored(id);
    assert.equal((await query("countRecipientsQuery", [["cust"], [{ field: "gender", op: "is", value: "female" }]], MEMBER)).status, 403);
    assert.equal((await save(id, [{ field: "gender", op: "is", value: "male" }], MEMBER)).status, 403);
    assert.deepEqual(await stored(id), before);
  });
});
