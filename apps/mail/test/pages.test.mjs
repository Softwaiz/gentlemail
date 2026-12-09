import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageItems } from '../src/lib/pages.ts';

const show = (page, pages) => pageItems(page, pages).map((x) => (x === 'gap' ? '…' : x)).join(' ');

test('few pages: every number, no gaps', () => {
  assert.equal(show(1, 1), '1');
  assert.equal(show(2, 3), '1 2 3');
  assert.equal(show(4, 7), '1 2 3 4 5 6 7');
});

test('many pages: the first, the current with its neighbours, the last', () => {
  assert.equal(show(1, 53), '1 2 3 4 5 … 53');
  assert.equal(show(4, 53), '1 2 3 4 5 … 53');
  assert.equal(show(5, 53), '1 … 4 5 6 … 53');
  assert.equal(show(26, 53), '1 … 25 26 27 … 53');
  assert.equal(show(50, 53), '1 … 49 50 51 52 53');
  assert.equal(show(53, 53), '1 … 49 50 51 52 53');
  assert.equal(show(4, 8), '1 2 3 4 5 … 8');
  assert.equal(show(5, 8), '1 … 4 5 6 7 8');
});

test('the row keeps its width on every page, and a page out of range shows the nearest end', () => {
  for (const pages of [8, 9, 10, 53, 1000]) {
    for (let page = 1; page <= pages; page++) assert.equal(pageItems(page, pages).length, 7, `${page} of ${pages}`);
  }
  assert.equal(show(99, 53), show(53, 53));
  assert.equal(show(0, 53), show(1, 53));
});
