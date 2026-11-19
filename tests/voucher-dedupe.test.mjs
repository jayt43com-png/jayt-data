import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dedupeVouchers} from '../lib/voucher-dedupe.mjs';

function makeVoucher(overrides = {}) {
 return {
  voucher_id: 'v-1',
  platform: 'shopee',
  code: 'GIAM20K',
  shop_id: '200296438',
  expires_at: '2026-11-25T16:59:59.000Z',
  min_spend: 100000,
  discount_value: 20000,
  discount_percentage: null,
  max_discount: null,
  fetched_at: '2026-11-18T10:00:00.000Z',
  source: 'fixture',
  observed_at: '2026-11-18T10:00:00.000Z',
  ...overrides
 };
}

test('dedupeVouchers: trùng hoàn toàn -> gộp còn 1 bản giữ nguyên dữ liệu gốc', () => {
 const a = Object.freeze(makeVoucher({voucher_id: 'v-1'}));
 const b = Object.freeze(makeVoucher({voucher_id: 'v-2'}));
 const result = dedupeVouchers([a, b]);
 assert.equal(result.kept.length, 1);
 assert.equal(result.dropped.length, 1);
 assert.equal(result.ly_do.length, 1);
 assert.strictEqual(result.kept[0], a);
 assert.strictEqual(result.dropped[0], b);
 assert.deepEqual(result.kept[0], makeVoucher({voucher_id: 'v-1'}));
 assert.equal(result.ly_do[0].reason, 'DUPLICATE_VOUCHER');
 assert.equal(result.ly_do[0].winner_by, 'first_seen');
 assert.equal(result.ly_do[0].kept_id, 'v-1');
 assert.equal(result.ly_do[0].dropped_id, 'v-2');
});

test('dedupeVouchers: khác hạn expires_at -> giữ cả hai bản ghi', () => {
 const a = makeVoucher({voucher_id: 'v-1', expires_at: '2026-11-25T16:59:59.000Z'});
 const b = makeVoucher({voucher_id: 'v-2', expires_at: '2026-11-26T16:59:59.000Z'});
 const result = dedupeVouchers([a, b]);
 assert.equal(result.kept.length, 2);
 assert.equal(result.dropped.length, 0);
 assert.equal(result.ly_do.length, 0);
});

test('dedupeVouchers: khác shop_id -> giữ tất cả bản ghi', () => {
 const a = makeVoucher({voucher_id: 'v-1', shop_id: '200296438'});
 const b = makeVoucher({voucher_id: 'v-2', shop_id: '206939253'});
 const c = makeVoucher({voucher_id: 'v-3', shop_id: null});
 const result = dedupeVouchers([a, b, c]);
 assert.equal(result.kept.length, 3);
 assert.equal(result.dropped.length, 0);
 assert.equal(result.ly_do.length, 0);
});

test('dedupeVouchers: khác sàn -> giữ tất cả bản ghi', () => {
 const a = makeVoucher({voucher_id: 'v-1', platform: 'shopee'});
 const b = makeVoucher({voucher_id: 'v-2', platform: 'lazada'});
 const c = makeVoucher({voucher_id: 'v-3', platform: 'tiki'});
 const result = dedupeVouchers([a, b, c]);
 assert.equal(result.kept.length, 3);
 assert.equal(result.dropped.length, 0);
 assert.equal(result.ly_do.length, 0);
});

test('dedupeVouchers: code khác hoa thường và khoảng trắng -> gộp đúng và không sửa code bản giữ', () => {
 const a = Object.freeze(makeVoucher({voucher_id: 'v-1', code: '  giam 20k ', fetched_at: '2026-11-18T11:00:00.000Z'}));
 const b = Object.freeze(makeVoucher({voucher_id: 'v-2', code: 'GIAM20K', fetched_at: '2026-11-18T08:00:00.000Z'}));
 const result = dedupeVouchers([a, b]);
 assert.equal(result.kept.length, 1);
 assert.equal(result.dropped.length, 1);
 assert.strictEqual(result.kept[0], a);
 assert.equal(result.kept[0].code, '  giam 20k ');
 assert.equal(result.ly_do[0].code, 'GIAM20K');
 assert.equal(result.ly_do[0].winner_by, 'fetched_at');
});

test('dedupeVouchers: thiếu code -> không gộp nhầm các bản ghi thiếu mã với nhau', () => {
 const a = makeVoucher({voucher_id: 'v-1', code: null});
 const b = makeVoucher({voucher_id: 'v-2', code: ''});
 const c = makeVoucher({voucher_id: 'v-3', code: '   '});
 const d = makeVoucher({voucher_id: 'v-4', code: undefined});
 const result = dedupeVouchers([a, b, c, d]);
 assert.equal(result.kept.length, 4);
 assert.equal(result.dropped.length, 0);
 assert.equal(result.ly_do.length, 0);
});

test('dedupeVouchers: mảng rỗng -> trả về kết quả rỗng hợp lệ', () => {
 assert.deepEqual(dedupeVouchers([]), {kept: [], dropped: [], ly_do: []});
});

test('dedupeVouchers: ưu tiên bản có min_spend và giá trị giảm đầy đủ nhất', () => {
 const sparseNewer = Object.freeze(makeVoucher({
  voucher_id: 'v-sparse',
  min_spend: null,
  discount_value: 20000,
  fetched_at: '2026-11-18T12:00:00.000Z'
 }));
 const fullOlder = Object.freeze(makeVoucher({
  voucher_id: 'v-full',
  min_spend: 100000,
  discount_value: 20000,
  fetched_at: '2026-11-18T08:00:00.000Z'
 }));
 const result = dedupeVouchers([sparseNewer, fullOlder]);
 assert.equal(result.kept.length, 1);
 assert.strictEqual(result.kept[0], fullOlder);
 assert.strictEqual(result.dropped[0], sparseNewer);
 assert.equal(result.ly_do[0].winner_by, 'completeness');
 assert.equal(result.ly_do[0].kept_id, 'v-full');
 assert.equal(result.ly_do[0].dropped_id, 'v-sparse');

 const pctNoCap = makeVoucher({
  voucher_id: 'v-p1',
  code: 'SALE10',
  discount_value: null,
  discount_percentage: 10,
  max_discount: null,
  min_spend: 100000
 });
 const pctWithCap = makeVoucher({
  voucher_id: 'v-p2',
  code: 'SALE10',
  discount_value: null,
  discount_percentage: 10,
  max_discount: 50000,
  min_spend: 100000
 });
 const pctResult = dedupeVouchers([pctNoCap, pctWithCap]);
 assert.equal(pctResult.kept.length, 1);
 assert.strictEqual(pctResult.kept[0], pctWithCap);
 assert.equal(pctResult.ly_do[0].winner_by, 'completeness');
});

test('dedupeVouchers: hòa độ đầy đủ -> ưu tiên bản có fetched_at mới nhất', () => {
 const older = Object.freeze(makeVoucher({
  voucher_id: 'v-old',
  fetched_at: '2026-11-18T08:00:00.000Z',
  title: 'Bản cũ'
 }));
 const newer = Object.freeze(makeVoucher({
  voucher_id: 'v-new',
  fetched_at: '2026-11-18T15:30:00.000Z',
  title: 'Bản mới'
 }));
 const result = dedupeVouchers([older, newer]);
 assert.equal(result.kept.length, 1);
 assert.strictEqual(result.kept[0], newer);
 assert.strictEqual(result.dropped[0], older);
 assert.equal(result.ly_do[0].winner_by, 'fetched_at');
 assert.equal(result.kept[0].title, 'Bản mới');
});

test('dedupeVouchers: nhóm 3 bản trùng kèm bí danh sàn -> giữ 1 bản tốt nhất và ghi rõ lý do', () => {
 const r1 = makeVoucher({
  voucher_id: 't-1',
  platform: 'tikivn',
  code: 'TIKI50',
  min_spend: null,
  discount_value: null,
  fetched_at: '2026-11-18T07:00:00.000Z'
 });
 const r2 = makeVoucher({
  voucher_id: 't-2',
  platform: 'tiki',
  code: 'tiki 50',
  min_spend: 200000,
  discount_value: 50000,
  fetched_at: '2026-11-18T08:00:00.000Z'
 });
 const r3 = makeVoucher({
  voucher_id: 't-3',
  platform: 'TIKI',
  code: 'TIKI50',
  min_spend: 200000,
  discount_value: 50000,
  fetched_at: '2026-11-18T11:00:00.000Z'
 });
 const result = dedupeVouchers([r1, r2, r3]);
 assert.equal(result.kept.length, 1);
 assert.strictEqual(result.kept[0], r3);
 assert.equal(result.dropped.length, 2);
 assert.equal(result.ly_do.length, 2);
 assert.ok(result.ly_do.every(entry => entry.kept_id === 't-3'));
 assert.deepEqual(result.ly_do.map(entry => entry.winner_by), ['completeness', 'fetched_at']);
});

test('dedupeVouchers: đầu vào không phải mảng -> ném TypeError', () => {
 assert.throws(() => dedupeVouchers(null), TypeError);
 assert.throws(() => dedupeVouchers({}), TypeError);
});

test('dedupeVouchers: chạy trên feed mã thật trong repo -> bảo toàn tổng số và lũy đẳng', async () => {
 const feedUrl = new URL('../state/out/coupons-optimized.json', import.meta.url);
 const feed = JSON.parse(await readFile(feedUrl, 'utf8'));
 const coupons = Array.isArray(feed?.coupons) ? feed.coupons : [];
 const result = dedupeVouchers(coupons);
 assert.equal(result.kept.length + result.dropped.length, coupons.length);
 assert.equal(result.ly_do.length, result.dropped.length);
 const originals = new Set(coupons);
 assert.ok(result.kept.every(record => originals.has(record)));
 const secondPass = dedupeVouchers(result.kept);
 assert.equal(secondPass.dropped.length, 0);
 assert.equal(secondPass.kept.length, result.kept.length);
});
