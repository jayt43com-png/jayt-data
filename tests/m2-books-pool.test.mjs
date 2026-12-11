import test from 'node:test';
import assert from 'node:assert/strict';
import {readBookPool, BOOK_POOL} from '../scripts/books-feed-job.mjs';

const rows = n => Array.from({length: n}, (_, i) => ({product_id: String(i)}));

test('24 gio du 400 sach: chi mot cau, di chi muc observed_at', async () => {
  const sql = [];
  const out = await readBookPool(async (s) => { sql.push(s); return {results: rows(BOOK_POOL)}; }, 0);
  assert.equal(out.length, BOOK_POOL); assert.equal(sql.length, 1); assert.match(sql[0], /INDEXED BY idx_deal_feed_observed_at/);
});

test('thieu sach thi noi 72 gio roi doc nhu cu; so sach khong roi', async () => {
  const sql = [];
  const ans = [rows(120), rows(300), rows(400)];
  const out = await readBookPool(async (s) => { sql.push(s); return {results: ans[sql.length - 1]}; }, 0);
  assert.equal(sql.length, 3); assert.doesNotMatch(sql[2], /INDEXED BY/); assert.equal(out.length, 400);
});
