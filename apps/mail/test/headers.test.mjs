/*
 * Message details: the headers of the original, and what the receiving server found (SPF, DKIM, DMARC).
 * A sender can write any header into their own mail, so only the receiving server's result may count.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { authChecks, headerBlock, parseHeaders } from '../src/lib/headers.ts';
import { BASE, q, sha256, startWorker } from './harness.mjs';

const results = (raw) => authChecks(parseHeaders(headerBlock(raw).text))?.map((c) => `${c.check} ${c.result} ${c.domain}`.trim()) ?? null;

test('headers: folded lines are joined, repeats and order kept, the body left out', () => {
  const block = headerBlock('Received: one\r\n\tby two\r\nReceived: three\r\nSubject: a: b\r\n\r\nBody: no\r\n');
  assert.deepEqual(parseHeaders(block.text), [{ name: 'Received', value: 'one by two' }, { name: 'Received', value: 'three' }, { name: 'Subject', value: 'a: b' }]);
  assert.equal(block.cut, false);
  assert.equal(headerBlock('Subject: no end').cut, true);
});

/** Cloudflare's hop into our account: the topmost Received, with what Cloudflare found right under it. */
const HOP = 'Received: from mx.a.test (192.0.2.1)\r\n        by cloudflare-email.net (cloudflare) id x\r\n        for <hello@alpha.test>; Thu, 10 Dec 2026 18:54:47 +0000\r\n';
/** The sender's own hop: everything under it came with the message. */
const SENDER = 'Received: from [127.0.0.1] (localhost [127.0.0.1]) by localhost with ESMTPSA id y\r\n';
test('checks: one good signature is enough; a missing one is not a failure; errors are', () => {
  assert.deepEqual(
    results(`${HOP}Authentication-Results: mx.cloudflare.net;\r\n dkim=fail header.d=list.test;\r\n dkim=pass header.d=a.test header.s=x;\r\n dmarc=pass header.from=a.test policy.dmarc=reject;\r\n spf=softfail (dmarc=pass; not a result) smtp.mailfrom=bounce@m.a.test\r\n${SENDER}\r\n`),
    ['spf fail m.a.test', 'dkim pass a.test', 'dmarc pass a.test'],
  );
  assert.deepEqual(results(`${HOP}Authentication-Results: mx.cloudflare.net; spf=none\n${SENDER}\n`), ['spf none', 'dkim none', 'dmarc none']);
});

test('checks: read from an original as Cloudflare delivers it', () => {
  // The shape of a real one, with made-up names: Cloudflare's hop, the ARC set, Received-SPF, then the plain result.
  const raw = [
    HOP.trimEnd(),
    'ARC-Seal: i=1; a=rsa-sha256; s=cf2024-1; d=cloudflare-email.net; cv=none;\r\n\tb=x',
    'ARC-Authentication-Results: i=1; mx.cloudflare.net;\r\n\tdkim=pass header.d=mail.a.test header.s=dkim header.b=x;\r\n\tdmarc=pass header.from=mail.a.test policy.dmarc=reject;\r\n\tspf=none (mx.cloudflare.net: no SPF records found for postmaster@mx.a.test) smtp.helo=mx.a.test;\r\n\tspf=pass (mx.cloudflare.net: domain of pay@mail.a.test designates 192.0.2.1 as permitted sender) smtp.mailfrom=pay@mail.a.test;\r\n\tarc=none smtp.remote-ip=192.0.2.1',
    'Received-SPF: pass (mx.cloudflare.net: domain of pay@mail.a.test designates 192.0.2.1 as permitted sender)',
    'Authentication-Results: mx.cloudflare.net;\r\n\tdkim=pass header.d=mail.a.test header.s=dkim header.b=x;\r\n\tdmarc=pass header.from=mail.a.test policy.dmarc=reject',
    'X-CF-SpamH-Score: 0',
    SENDER.trimEnd(),
    'From: A <pay@mail.a.test>',
  ].join('\r\n');
  assert.deepEqual(results(`${raw}\r\n\r\nbody`), ['spf pass mail.a.test', 'dkim pass mail.a.test', 'dmarc pass mail.a.test']);
});

test("checks: Cloudflare's ARC form counts", () => {
  assert.deepEqual(
    results(`${HOP}ARC-Authentication-Results: i=1; mx.cloudflare.net;\r\n dkim=pass header.d=a.test; dmarc=pass header.from=a.test; spf=pass smtp.mailfrom=a.test\r\n${SENDER}\r\n`),
    ['spf pass a.test', 'dkim pass a.test', 'dmarc pass a.test'],
  );
});

test("checks: a result the sender wrote doesn't count", () => {
  const forged = 'Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=bank.test\n';
  const arcForged = 'ARC-Authentication-Results: i=1; mx.cloudflare.net; dmarc=pass header.from=bank.test\n';
  const ours = 'Authentication-Results: mx.cloudflare.net; dmarc=fail header.from=bank.test\n';
  // Under the sender's own hop: it came with the message, whatever server it names.
  assert.equal(results(`${HOP}${SENDER}${forged}\n`), null);
  assert.equal(results(`${HOP}${SENDER}${arcForged}\n`), null);
  // Sent with no hop of its own, it lands under Cloudflare's result, and Cloudflare's wins.
  assert.equal(results(`${HOP}${ours}${forged}\n`)[2], 'dmarc fail bank.test');
  // Above Cloudflare's hop, or with no Cloudflare hop on top: nothing can be trusted.
  assert.equal(results(`${forged}${HOP}${SENDER}\n`), null);
  assert.equal(results(`Received: from x by mx.evil.test; Thu, 1 Jan 2026\n${forged}\n`), null);
  assert.equal(results(`Received: from x by cloudflare-email.net.evil.test\n${forged}\n`), null);
  assert.equal(results(`${forged}\n`), null);
  // Only Cloudflare's own receiving server may say it.
  assert.equal(results(`${HOP}Authentication-Results: mx.evil.test; dmarc=pass header.from=bank.test\n\n`), null);
  assert.equal(results(`${HOP}Authentication-Results: mx.cloudflare.net.evil.test; dmarc=pass\n\n`), null);
  assert.equal(results('Subject: hi\n\n'), null);
});

let mf, request;
const t = Date.now();
before(async () => {
  const user = (id, role) => [
    `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('${id}', '${id}@alpha.test', 'U', 'x', '${role}', ${t});`,
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(id))}, '${id}', ${t + 3600e3}, ${t});`,
  ];
  ({ mf, request } = await startWorker(
    [
      `INSERT INTO domains (id, name, active, created_at) VALUES ('d1', 'alpha.test', 1, ${t});`,
      `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mb1', 'hello@alpha.test', 'Hello', 1, ${t});`,
      ...user('inside', 'member'),
      ...user('outside', 'member'),
      `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mb1', 'inside');`,
      `INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, from_name, to_json, subject, snippet, text_body, raw_key, is_read, date, created_at)
       VALUES ('m1', 'mb1', 't1', 'inbox', 'in', 'ada@elsewhere.test', 'Ada', '[]', 'Hi', 'hi', 'Hello', 'raw/m1.eml', 1, ${t}, ${t});`,
    ].join('\n'),
  ));
  await (await mf.getR2Bucket('MAIL_BUCKET')).put('raw/m1.eml', 'Authentication-Results: mx.cloudflare.net; spf=pass\r\nX-Secret-Route: only-for-readers\r\n\r\nthe-body-text');
});
after(() => mf?.dispose());

test('details are read by someone who can open the mailbox, and by nobody else', async () => {
  const read = async (who) => {
    const url = `/mb/mb1/inbox?__rsc&__rsc_action_id=${encodeURIComponent('/src/app/actions/queries.ts#getMessageDetails')}&args=${encodeURIComponent(JSON.stringify(['m1']))}`;
    const res = await request(url, { headers: { ...(who && { Cookie: `kb_session=${who}` }), Origin: BASE } });
    return { status: res.status, text: await res.text() };
  };
  const inside = await read('inside');
  assert.equal(inside.status, 200);
  assert.match(inside.text, /only-for-readers/);
  assert.doesNotMatch(inside.text, /the-body-text/);
  for (const who of ['outside', null]) assert.doesNotMatch((await read(who)).text, /only-for-readers/);
});
