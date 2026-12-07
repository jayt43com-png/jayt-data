import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {countDeals, judgeFloor, unwrapSnapshot, DEAL_FLOOR, PLATFORMS} from '../scripts/deal-floor-check.mjs';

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

test('một sàn 9 deal (biên) thì FAIL và nêu đúng sàn', () => {
 const snap = {shelves: [{id: 'deals', items: [...PLATFORMS.filter(p => p !== 'lazada').flatMap(p => many(p, 10)), ...many('lazada', 9)]}]};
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

test('workflow chạy mỗi giờ và nằm trong alert-failures', () => {
 const wf = readFileSync(new URL('../.github/workflows/deal-floor-check.yml', import.meta.url), 'utf8');
 assert.match(wf, /cron: '\d+ \* \* \* \*'/);
 assert.match(wf, /node scripts\/deal-floor-check\.mjs --live/);
 const alert = readFileSync(new URL('../.github/workflows/alert-failures.yml', import.meta.url), 'utf8');
 assert.match(alert, /'JayT deal floor check'/);
});
