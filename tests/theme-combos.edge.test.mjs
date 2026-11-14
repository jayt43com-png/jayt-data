import test from 'node:test';
import assert from 'node:assert/strict';
import {categoryTags, themeCombos, themeComboErrors, eventDates, eventDateErrors, attachVoucherItems, voucherItemErrors, APPLIES_MAX, THEMES} from '../lib/theme-combos.mjs';

const item = (id, priceVnd = 10, extra = {}) => ({id, title: 'Sach ' + id, priceVnd, status: 'AVAILABLE', goPath: '/go/snapshot-' + id, media: {src: '/images/' + id + '.webp'}, source: 'fixture', observed_at: '2026-01-01T00:00:00Z', ...extra});
const shelf = (items, id = 'deals') => ({id, items});
const select = (shelves, options = {}) => themeCombos(shelves, {themes: [THEMES[0]], budgets: [30], ...options});
const ids = row => row.items.map(i => i.id).sort();

test('lọc kệ: chỉ ba kệ được phép -> lấy đủ ba món', () => {
 const rows = select([shelf([item('a')], 'deals'), shelf([item('b')], 'books'), shelf([item('c')], 'quick-picks'), shelf([item('d', 1, {saving_vnd: 100})], 'other')]);
 assert.deepEqual(ids(rows[0]), ['a', 'b', 'c']);
});
test('lọc món: thiếu từng trường hoặc giá không hợp lệ -> không đủ bộ ba', () => {
 for (const extra of [{status: 'EXPIRED'}, {goPath: ''}, {title: '  '}, {title: null}, {media: null}, {media: {src: '/x', fallback: {active: true}}}, {priceVnd: 0}, {priceVnd: -1}, {priceVnd: 1.5}, {priceVnd: Number.MAX_SAFE_INTEGER + 1}, {priceVnd: '10'}]) {
  assert.deepEqual(select([shelf([item('a'), item('b'), item('c', 10, extra)])]), [], JSON.stringify(extra));
 }
});
test('lọc món: mảng rỗng, toàn món lỗi và id trùng -> không tạo bộ ba', () => {
 assert.deepEqual(select([]), []);
 assert.deepEqual(select([shelf(Array.from({length: 30}, (_, n) => item(String(n), 0)))]), []);
 assert.deepEqual(select([shelf([item('a'), item('a'), item('b')])]), []);
});
test('ngân sách: đúng ngưỡng được chọn, vượt một đồng bị loại', () => {
 assert.equal(select([shelf([item('a'), item('b'), item('c')])])[0].total_vnd, 30);
 assert.deepEqual(select([shelf([item('a'), item('b'), item('c', 11)])]), []);
});
test('chọn bộ ba: ưu tiên tiết kiệm rồi tổng giá rồi id', () => {
 let rows = select([shelf([item('a', 8), item('b', 9), item('c', 10), item('d', 11, {saving_vnd: 1})])]);
 assert.deepEqual(ids(rows[0]), ['b', 'c', 'd']);
 assert.equal(rows[0].saving_vnd, 1);
 rows = select([shelf([item('a', 7), item('b', 8), item('c', 9), item('d', 10)])]);
 assert.deepEqual(ids(rows[0]), ['b', 'c', 'd']);
 rows = select([shelf([item('d'), item('c'), item('b'), item('a')])]);
 assert.deepEqual(ids(rows[0]), ['a', 'b', 'c']);
});
test('giới hạn pool: ít hơn ba món -> không tạo combo', () => {
 const input = [shelf([item('a'), item('b'), item('c'), item('d')])];
 assert.deepEqual(select(input, {poolLimit: 2}), []);
 assert.deepEqual(ids(select(input, {poolLimit: 3})[0]), ['a', 'b', 'c']);
});
test('cùng ngân sách: chủ đề sau không dùng lại món đã chọn', () => {
 const input = [shelf(['a', 'b', 'c', 'd', 'e', 'f'].map(id => item(id)))];
 const rows = themeCombos(input, {themes: [THEMES[0], THEMES[2]], budgets: [30]});
 assert.equal(rows.length, 2);
 assert.deepEqual(ids(rows[0]), ['a', 'b', 'c']);
 assert.deepEqual(ids(rows[1]), ['d', 'e', 'f']);
});
test('mức sau: bỏ bộ ba trùng và giữ bộ ba khác', () => {
 const input = [shelf([item('a', 10), item('b', 10), item('c', 10), item('d', 20)])];
 const rows = select(input, {budgets: [30, 31, 40]});
 assert.deepEqual(rows.map(row => row.budget_vnd), [30, 40]);
 assert.deepEqual(ids(rows[1]), ['a', 'b', 'd']);
});

// Contract cases for every exported function, using only offline fixture data.
test('categoryTags: tên có dấu -> đúng chủ đề', () => {
 assert.deepEqual(categoryTags({title: 'Cà phê phin'}), ['sach-ca-phe']);
});
test('categoryTags: thiếu tên -> không có chủ đề', () => {
 assert.deepEqual(categoryTags(null), []);
});
test('themeCombos: ba món đúng ngân sách -> tạo bộ ba', () => {
 assert.equal(select([shelf([item('a'), item('b'), item('c')])])[0].total_vnd, 30);
});
test('themeCombos: hai món -> không tạo bộ ba', () => {
 assert.deepEqual(select([shelf([item('a'), item('b')])]), []);
});
test('eventDates: qua nửa đêm Việt Nam -> đúng ngày bắt đầu và kết thúc', () => {
 assert.deepEqual(eventDates({starts_at: '2026-01-01T17:00:00Z', ends_at: '2026-01-02T17:00:00Z'}), {start_date: '2026-01-02', end_date: '2026-01-03'});
});
test('eventDates: thiếu ngày đầu hoặc ngày cuối trước ngày đầu -> rỗng hoặc một ngày', () => {
 assert.deepEqual(eventDates({ends_at: '2026-01-02'}), {});
 assert.deepEqual(eventDates({starts_at: '2026-01-02', ends_at: '2026-01-01'}), {start_date: '2026-01-02', end_date: '2026-01-02'});
});
test('eventDateErrors: ngày hợp lệ và kệ khác -> không lỗi', () => {
 assert.deepEqual(eventDateErrors([{id: 'danang-events', items: [{start_date: '2026-01-01', end_date: '2026-01-01'}]}, {id: 'other', items: [{start_date: 'bad'}]}]), []);
});
test('eventDateErrors: thiếu hoặc đảo ngày -> báo lỗi', () => {
 for (const row of [{start_date: '2026-01-01'}, {start_date: '2026-01-02', end_date: '2026-01-01'}]) assert.deepEqual(eventDateErrors([{id: 'danang-events', items: [row]}]), ['EVENT_DATES_INVALID']);
});
test('attachVoucherItems: giới hạn và thứ tự giá sau mã -> giữ tổng và 20 món', () => {
 const voucher = {id: 'v'}, products = Array.from({length: APPLIES_MAX + 1}, (_, n) => item(String(n).padStart(2, '0'), 10, {best_coupon: {voucher_id: 'v'}, price_after_coupon: APPLIES_MAX - n}));
 attachVoucherItems([shelf(products), shelf([voucher], 'vouchers-shopee')]);
 assert.equal(voucher.applies_count, APPLIES_MAX + 1); assert.equal(voucher.applies_to.length, APPLIES_MAX); assert.equal(voucher.applies_to[0], '20'); assert.equal(voucher.applies_to.at(-1), '01');
});
test('attachVoucherItems: không có món khớp -> xóa kết quả cũ', () => {
 const voucher = {id: 'v', applies_to: ['old'], applies_count: 1};
 attachVoucherItems([shelf([item('a')]), shelf([voucher], 'vouchers-shopee')]);
 assert.equal(Object.hasOwn(voucher, 'applies_to'), false); assert.equal(Object.hasOwn(voucher, 'applies_count'), false);
});
test('voucherItemErrors: liên kết đúng hoặc không có liên kết -> không lỗi', () => {
 assert.deepEqual(voucherItemErrors([shelf([item('a', 10, {best_coupon: {voucher_id: 'v'}})]), shelf([{id: 'v', applies_to: ['a'], applies_count: 1}, {id: 'empty'}], 'vouchers-shopee')]), []);
});
test('voucherItemErrors: mã sai hoặc số lượng thấp -> báo lỗi', () => {
 for (const voucher of [{id: 'v', applies_to: ['a'], applies_count: 1}, {id: 'v', applies_to: ['a'], applies_count: 0}]) assert.deepEqual(voucherItemErrors([shelf([item('a', 10, {best_coupon: {voucher_id: 'other'}})]), shelf([voucher], 'vouchers-shopee')]), ['VOUCHER_ITEMS_INVALID']);
});
test('themeComboErrors: bộ ba được tạo từ kệ -> không lỗi', () => {
 const input = [shelf([item('a'), item('b'), item('c')])]; assert.deepEqual(themeComboErrors(select(input), input), []);
});
test('themeComboErrors: đột biến giá hoặc thiếu món -> báo lỗi', () => {
 const input = [shelf([item('a'), item('b'), item('c')])], [combo] = select(input);
 assert.deepEqual(themeComboErrors([{...combo, total_vnd: 31}], input), ['THEME_COMBO_INVALID']);
 assert.deepEqual(themeComboErrors([combo], [shelf([item('a'), item('b')])]), ['THEME_COMBO_INVALID']);
});
