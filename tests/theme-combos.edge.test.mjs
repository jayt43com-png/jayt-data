import test from 'node:test';
import assert from 'node:assert/strict';
import {themeCombos, THEMES} from '../lib/theme-combos.mjs';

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
