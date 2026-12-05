/* Secret settings at rest: sealed with SETTINGS_KEY, unreadable without it, and tamper-evident. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open, seal, SecretBoxError } from '../src/lib/secret-box.ts';

const KEY = 'k'.repeat(64);

test('what is sealed opens with the same key and purpose, and never shows the value', async () => {
  const sealed = await seal(KEY, 'ses', '{"secret":"wJalrXUtnFEMI"}');
  assert.match(sealed, /^v1\.[\w-]+\.[\w-]+$/);
  assert.ok(!sealed.includes('wJalrXUtnFEMI'));
  assert.equal(await open(KEY, 'ses', sealed), '{"secret":"wJalrXUtnFEMI"}');
});

test('the same value sealed twice looks different (fresh nonce)', async () => {
  assert.notEqual(await seal(KEY, 'ses', 'x'), await seal(KEY, 'ses', 'x'));
});

test('another key, another purpose or a changed value: refused', async () => {
  const sealed = await seal(KEY, 'ses', 'secret');
  await assert.rejects(open('o'.repeat(64), 'ses', sealed), SecretBoxError);
  await assert.rejects(open(KEY, 'other', sealed), SecretBoxError);
  const [v, iv, ct] = sealed.split('.');
  const flipped = ct.slice(0, -2) + (ct.at(-2) === 'A' ? 'B' : 'A') + ct.at(-1);
  await assert.rejects(open(KEY, 'ses', [v, iv, flipped].join('.')), SecretBoxError);
  await assert.rejects(open(KEY, 'ses', 'not sealed'), SecretBoxError);
});

test('no SETTINGS_KEY, or a short one: nothing is sealed', async () => {
  await assert.rejects(seal(undefined, 'ses', 'x'), SecretBoxError);
  await assert.rejects(seal('short', 'ses', 'x'), SecretBoxError);
});
