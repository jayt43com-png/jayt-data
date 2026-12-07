import test from 'node:test';
import assert from 'node:assert/strict';
import {pctOf, shardRange, scanDomain, LIMIT} from '../scripts/at-full-scan.mjs';

test('giảm % từ giá gốc và giá bán; rác bị loại', () => {
 assert.equal(pctOf({price: 100000, discount: 70000}), 30);
 assert.equal(pctOf({price: 100000, discount: 0}), 0);
 assert.equal(pctOf({price: 100000, discount: 5000}), 0); // > 90%
 assert.equal(pctOf({price: 5000, discount: 2000}), 0); // giá < 10.000
});

test('chia Lazada 8 phần phủ hết trang', () => {
 const pages = 5279, seen = [];
 for (let s = 0; s < 8; s++) { const [a, b] = shardRange(pages, s, 8); for (let p = a; p <= b; p++) seen.push(p); }
 assert.equal(seen.length, pages);
 assert.equal(new Set(seen).size, pages);
});

test('lật hết mọi trang theo total, giữ món >= 30%, 429 thì thử lại', async () => {
 const total = 450; let calls = 0, hit429 = false;
 const fetchImpl = async url => {
  calls++;
  const page = Number(new URL(url).searchParams.get('page'));
  if (page === 2 && !hit429) { hit429 = true; return {status: 429, ok: false}; }
  const n = Math.max(0, Math.min(LIMIT, total - (page - 1) * LIMIT));
  const data = Array.from({length: n}, (_, i) => ({product_id: `${page}-${i}`, price: 100000, discount: i % 2 ? 60000 : 90000}));
  return {status: 200, ok: true, json: async () => ({data, total})};
 };
 const r = await scanDomain({domain: 'tiki.vn', token: 't', fetchImpl, pauseMs: 1});
 assert.equal(r.pages, 3);
 assert.equal(r.rows, 450);
 assert.equal(r.deep30, 225);
 assert.ok(hit429);
});
