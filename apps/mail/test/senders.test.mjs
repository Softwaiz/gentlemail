/*
 * Senders, SES events and the do-not-send list (PRD 16, items 7, 16 and 17). Amazon SES and SNS are faked: the
 * Worker's outgoing requests are answered here and recorded. SNS messages are signed here with a key whose
 * certificate the fake SNS serves, as SNS does; forged ones are signed with another key, or not at all.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign as rsaSign } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { Response as WorkerResponse } from "miniflare";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";
import { buildMime } from "../src/lib/mime.ts";
import { sendErrorKind } from "../src/lib/send/errors.ts";

const ADMIN = "session-snd-admin", CAMPAIGNER = "session-snd-campaigner", MEMBER = "session-snd-member";
const SETTINGS_KEY = "s".repeat(64);
const KEY_ID = "AKIAEXAMPLEKEY1234", SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
const NAME = "gentlemail-mail-example-com";
const TOPIC = `arn:aws:sns:eu-west-1:123456789012:${NAME}`;
const CERT = "https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-test.pem";
const TOKENS = ["tokenone", "tokentwo", "tokenthree"];

/* ---------- A certificate for the fake SNS, built by hand (DER) around a fresh RSA key ---------- */

const derLen = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
};
function certificatePem(publicKey) {
  const alg = der(0x30, der(0x06, Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b])), Buffer.from([5, 0]));
  const tbs = der(0x30, der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1])), alg, der(0x30), der(0x30), der(0x30), publicKey.export({ type: "spki", format: "der" }));
  const cert = der(0x30, tbs, alg, der(0x03, Buffer.from([0, 1, 2, 3])));
  return `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").replace(/.{64}/g, "$&\n")}\n-----END CERTIFICATE-----\n`;
}
const sns = generateKeyPairSync("rsa", { modulusLength: 2048 });
const forger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = certificatePem(sns.publicKey);

/** A message as SNS posts it, signed (version 1: SHA-1, 2: SHA-256) unless `signWith` is null. */
function snsMessage(type, fields, { version = "1", certUrl = CERT, signWith = sns.privateKey, topic = TOPIC } = {}) {
  const m = { Type: type, MessageId: randomUUID(), TopicArn: topic, Timestamp: new Date().toISOString(), SignatureVersion: version, SigningCertURL: certUrl, ...fields };
  const keys = type === "Notification" ? ["Message", "MessageId", ...("Subject" in m ? ["Subject"] : []), "Timestamp", "TopicArn", "Type"] : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  const text = keys.map((k) => `${k}\n${m[k]}\n`).join("");
  if (signWith) m.Signature = rsaSign(version === "1" ? "sha1" : "sha256", Buffer.from(text), signWith).toString("base64");
  return m;
}
const bounce = (bounceType, emailAddress, diagnosticCode = "smtp; 550 5.1.1 user unknown") =>
  JSON.stringify({ eventType: "Bounce", bounce: { bounceType, bounceSubType: "General", bouncedRecipients: [{ emailAddress, diagnosticCode }] }, mail: {} });
const complaint = (emailAddress) => JSON.stringify({ eventType: "Complaint", complaint: { complaintFeedbackType: "abuse", complainedRecipients: [{ emailAddress }] }, mail: {} });

/* ---------- The fake AWS ---------- */

let mf, db, request;
let asked = []; // requests that left the Worker: { method, url, body }
let identity; // what GetEmailIdentity answers
let override = {}; // "METHOD host/path" → answer, for one test
let snsConfirmed = false; // SNS already has the subscription confirmed
let logs = []; // what the Worker logged

const json = (body, status = 200, type) => WorkerResponse.json(body, { status, headers: type ? { "x-amzn-errortype": type } : {} });
const xml = (inner) => new WorkerResponse(`<Response><Result>${inner}</Result></Response>`, { headers: { "content-type": "text/xml" } });

async function aws(req) {
  const url = new URL(req.url);
  const body = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
  asked.push({ method: req.method, url: req.url, body });
  const key = `${req.method} ${url.host}${url.pathname}`;
  if (override[key]) return override[key](body);
  if (url.host === "email.eu-west-1.amazonaws.com") {
    if (key.endsWith("/v2/email/account")) return json({ ProductionAccessEnabled: true, SendingEnabled: true, SendQuota: { Max24HourSend: 50000, MaxSendRate: 14, SentLast24Hours: 10 } });
    if (req.method === "POST" && url.pathname === "/v2/email/identities") return json({ IdentityType: "DOMAIN", VerifiedForSendingStatus: false, DkimAttributes: { Status: "PENDING", Tokens: TOKENS } });
    if (req.method === "GET" && url.pathname.startsWith("/v2/email/identities/")) return json(identity);
    if (url.pathname === "/v2/email/outbound-emails") return json({ MessageId: "0102-test-message" });
    return json({});
  }
  if (url.host === "sns.eu-west-1.amazonaws.com") {
    if (url.pathname.endsWith(".pem")) return new WorkerResponse(PEM);
    if (url.searchParams.get("Action") === "ConfirmSubscription") return xml(`<SubscriptionArn>${TOPIC}:sub-1</SubscriptionArn>`);
    const action = new URLSearchParams(body).get("Action");
    if (action === "CreateTopic") return xml(`<TopicArn>${TOPIC}</TopicArn>`);
    // As SNS does: with ReturnSubscriptionArn, an ARN either way; without, "pending confirmation" until confirmed.
    if (action === "Subscribe")
      return xml(`<SubscriptionArn>${new URLSearchParams(body).get("ReturnSubscriptionArn") === "true" || snsConfirmed ? `${TOPIC}:sub-1` : "pending confirmation"}</SubscriptionArn>`);
    return xml("");
  }
  if (url.host === "sts.eu-west-1.amazonaws.com") return xml("<Account>123456789012</Account>");
  // Anyone else's server, serving a certificate for the forger's key.
  if (url.pathname.endsWith(".pem")) return new WorkerResponse(certificatePem(forger.publicKey));
  return new WorkerResponse("nothing here", { status: 404 });
}

const pendingIdentity = () => ({
  VerifiedForSendingStatus: false,
  DkimAttributes: { Status: "PENDING", Tokens: TOKENS },
  MailFromAttributes: { MailFromDomain: "bounce.news.example.com", MailFromDomainStatus: "PENDING" },
});

const seed = (t = Date.now()) =>
  [
    ...[
      ["u1", "admin", 1, ADMIN],
      ["u2", "member", 1, CAMPAIGNER],
      ["u3", "member", 0, MEMBER],
    ].flatMap(([id, role, campaigns, session]) => [
      `INSERT INTO users (id, email, name, password_hash, role, can_campaign, created_at) VALUES ('${id}', '${id}@alpha.test', 'U', 'x', '${role}', ${campaigns}, ${t});`,
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(session))}, '${id}', ${t + 3600e3}, ${t});`,
    ]),
    `INSERT INTO lists (id, name, created_at, updated_at) VALUES ('l1', 'News', ${t}, ${t});`,
    `INSERT INTO lists (id, name, created_at, updated_at) VALUES ('l2', 'Product', ${t}, ${t});`,
  ].join("\n");

const people = [
  ["s1", "gone@example.org", [["l1", "subscribed"], ["l2", "pending"]]],
  ["s2", "full@example.org", [["l1", "subscribed"]]],
  ["s3", "angry@example.org", [["l1", "subscribed"], ["l2", "subscribed"]]],
  ["s4", "left@example.org", [["l1", "unsubscribed"]]],
];

before(async () => {
  ({ mf, db, request } = await startWorker(seed(), { bindings: { SETTINGS_KEY, PUBLIC_URL: "https://mail.example.com" }, outbound: aws, onLog: (line) => logs.push(line) }));
});
after(() => mf?.dispose());
beforeEach(async () => {
  asked = [];
  logs = [];
  override = {};
  snsConfirmed = false;
  identity = pendingIdentity();
  const t = Date.now();
  await db.batch([
    db.prepare("DELETE FROM settings"),
    db.prepare("DELETE FROM senders"),
    db.prepare("DELETE FROM do_not_send"),
    db.prepare("DELETE FROM list_members"),
    db.prepare("DELETE FROM subscribers"),
    ...people.flatMap(([id, email, lists]) => [
      db.prepare("INSERT INTO subscribers (id, email, created_at, updated_at) VALUES (?, ?, ?, ?)").bind(id, email, t, t),
      ...lists.map(([list, status]) =>
        db.prepare("INSERT INTO list_members (list_id, subscriber_id, status, source, created_at, updated_at) VALUES (?, ?, ?, 'manual', ?, ?)").bind(list, id, status, t, t),
      ),
    ]),
  ]);
});

/** Calls a server function. Its result, or { status } when the guard refused. */
async function call(file, name, args = [], session = ADMIN, page = "/campaigns/settings/senders") {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`${page}?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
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
const connect = () => call("sending", "connectSesAction", [form({ access_key_id: KEY_ID, secret_access_key: SECRET, region: "eu-west-1" })], ADMIN, "/campaigns/settings");
const addSender = (email = "news@news.example.com", name = "Example News", session = ADMIN) => call("senders", "createSenderAction", [form({ email, name })], session);
const page = async (path, session = ADMIN) => (await request(path, { headers: { Cookie: `kb_session=${session}` } })).text();
const sender = () => db.prepare("SELECT * FROM senders").first();
const events = async () => JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'ses_events'").first())?.value ?? "null");
const memberships = async () =>
  Object.fromEntries((await db.prepare("SELECT list_id || ':' || subscriber_id AS k, status || ':' || IFNULL(left_via, '') AS v FROM list_members").all()).results.map((r) => [r.k, r.v]));
const blocked = async () => (await db.prepare("SELECT email, reason, detail FROM do_not_send ORDER BY email").all()).results;
const post = (m) => request("/hooks/ses", { method: "POST", headers: { "content-type": "text/plain; charset=UTF-8", "x-amz-sns-message-type": m.Type }, body: JSON.stringify(m) });
const sesAsked = (method, path) => asked.filter((a) => a.method === method && new URL(a.url).host.startsWith("email.") && new URL(a.url).pathname === path);
const snsAction = (action) => asked.filter((a) => new URLSearchParams(a.body).get("Action") === action);

/** SES connected and one sender, with the SNS subscription set up (not confirmed yet). */
async function ready({ verified = false } = {}) {
  assert.equal((await connect()).ok, true);
  if (verified) identity = { ...pendingIdentity(), VerifiedForSendingStatus: true, DkimAttributes: { Status: "SUCCESS", Tokens: TOKENS } };
  const r = await addSender();
  assert.equal(r.ok, true, r.error);
  asked = [];
}

describe("who may manage senders and the do-not-send list", () => {
  test("a member, someone with only the Campaigns right, and a signed-out visitor get nothing, and nothing changes", async () => {
    await ready();
    await db.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES ('kept@example.org', 'manual', '', 1)").run();
    const before = { sender: await sender(), blocked: await blocked(), events: await events() };
    const id = before.sender.id;
    for (const session of [MEMBER, CAMPAIGNER, null]) {
      for (const [name, args] of [
        ["createSenderAction", [form({ email: "other@news.example.com", name: "X" })]],
        ["checkSenderAction", [id]],
        ["sendTestAction", [id]],
        ["removeSenderAction", [id]],
        ["setUpEventsAction", []],
        ["blockAddressAction", [form({ email: "new@example.org" })]],
        ["unblockAddressAction", ["kept@example.org"]],
      ]) {
        const r = await call("senders", name, args, session);
        assert.ok([303, 401, 403].includes(r.status), `${name} as ${session}: ${JSON.stringify(r)}`);
      }
    }
    assert.equal(asked.length, 0, "AWS isn't called");
    assert.deepEqual({ sender: await sender(), blocked: await blocked(), events: await events() }, before);
  });

  test("the Senders and Do not send tabs are for admins: others are refused, signed-out visitors sent to sign in", async () => {
    await db.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES ('secret@example.org', 'manual', '', 1)").run();
    for (const path of ["/campaigns/settings/senders", "/campaigns/settings/do-not-send"]) {
      for (const session of [MEMBER, CAMPAIGNER]) {
        const res = await request(path, { headers: { Cookie: `kb_session=${session}` } });
        assert.equal(res.status, 403, `${path} as ${session}`);
        assert.ok(!(await res.text()).includes("secret@example.org"));
      }
      assert.equal((await request(path)).status, 303);
    }
  });
});

describe("adding a sender", () => {
  test("creates the SES identity with Easy DKIM, the MAIL FROM on bounce.<domain>, and the event reporting first", async () => {
    assert.equal((await connect()).ok, true);
    asked = [];
    const r = await addSender();
    assert.equal(r.ok, true, r.error);

    // SNS: a topic SES may publish to, and an HTTPS subscription to this instance.
    assert.equal(new URLSearchParams(snsAction("CreateTopic")[0].body).get("Name"), NAME);
    const policy = JSON.parse(new URLSearchParams(snsAction("SetTopicAttributes")[0].body).get("AttributeValue"));
    assert.equal(policy.Statement[0].Principal.Service, "ses.amazonaws.com");
    assert.equal(policy.Statement[0].Condition.ArnLike["AWS:SourceArn"], `arn:aws:ses:eu-west-1:123456789012:configuration-set/${NAME}`);
    const sub = new URLSearchParams(snsAction("Subscribe")[0].body);
    assert.deepEqual([sub.get("Protocol"), sub.get("Endpoint"), sub.get("TopicArn")], ["https", "https://mail.example.com/hooks/ses", TOPIC]);
    for (const a of [...snsAction("CreateTopic"), ...snsAction("Subscribe")]) assert.match(a.url, /^https:\/\/sns\.eu-west-1\.amazonaws\.com\//);

    // SES: the configuration set, publishing bounces and complaints to the topic.
    assert.deepEqual(JSON.parse(sesAsked("POST", "/v2/email/configuration-sets")[0].body), { ConfigurationSetName: NAME });
    const dest = JSON.parse(sesAsked("POST", `/v2/email/configuration-sets/${NAME}/event-destinations`)[0].body);
    assert.deepEqual(dest.EventDestination.MatchingEventTypes, ["BOUNCE", "COMPLAINT"]);
    assert.equal(dest.EventDestination.SnsDestination.TopicArn, TOPIC);

    // The identity, then its MAIL FROM, then what SES says about it.
    assert.deepEqual(JSON.parse(sesAsked("POST", "/v2/email/identities")[0].body), { EmailIdentity: "news.example.com", ConfigurationSetName: NAME });
    assert.deepEqual(JSON.parse(sesAsked("PUT", "/v2/email/identities/news.example.com/mail-from")[0].body), { MailFromDomain: "bounce.news.example.com", BehaviorOnMxFailure: "USE_DEFAULT_VALUE" });
    assert.equal(sesAsked("GET", "/v2/email/identities/news.example.com").length, 1);

    const s = await sender();
    assert.deepEqual([s.email, s.name, s.domain, s.status, s.identity_created], ["news@news.example.com", "Example News", "news.example.com", "pending", 1]);
    const records = JSON.parse(s.dns);
    assert.deepEqual(
      records.map((x) => [x.type, x.name, x.value]),
      [
        ...TOKENS.map((tk) => ["CNAME", `${tk}._domainkey.news.example.com`, `${tk}.dkim.amazonses.com`]),
        ["MX", "bounce.news.example.com", "10 feedback-smtp.eu-west-1.amazonses.com"],
        ["TXT", "bounce.news.example.com", '"v=spf1 include:amazonses.com ~all"'],
        ["TXT", "_dmarc.news.example.com", '"v=DMARC1; p=none;"'],
      ],
    );
    assert.deepEqual(await events(), { ...(await events()), configurationSet: NAME, topicArn: TOPIC, endpoint: "https://mail.example.com/hooks/ses", confirmed: false });
  });

  test("the Senders tab shows the sender and the records to add", async () => {
    await ready();
    const html = await page("/campaigns/settings/senders");
    for (const shown of ["news@news.example.com", "Waiting for DNS", "tokenone._domainkey.news.example.com", "tokenone.dkim.amazonses.com", "bounce.news.example.com", "feedback-smtp.eu-west-1.amazonses.com", "include:amazonses.com"])
      assert.ok(html.includes(shown), shown);
  });

  test("an identity already in SES is kept: not marked as GentleMail's, so removing the sender leaves it", async () => {
    assert.equal((await connect()).ok, true);
    override["POST email.eu-west-1.amazonaws.com/v2/email/identities"] = () => json({ message: "exists" }, 400, "AlreadyExistsException");
    assert.equal((await addSender()).ok, true);
    assert.equal((await sender()).identity_created, 0);
    asked = [];
    assert.equal((await call("senders", "removeSenderAction", [(await sender()).id])).ok, true);
    assert.equal(sesAsked("DELETE", "/v2/email/identities/news.example.com").length, 0);
    assert.equal(await sender(), null);
  });

  test("refused without SES, for a bad address, or for an address that's already a sender; nothing saved", async () => {
    assert.equal((await addSender()).ok, false, "SES not connected");
    assert.equal(asked.length, 0);
    assert.equal((await connect()).ok, true);
    assert.equal((await addSender("not an address")).ok, false);
    assert.equal(await sender(), null);
    assert.equal((await addSender()).ok, true);
    assert.equal((await addSender("NEWS@news.example.com")).ok, false);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM senders").first()).n, 1);
  });

  test("a second sender on the same domain reuses its identity", async () => {
    await ready();
    assert.equal((await addSender("hello@news.example.com", "Hello")).ok, true);
    assert.equal(sesAsked("POST", "/v2/email/identities").length, 0);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM senders WHERE domain = 'news.example.com'").first()).n, 2);
  });

  test("an instance without an https address can't get reports: the sender is added anyway, and it says why", async () => {
    const other = await startWorker(seed(), { bindings: { SETTINGS_KEY }, outbound: aws });
    try {
      const callOther = async (file, name, args) => {
        const multipart = new Response(await encodeReply(args));
        const res = await other.request(`/campaigns/settings/senders?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
          method: "POST",
          headers: { Cookie: `kb_session=${ADMIN}`, Origin: BASE, "Content-Type": multipart.headers.get("content-type"), "x-rsc-data-only": "true" },
          body: await multipart.arrayBuffer(),
        });
        return (await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } })).actionResult;
      };
      assert.equal((await callOther("sending", "connectSesAction", [form({ access_key_id: KEY_ID, secret_access_key: SECRET, region: "eu-west-1" })])).ok, true);
      const r = await callOther("senders", "createSenderAction", [form({ email: "news@news.example.com", name: "" })]);
      assert.equal(r.ok, true);
      assert.match(r.message, /https/);
      assert.equal((await other.db.prepare("SELECT COUNT(*) AS n FROM senders").first()).n, 1);
    } finally {
      await other.mf.dispose();
    }
  });
});

describe("checking and removing", () => {
  test("Check again asks SES and saves the status of each record", async () => {
    await ready();
    identity = {
      VerifiedForSendingStatus: true,
      DkimAttributes: { Status: "SUCCESS", Tokens: TOKENS },
      MailFromAttributes: { MailFromDomain: "bounce.news.example.com", MailFromDomainStatus: "SUCCESS" },
    };
    const r = await call("senders", "checkSenderAction", [(await sender()).id]);
    assert.equal(r.ok, true);
    assert.match(r.message, /Verified/);
    const s = await sender();
    assert.equal(s.status, "verified");
    assert.ok(s.checked_at > 0);
    assert.deepEqual([...new Set(JSON.parse(s.dns).map((x) => x.status))], ["ok", "recommended"]);
    assert.ok((await page("/campaigns/settings/senders")).includes("Verified"));
  });

  test("DKIM records SES can't find: failed", async () => {
    await ready();
    identity = { ...pendingIdentity(), DkimAttributes: { Status: "FAILED", Tokens: TOKENS } };
    await call("senders", "checkSenderAction", [(await sender()).id]);
    assert.equal((await sender()).status, "failed");
  });

  test("removing the last sender of a domain GentleMail added deletes the identity, and lists lose it as their sender", async () => {
    await ready();
    const id = (await sender()).id;
    await db.prepare("UPDATE lists SET sender_id = ? WHERE id = 'l1'").bind(id).run();
    assert.equal((await call("senders", "removeSenderAction", [id])).ok, true);
    assert.equal(sesAsked("DELETE", "/v2/email/identities/news.example.com").length, 1);
    assert.equal(await sender(), null);
    assert.equal((await db.prepare("SELECT sender_id FROM lists WHERE id = 'l1'").first()).sender_id, null);
  });
});

describe("several senders", () => {
  test("removing one leaves the others as they were, and the domain they share in SES", async () => {
    await ready();
    assert.equal((await addSender("hello@news.example.com", "Hello")).ok, true);
    const row = (email) => db.prepare("SELECT * FROM senders WHERE email = ?").bind(email).first();
    const other = await row("hello@news.example.com");
    asked = [];
    assert.equal((await call("senders", "removeSenderAction", [(await row("news@news.example.com")).id])).ok, true);
    assert.equal(sesAsked("DELETE", "/v2/email/identities/news.example.com").length, 0);
    assert.equal(await row("news@news.example.com"), null);
    assert.deepEqual(await row("hello@news.example.com"), other);
    // Now it's the last one: its domain goes from SES with it.
    assert.equal((await call("senders", "removeSenderAction", [other.id])).ok, true);
    assert.equal(sesAsked("DELETE", "/v2/email/identities/news.example.com").length, 1);
  });

  test("the tabs count them, and the addresses not to send to", async () => {
    await ready();
    assert.equal((await addSender("hello@news.example.com", "Hello")).ok, true);
    await db.batch(["a", "b", "c"].map((n) => db.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES (?, 'manual', '', 1)").bind(`${n}@example.org`)));
    const props = (await page("/campaigns/settings/sending")).replaceAll("\\", "");
    const countOf = (href) => props.match(new RegExp(`"href":"${href}","label":"[^"]*","count":(\\d+)`))?.[1];
    assert.deepEqual([countOf("/campaigns/settings/senders"), countOf("/campaigns/settings/do-not-send")], ["2", "3"]);
  });

  test("a list takes a verified sender only, and its page offers no other", async () => {
    await db.batch([["yes", "verified"], ["no", "pending"]].map(([id, status]) => db.prepare("INSERT INTO senders (id, email, name, domain, status, created_at, updated_at) VALUES (?, ?, '', 'news.example.com', ?, 1, 1)").bind(id, `${id}@news.example.com`, status)));
    const html = await page("/lists/l2");
    assert.ok(html.includes("yes@news.example.com") && !html.includes("no@news.example.com"));
    const choose = (id) => call("lists", "updateListAction", [form({ id: "l2", name: "Product", sender_id: id })], ADMIN, "/lists");
    assert.deepEqual([(await choose("no")).ok, (await choose("gone")).ok, (await choose("yes")).ok], [false, false, true]);
  });
});

describe("sending through SES", () => {
  const testSend = async () => call("senders", "sendTestAction", [(await sender()).id]);
  const outbound = () => sesAsked("POST", "/v2/email/outbound-emails");

  test("a verified sender sends a raw MIME message, with the configuration set", async () => {
    await ready({ verified: true });
    const r = await testSend();
    assert.equal(r.ok, true, r.error);
    const sent = JSON.parse(outbound()[0].body);
    assert.equal(sent.FromEmailAddress, "news@news.example.com");
    assert.deepEqual(sent.Destination, { ToAddresses: ["u1@alpha.test"] });
    assert.equal(sent.ConfigurationSetName, NAME);
    const raw = Buffer.from(sent.Content.Raw.Data, "base64").toString();
    assert.match(raw, /^From: "Example News" <news@news\.example\.com>\r\n/);
    assert.match(raw, /\r\nTo: <u1@alpha\.test>\r\n/);
    assert.match(raw, /Content-Type: multipart\/alternative/);
  });

  test("a sender that isn't verified yet sends nothing", async () => {
    await ready();
    assert.equal((await testSend()).ok, false);
    assert.equal(outbound().length, 0);
  });

  test("an address on the do-not-send list is never sent to", async () => {
    await ready({ verified: true });
    assert.equal((await call("senders", "blockAddressAction", [form({ email: "U1@alpha.test" })])).ok, true);
    assert.equal((await testSend()).ok, false);
    assert.equal(outbound().length, 0);
  });

  test("SES's refusals are told apart: throttled, rejected, not ready, unavailable", async () => {
    await ready({ verified: true });
    const cases = [
      [429, "TooManyRequestsException", /sending rate/],
      [400, "MessageRejected", /refused/],
      [400, "AccountSuspendedException", /can't send from this sender/],
      [400, "MailFromDomainNotVerifiedException", /can't send from this sender/],
      [500, "InternalFailure", /couldn't be reached/],
    ];
    for (const [status, type, said] of cases) {
      override["POST email.eu-west-1.amazonaws.com/v2/email/outbound-emails"] = () => json({ message: "no" }, status, type);
      const r = await testSend();
      assert.equal(r.ok, false, type);
      assert.match(r.error, said, type);
    }
  });

  test("errors map to the send contract's kinds", () => {
    assert.equal(sendErrorKind({ kind: "other", status: 429, type: "TooManyRequestsException" }), "throttled");
    assert.equal(sendErrorKind({ kind: "other", status: 400, type: "LimitExceededException" }), "throttled");
    assert.equal(sendErrorKind({ kind: "other", status: 400, type: "MessageRejected" }), "rejected");
    assert.equal(sendErrorKind({ kind: "other", status: 400, type: "BadRequestException" }), "rejected");
    assert.equal(sendErrorKind({ kind: "other", status: 400, type: "AccountSuspendedException" }), "not_connected");
    assert.equal(sendErrorKind({ kind: "other", status: 400, type: "SendingPausedException" }), "not_connected");
    assert.equal(sendErrorKind({ kind: "other", status: 400, type: "MailFromDomainNotVerifiedException" }), "not_connected");
    assert.equal(sendErrorKind({ kind: "keys", status: 403, type: "UnrecognizedClientException" }), "not_connected");
    assert.equal(sendErrorKind({ kind: "unreachable", type: "" }), "unavailable");
    assert.equal(sendErrorKind({ kind: "other", status: 503, type: "ServiceUnavailable" }), "unavailable");
  });

  test("the raw message keeps our headers, on one line each, and encodes what isn't ASCII", () => {
    const raw = buildMime(
      {
        from: { address: "news@news.example.com", name: "Équipe \"News\"" },
        to: "someone@example.org",
        replyTo: "hello+c42@example.com",
        subject: "Nouveautés de décembre",
        text: "Bonjour, voici les nouveautés.",
        html: "<p>Bonjour</p>",
        headers: {
          "List-Unsubscribe": "<https://mail.example.com/u/abc>",
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          "Message-ID": "<c42.s1@mail.example.com>",
          "X-Sneaky": "a\r\nBcc: victim@example.org",
          Bcc: "victim@example.org",
          "Bad Name": "x",
        },
      },
      { date: new Date("2026-12-05T10:00:00Z"), boundary: "b1" },
    );
    const head = raw.split("\r\n\r\n")[0].split("\r\n");
    assert.ok(head.includes("List-Unsubscribe: <https://mail.example.com/u/abc>"));
    assert.ok(head.includes("List-Unsubscribe-Post: List-Unsubscribe=One-Click"));
    assert.ok(head.includes("Message-ID: <c42.s1@mail.example.com>"));
    assert.ok(head.includes("Reply-To: <hello+c42@example.com>"));
    assert.ok(head.includes("Date: Sat, 05 Dec 2026 10:00:00 +0000"));
    assert.ok(head.includes("X-Sneaky: a Bcc: victim@example.org"));
    assert.ok(!head.some((h) => /^Bcc:|^Bad Name/.test(h)));
    assert.ok(head.includes(`Subject: =?UTF-8?B?${Buffer.from("Nouveautés de décembre").toString("base64")}?=`));
    assert.ok(head.includes(`From: =?UTF-8?B?${Buffer.from('Équipe "News"').toString("base64")}?= <news@news.example.com>`));
    const parts = raw.split("--b1");
    assert.equal(parts.length, 4);
    assert.ok(Buffer.from(parts[1].split("\r\n\r\n")[1], "base64").toString().includes("voici les nouveautés"));
    assert.ok(raw.endsWith("--b1--\r\n"));
  });
});

describe("SES events through SNS", () => {
  test("a signed subscription confirmation is confirmed by visiting SNS's SubscribeURL", async () => {
    await ready();
    const url = "https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=x&Token=t0k";
    const res = await post(snsMessage("SubscriptionConfirmation", { Message: "You have chosen to subscribe", SubscribeURL: url, Token: "t0k" }));
    assert.equal(res.status, 200);
    assert.ok(asked.some((a) => a.method === "GET" && a.url === url));
    assert.equal((await events()).confirmed, true);
    assert.ok((await page("/campaigns/settings")).includes("Bounce and complaint reports"));
  });

  test("a confirmation whose SubscribeURL isn't SNS's is refused and not visited", async () => {
    await ready();
    const url = "https://evil.example/?Action=ConfirmSubscription";
    const res = await post(snsMessage("SubscriptionConfirmation", { Message: "x", SubscribeURL: url, Token: "t" }));
    assert.equal(res.status, 403);
    assert.ok(!asked.some((a) => a.url === url));
    assert.equal((await events()).confirmed, false);
  });

  for (const version of ["1", "2"]) {
    test(`a permanent bounce (signature version ${version}) blocks the address and marks it bounced on every list`, async () => {
      await ready();
      const res = await post(snsMessage("Notification", { Message: bounce("Permanent", "Gone@example.org") }, { version }));
      assert.equal(res.status, 200);
      assert.deepEqual(await blocked(), [{ email: "gone@example.org", reason: "bounce", detail: "smtp; 550 5.1.1 user unknown" }]);
      const m = await memberships();
      assert.equal(m["l1:s1"], "bounced:bounce");
      assert.equal(m["l2:s1"], "bounced:bounce");
      assert.equal(m["l1:s2"], "subscribed:");
      assert.equal((await events()).confirmed, true, "events arriving prove the subscription works");
    });
  }

  test("a write that fails shows D1's error, never the values it was given", async () => {
    await ready();
    await db.prepare("CREATE TRIGGER fail_do_not_send BEFORE INSERT ON do_not_send BEGIN SELECT RAISE(ABORT, 'made to fail'); END").run();
    let answer;
    try {
      const res = await post(snsMessage("Notification", { Message: bounce("Permanent", "canary-address@example.org", "smtp; 550 canary-detail") }));
      answer = `${res.status} ${await res.text()}`;
      for (let i = 0; i < 100 && !logs.some((l) => l.includes("made to fail")); i++) await new Promise((r) => setTimeout(r, 50)); // logs arrive after the answer
    } finally {
      await db.prepare("DROP TRIGGER fail_do_not_send").run();
    }
    // The error reaches the answer and the logs: D1's message, not Drizzle's, which lists the values.
    assert.match(answer, /made to fail/);
    assert.ok(logs.some((l) => l.includes("made to fail")), "the error is logged");
    for (const shown of [answer, ...logs]) assert.doesNotMatch(shown, /canary|Failed query|params:/, `a bound value is shown: ${shown.slice(0, 500)}`);
  });

  test("a complaint blocks the address and marks it on every list; someone who had left stays unsubscribed", async () => {
    await ready();
    await post(snsMessage("Notification", { Message: complaint("angry@example.org"), Subject: "Amazon SES Email Event Notification" }));
    await post(snsMessage("Notification", { Message: bounce("Permanent", "left@example.org") }));
    assert.deepEqual(
      (await blocked()).map((b) => [b.email, b.reason]),
      [
        ["angry@example.org", "complaint"],
        ["left@example.org", "bounce"],
      ],
    );
    const m = await memberships();
    assert.equal(m["l1:s3"], "bounced:complaint");
    assert.equal(m["l2:s3"], "bounced:complaint");
    assert.equal(m["l1:s4"], "unsubscribed:");
  });

  test("a transient bounce changes nothing", async () => {
    await ready();
    const before = await memberships();
    assert.equal((await post(snsMessage("Notification", { Message: bounce("Transient", "full@example.org", "mailbox full") }))).status, 200);
    assert.deepEqual(await blocked(), []);
    assert.deepEqual(await memberships(), before);
  });

  test("forged, unsigned, wrongly certified or foreign messages change nothing", async () => {
    await ready();
    const before = await memberships();
    const msg = { Message: bounce("Permanent", "gone@example.org") };
    const evilCert = "https://sns.eu-west-1.amazonaws.com.evil.example/cert.pem";
    const forged = [
      snsMessage("Notification", msg, { signWith: forger.privateKey }), // SNS's certificate, another key
      snsMessage("Notification", msg, { signWith: null }), // unsigned
      snsMessage("Notification", msg, { certUrl: evilCert, signWith: forger.privateKey }), // a look-alike host
      snsMessage("Notification", msg, { certUrl: "http://sns.eu-west-1.amazonaws.com/cert.pem" }), // not https
      snsMessage("Notification", msg, { certUrl: "https://sns.us-east-1.amazonaws.com/SimpleNotificationService-test.pem" }), // another region than the topic's
      snsMessage("Notification", msg, { version: "3" }),
      snsMessage("Notification", msg, { topic: "arn:aws:sns:eu-west-1:999999999999:someone-else" }), // signed by SNS, but not our topic
    ];
    // Changed after signing: the signature no longer matches.
    const tampered = snsMessage("Notification", { Message: bounce("Transient", "gone@example.org") });
    tampered.Message = bounce("Permanent", "gone@example.org");
    for (const m of [...forged, tampered]) assert.equal((await post(m)).status, 403, JSON.stringify(m).slice(0, 120));
    assert.equal((await request("/hooks/ses", { method: "POST", body: "not json" })).status, 400);
    assert.ok(!asked.some((a) => a.url === evilCert), "a look-alike host's certificate isn't fetched");
    assert.deepEqual(await blocked(), []);
    assert.deepEqual(await memberships(), before);
  });

  test("before reports are set up, nothing posted is accepted", async () => {
    assert.equal((await post(snsMessage("Notification", { Message: bounce("Permanent", "gone@example.org") }))).status, 403);
    assert.deepEqual(await blocked(), []);
  });
});

describe("the do-not-send list", () => {
  test("admins add an address by hand, see it, search it, and remove it", async () => {
    const r = await call("senders", "blockAddressAction", [form({ email: " Someone@Example.org ", detail: "asked us by phone" })], ADMIN, "/campaigns/settings/do-not-send");
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(await blocked(), [{ email: "someone@example.org", reason: "manual", detail: "asked us by phone" }]);
    assert.equal((await call("senders", "blockAddressAction", [form({ email: "someone@example.org" })])).ok, false, "already on it");
    assert.equal((await call("senders", "blockAddressAction", [form({ email: "nope" })])).ok, false);

    let html = await page("/campaigns/settings/do-not-send");
    assert.ok(html.includes("someone@example.org") && html.includes("Added by hand") && html.includes("asked us by phone"));
    assert.ok((await page("/campaigns/settings/do-not-send?q=someone")).includes("someone@example.org"));
    assert.ok(!(await page("/campaigns/settings/do-not-send?q=nobody")).includes("someone@example.org"));

    assert.equal((await call("senders", "unblockAddressAction", ["someone@example.org"])).ok, true);
    assert.deepEqual(await blocked(), []);
    html = await page("/campaigns/settings/do-not-send");
    assert.ok(html.includes("Nobody is on the list."));
  });

  test("one address is added and removed without touching the others, and keeps its first reason", async () => {
    const add = (email, detail) => call("senders", "blockAddressAction", [form({ email, detail })], ADMIN, "/campaigns/settings/do-not-send");
    await db.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES ('first@example.org', 'complaint', 'abuse', 1)").run();
    assert.equal((await add("first@example.org", "again")).ok, false);
    assert.equal((await add("a_b@example.org", "")).ok, true);
    assert.equal((await add("axb@example.org", "")).ok, true);
    // What's typed is matched as it is: "_" isn't any character.
    const found = await page("/campaigns/settings/do-not-send?q=A_B");
    assert.ok(found.includes("a_b@example.org") && !found.includes("axb@example.org"));
    assert.equal((await call("senders", "unblockAddressAction", ["A_B@example.org"])).ok, true);
    assert.deepEqual(await blocked(), [
      { email: "axb@example.org", reason: "manual", detail: "" },
      { email: "first@example.org", reason: "complaint", detail: "abuse" },
    ]);
  });

  test("a long list is shown a page at a time", async () => {
    await db.batch(Array.from({ length: 60 }, (_, i) => db.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES (?, 'bounce', '', ?)").bind(`p${String(i).padStart(2, "0")}@example.org`, 1000 + i)));
    const first = await page("/campaigns/settings/do-not-send");
    assert.ok(first.includes("p59@example.org") && !first.includes("p00@example.org"));
    assert.ok(first.includes('aria-label="Page 2"'));
    const second = await page("/campaigns/settings/do-not-send?page=2");
    assert.ok(second.includes("p00@example.org") && !second.includes("p59@example.org"));
  });
});

describe("fixes from review", () => {
  test("reports aren't \"on\" until SNS has confirmed: a fresh subscription is waiting, a confirmed one is on", async () => {
    assert.equal((await connect()).ok, true);
    const r = await call("senders", "setUpEventsAction");
    assert.equal(r.ok, true);
    assert.equal(new URLSearchParams(snsAction("Subscribe")[0].body).get("ReturnSubscriptionArn"), null);
    assert.equal((await events()).confirmed, false);
    assert.match(r.message, /Reports start once Amazon SNS confirms/);
    snsConfirmed = true;
    assert.equal((await call("senders", "setUpEventsAction")).ok, true);
    assert.equal((await events()).confirmed, true);
  });

  test("SNS's confirmation arriving while reports are being set up is accepted, and stays accepted", async () => {
    assert.equal((await connect()).ok, true);
    let answer;
    // SNS posts its confirmation before Subscribe has even returned.
    override["POST sns.eu-west-1.amazonaws.com/"] = async (body) => {
      const action = new URLSearchParams(body).get("Action");
      if (action === "CreateTopic") return xml(`<TopicArn>${TOPIC}</TopicArn>`);
      if (action === "Subscribe") {
        answer = await post(snsMessage("SubscriptionConfirmation", { Message: "x", SubscribeURL: "https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&Token=t", Token: "t" }));
        return xml("<SubscriptionArn>pending confirmation</SubscriptionArn>");
      }
      return xml("");
    };
    assert.equal((await call("senders", "setUpEventsAction")).ok, true);
    assert.equal(answer.status, 200);
    assert.deepEqual([(await events()).confirmed, (await events()).complete], [true, true]);
  });

  test("a domain added to SES is deleted again if a later step fails, and nothing is saved", async () => {
    assert.equal((await connect()).ok, true);
    override["PUT email.eu-west-1.amazonaws.com/v2/email/identities/news.example.com/mail-from"] = () => json({ message: "denied" }, 403, "AccessDeniedException");
    const r = await addSender();
    assert.equal(r.ok, false);
    assert.match(r.error, /check the region/);
    assert.equal(sesAsked("DELETE", "/v2/email/identities/news.example.com").length, 1);
    assert.equal(await sender(), null);
  });

  test("the same sender added twice at once: the second says so, and the one saved remembers the domain is GentleMail's", async () => {
    assert.equal((await connect()).ok, true);
    // The other call saves the same address while this one asks SES about the domain.
    override["GET email.eu-west-1.amazonaws.com/v2/email/identities/news.example.com"] = async () => {
      const t = Date.now();
      await db
        .prepare("INSERT INTO senders (id, email, name, domain, status, dns, checked_at, identity_created, created_at, updated_at) VALUES ('other', 'news@news.example.com', '', 'news.example.com', 'pending', '[]', ?, 0, ?, ?)")
        .bind(t, t, t)
        .run();
      return json(identity);
    };
    const r = await addSender();
    assert.equal(r.ok, false);
    assert.match(r.error, /already a sender/);
    assert.equal((await sender()).identity_created, 1);
    assert.equal(sesAsked("DELETE", "/v2/email/identities/news.example.com").length, 0);
  });

  describe("SES connected again", () => {
    const save = (over = {}) => db.prepare("INSERT INTO settings (key, value) VALUES ('ses_events', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ configurationSet: NAME, topicArn: TOPIC, endpoint: "https://mail.example.com/hooks/ses", confirmed: true, complete: true, setUpAt: 1, ...over })).run();
    const sender = async () => db.prepare("SELECT status, identity_created FROM senders WHERE id = 'mv'").first();
    const OLD = TOPIC.replace("123456789012", "999999999999");
    const noSet = `POST email.eu-west-1.amazonaws.com/v2/email/configuration-sets`;
    beforeEach(async () => {
      const t = Date.now();
      await db.prepare("DELETE FROM settings WHERE key LIKE 'ses%'").run();
      await db.prepare("INSERT INTO senders (id, email, name, domain, status, identity_created, created_at, updated_at) VALUES ('mv', 'a@moved.example.com', '', 'moved.example.com', 'verified', 1, ?, ?)").bind(t, t).run();
    });

    test("with new keys of the same account, even under another address, nothing changes and nothing is asked", async () => {
      await save({ topicArn: `${TOPIC}-other-address` });
      override[noSet] = () => json({ message: "slow down" }, 429, "TooManyRequestsException");
      assert.equal((await connect()).ok, true);
      assert.equal((await connect()).ok, true);
      assert.deepEqual([(await events()).complete, (await events()).lost, await sender()], [true, undefined, { status: "verified", identity_created: 1 }]);
      assert.equal(snsAction("CreateTopic").length, 0);
    });

    test("with another account: reports are set up there, domains are checked again and aren't GentleMail's to delete", async () => {
      await save({ topicArn: OLD });
      identity = pendingIdentity();
      assert.equal((await connect()).ok, true);
      const e = await events();
      assert.deepEqual([e.topicArn, e.complete, !!e.lost, e.previous.map((p) => p.arn)], [TOPIC, true, false, [OLD]]);
      const days = (e.previous[0].until - Date.now()) / 86_400_000;
      assert.ok(days > 13.9 && days <= 14);
      assert.deepEqual(await sender(), { status: "pending", identity_created: 0 });
      // What the old account still reports about mail already sent counts; it can't confirm a subscription.
      const complaint = { eventType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "late@example.org" }] } };
      assert.equal((await post(snsMessage("Notification", { Message: JSON.stringify(complaint) }, { topic: OLD }))).status, 200);
      assert.ok(await db.prepare("SELECT 1 FROM do_not_send WHERE email = 'late@example.org'").first());
      assert.equal((await post(snsMessage("SubscriptionConfirmation", { Message: "x", SubscribeURL: "https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription", Token: "t" }, { topic: OLD }))).status, 403);
      // Two weeks later, whoever has that account can't block anyone here.
      await save({ ...e, previous: [{ arn: OLD, until: Date.now() - 1 }] });
      complaint.complaint.complainedRecipients[0].emailAddress = "forged@example.org";
      assert.equal((await post(snsMessage("Notification", { Message: JSON.stringify(complaint) }, { topic: OLD }))).status, 403);
      assert.equal(await db.prepare("SELECT 1 FROM do_not_send WHERE email = 'forged@example.org'").first(), null);
    });

    test("after Disconnect, reports count for 14 days more, and again once the same account is back", async () => {
      await save();
      assert.equal((await connect()).ok, true);
      assert.equal((await call("sending", "disconnectSesAction")).ok, true);
      const e = await events();
      assert.ok(Math.abs(Date.now() - e.leftAt) < 60_000);
      const report = async (email) => (await post(snsMessage("Notification", { Message: complaint(email) }))).status;
      assert.equal(await report("soon@example.org"), 200);
      await save({ ...e, leftAt: Date.now() - 15 * 86_400_000 });
      assert.equal(await report("later@example.org"), 403);
      assert.equal((await connect()).ok, true);
      assert.equal(await report("back@example.org"), 200);
      const { results } = await db.prepare("SELECT email FROM do_not_send WHERE email IN ('soon@example.org', 'later@example.org', 'back@example.org') ORDER BY email").all();
      assert.deepEqual(results.map((r) => r.email), ["back@example.org", "soon@example.org"]);
    });

    test("SNS's confirmation finishing after the set-up doesn't undo it", async () => {
      await save({ topicArn: OLD });
      let answered;
      override["POST sns.eu-west-1.amazonaws.com/"] = (body) => {
        const action = new URLSearchParams(body).get("Action");
        if (action === "CreateTopic") return xml(`<TopicArn>${TOPIC}</TopicArn>`);
        if (action !== "Subscribe") return xml("");
        answered = post(snsMessage("SubscriptionConfirmation", { Message: "x", SubscribeURL: "https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&Token=t", Token: "t" }));
        return xml("<SubscriptionArn>pending confirmation</SubscriptionArn>");
      };
      // AWS answers the confirmation only once the set-up is saved.
      override["GET sns.eu-west-1.amazonaws.com/"] = async () => {
        for (let i = 0; i < 100 && !(await events()).complete; i++) await new Promise((done) => setTimeout(done, 50));
        return xml(`<SubscriptionArn>${TOPIC}:sub-1</SubscriptionArn>`);
      };
      assert.equal((await connect()).ok, true);
      assert.equal((await answered).status, 200);
      const e = await events();
      assert.deepEqual([e.complete, e.confirmed, !!e.lost], [true, true, false]);
    });

    test("with another account and many domains: the cron job asks about those left, until SES has answered for each", async () => {
      await save({ topicArn: OLD });
      const t = Date.now();
      await db.batch(Array.from({ length: 30 }, (_, i) => db.prepare("INSERT INTO senders (id, email, name, domain, status, checked_at, created_at, updated_at) VALUES (?, ?, '', ?, 'verified', ?, ?, ?)").bind(`m${i}`, `a@m${i}.example.com`, `m${i}.example.com`, t, t, t)));
      identity = { ...pendingIdentity(), VerifiedForSendingStatus: true };
      const left = async () => (await db.prepare("SELECT COUNT(*) AS n FROM senders WHERE status != 'verified'").first()).n;
      try {
        assert.equal((await connect()).ok, true);
        for (let i = 0; i < 350 && (await left()) > 11; i++) await new Promise((done) => setTimeout(done, 100));
        assert.equal(await left(), 11);
        const tick = async () => (await mf.getWorker()).scheduled({ cron: "* * * * *", scheduledTime: new Date(Date.UTC(2026, 11, 1, 10, 5)) });
        await tick();
        assert.equal(await left(), 0);
        asked = [];
        await tick();
        assert.equal(asked.filter((a) => a.url.includes("/identities/")).length, 0);
      } finally {
        await db.prepare("DELETE FROM senders WHERE id LIKE 'm%'").run();
      }
    });

    test("connected again after the reports couldn't be set up: they are, with the same keys", async () => {
      await save({ topicArn: OLD });
      override[noSet] = () => json({ message: "no" }, 403, "AccessDeniedException");
      assert.match((await connect()).message, /Bounce reports aren't set up/);
      assert.match((await connect()).message, /Bounce reports aren't set up/);
      delete override[noSet];
      assert.equal((await connect()).ok, true);
      assert.deepEqual([(await events()).complete, !!(await events()).lost], [true, false]);
    });

    test("what SES said to keys replaced meanwhile isn't kept", async () => {
      await save();
      assert.equal((await connect()).ok, true);
      await db.prepare("UPDATE senders SET status = 'pending', checked_at = NULL WHERE id = 'mv'").run();
      const ask = "GET email.eu-west-1.amazonaws.com/v2/email/identities/moved.example.com";
      const verified = { ...pendingIdentity(), VerifiedForSendingStatus: true };
      override[ask] = async () => {
        await db.prepare("UPDATE settings SET value = json_set(value, '$.keyEnd', 'ZZZZ') WHERE key = 'ses_account'").run();
        return json(verified);
      };
      await call("senders", "checkSenderAction", ["mv"]);
      const checked = () => db.prepare("SELECT status, checked_at IS NULL AS waiting FROM senders WHERE id = 'mv'").first();
      assert.deepEqual(await checked(), { status: "pending", waiting: 1 });
      override[ask] = () => json(verified);
      assert.equal((await connect()).ok, true);
      await call("senders", "checkSenderAction", ["mv"]);
      assert.deepEqual(await checked(), { status: "verified", waiting: 0 });
    });

    test("Disconnect deletes the keys and starts the 14 days together, or does neither", async () => {
      await save();
      assert.equal((await connect()).ok, true);
      await db.prepare("CREATE TRIGGER no_leave BEFORE UPDATE ON settings WHEN NEW.key = 'ses_events' BEGIN SELECT RAISE(ABORT, 'no'); END").run();
      try {
        assert.notEqual((await call("sending", "disconnectSesAction"))?.ok, true);
      } finally {
        await db.prepare("DROP TRIGGER no_leave").run();
      }
      assert.ok(await db.prepare("SELECT 1 FROM settings WHERE key = 'ses_keys'").first());
    });

    test("if the new keys can't be saved, nothing of the change is, so trying again does it all", async () => {
      await save({ topicArn: OLD });
      await db.prepare("CREATE TRIGGER no_keys BEFORE INSERT ON settings WHEN NEW.key = 'ses_keys' BEGIN SELECT RAISE(ABORT, 'no'); END").run();
      try {
        assert.notEqual((await connect())?.ok, true);
      } finally {
        await db.prepare("DROP TRIGGER no_keys").run();
      }
      assert.deepEqual([(await events()).lost, await sender()], [undefined, { status: "verified", identity_created: 1 }]);
      assert.equal(await db.prepare("SELECT 1 FROM settings WHERE key = 'ses_owner'").first(), null);
      assert.equal((await connect()).ok, true);
      assert.deepEqual([(await events()).topicArn, (await sender()).identity_created], [TOPIC, 0]);
    });

    test("with another account where reports can't be set up: said, campaigns wait, and the domains still aren't GentleMail's", async () => {
      await save({ topicArn: OLD });
      override[noSet] = () => json({ message: "no" }, 403, "AccessDeniedException");
      identity = { ...pendingIdentity(), VerifiedForSendingStatus: true };
      const r = await connect();
      assert.equal(r.ok, true);
      assert.match(r.message, /Bounce reports aren't set up/);
      assert.equal((await events()).lost, true);
      assert.equal((await sender()).identity_created, 0);
      await db.prepare("UPDATE senders SET status = 'verified'").run();
      const sends = () => asked.filter((a) => a.url.endsWith("/outbound-emails")).length;
      assert.equal((await call("senders", "sendTestAction", ["mv"])).ok, false);
      assert.equal(sends(), 0);
      delete override[noSet];
      assert.equal((await call("senders", "setUpEventsAction")).ok, true);
      assert.equal((await call("senders", "sendTestAction", ["mv"])).ok, true);
      assert.equal(sends(), 1);
    });
  });

  test("the last sender of a domain GentleMail added can't be removed while SES is disconnected", async () => {
    await ready();
    await db.prepare("DELETE FROM settings WHERE key LIKE 'ses%' AND key != 'ses_events'").run();
    const r = await call("senders", "removeSenderAction", [(await sender()).id]);
    assert.equal(r.ok, false);
    assert.match(r.error, /Connect Amazon SES first/);
    assert.ok(await sender());
  });

  test("the whole-domain warning shows for example.com and example.co.uk, not for subdomains such as news.abc.de", async () => {
    await ready();
    const t = Date.now();
    for (const [id, domain] of [["w1", "example.com"], ["w2", "example.co.uk"], ["w3", "news.abc.de"]])
      await db
        .prepare("INSERT INTO senders (id, email, name, domain, status, dns, checked_at, identity_created, created_at, updated_at) VALUES (?, ?, '', ?, 'pending', '[]', ?, 0, ?, ?)")
        .bind(id, `news@${domain}`, domain, t, t, t)
        .run();
    // Only the HTML: the page's data in its scripts is cut into pieces anywhere, in the middle of these words too.
    const shown = async () => (await page("/campaigns/settings/senders")).replace(/<script[\s\S]*?<\/script>/g, "");
    const warnings = async () => (await shown()).split("This is a whole domain").length - 1;
    const one = await warnings();
    assert.ok(one > 0, "example.com and example.co.uk are whole domains");
    await db.prepare("DELETE FROM senders WHERE id = 'w2'").run();
    assert.equal(await warnings(), one / 2, "each whole domain warns once");
    await db.prepare("DELETE FROM senders WHERE id = 'w1'").run();
    assert.equal(await warnings(), 0, "news.example.com and news.abc.de are subdomains");
  });

  test("long and accented headers are folded into lines of 78 characters, in encoded words of 75 at most", () => {
    const subject = "Les nouveautés de décembre 🎄 ".repeat(20).trim();
    const raw = buildMime(
      { from: { address: "news@news.example.com", name: "Équipe" }, to: "a@example.org", subject, text: "x", html: "<p>x</p>", headers: { "X-Long": "word ".repeat(60).trim() } },
      { date: new Date("2026-12-05T10:00:00Z"), boundary: "b1" },
    );
    const head = raw.split("\r\n\r\n")[0];
    for (const line of head.split("\r\n")) {
      assert.ok(line.length <= 78, line);
      for (const word of line.match(/=\?UTF-8\?B\?[^?]*\?=/g) ?? []) assert.ok(word.length <= 75, word);
    }
    // Unfolded and decoded, it's the subject that was given.
    const unfolded = head.replace(/\r\n /g, " ");
    const subjectLine = unfolded.split("\r\n").find((l) => l.startsWith("Subject: ")).slice(9);
    const decoded = subjectLine.split(" ").map((w) => Buffer.from(/^=\?UTF-8\?B\?(.*)\?=$/.exec(w)[1], "base64").toString()).join("");
    assert.equal(decoded, subject);
    assert.ok(unfolded.includes(`X-Long: ${"word ".repeat(60).trim()}`));
  });
});
