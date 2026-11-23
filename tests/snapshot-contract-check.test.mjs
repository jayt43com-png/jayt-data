import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSnapshotContract} from '../lib/snapshot-contract-check.mjs';

const checkedAt = '2026-11-18T10:00:00.000Z';
const record = (overrides = {}) => ({
 id: 'fixture:đáng-tiền', rank: 1, title: 'Món đáng tiền', platform: 'shopee', image: null,
 source: {label: 'fixture', checkedAt, goPath: '/go/snapshot-fixture'}, observed_at: checkedAt,
 expiresAt: '2026-11-19T10:00:00Z', reason: 'Giá có nguồn', status: 'AVAILABLE',
 statusReason: 'Đã kiểm', goPath: '/go/snapshot-fixture', priceVnd: 80000,
 price_original: 100000, saving_vnd: 20000, terms: null, code: null, ...overrides
});
const snapshot = (item, shelf = 'deals') => ({shelves: [{id: shelf, items: [item]}]});
const check = (overrides, shelf) => checkSnapshotContract(snapshot(record(overrides), shelf));
const has = (result, field, reason) => result.violations.some(row => row.field === field && row.reason === reason);

test('hợp lệ: ba khối đầy đủ -> không có vi phạm và không sửa đầu vào', () => {
 const input = {shelves: ['deals', 'vouchers-shopee', 'danang-places'].map(id => ({id, items: [record()]}))};
 const before = structuredClone(input);
 const freeze = value => { if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); } };
 freeze(input);
 assert.deepEqual(checkSnapshotContract(input), {violations: [], counts: {deals: 0, vouchers: 0, danang: 0}, total: 0});
 assert.deepEqual(input, before);
});

for (const field of ['priceVnd', 'price_original', 'price_after_coupon', 'saving_vnd']) {
 for (const value of [0, -1, NaN, Infinity, -Infinity, '100', true]) test(`${field}: ${String(value)} -> báo sai kiểu hoặc khoảng`, () => {
  assert.equal(has(check({[field]: value}), field, typeof value === 'number' ? 'RANGE' : 'TYPE'), true);
 });
 test(`${field}: biên 1 -> hợp lệ`, () => assert.equal(check({saving_vnd: 1, [field]: 1}).total, 0));
}

test('giá: thiếu giá bắt buộc -> REQUIRED; null đúng schema -> giữ chưa biết', () => {
 const item = record(); delete item.priceVnd;
 assert.equal(has(checkSnapshotContract(snapshot(item)), 'priceVnd', 'REQUIRED'), true);
 assert.equal(check({priceVnd: null}).total, 0);
});

for (const saving of [1, 99999, 100000, 100001]) test(`tiết kiệm: ${saving} so giá gốc 100000 -> đúng ranh giới`, () => {
 const result = check({saving_vnd: saving});
 assert.equal(has(result, 'saving_vnd', 'SAVING_EXCEEDS_ORIGINAL'), saving > 100000);
 assert.equal(result.total, Number(saving > 100000));
});
test('tiết kiệm: không có giá gốc -> không tự suy ra giá gốc từ giá bán', () => {
 const item = record({saving_vnd: 90000}); delete item.price_original;
 assert.equal(checkSnapshotContract(snapshot(item)).total, 0);
});

for (const goPath of ['/go/snapshot-fixture', '/go/shopee/item', 'https://shopee.vn/item', '/gopher/x', '/go', '/go/', '//go/item', '/go/a b', '/go/a?target=https://shopee.vn']) {
 test(`đường mua: ${goPath} -> chỉ nhận đường nội bộ /go có đích`, () => {
  const valid = ['/go/snapshot-fixture', '/go/shopee/item'].includes(goPath);
  assert.equal(has(check({goPath}), 'goPath', 'GO_PATH'), !valid);
 });
}
test('đường mua: null AVAILABLE -> lỗi; null NEEDS_AFFILIATE -> giữ lý do thiếu link', () => {
 assert.equal(has(check({goPath: null}), 'goPath', 'GO_PATH'), true);
 assert.equal(check({status: 'NEEDS_AFFILIATE', goPath: null, source: {label: 'fixture', checkedAt, goPath: null}}).total, 0);
 const item = record(); delete item.goPath;
 assert.equal(has(checkSnapshotContract(snapshot(item)), 'goPath', 'REQUIRED'), true);
});
test('đường nguồn: URL sàn trần và null AVAILABLE -> báo đúng đường trường', () => {
 for (const goPath of ['https://shopee.vn/item', null])
  assert.equal(has(check({source: {label: 'fixture', checkedAt, goPath}}), 'source.goPath', 'GO_PATH'), true);
});

for (const value of ['2026-11-19T10:00:00Z', '2026-11-19T17:00:00+07:00', '2024-02-29T00:00:00.123Z',
 '2026-02-29T00:00:00Z', '2026-02-30T00:00:00Z', '2026-04-31T00:00:00Z', '2026-13-01T00:00:00Z',
 '2026-11-19T24:00:00Z', '2026-11-19T10:00:00', '19/11/2026', '2026-11-19', '', 123, null]) {
 test(`ngày: ${String(value)} -> kiểm cú pháp ISO và ngày lịch thật`, () => {
  const valid = ['2026-11-19T10:00:00Z', '2026-11-19T17:00:00+07:00', '2024-02-29T00:00:00.123Z'].includes(value);
  assert.equal(check({expiresAt: value}).total === 0, valid);
 });
}
test('ngày: ngày sự kiện, giờ nguồn và trường ngày lồng nhau -> cùng được kiểm', () => {
 assert.equal(check({start_date: '2024-02-29', end_date: '2026-11-19'}).total, 0);
 assert.equal(has(check({start_date: '2026-02-29'}), 'start_date', 'ISO_DATE'), true);
 assert.equal(has(check({source: {label: 'fixture', checkedAt: 'hỏng', goPath: '/go/snapshot-fixture'}}), 'source.checkedAt', 'ISO_DATE'), true);
 assert.equal(has(check({openingHours: {schedule: {}, checkedAt, expiresAt: 'hỏng'}}), 'openingHours.expiresAt', 'ISO_DATE'), true);
 assert.equal(has(check({nextShowtimes: ['2026-02-30T00:00:00Z']}), 'nextShowtimes.0', 'ISO_DATE'), true);
});

for (const field of ['id', 'title', 'platform', 'reason', 'status', 'statusReason', 'source', 'expiresAt']) {
 test(`bắt buộc ${field}: vắng -> báo đúng trường; rỗng hoặc sai kiểu -> vi phạm`, () => {
  const item = record(); delete item[field];
  assert.equal(has(checkSnapshotContract(snapshot(item)), field, 'REQUIRED'), true);
  assert.ok(check({[field]: '   '}).total > 0);
  assert.ok(check({[field]: null}).total > 0);
 });
}
test('bắt buộc: label nguồn trắng và thiếu checkedAt -> báo đủ hai lỗi', () => {
 const result = check({source: {label: ' ', goPath: '/go/snapshot-fixture'}});
 assert.equal(has(result, 'source.label', 'REQUIRED'), true);
 assert.equal(has(result, 'source.checkedAt', 'REQUIRED'), true);
 assert.equal(result.total, 2);
});

test('snapshot rỗng: null, thiếu shelves và mảng rỗng -> tổng ba khối bằng 0', () => {
 for (const input of [null, undefined, {}, {shelves: []}])
  assert.deepEqual(checkSnapshotContract(input), {violations: [], counts: {deals: 0, vouchers: 0, danang: 0}, total: 0});
});
test('đếm: voucher trùng code khác id và nhiều kệ Đà Nẵng -> cộng vi phạm theo khối', () => {
 const input = {shelves: ['deals', 'vouchers-shopee', 'vouchers-tiki', 'danang-places', 'danang-coffee'].map((id, index) =>
  ({id, items: [record({id: 'fixture:' + index, code: 'CÙNGMÃ', priceVnd: 0})]}))};
 const result = checkSnapshotContract(input);
 assert.deepEqual(result.counts, {deals: 1, vouchers: 2, danang: 2});
 assert.equal(result.total, result.violations.length);
 assert.deepEqual(result.violations[0], {block: 'deals', id: 'fixture:0', field: 'priceVnd', reason: 'RANGE'});
 assert.equal(new Set(result.violations.map(row => row.id)).size, 5);
});
test('biên tải: 2000 bản ghi lỗi -> kiểm hết và vẫn kiểm bản ghi cuối', () => {
 const items = Array.from({length: 2000}, (_, index) => record({id: 'fixture:' + index, priceVnd: NaN}));
 items.push(record({id: 'fixture:last', expiresAt: 'hỏng'}));
 const result = checkSnapshotContract({shelves: [{id: 'deals', items}]});
 assert.equal(result.counts.deals, items.length);
 assert.equal(result.violations.at(-1).id, 'fixture:last');
});
test('cấu trúc: items sai kiểu và item null -> có vi phạm; kệ ngoài phạm vi -> bỏ qua', () => {
 assert.equal(checkSnapshotContract({shelves: [{id: 'deals', items: null}]}).counts.deals, 1);
 assert.equal(checkSnapshotContract(snapshot(null)).counts.deals, 1);
 assert.equal(checkSnapshotContract(snapshot(null, 'books')).total, 0);
});
