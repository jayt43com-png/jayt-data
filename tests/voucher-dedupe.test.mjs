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

for (const fetched_at of [undefined, null, '', 'không phải thời gian']) {
 test(`fetched_at: ${String(fetched_at)} với observed_at mới hơn -> giữ bản có fetched_at thật`, () => {
  const fetched = makeVoucher();
  const unknown = makeVoucher({voucher_id: 'unknown', fetched_at, observed_at: '2026-11-19T10:00:00Z'});
  for (const records of [[fetched, unknown], [unknown, fetched]]) {
   const result = dedupeVouchers(records);
   assert.deepEqual(result.kept, [fetched]);
   assert.deepEqual(result.dropped, [unknown]);
   assert.equal(result.ly_do[0].winner_by, 'fetched_at');
  }
 });
}

test('fetched_at: cả hai thiếu nhưng khác observed_at -> giữ bản đầu tiên', () => {
 const first = makeVoucher({fetched_at: null});
 const second = makeVoucher({voucher_id: 'second', fetched_at: null, observed_at: '2026-11-19T10:00:00Z'});
 const result = dedupeVouchers([first, second]);
 assert.deepEqual(result.kept, [first]);
 assert.deepEqual(result.dropped, [second]);
 assert.equal(result.ly_do[0].winner_by, 'first_seen');
});

test('độ đầy đủ: mức chi bằng 0 và giá trị giảm thật -> thắng bản mới hơn có số không hợp lệ', () => {
 const full = makeVoucher({min_spend: 0});
 for (const missing of [null, undefined, '0', -1, NaN, Infinity]) {
  const sparse = makeVoucher({min_spend: missing, fetched_at: '2026-11-19T10:00:00Z'});
  const result = dedupeVouchers([sparse, full]);
  assert.deepEqual(result.kept, [full]);
  assert.equal(result.ly_do[0].winner_by, 'completeness');
 }
});

test('khóa: code khác và dấu phẩy ở các thành phần -> giữ riêng các bộ khóa', () => {
 const records = [
  makeVoucher({code: 'A,B', shop_id: 'C'}),
  makeVoucher({code: 'A', shop_id: 'B,C'}),
  makeVoucher({code: 'GIAM30K'}),
  makeVoucher({code: 'GIẢM20K'}),
 ];
 assert.deepEqual(dedupeVouchers(records), {kept: records, dropped: [], ly_do: []});
});

test('tải: nhiều bản trùng xen mã thiếu -> không mất bản ghi và không sửa đầu vào', () => {
 const records = Object.freeze(Array.from({length: 2000}, (_, index) => Object.freeze(makeVoucher({
  voucher_id: `v-${index}`, code: index % 2 ? 'GIAM20K' : null,
  fetched_at: new Date(Date.UTC(2026, 10, 18, 0, 0, index)).toISOString(),
 }))));
 const before = structuredClone(records);
 const result = dedupeVouchers(records);
 assert.deepEqual(result.kept.filter(record => record.code === null), records.filter(record => record.code === null));
 assert.strictEqual(result.kept.find(record => record.code), records.at(-1));
 assert.equal(result.kept.length + result.dropped.length, records.length);
 assert.equal(result.ly_do.length, result.dropped.length);
 assert.ok(result.ly_do.every(reason => reason.kept_id === records.at(-1).voucher_id));
 assert.deepEqual(records, before);
 assert.deepEqual(dedupeVouchers(result.kept), {kept: result.kept, dropped: [], ly_do: []});
});

test('đột biến: bỏ chuẩn hóa code hoặc đảo ưu tiên -> phép kiểm bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/voucher-dedupe.mjs', import.meta.url), 'utf8');
 const first = makeVoucher({code: ' giam 20k ', min_spend: 0});
 const newer = makeVoucher({code: 'GIAM20K', min_spend: null, fetched_at: '2026-11-19T10:00:00Z'});
 const expected = [first];
 assert.deepEqual(dedupeVouchers([first, newer]).kept, expected);
 for (const [from, to] of [
  ['raw.replace(/\\s+/gu, \'\').toUpperCase()', 'raw'],
  ['candidate.score > winner.score', 'candidate.score < winner.score'],
 ]) {
  const mutated = source.replace(from, to);
  assert.notEqual(mutated, source);
  const {dedupeVouchers: mutant} = await import('data:text/javascript;base64,' + Buffer.from(mutated).toString('base64'));
  assert.throws(() => assert.deepEqual(mutant([first, newer]).kept, expected), {code: 'ERR_ASSERTION'});
 }
});

test('dedupeVouchers: chạy trên feed mã thật trong repo -> bảo toàn tổng số và lũy đẳng', async t => {
 const feedPath = 'tests/fixtures/real/at-shopee-freeship-rows.json';
 const feedUrl = new URL('./fixtures/real/at-shopee-freeship-rows.json', import.meta.url);
 const feed = JSON.parse(await readFile(feedUrl, 'utf8'));
 assert.match(feed.source, /AccessTrade.*captured/);
 assert.ok(Array.isArray(feed.rows) && feed.rows.length > 0);
 // This capture has one raw coupon per row; never silently skip other coupons.
 assert.ok(feed.rows.every(row => row.coupons?.length === 1 && row.coupons[0].coupon_code));
 const coupons = feed.rows;
 const before = structuredClone(coupons);
 const result = dedupeVouchers(coupons);
 assert.equal(result.kept.length + result.dropped.length, coupons.length);
 assert.equal(result.ly_do.length, result.dropped.length);
 const originals = new Set(coupons);
 assert.ok(result.kept.every(record => originals.has(record)));
 assert.deepEqual(coupons, before);
 const secondPass = dedupeVouchers(result.kept);
 assert.equal(secondPass.dropped.length, 0);
 assert.equal(secondPass.kept.length, result.kept.length);
 t.diagnostic(JSON.stringify({feed: feedPath, before: coupons.length,
  after: result.kept.length, merged: result.dropped.length}));
});
