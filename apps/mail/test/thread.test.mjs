/*
 * The open email. Once nothing of it is left in the folder it was opened from (it went to Trash), opening its link
 * or reloading it goes back to the folder, instead of showing an empty page.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { q, sha256, startWorker } from './harness.mjs';

let mf, request;
const t = Date.now();
const S = 'reader';
before(async () => {
  ({ mf, request } = await startWorker(
    [
      `INSERT INTO domains (id, name, active, created_at) VALUES ('d1', 'alpha.test', 1, ${t});`,
      `INSERT INTO mailboxes (id, address, display_name, active, created_at) VALUES ('mb1', 'hello@alpha.test', 'Hello', 1, ${t});`,
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('${S}', '${S}@alpha.test', 'U', 'x', 'member', ${t});`,
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(S))}, '${S}', ${t + 3600e3}, ${t});`,
      `INSERT INTO mailbox_members (mailbox_id, user_id) VALUES ('mb1', '${S}');`,
      `INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, from_addr, from_name, to_json, subject, snippet, text_body, is_read, date, created_at)
       VALUES ('m1', 'mb1', 't1', 'trash', 'in', 'ada@elsewhere.test', 'Ada', '[]', 'Trashed subject', 'hi', 'Hello', 1, ${t}, ${t});`,
    ].join('\n'),
  ));
});
after(() => mf?.dispose());

const open = (path) => request(path, { headers: { Cookie: `kb_session=${S}` } });

test('an email that is only in Trash, opened from another folder, goes back to that folder', async () => {
  for (const [path, to] of [['/mb/mb1/thread/t1?f=inbox', '/mb/mb1/inbox'], ['/mb/mb1/thread/t1', '/mb/mb1/inbox'], ['/mb/mb1/thread/t1?f=archive', '/mb/mb1/archive']]) {
    const res = await open(path);
    assert.equal(res.status, 303, path);
    assert.equal(res.headers.get('location'), to, path);
  }
});

test('opened from Trash, it shows', async () => {
  const res = await open('/mb/mb1/thread/t1?f=trash');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Trashed subject/);
});
