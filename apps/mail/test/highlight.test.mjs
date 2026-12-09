/*
 * The code samples on API & webhooks are colored on the server. The colors never change the text: every sample,
 * put back together, is exactly the code it came from (so what people copy still runs).
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { highlight } from '../src/lib/highlight.ts';
import { q, sha256, startWorker } from './harness.mjs';

const join = (tokens) => tokens.map((line) => line.map((t) => t.content).join('')).join('\n');

test('each language keeps the text exactly, and colors it', async () => {
  for (const [code, lang] of [
    ['import { GentleMail } from "gentlemail";\nawait mail.send({ to: "a@b.test" });', 'typescript'],
    ['curl https://x.test/api/v1/send \\\n  -H "Authorization: Bearer $GENTLEMAIL_KEY"', 'shellscript'],
    ['POST <your url>\nX-GentleMail-Event: message.received\n\n{ "id": "..." }', 'http'],
  ]) {
    const tokens = await highlight(code, lang);
    assert.equal(join(tokens), code, lang);
    assert.ok(tokens.flat().some((t) => t.color), `${lang} has colors`);
  }
});

let mf, request;
before(async () => {
  const t = Date.now();
  ({ mf, request } = await startWorker(
    [
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('u1', 'a@alpha.test', 'A', 'x', 'admin', ${t});`,
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256('s-admin'))}, 'u1', ${t + 3600e3}, ${t});`,
    ].join('\n'),
  ));
});
after(() => mf?.dispose());

test('API & webhooks arrives with its samples colored, the code intact', async () => {
  const html = await (await request('/admin/api/reference', { headers: { Cookie: 'kb_session=s-admin' } })).text();
  assert.match(html, /<span style="color:#[0-9A-Fa-f]{6}">import<\/span>/, 'the SDK sample is colored');
  assert.match(html, /<span style="color:#[0-9A-Fa-f]{6}">npm<\/span>/, 'npm install is colored');
  const text = html.replace(/<[^>]+>/g, '').replaceAll('&quot;', '"');
  assert.ok(text.includes('import { GentleMail } from "gentlemail";'));
  assert.ok(text.includes('npm install gentlemail'));
});
