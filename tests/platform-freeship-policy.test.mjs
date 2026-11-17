import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {platformFreeshipPolicy} from '../lib/vouchers/platform-freeship-policy.mjs';

// Synthetic offline rows, not captured vouchers or evidence of live eligibility.
const row = {voucher_id: 'fixture-freeship', source: 'fixture', prior_type: 1,
 code: 'FSV-FIXTURE_ONLY', shop_id: 0, end_time: '2038/01/18 00:00',
 observed_at: '2026-11-17T00:00:00Z'};
const observed = Date.parse(row.observed_at);
const now = observed + 3600000;
const cutoff = observed + 72 * 3600000;
const capped = {allow: true, expiresAt: '2026-11-20T00:00:00.000Z', reason: 'UNKNOWN_EXPIRY_CAPPED_72H'};
const unchanged = {allow: false, expiresAt: null, reason: 'NOT_APPLICABLE'};

test('hạn mẫu: đủ ba điều kiện -> hạn hiển thị bằng giờ quan sát cộng 72 giờ', () => {
 assert.deepEqual(platformFreeshipPolicy(row, now), capped);
 assert.deepEqual(platformFreeshipPolicy({...row, prior_type: '1'}, now), capped);
});

test('hạn mẫu: không đổi giờ quan sát -> không kéo dài cửa sổ theo now', () => {
 for (const clock of [observed, now, cutoff - 1]) assert.deepEqual(platformFreeshipPolicy(row, clock), capped);
});

for (const end_time of ['2036/01/01', '2036-01-01T00:00:00+07:00', '2038-01-18T00:00:00Z']) {
 test(`hạn mẫu: ${end_time} -> chấp nhận mốc từ 2036`, () => {
  assert.deepEqual(platformFreeshipPolicy({...row, end_time}, now), capped);
 });
}

for (const end_time of ['2035/12/31 23:59', '2026/11/18 00:00', null, '', 2038,
 '2038/02/30', '2038/13/01', '2038-01-18T00:00:00']) {
 test(`hạn mẫu: hạn gần hoặc sai ${JSON.stringify(end_time)} -> không đổi cổng cũ`, () => {
  assert.deepEqual(platformFreeshipPolicy({...row, end_time}, now), unchanged);
 });
}

test('loại mã: thiếu hoặc khác prior_type 1 -> không áp ngoại lệ', () => {
 for (const prior_type of [undefined, null, 0, 2, true, '01', '1,2']) {
  assert.deepEqual(platformFreeshipPolicy({...row, prior_type}, now), unchanged);
 }
});

test('mã: đúng tiền tố FSV- -> không lọc thêm ký tự phía sau', () => {
 for (const code of ['FSV-ABC.DEF', 'FSV-', 'FSV-A,FSV-B']) {
  assert.deepEqual(platformFreeshipPolicy({...row, code}, now), capped);
  assert.deepEqual(platformFreeshipPolicy({...row, code: undefined, coupons: [{coupon_code: code}]}, now), capped);
 }
});

test('mã: thiếu hoặc sai tiền tố -> không áp ngoại lệ', () => {
 for (const code of [undefined, null, '', 'SAVE-FIXTURE', 'fsv-FIXTURE', 1]) {
  assert.deepEqual(platformFreeshipPolicy({...row, code}, now), unchanged);
 }
});

test('phạm vi: shop hoặc ngành dù có FSV -> không đổi cổng cũ', () => {
 for (const change of [{scope: 'shop'}, {scope: 'category'}, {shop_id: 42}, {shop_id: '42'}, {shop_id: ''}]) {
  assert.deepEqual(platformFreeshipPolicy({...row, ...change}, now), unchanged);
 }
});

test('phạm vi: toàn sàn, shop_id chuỗi 0 -> giữ ngoại lệ; thiếu shop_id (Argon 17/11: phải chứng minh shop 0) hoặc code row/coupon mâu thuẫn -> không áp', () => {
 for (const change of [{scope: 'platform_wide'}, {shop_id: '0'}]) {
  assert.deepEqual(platformFreeshipPolicy({...row, ...change}, now), capped);
 }
 assert.deepEqual(platformFreeshipPolicy({...row, shop_id: undefined}, now), unchanged);
 assert.deepEqual(platformFreeshipPolicy({...row, coupons: [{coupon_code: 'FSV-OTHER'}]}, now), unchanged);
});

test('coupon lồng: đúng cấu trúc AT -> đọc trường coupon với giờ của hàng', () => {
 const nested = {...row, code: undefined, prior_type: undefined, end_time: undefined,
  coupons: [{coupon_code: row.code, prior_type: '1', end_time: row.end_time, shop_id: '0'}]};
 assert.deepEqual(platformFreeshipPolicy(nested, now), capped);
 assert.deepEqual(platformFreeshipPolicy({...nested, coupons: [{coupon_code: row.code}],
  prior_type: 1, end_time: row.end_time}, now), capped);
});

test('coupon lồng: phạm vi shop ở một trong hai cấp -> không mở ngoại lệ', () => {
 for (const change of [{shop_id: 12}, {scope: 'shop'}]) {
  assert.deepEqual(platformFreeshipPolicy({...row, coupons: [{coupon_code: row.code, ...change}]}, now), unchanged);
  assert.deepEqual(platformFreeshipPolicy({...row, ...change, coupons: [{coupon_code: row.code, shop_id: 0}]}, now), unchanged);
 }
});

test('coupon lồng: nhiều mã hoặc mã thiếu -> không chọn mã thay thế tùy ý', () => {
 for (const coupons of [null, {}, [{coupon_code: row.code}, {coupon_code: 'FSV-OTHER'}], [{coupon_code: ''}]]) {
  assert.deepEqual(platformFreeshipPolicy({...row, coupons}, now), unchanged);
 }
 assert.deepEqual(platformFreeshipPolicy({...row, coupons: [], code: undefined}, now), unchanged);
});

test('giờ quan sát: thiếu, sai lịch hoặc tương lai -> từ chối không cấp hạn mới', () => {
 for (const observed_at of [undefined, null, '', '2026-02-30T00:00:00Z', '2026-11-17T00:00:00',
  new Date(now + 1).toISOString()]) {
  assert.deepEqual(platformFreeshipPolicy({...row, observed_at}, now),
   {allow: false, expiresAt: null, reason: 'INVALID_OBSERVED_AT'});
 }
});

test('giờ quan sát: offset có dấu -> cùng thời điểm có cùng hạn hiển thị', () => {
 assert.deepEqual(platformFreeshipPolicy({...row, observed_at: '2026-11-17T07:00:00+07:00'}, now), capped);
});

test('72 giờ: đúng ranh giới hoặc đã quá hạn -> không cho lên kệ', () => {
 for (const clock of [cutoff, cutoff + 1]) {
  assert.deepEqual(platformFreeshipPolicy(row, clock),
   {...capped, allow: false, reason: 'OBSERVATION_WINDOW_EXPIRED'});
 }
});

test('đồng hồ: thiếu hoặc không phải mili giây hữu hạn -> từ chối', () => {
 for (const clock of [undefined, null, NaN, Infinity, -Infinity, '2026-11-17T01:00:00Z']) {
  assert.deepEqual(platformFreeshipPolicy(row, clock), {allow: false, expiresAt: null, reason: 'INVALID_CLOCK'});
 }
});

test('đầu vào: rỗng hoặc sai kiểu -> không áp ngoại lệ', () => {
 for (const value of [null, undefined, [], {}, '', 0]) assert.deepEqual(platformFreeshipPolicy(value, now), unchanged);
});

test('hàm thuần: dữ liệu đóng băng và mã trùng khác id -> không sửa hay ghép bản ghi', () => {
 const a = Object.freeze({...row, scope: 'platform_wide', expires_at: null, expiresAt: 'fixture-original'});
 const b = Object.freeze({...row, voucher_id: 'fixture-other', observed_at: '2026-11-16T00:00:00Z'});
 const before = structuredClone([a, b]);
 assert.deepEqual(platformFreeshipPolicy(a, now), capped);
 assert.deepEqual(platformFreeshipPolicy(b, now), {...capped, expiresAt: '2026-11-19T00:00:00.000Z'});
 assert.deepEqual([a, b], before);
});

test('tập lớn: toàn lỗi hoặc hỗn hợp -> mỗi hàng giữ đúng kết quả riêng', () => {
 const invalid = Array.from({length: 1000}, (_, i) => ({...row, code: i % 2 ? null : 'SAVE-FIXTURE'}));
 assert.ok(invalid.map(item => platformFreeshipPolicy(item, now)).every(result => !result.allow && result.expiresAt === null));
 assert.deepEqual([row, ...invalid, row].map(item => platformFreeshipPolicy(item, now)).filter(result => result.allow), [capped, capped]);
 assert.deepEqual([].map(item => platformFreeshipPolicy(item, now)), []);
});

for (const [name, before, after, check] of [
 ['mốc năm', '< 2036', '< 2035', policy => assert.deepEqual(policy({...row, end_time: '2035/12/31 23:59'}, now), unchanged)],
 ['72 giờ', '72 * 3600000', '73 * 3600000', policy => assert.deepEqual(policy(row, now), capped)],
 ['hết hạn', 'now < observed + WINDOW_MS', 'now <= observed + WINDOW_MS', policy => assert.equal(policy(row, cutoff).allow, false)]
]) {
 test(`đột biến ${name}: nới điều kiện -> test bắt lỗi`, async () => {
  const url = new URL('../lib/vouchers/platform-freeship-policy.mjs', import.meta.url);
  const source = await readFile(url, 'utf8');
  const mutated = source.replaceAll(before, after);
  assert.notEqual(mutated, source);
  const absolute = mutated.replace("'../data-window.mjs'", JSON.stringify(new URL('../data-window.mjs', url).href));
  const copy = await import('data:text/javascript;base64,' + Buffer.from(absolute).toString('base64'));
  check(platformFreeshipPolicy);
  assert.throws(() => check(copy.platformFreeshipPolicy), assert.AssertionError);
 });
}
