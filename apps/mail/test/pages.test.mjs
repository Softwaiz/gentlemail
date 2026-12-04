import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageItems } from '../src/lib/pages.ts';

const show = (page, pages) => pageItems(page, pages).map((x) => (x === 'gap' ? '…' : x)).join(' ');

test('few pages: every number, no gaps', () => {
  assert.equal(show(1, 1), '1');
  assert.equal(show(2, 3), '1 2 3');
  assert.equal(show(5, 9), '1 2 3 4 5 6 7 8 9');
});

test('many pages: the first two, the current with its neighbours, the last two', () => {
  assert.equal(show(1, 52), '1 2 3 4 5 6 … 51 52');
  assert.equal(show(5, 52), '1 2 3 4 5 6 … 51 52');
  assert.equal(show(6, 52), '1 2 … 5 6 7 … 51 52');
  assert.equal(show(26, 52), '1 2 … 25 26 27 … 51 52');
  assert.equal(show(48, 52), '1 2 … 47 48 49 50 51 52');
  assert.equal(show(52, 52), '1 2 … 47 48 49 50 51 52');
  assert.equal(show(5, 10), '1 2 3 4 5 6 … 9 10');
  assert.equal(show(6, 10), '1 2 … 5 6 7 8 9 10');
});

test('the row keeps its width on every page, and a page out of range shows the nearest end', () => {
  for (const pages of [10, 11, 12, 52, 1000]) {
    for (let page = 1; page <= pages; page++) assert.equal(pageItems(page, pages).length, 9, `${page} of ${pages}`);
  }
  assert.equal(show(99, 52), show(52, 52));
  assert.equal(show(0, 52), show(1, 52));
});
