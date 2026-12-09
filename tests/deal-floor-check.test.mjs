import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {issueBody} from '../scripts/deal-floor-issue.mjs';
import {countDeals, judgeFloor, judgeAll, discountPct, unwrapSnapshot, DEAL_FLOOR, DEEP_PCT, CODE_FLOOR, PLATFORMS} from '../scripts/deal-floor-check.mjs';

const many = (platform, n, prefix = platform) => Array.from({length: n}, (_, i) => ({id: `${prefix}:${i}`, platform}));

test('đếm kệ deals + listingOffers theo sàn, bỏ trùng id, gộp tiktok vào tiktokshop', () => {
 const snap = {shelves: [{id: 'deals', items: [...many('shopee', 3), ...many('tiktok', 2, 'tt')]}, {id: 'vouchers-shopee', items: many('shopee', 50, 'v')}],
  listingOffers: [...many('tiktokshop', 2, 'tt'), {id: 'tt:9', platform: 'tiktokshop'}, {id: 'x', platform: 'amazon'}, {platform: 'lazada'}]};
 const c = countDeals(snap);
 assert.deepEqual(c, {shopee: 3, lazada: 0, tiktokshop: 3, tiki: 0, cellphones: 0});
});

test('đủ sàn mỗi sàn >= 10 thì PASS', () => {
 const snap = {shelves: [{id: 'deals', items: PLATFORMS.flatMap(p => many(p, DEAL_FLOOR))}]};
 const r = judgeFloor(countDeals(snap));
 assert.equal(r.status, 'PASS');
 assert.deepEqual(r.low, []);
});

test('một sàn thiếu 1 deal (biên) thì FAIL và nêu đúng sàn', () => {
 const snap = {shelves: [{id: 'deals', items: [...PLATFORMS.filter(p => p !== 'lazada').flatMap(p => many(p, DEAL_FLOOR)), ...many('lazada', DEAL_FLOOR - 1)]}]};
 const r = judgeFloor(countDeals(snap));
 assert.equal(r.status, 'FAIL');
 assert.equal(r.code, 'DEAL_FLOOR_LOW');
 assert.deepEqual(r.low, ['lazada']);
});

test('snapshot rỗng hay hỏng thì FAIL cả 5 sàn', () => {
 assert.deepEqual(judgeFloor(countDeals(null)).low, PLATFORMS);
 assert.deepEqual(judgeFloor(countDeals({shelves: 'x'})).low.length, 5);
});

test('món hết hạn hoặc giờ kiểm ở tương lai thì không đếm (giống worker)', () => {
 const now = Date.parse('2026-12-08T00:05:00Z');
 const items = [{id: 'a', platform: 'shopee', expiresAt: '2026-12-08T00:00:00Z'}, {id: 'b', platform: 'shopee', source: {checkedAt: '2026-12-08T01:00:00Z'}},
  {id: 'c', platform: 'shopee', expiresAt: '2026-12-09T00:00:00Z', source: {checkedAt: '2026-12-07T23:00:00Z'}}];
 assert.equal(countDeals({shelves: [{id: 'deals', items}]}, now).shopee, 1);
});

test('dòng D1 bọc bản web thì bóc đúng lớp có shelves; dạng lạ thì báo khóa', () => {
 const inner = {shelves: [{id: 'deals', items: []}]};
 assert.equal(unwrapSnapshot({snapshot: inner}), inner);
 assert.equal(unwrapSnapshot(inner), inner);
 assert.throws(() => unwrapSnapshot({foo: 1}), /SNAPSHOT_SHAPE_foo/);
});

test('deep-deal floor requires a true price pair, not seller-declared copy', () => {
 assert.equal(DEAL_FLOOR, 100); assert.equal(DEEP_PCT, 30); assert.equal(CODE_FLOOR, 10);
 assert.equal(discountPct({priceVnd: 70, price_original: 100}), 30);
 assert.equal(discountPct({priceVnd: 45000, reason: 'Giảm 22% · kiểm 27 giờ trước'}), 0);
 assert.equal(discountPct({priceVnd: 100, sale_pct_declared: 63}), 0);
 assert.equal(discountPct({priceVnd: 70001, price_original: 100000, saving_vnd: 30000}), 29);
 assert.equal(discountPct({priceVnd: 70000, price_original: 100000}), 30);
 assert.equal(discountPct({priceVnd: 100}), 0);
 const deep = p => Array.from({length: DEAL_FLOOR}, (_, i) => ({id: `${p}:${i}`, platform: p, priceVnd: 70000, price_original: 100000, sale_pct_declared: 40}));
 const codes = PLATFORMS.map(p => ({id: 'vouchers-' + p, items: Array.from({length: CODE_FLOOR}, (_, i) => ({id: p + 'v' + i}))}));
 const ok = judgeAll({shelves: [{id: 'deals', items: PLATFORMS.flatMap(deep)}, ...codes]});
 assert.equal(ok.status, 'PASS', JSON.stringify(ok.low));
 const shallow = PLATFORMS.flatMap(p => p === 'shopee' ? deep(p).map(i => ({...i, priceVnd: 71000, sale_pct_declared: 29})) : deep(p));
 const bad = judgeAll({shelves: [{id: 'deals', items: shallow}, ...codes.slice(0, 4)]});
 assert.deepEqual(bad.low, ['shopee:deal', 'cellphones:ma']);
 assert.equal(bad.all.shopee, DEAL_FLOOR);
});

test('workflow refreshes the floor hourly on the pinned Ubuntu runner', () => {
 const wf = readFileSync(new URL('../.github/workflows/deal-floor-check.yml', import.meta.url), 'utf8');
 assert.match(wf, /cron: '\d+ \* \* \* \*'/);
 assert.match(wf, /runs-on: ubuntu-24\.04/);
 assert.match(wf, /node scripts\/deal-floor-check\.mjs --live --report/);
 assert.match(wf, /node scripts\/deal-floor-issue\.mjs/);
 assert.match(wf, /issues: write/);
 // Chủ tịch 08/12: không mail báo lỗi mỗi giờ khi chỉ là thiếu deal.
 const alert = readFileSync(new URL('../.github/workflows/alert-failures.yml', import.meta.url), 'utf8');
 assert.doesNotMatch(alert, /'JayT deal floor check'/);
});

test('bảng số trong Issue đủ 5 sàn', () => {
 const body = issueBody({at: 'x', generated_at: 'y', floor: {deal: 100, deep_pct: 30, ma: 10}, counts: {shopee: 66}, all: {shopee: 71}, codes: {shopee: 150}, low: ['lazada:deal']});
 assert.match(body, /\| Shopee \| 66 \| 71 \| 150 \|/);
 assert.match(body, /\| CellphoneS \| 0 \| 0 \| 0 \|/);
 assert.match(body, /Thiếu: lazada:deal/);
});
