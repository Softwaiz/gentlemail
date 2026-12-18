/*
 * Connecting Amazon SES: only admins, keys checked with SES before anything is saved, saved sealed with
 * SETTINGS_KEY, never shown again, and nothing saved when SES refuses. SES itself is faked: the Worker's outgoing
 * requests are answered here, and recorded.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { Response as WorkerResponse } from "miniflare";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

const ADMIN = "session-ses-admin", MEMBER = "session-ses-member";
const SETTINGS_KEY = "s".repeat(64);
const KEY_ID = "AKIAEXAMPLEKEY1234", SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";

let mf, db, request;
let asked = []; // requests that left the Worker
let answer; // what SES answers

const account = (over = {}) => () =>
  WorkerResponse.json({ ProductionAccessEnabled: false, SendingEnabled: true, SendQuota: { Max24HourSend: 200, MaxSendRate: 1, SentLast24Hours: 3 }, ...over });
/** As SES answers (checked against the real endpoint): the error type in a header, the message in the body. */
const refuse = (status, type) => () => WorkerResponse.json({ message: "The security token included in the request is invalid." }, { status, headers: { "x-amzn-errortype": type } });

const seed = (t = Date.now()) =>
  [
    ["u1", "admin", ADMIN],
    ["u2", "member", MEMBER],
  ]
    .flatMap(([id, role, session]) => [
      `INSERT INTO users (id, email, name, password_hash, role, can_campaign, created_at) VALUES ('${id}', '${id}@alpha.test', 'U', 'x', '${role}', 1, ${t});`,
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(session))}, '${id}', ${t + 3600e3}, ${t});`,
    ])
    .join("\n");

before(async () => {
  ({ mf, db, request } = await startWorker(seed(), {
    bindings: { SETTINGS_KEY },
    outbound: (req) => {
      // Whose keys they are: asked apart from SES.
      if (new URL(req.url).host === "sts.eu-west-1.amazonaws.com") return new WorkerResponse("<GetCallerIdentityResult><Account>123456789012</Account></GetCallerIdentityResult>");
      asked.push({ url: req.url, method: req.method, headers: Object.fromEntries(req.headers) });
      return answer();
    },
  }));
});
after(() => mf?.dispose());
beforeEach(async () => {
  asked = [];
  answer = account();
  await db.prepare("DELETE FROM settings").run();
});

/** Calls a server function in actions/sending.ts. Its result, or { status } when the guard refused. */
async function call(name, args = [], session = ADMIN, req = request) {
  const multipart = new Response(await encodeReply(args));
  const res = await req(`/campaigns/settings?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/sending.ts#${name}`)}`, {
    method: "POST",
    headers: { ...(session && { Cookie: `kb_session=${session}` }), Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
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
const connect = (over = {}, session = ADMIN) => call("connectSesAction", [form({ access_key_id: KEY_ID, secret_access_key: SECRET, region: "eu-west-1", ...over })], session);
const settings = async () => Object.fromEntries((await db.prepare("SELECT key, value FROM settings").all()).results.map((r) => [r.key, r.value]));

describe("who may connect SES", () => {
  test("a member and a signed-out visitor get nothing, SES isn't called, and nothing is saved", async () => {
    for (const session of [MEMBER, null]) {
      assert.ok([303, 401, 403].includes((await connect({}, session)).status));
      assert.ok([303, 401, 403].includes((await call("refreshSesAction", [], session)).status));
      assert.ok([303, 401, 403].includes((await call("disconnectSesAction", [], session)).status));
    }
    assert.equal(asked.length, 0);
    assert.deepEqual(await settings(), {});
  });

  test("Campaigns → Settings is for admins: a member with the Campaigns right is refused the page and doesn't see its link", async () => {
    const res = await request("/campaigns/settings", { headers: { Cookie: `kb_session=${MEMBER}` } });
    assert.equal(res.status, 403);
    assert.ok(!(await res.text()).includes("Connect Amazon SES"));
    const lists = await (await request("/lists", { headers: { Cookie: `kb_session=${MEMBER}` } })).text();
    assert.ok(lists.includes('href="/lists"') && !lists.includes('href="/campaigns/settings"'));
    assert.equal((await request("/campaigns/settings")).status, 303, "signed out: to sign-in");
  });

  test("an admin finds it in the Campaigns group of the sidebar, and no longer on the Admin page", async () => {
    const page = await (await request("/campaigns/settings", { headers: { Cookie: `kb_session=${ADMIN}` } })).text();
    assert.ok(page.includes("Campaign settings") && page.includes("Connect Amazon SES"));
    assert.ok(page.includes('href="/campaigns/settings"') && page.includes('aria-current="page"'));
    const admin = await (await request("/admin", { headers: { Cookie: `kb_session=${ADMIN}` } })).text();
    assert.ok(!admin.includes("Connect Amazon SES"));
  });
});

describe("connecting", () => {
  test("the keys are checked with SES (signed, in the chosen region), then saved sealed with what SES said", async () => {
    const r = await connect();
    assert.equal(r.ok, true, r.error);
    assert.match(r.message, /sandbox/);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].url, "https://email.eu-west-1.amazonaws.com/v2/email/account");
    assert.match(asked[0].headers.authorization, new RegExp(`^AWS4-HMAC-SHA256 Credential=${KEY_ID}/\\d{8}/eu-west-1/ses/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$`));
    const s = await settings();
    assert.match(s.ses_keys, /^v1\./);
    assert.ok(!s.ses_keys.includes(SECRET) && !s.ses_keys.includes(KEY_ID), "the keys are sealed");
    const a = JSON.parse(s.ses_account);
    assert.deepEqual({ ...a, checkedAt: 0 }, { region: "eu-west-1", keyEnd: "1234", production: false, sendingEnabled: true, max24h: 200, maxPerSecond: 1, sent24h: 3, checkedAt: 0 });
  });

  test("Campaigns → Settings shows the account, never the keys", async () => {
    await connect();
    const html = await (await request("/campaigns/settings", { headers: { Cookie: `kb_session=${ADMIN}` } })).text();
    for (const shown of ["In the SES sandbox", "…1234", "eu-west-1"]) assert.ok(html.includes(shown), shown);
    assert.ok(!html.includes(SECRET) && !html.includes(KEY_ID));
  });

  test("keys AWS doesn't know: refused, with what to check, and nothing saved", async () => {
    answer = refuse(403, "UnrecognizedClientException");
    const r = await connect();
    assert.equal(r.ok, false);
    assert.match(r.error, /didn't accept these keys/);
    assert.deepEqual(await settings(), {});
  });

  test("keys without the SES permission: refused, pointing to the region first, then the policy", async () => {
    answer = refuse(403, "AccessDeniedException");
    const r = await connect();
    assert.match(r.error, /check the region/);
    assert.match(r.error, /IAM policy/);
    assert.deepEqual(await settings(), {});
  });

  test("a refusal that names what AWS refused says it, with the region the keys were tried in", async () => {
    answer = () =>
      WorkerResponse.json(
        { message: "User: arn:aws:iam::123456789012:user/gentlemail is not authorized to perform: ses:GetAccount on resource: *" },
        { status: 403, headers: { "x-amzn-errortype": "AccessDeniedException" } },
      );
    const r = await connect();
    assert.match(r.error, /AWS refused ses:GetAccount in eu-west-1/);
    assert.deepEqual(await settings(), {});
  });

  test("a region SES doesn't send from, or a malformed key: refused before calling AWS", async () => {
    for (const over of [{ region: "mars-north-1" }, { access_key_id: "not a key" }, { secret_access_key: "" }]) {
      assert.equal((await connect(over)).ok, false, JSON.stringify(over));
    }
    assert.equal(asked.length, 0);
    assert.deepEqual(await settings(), {});
  });

  test("new keys replace the old ones only once SES accepts them", async () => {
    await connect();
    const first = await settings();
    answer = refuse(403, "UnrecognizedClientException");
    assert.equal((await connect({ access_key_id: "AKIAOTHERKEY99990000" })).ok, false);
    assert.deepEqual(await settings(), first);
  });
});

describe("once connected", () => {
  test("Check again asks SES with the saved keys and updates what's shown", async () => {
    await connect();
    asked = [];
    answer = account({ ProductionAccessEnabled: true, SendQuota: { Max24HourSend: 50000, MaxSendRate: 14, SentLast24Hours: 10 } });
    assert.equal((await call("refreshSesAction")).ok, true);
    assert.match(asked[0].headers.authorization, new RegExp(`Credential=${KEY_ID}/`));
    const a = JSON.parse((await settings()).ses_account);
    assert.equal(a.production, true);
    assert.equal(a.max24h, 50000);
    assert.equal(a.maxPerSecond, 14);
  });

  test("Disconnect deletes the keys and what SES said", async () => {
    await connect();
    assert.equal((await call("disconnectSesAction")).ok, true);
    // Only whose account it was stays, to know another one when it's connected.
    assert.deepEqual(await settings(), { ses_owner: "eu-west-1:123456789012" });
    assert.equal((await call("refreshSesAction")).ok, false);
  });
});

describe("without SETTINGS_KEY", () => {
  test("SES can't be connected, the page says why, and nothing is saved", async () => {
    const other = await startWorker(seed(), { outbound: () => account()() });
    try {
      const r = await call("connectSesAction", [form({ access_key_id: KEY_ID, secret_access_key: SECRET, region: "eu-west-1" })], ADMIN, other.request);
      assert.equal(r.ok, false);
      assert.match(r.error, /SETTINGS_KEY/);
      assert.equal((await other.db.prepare("SELECT COUNT(*) AS n FROM settings").first()).n, 0);
      const html = await (await other.request("/campaigns/settings", { headers: { Cookie: `kb_session=${ADMIN}` } })).text();
      assert.ok(html.includes("A secret is missing"));
    } finally {
      await other.mf.dispose();
    }
  });

  test("keys saved under another SETTINGS_KEY can't be opened: Check again says to connect again", async () => {
    await connect();
    const sealed = await settings();
    const other = await startWorker(seed(), { bindings: { SETTINGS_KEY: "o".repeat(64) }, outbound: () => account()() });
    try {
      for (const [k, v] of Object.entries(sealed)) await other.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").bind(k, v).run();
      const r = await call("refreshSesAction", [], ADMIN, other.request);
      assert.equal(r.ok, false);
      assert.match(r.error, /Connect SES again/);
    } finally {
      await other.mf.dispose();
    }
  });
});
