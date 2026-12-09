import test from 'node:test';
import assert from 'node:assert/strict';
import {pctOf, shardRange, scanDomain, scanCoupons, couponValue, LIMIT} from '../scripts/at-full-scan.mjs';

test('giá trị mã: % và số tiền', () => {
 assert.deepEqual(couponValue({name: 'Giảm 30% tối đa 120.000đ'}), {pct: 30, vnd: 120000});
 assert.deepEqual(couponValue({name: 'Giảm 50K đơn từ 0Đ'}), {pct: 0, vnd: 50000});
});

test('quét hết trang mã, gom theo merchant, đếm mã sâu và mã có code', async () => {
 const fetchImpl = async url => {
  const u = new URL(url), p = Number(u.searchParams.get('page')), coupon = u.pathname.endsWith('/coupon');
  const n = coupon ? (p <= 2 ? 50 : 10) : 0;
  const data = Array.from({length: n}, (_, i) => ({id: `${p}-${i}`, merchant: i % 2 ? 'shopee' : 'lazada', name: i % 5 ? 'Giảm 10K' : 'Giảm 40%', coupons: i % 3 ? [] : [{coupon_code: 'MA' + i}]}));
  return {status: 200, ok: true, json: async () => ({data})};
 };
 const r = await scanCoupons({token: 't', fetchImpl, pauseMs: 1});
 assert.equal(r.rows, 110);
 assert.equal(r.byMerchant.shopee.n + r.byMerchant.lazada.n, 110);
 assert.ok(r.byMerchant.lazada.deep > 0 && r.byMerchant.lazada.with_code > 0);
});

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

test('Shopee AT: discount là % sàn khai, price là giá đang bán; giá gốc tính ngược làm tròn nghìn', async () => {
 const {compact} = await import('../scripts/at-full-scan.mjs');
 assert.equal(pctOf({domain: 'shopee.vn', price: 180000, discount: 71}), 71);
 assert.equal(pctOf({price: 180000, discount: 71}, 'shopee.vn'), 71);
 assert.equal(pctOf({domain: 'shopee.vn', price: 180000, discount: 0}), 0);
 assert.equal(pctOf({domain: 'shopee.vn', price: 180000, discount: 95}), 0);
 assert.equal(pctOf({domain: 'shopee.vn', price: 5000, discount: 40}), 0);
 assert.equal(pctOf({domain: 'shopee.vn', price: 180000, discount: 37.5}), 0);
 const c = compact({product_id: 'x1', name: 'Thẻ học', price: 180000, discount: 71}, 'shopee.vn');
 assert.equal(c.pct, 71);
 assert.equal(c.price_vnd, 180000);
 assert.equal(c.price_original, 621000);
 // Sàn khác giữ nguyên: discount là giá sau giảm.
 const l = compact({product_id: 'y1', name: 'Tai nghe', price: 100000, discount: 60000}, 'lazada.vn');
 assert.deepEqual([l.pct, l.price_vnd, l.price_original], [40, 60000, 100000]);
});
test('JSON hỏng của AT: NaN trần -> null, chữ NaN trong chuỗi giữ nguyên', async () => {
 const {parseAtJson, getPage} = await import('../scripts/at-full-scan.mjs');
 assert.deepEqual(parseAtJson('{"data":[{"desc": NaN, "name":"NaN đẹp", "x": -Infinity}],"total":1}'), {data: [{desc: null, name: 'NaN đẹp', x: null}], total: 1});
 const fetchImpl = async () => ({ok: true, status: 200, text: async () => '{"data":[{"product_id":"1","desc": NaN}],"total":1}'});
 const res = await getPage({domain: 'shopee.vn', page: 11, token: 't', fetchImpl, pauseMs: 1});
 assert.equal(res.rows.length, 1);
 assert.equal(res.rows[0].desc, null);
});
import {newCursor, stepCursor, FAST, BLOCK} from '../scripts/at-full-scan.mjs';
test('xoay vong: lan nhanh noi trang, het domain thi sang domain ke, het vong thi dem rounds', () => {
 let c = newCursor();
 c = stepCursor(c, 'fast', {domain: 'shopee.vn', nextPage: 21, done: false});
 assert.equal(c.fast.page, 21); assert.equal(c.fast.i, 0);
 for (let n = 0; n < FAST.length; n++) c = stepCursor(c, 'fast', {domain: FAST[c.fast.i], nextPage: 1, done: true});
 assert.equal(c.fast.i, 0); assert.equal(c.rounds.fast, 1);
 c = stepCursor(c, 'fast', {domain: 'coupons', nextPage: {api: 1, page: 41}, done: false});
 assert.deepEqual([c.fast.api, c.fast.page], [1, 41]);
});
test('xoay vong: lan Lazada noi trang, het 5.279 trang thi quay ve 1', () => {
 let c = stepCursor(newCursor(), 'laz', {domain: 'lazada.vn', nextPage: BLOCK + 1, done: false});
 assert.equal(c.laz.page, BLOCK + 1);
 c = stepCursor(c, 'laz', {domain: 'lazada.vn', nextPage: 5280, done: true});
 assert.equal(c.laz.page, 1); assert.equal(c.rounds.laz, 1);
});
