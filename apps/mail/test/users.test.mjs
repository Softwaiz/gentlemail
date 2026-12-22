/*
 * What changes someone's account, and who may: an admin's edit of a person, new passwords, two-step verification,
 * language, API keys and connected assistants, and the first admin (/setup). Whoever was signed in with what's
 * replaced is out, nobody else is, and someone without the right changes nothing.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { createFromReadableStream, encodeReply } from "react-server-dom-webpack/client.edge";
import { BASE, q, sha256, startWorker } from "./harness.mjs";

/** Never a code: neither six digits nor a recovery code's ten letters and digits, so it can't match by chance. */
const WRONG_CODE = "not-a-code";
const ADA = "session-users-ada", ADA_PHONE = "session-users-ada-phone", MIA = "session-users-mia", NOE = "session-users-noe";
const t = Date.now();
let mf, db, request;

const session = (user, token) => `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(token))}, '${user}', ${t + 3600e3}, ${t});`;
const user = (id, role) => `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('${id}', '${id}@alpha.test', '${id}', 'x', '${role}', ${t});`;
const key = (id, owner = null, mailbox = null) =>
  `INSERT INTO api_keys (id, name, prefix, key_hash, mailbox_id, scopes, created_at, user_id, client_id) VALUES ('${id}', '${id}', 'gm_test', ${q(sha256(id))}, ${q(mailbox)}, '', ${t}, ${q(owner)}, ${owner ? "'app'" : "NULL"});`;
const code = (owner) =>
  `INSERT INTO oauth_codes (id, client_id, user_id, redirect_uri, code_challenge, grants, expires_at) VALUES ('code-${owner}', 'app', '${owner}', NULL, 'c', '[]', ${t + 600e3});`;

/** Put back before each test, so none depends on another. */
const rows = [
  user("ada", "admin"), user("mia", "member"), user("noe", "member"),
  session("ada", ADA), session("ada", ADA_PHONE), session("mia", MIA), session("noe", NOE),
  `INSERT INTO domains (id, name, active, created_at) VALUES ('alpha', 'alpha.test', 1, ${t});`,
  ...["one", "two"].map((n) => `INSERT INTO mailboxes (id, address, display_name, signature, active, created_at) VALUES ('${n}', '${n}@alpha.test', '${n}', '', 1, ${t});`),
  "INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('one', 'mia');",
  "INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('one', 'noe');",
  `INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES ('app', 'App', '[]', ${t});`,
  key("k1", null, "one"), key("ada-app", "ada"), key("mia-app", "mia"), key("noe-app", "noe"),
  code("ada"), code("mia"), code("noe"),
];
const TABLES = ["oauth_codes", "api_key_list_grants", "api_key_grants", "api_keys", "oauth_clients", "mfa_recovery_codes", "mailbox_members", "mailboxes", "domains", "sessions", "settings", "users"];

const all = async (sql, ...binds) => (await db.prepare(sql).bind(...binds).all()).results;
const one = (sql, ...binds) => db.prepare(sql).bind(...binds).first();
const snapshot = async () => Object.fromEntries(await Promise.all(TABLES.map(async (n) => [n, await all(`SELECT * FROM ${n} ORDER BY 1, 2`)])));
const account = (id) => one("SELECT * FROM users WHERE id = ?", id);
/** Who still has a session, an assistant and a sign-in waiting: "ada ada mia noe" for the sessions, say. */
const alive = async () =>
  Object.fromEntries(
    await Promise.all(
      [["sessions", "sessions"], ["assistants", "api_keys"], ["codes", "oauth_codes"]].map(async ([name, table]) => [
        name,
        (await all(`SELECT user_id FROM ${table} WHERE user_id IS NOT NULL ORDER BY 1`)).map((r) => r.user_id).join(" "),
      ]),
    ),
  );
const EVERYONE = { sessions: "ada ada mia noe", assistants: "ada mia noe", codes: "ada mia noe" };

const form = (fields) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
/** Calls "file#function" as someone, from a page they can open, so it's the function that refuses. */
async function call(fn, args, as) {
  const body = new Response(await encodeReply(args));
  const [file, name] = fn.split("#");
  const res = await request(`${as ? "/account/security" : "/login"}?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/${file}.ts#${name}`)}`, {
    method: "POST",
    headers: { ...(as && { Cookie: `kb_session=${as}` }), Origin: BASE, "Content-Type": body.headers.get("content-type"), "x-rsc-data-only": "true" },
    body: await body.arrayBuffer(),
  });
  if (res.status !== 200) {
    await res.text();
    return { status: res.status };
  }
  const { actionResult } = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return actionResult?.__rw_action_response ?? actionResult;
}
const done = async (...args) => {
  const r = await call(...args);
  assert.equal(r?.ok, true, JSON.stringify(r));
  return r;
};
const refused = async (...args) => {
  const before = await snapshot();
  const r = await call(...args);
  assert.equal(r?.ok, false, JSON.stringify(r));
  assert.deepEqual(await snapshot(), before);
};
const post = async (path, fields) => {
  const res = await request(path, { method: "POST", headers: { Origin: BASE, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
  await res.text();
  return res;
};
const signsIn = async (email, password) => (await post("/login", { email, password, next: "/" })).status === 303;

/** The code an authenticator app shows now for a secret (RFC 6238). */
function totp(secret) {
  const bits = [...secret.replace(/ /g, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30e3)));
  const mac = createHmac("sha1", Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))).update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1e6).padStart(6, "0");
}
/** Sets two-step up as this person; returns the secret and the recovery codes. */
async function setUpMfa(as) {
  const { data } = await done("security#startMfaSetupAction", [], as);
  const { data: { codes } } = await done("security#confirmMfaSetupAction", [form({ code: totp(data.secret) })], as);
  return { secret: data.secret, codes };
}
/** A code works once: forget the last one, so the next can be asked for within the same 30 seconds. */
const forgetLastCode = (id) => db.prepare("UPDATE users SET mfa_last_step = NULL WHERE id = ?").bind(id).run();

before(async () => {
  ({ mf, db, request } = await startWorker("", { bindings: { SETUP_TOKEN: "setup-token" } }));
});
after(() => mf?.dispose());
beforeEach(async () => {
  await db.batch([...TABLES.map((n) => `DELETE FROM ${n}`), ...rows].map((s) => db.prepare(s)));
});

describe("an admin saves someone", () => {
  const mia = { id: "mia", name: "Mia", email: "Mia.New@alpha.test", role: "member" };

  test("their details and mailboxes change; without a new password, nobody is signed out", async () => {
    await done("admin#updateUserAction", [form({ ...mia, can_campaign: "on", mailboxes: ["two", "gone"] })], ADA);
    const { name, email, role, can_campaign, password_hash } = await account("mia");
    assert.deepEqual([name, email, role, can_campaign, password_hash], ["Mia", "mia.new@alpha.test", "member", 1, "x"]);
    assert.deepEqual((await all("SELECT mailbox_id, user_id FROM mailbox_members ORDER BY 1, 2")).map((r) => `${r.mailbox_id}:${r.user_id}`), ["one:noe", "two:mia"]);
    assert.deepEqual(await alive(), EVERYONE);
  });

  test("a new password signs them out everywhere, assistants included, and nobody else", async () => {
    await done("admin#updateUserAction", [form({ ...mia, mailboxes: "one", password: "a-new-password-1" })], ADA);
    assert.deepEqual(await alive(), { sessions: "ada ada noe", assistants: "ada noe", codes: "ada noe" });
    assert.deepEqual([await signsIn("mia.new@alpha.test", "a-new-password-1"), await signsIn("mia.new@alpha.test", "another-password")], [true, false]);
  });

  test("their own new password keeps only the session it was changed from; their role stays", async () => {
    await done("admin#updateUserAction", [form({ id: "ada", name: "Ada", email: "ada@alpha.test", role: "member", password: "a-new-password-1" })], ADA);
    assert.deepEqual(await alive(), { sessions: "ada mia noe", assistants: "mia noe", codes: "mia noe" });
    assert.ok(await one("SELECT 1 FROM sessions WHERE id = ?", sha256(ADA)));
    assert.equal((await account("ada")).role, "admin");
  });

  test("an email someone else has, a short password or an unknown person: nothing is saved", async () => {
    await refused("admin#updateUserAction", [form({ ...mia, email: "noe@alpha.test", mailboxes: "two", password: "a-new-password-1" })], ADA);
    await refused("admin#updateUserAction", [form({ ...mia, password: "short" })], ADA);
    await refused("admin#updateUserAction", [form({ ...mia, id: "gone" })], ADA);
  });
});

describe("two-step verification", () => {
  test("on only once a code from the new secret is right; recovery codes are kept as hashes", async () => {
    const { data } = await done("security#startMfaSetupAction", [], MIA);
    assert.deepEqual([(await account("mia")).mfa_secret, (await account("mia")).mfa_enabled_at], [data.secret.replace(/ /g, ""), null]);
    await refused("security#confirmMfaSetupAction", [form({ code: "nope" })], MIA);
    const { codes } = (await done("security#confirmMfaSetupAction", [form({ code: totp(data.secret) })], MIA)).data;
    assert.ok((await account("mia")).mfa_enabled_at >= t);
    assert.deepEqual((await all("SELECT code_hash FROM mfa_recovery_codes WHERE user_id = 'mia'")).map((r) => r.code_hash).sort(), codes.map((c) => sha256(c.replace("-", ""))).sort());
    // Already on: a new secret can't replace it.
    await refused("security#startMfaSetupAction", [], MIA);
    assert.equal((await account("noe")).mfa_secret, null);
  });

  test("Security says it's on, and how many recovery codes are left", async () => {
    const page = async () => (await request("/account/security", { headers: { Cookie: `kb_session=${MIA}` } })).text();
    assert.ok(!(await page()).includes("recovery codes left"));
    const { codes } = await setUpMfa(MIA);
    assert.equal(codes.length, 10);
    assert.ok((await page()).includes("10 of 10 recovery codes left"));
    await db.prepare("UPDATE mfa_recovery_codes SET used_at = 1 WHERE code_hash = ?").bind(sha256(codes[0].replace("-", ""))).run();
    assert.ok((await page()).includes("9 of 10 recovery codes left"));
  });

  test("turned off with a code or a recovery code, for that person only", async () => {
    await setUpMfa(NOE);
    const { secret, codes } = await setUpMfa(MIA);
    await refused("security#disableMfaAction", [form({ code: "wrong-codes" })], MIA);
    await forgetLastCode("mia");
    await done("security#disableMfaAction", [form({ code: totp(secret) })], MIA);
    const off = await account("mia");
    assert.deepEqual([off.mfa_secret, off.mfa_enabled_at, off.mfa_last_step], [null, null, null]);
    assert.deepEqual(await all("SELECT user_id, COUNT(*) AS n FROM mfa_recovery_codes GROUP BY 1"), [{ user_id: "noe", n: 10 }]);
    assert.ok((await account("noe")).mfa_enabled_at);
    assert.deepEqual(await alive(), EVERYONE);
    // The old recovery codes went with it.
    await setUpMfa(MIA);
    await refused("security#disableMfaAction", [form({ code: codes[0] })], MIA);
  });

  test("reset by an admin: off, signed out and assistants disconnected, for that person only", async () => {
    await setUpMfa(MIA);
    await setUpMfa(NOE);
    await refused("security#resetUserMfaAction", ["ada"], ADA);
    await refused("security#resetUserMfaAction", ["gone"], ADA);
    await done("security#resetUserMfaAction", ["mia"], ADA);
    const { mfa_secret, mfa_enabled_at, password_hash } = await account("mia");
    assert.deepEqual([mfa_secret, mfa_enabled_at, password_hash], [null, null, "x"]);
    assert.deepEqual(await alive(), { sessions: "ada ada noe", assistants: "ada noe", codes: "ada noe" });
    assert.deepEqual(await all("SELECT user_id, COUNT(*) AS n FROM mfa_recovery_codes GROUP BY 1"), [{ user_id: "noe", n: 10 }]);
  });
});

describe("API keys and assistants", () => {
  const grants = (id) => all("SELECT target_type, target_id, can_read, can_send FROM api_key_grants WHERE key_id = ? ORDER BY 2", id);

  test("a new key works, and only its hash is kept", async () => {
    const { data } = await done("admin#createKeyAction", [form({ name: "Shop", read: "mailbox:one", send: ["mailbox:one", "mailbox:gone"] })], ADA);
    const row = await one("SELECT * FROM api_keys WHERE name = 'Shop'");
    assert.deepEqual([row.key_hash, row.prefix, row.created_by, row.user_id], [sha256(data.key), data.key.slice(0, 10), "ada", null]);
    assert.ok(!JSON.stringify(row).includes(data.key));
    assert.deepEqual(await grants(row.id), [{ target_type: "mailbox", target_id: "one", can_read: 1, can_send: 1 }]);
    const res = await request("/api/v1/mailboxes", { headers: { Authorization: `Bearer ${data.key}` } });
    assert.deepEqual([res.status, (await res.json()).data.map((m) => m.address)], [200, ["one@alpha.test"]]);
  });

  test("changing what a key may do replaces its grants, and frees it from the mailbox it was made on", async () => {
    await done("admin#updateKeyAccessAction", ["k1", form({ read: "mailbox:one" })], ADA);
    await done("admin#updateKeyAccessAction", ["k1", form({ read: "mailbox:two" })], ADA);
    assert.deepEqual(await grants("k1"), [{ target_type: "mailbox", target_id: "two", can_read: 1, can_send: 0 }]);
    assert.equal((await one("SELECT mailbox_id FROM api_keys WHERE id = 'k1'")).mailbox_id, null);
  });

  test("not a revoked key, nor someone's assistant", async () => {
    await refused("admin#updateKeyAccessAction", ["mia-app", form({ read: "all" })], ADA);
    await done("admin#revokeKeyAction", ["k1"], ADA);
    await refused("admin#updateKeyAccessAction", ["k1", form({ read: "all" })], ADA);
  });

  test("an assistant is disconnected by its person or an admin, with its sign-ins still waiting", async () => {
    const disconnect = "connections#disconnectAssistantAction";
    await refused(disconnect, ["noe-app"], MIA);
    await refused(disconnect, ["k1"], ADA); // a key, not an assistant
    await done(disconnect, ["mia-app"], MIA);
    assert.deepEqual(await alive(), { ...EVERYONE, assistants: "ada noe", codes: "ada noe" });
    await refused(disconnect, ["mia-app"], MIA);
    await done(disconnect, ["noe-app"], ADA);
    assert.deepEqual(await alive(), { ...EVERYONE, assistants: "ada", codes: "ada" });
  });
});

describe("signing in", () => {
  const withPassword = (id, password) => done("admin#updateUserAction", [form({ id, name: id, email: `${id}@alpha.test`, role: "member", password })], ADA);
  const sessions = async (id) => (await one("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", id)).n;
  const open = async (path, cookie) => {
    const res = await request(path, { headers: cookie ? { Cookie: cookie } : {} });
    return { status: res.status, location: res.headers.get("location"), html: await res.text() };
  };

  test("with nobody yet, the sign-in page sends to /setup; once someone exists, it's the sign-in page", async () => {
    await db.prepare("DELETE FROM users").run();
    assert.deepEqual(await open("/login").then((r) => [r.status, r.location]), [303, "/setup"]);
    await db.prepare(user("ada", "admin")).run();
    assert.equal((await open("/login")).status, 200);
  });

  test("by email, in any case, with the right password; an unknown email or a wrong password signs nobody in", async () => {
    await withPassword("mia", "mia-password-1");
    const before = await sessions("mia");
    for (const [email, password] of [["nobody@alpha.test", "mia-password-1"], ["mia@alpha.test", "wrong-password"], ["mia@alpha.test", ""]]) {
      const res = await post("/login", { email, password, next: "/" });
      assert.equal(res.status, 401, `${email} / ${password}`);
      assert.equal(res.headers.get("set-cookie"), null);
    }
    assert.equal(await sessions("mia"), before);
    assert.equal(await signsIn("MIA@Alpha.test", "mia-password-1"), true);
    assert.equal(await sessions("mia"), before + 1);
  });

  test("with two-step on: no session until the code is right; each wrong code counts, and the fifth ends the sign-in", async () => {
    // A new password signs Mia out, so two-step is set up first, from her session.
    const { secret } = await setUpMfa(MIA);
    await withPassword("mia", "mia-password-1");
    await forgetLastCode("mia");
    await db.prepare("DELETE FROM login_challenges").run();
    const begin = async () => {
      const res = await post("/login", { email: "mia@alpha.test", password: "mia-password-1", next: "/" });
      assert.deepEqual([res.status, res.headers.get("location")], [303, "/login/verify"]);
      return res.headers.get("set-cookie").split(";")[0];
    };
    const verify = (cookie, code) =>
      request("/login/verify", { method: "POST", headers: { Origin: BASE, Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code }).toString() });
    const attempts = async () => (await one("SELECT attempts FROM login_challenges WHERE user_id = 'mia'"))?.attempts;
    const before = await sessions("mia");

    let cookie = await begin();
    assert.equal((await open("/login/verify", cookie)).status, 200);
    for (let n = 1; n <= 4; n++) {
      const res = await verify(cookie, WRONG_CODE);
      assert.equal(res.status, 401);
      assert.match(await res.text(), new RegExp(`${5 - n} tr(y|ies) left`));
      assert.equal(await attempts(), n);
    }
    const last = await verify(cookie, WRONG_CODE);
    await last.text();
    assert.deepEqual([last.status, last.headers.get("location")], [303, "/login?err=too_many_codes"]);
    assert.equal(await attempts(), undefined, "the sign-in is over");
    assert.equal(await sessions("mia"), before);

    // A new sign-in starts again from five, and the right code signs in.
    cookie = await begin();
    assert.equal(await attempts(), 0);
    const ok = await verify(cookie, totp(secret));
    await ok.text();
    assert.equal(ok.status, 303);
    assert.equal(await sessions("mia"), before + 1);
    assert.equal(await attempts(), undefined);
  });

  test("another person's challenge isn't counted against: a wrong code moves only its own", async () => {
    for (const as of [MIA, NOE]) await setUpMfa(as);
    for (const id of ["mia", "noe"]) await withPassword(id, `${id}-password-1`);
    await db.prepare("DELETE FROM login_challenges").run();
    const begin = async (id) => (await post("/login", { email: `${id}@alpha.test`, password: `${id}-password-1`, next: "/" })).headers.get("set-cookie").split(";")[0];
    const mia = await begin("mia");
    await begin("noe");
    const res = await request("/login/verify", { method: "POST", headers: { Origin: BASE, Cookie: mia, "Content-Type": "application/x-www-form-urlencoded" }, body: `code=${WRONG_CODE}` });
    await res.text();
    assert.deepEqual(await all("SELECT user_id, attempts FROM login_challenges ORDER BY user_id"), [{ user_id: "mia", attempts: 1 }, { user_id: "noe", attempts: 0 }]);
  });
});

describe("the first admin", () => {
  const first = { token: "setup-token", name: "Root", email: "Root@Alpha.test", password: "long-enough-1" };

  test("made once, with the token, and signed in", async () => {
    await db.prepare("DELETE FROM users").run();
    assert.equal((await post("/setup", { ...first, token: "wrong" })).status, 403);
    assert.deepEqual(await all("SELECT id FROM users"), []);
    const res = await post("/setup", first);
    assert.deepEqual([res.status, res.headers.get("location")], [303, "/admin"]);
    const [row, ...others] = await all("SELECT * FROM users");
    assert.deepEqual([row.email, row.name, row.role, others.length], ["root@alpha.test", "Root", "admin", 0]);
    assert.ok(await one("SELECT 1 FROM sessions WHERE user_id = ?", row.id));
    assert.equal(await signsIn("root@alpha.test", "long-enough-1"), true);
    await post("/setup", { ...first, email: "second@alpha.test" });
    assert.equal((await one("SELECT COUNT(*) AS n FROM users")).n, 1);
  });
});

describe("without being an admin", () => {
  for (const [fn, ...args] of [
    ["admin#updateUserAction", form({ id: "mia", name: "Mia", email: "mia@alpha.test", role: "admin", password: "long-enough-1", mailboxes: ["one", "two"] })],
    ["admin#createKeyAction", form({ name: "x", read: "all" })],
    ["admin#updateKeyAccessAction", "k1", form({ read: "all" })],
    ["security#setRequireMfaAction", "require_mfa", true],
    ["security#resetUserMfaAction", "noe"],
  ])
    test(`${fn.split("#")[1]} is refused and changes nothing`, async () => {
      const before = await snapshot();
      assert.deepEqual([(await call(fn, args, MIA)).status, (await call(fn, args, null)).status], [403, 401]);
      assert.deepEqual(await snapshot(), before);
    });

  test("signed out, nobody's two-step or assistants change", async () => {
    const before = await snapshot();
    for (const [fn, ...args] of [["security#startMfaSetupAction"], ["security#confirmMfaSetupAction", form({ code: "123456" })], ["security#disableMfaAction", form({ code: "123456" })], ["connections#disconnectAssistantAction", "mia-app"]])
      assert.equal((await call(fn, args, null)).status, 401, fn);
    assert.deepEqual(await snapshot(), before);
  });
});
