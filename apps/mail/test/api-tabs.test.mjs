/*
 * Admin is eight tabs, each its own address: Domains (/admin/domains, also /admin), Users, Mailboxes, then API keys
 * (/admin/api/keys, also /admin/api), Connected assistants, Webhooks, Quick reference, and Updates (/admin/updates). Only the open tab's rows are read, 50 at a time with a pager; each tab
 * shows its count. Admins only.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { q, sha256, startWorker } from './harness.mjs';

const t = 1_780_000_000_000;
const ADMIN = 's-admin';
const MEMBER = 's-member';
const keys = Array.from({ length: 53 }, (_, i) =>
  `INSERT INTO api_keys (id, name, prefix, key_hash, scopes, created_at) VALUES ('k${i}', 'Key ${String(i).padStart(2, '0')}', 'gm_k${i}', ${q(sha256(`key-${i}`))}, '', ${t + i});`);
const hooks = Array.from({ length: 3 }, (_, i) =>
  `INSERT INTO webhooks (id, name, url, secret, mailbox_id, events, active, created_at) VALUES ('wh${i}', 'Hook ${i}', 'https://hooks.test/${i}', 'whsec_${i}', NULL, 'message.received', 1, ${t + i});`);

let mf, request;
before(async () => {
  ({ mf, request } = await startWorker(
    [
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('u1', 'admin@alpha.test', 'A', 'x', 'admin', ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('u2', 'member@alpha.test', 'M', 'x', 'member', ${t});`,
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(ADMIN))}, 'u1', ${Date.now() + 3600e3}, ${t});`,
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(MEMBER))}, 'u2', ${Date.now() + 3600e3}, ${t});`,
      ...keys,
      ...hooks,
    ].join('\n'),
  ));
});
after(() => mf?.dispose());

const get = async (path, session = ADMIN) => {
  const res = await request(path, { headers: { Cookie: `kb_session=${session}` } });
  return { status: res.status, html: await res.text() };
};
/** The open tab: the tab row's link marked as the current page (the sidebar has its own). */
const current = (html) => html.match(/<nav aria-label="Admin sections"[^]*?<a[^>]*aria-current="page"[^>]*>([^<]*)/)?.[1];

describe('tabs', () => {
  test('each tab is its own address and shows only its own section', async () => {
    for (const [path, tab, has, lacks] of [
      ['/admin/api', 'API keys', 'Key 52', ['New webhook', 'Hook 0', 'npm install']],
      ['/admin/api/keys', 'API keys', 'Key 52', ['Hook 0']],
      ['/admin/api/assistants', 'Connected assistants', 'No assistant connected yet.', ['Key 52', 'Hook 0']],
      ['/admin/api/webhooks', 'Webhooks', 'Hook 2', ['Key 52', 'npm install']],
      ['/admin/api/reference', 'Quick reference', 'npm install', ['Key 52', 'Hook 0']],
    ]) {
      const { status, html } = await get(path);
      assert.equal(status, 200, path);
      assert.equal(current(html), tab, path);
      assert.ok(html.includes(has), `${path} shows ${has}`);
      for (const s of lacks) assert.ok(!html.includes(s), `${path} doesn't show ${s}`);
    }
  });

  test('the tabs show their counts', async () => {
    const { html } = await get('/admin/api/reference');
    for (const [href, n] of [['keys', 53], ['assistants', 0], ['webhooks', 3]])
      assert.match(html, new RegExp(`href="/admin/api/${href}"[^>]*>[^<]*<span[^>]*>${n}</span>`), href);
  });

  test('the other tabs are fetched ahead, never the open one', async () => {
    const { html } = await get('/admin/api/webhooks');
    const ahead = [...html.matchAll(/<link rel="x-prefetch" href="([^"]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(ahead, ['/admin/api/assistants', '/admin/api/keys', '/admin/api/reference', '/admin/domains', '/admin/mailboxes', '/admin/updates', '/admin/users']);
  });

  test('Admin opens on Domains; Users, Mailboxes and Updates are tabs of their own', async () => {
    for (const [path, tab, has, lacks] of [
      ['/admin', 'Domains', 'New domain', ['New user', 'New mailbox', 'member@alpha.test']],
      ['/admin/domains', 'Domains', 'New domain', ['New user', 'New mailbox', 'member@alpha.test', 'Check for new versions']],
      ['/admin/users', 'Users', 'member@alpha.test', ['New domain', 'New mailbox']],
      ['/admin/mailboxes', 'Mailboxes', 'New mailbox', ['New domain', 'New user']],
      ['/admin/updates', 'Updates', 'Check for new versions', ['New domain', 'New user', 'New mailbox']],
    ]) {
      const { status, html } = await get(path);
      assert.equal(status, 200, path);
      assert.equal(current(html), tab, path);
      assert.ok(html.includes(has), `${path} shows ${has}`);
      for (const s of lacks) assert.ok(!html.includes(s), `${path} doesn't show ${s}`);
    }
    const { html } = await get('/admin');
    for (const [href, n] of [['/admin/users', 2], ['/admin/api/keys', 53], ['/admin/api/webhooks', 3]])
      assert.match(html, new RegExp(`href="${href}"[^>]*>[^<]*<span[^>]*>${n}</span>`), href);
  });

  test('with no domains or mailboxes, those tabs say so, and how to add one', async () => {
    assert.ok((await get('/admin/domains')).html.includes('No domains yet.'));
    const mailboxes = (await get('/admin/mailboxes')).html;
    assert.ok(mailboxes.includes('No mailboxes yet.'));
    assert.ok(mailboxes.includes('Add an active domain in the Domains tab first'), 'no domain to create one on');
  });

  test('the sidebar has Admin only, lit on the API tabs too', async () => {
    const { html } = await get('/admin/api/webhooks');
    assert.ok(!html.includes('href="/admin/api" '), 'no API & webhooks link');
    assert.match(html, /<a[^>]*href="\/admin"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="\/admin"/);
  });

  test('an unknown tab is a page not found', async () => {
    assert.equal((await get('/admin/api/nope')).status, 404);
  });

  test('a webhook page goes back to the Webhooks tab', async () => {
    assert.match((await get('/admin/webhooks/wh0')).html, /href="\/admin\/api\/webhooks"/);
  });
});

describe('paging', () => {
  test('API keys come 50 a page, newest first, with a pager', async () => {
    const one = (await get('/admin/api/keys')).html;
    assert.ok(one.includes('Key 52') && one.includes('Key 03') && !one.includes('Key 02'));
    assert.match(one, /href="\/admin\/api\/keys\?page=2#keys"/);
    const two = (await get('/admin/api/keys?page=2')).html;
    assert.ok(two.includes('Key 02') && two.includes('Key 00') && !two.includes('Key 03'));
  });

  test('a page past the end shows the last one; nonsense shows the first', async () => {
    assert.ok((await get('/admin/api/keys?page=99')).html.includes('Key 00'));
    assert.ok((await get('/admin/api/keys?page=abc')).html.includes('Key 52'));
  });

  test('a short list has no pager', async () => {
    assert.ok(!(await get('/admin/api/webhooks')).html.includes('page=2'));
  });
});

describe('access', () => {
  test('a member is refused every tab, and sees none of it', async () => {
    for (const path of ['/admin', '/admin/domains', '/admin/users', '/admin/mailboxes', '/admin/updates', '/admin/api', '/admin/api/keys', '/admin/api/assistants', '/admin/api/webhooks', '/admin/api/reference']) {
      const { status, html } = await get(path, MEMBER);
      assert.equal(status, 403, path);
      assert.ok(!html.includes('Key 52') && !html.includes('Hook 0'), path);
    }
  });

  test('a signed-out visitor is sent to sign in', async () => {
    for (const path of ['/admin/api/keys', '/admin/api/webhooks', '/admin/api/nope']) {
      const res = await request(path, { redirect: 'manual' });
      assert.equal(res.status, 303, path);
    }
  });
});
