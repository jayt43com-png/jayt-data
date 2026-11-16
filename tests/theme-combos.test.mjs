import test from 'node:test';
import assert from 'node:assert/strict';
import {categoryTags, themeCombos, themeComboErrors, THEME_BUDGETS} from '../lib/theme-combos.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot, currentSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const item = (id, title, priceVnd, extra = {}) => ({id, title, priceVnd, status: 'AVAILABLE', goPath: '/go/snapshot-' + id, media: {src: '/images/' + id + '.webp'}, ...extra});
const shelves = items => [{id: 'deals', items}];
test('category_tags theo từ trong tên thật; món lạ không có thẻ', () => {
 assert.deepEqual(categoryTags({title: 'Sách Collins IELTS'}), ['ban-hoc', 'sach-ca-phe']);
 assert.deepEqual(categoryTags({title: 'Bộ Giàn Xà Đơn Xà Kép tập tại nhà'}), ['di-tap']);
 assert.deepEqual(categoryTags({title: 'Máy giặt LG 14kg'}), []);
});
test('combo 3 món/chủ đề/mốc: tổng ≤ mốc, không bịa món, khác nhau giữa các mốc', () => {
 const pool = [item('s1', 'Sách A', 60000, {saving_vnd: 9000}), item('s2', 'Sách B', 90000), item('s3', 'Sách C', 120000), item('s4', 'Sách D', 150000),
  item('p1', 'Cà phê phin Trung Nguyên', 70000), item('p2', 'Ly sứ cà phê', 80000), item('p3', 'Hạt cà phê Arabica', 200000)];
 const combos = themeCombos(shelves(pool));
 assert.ok(combos.length >= 1);
 for (const c of combos) { assert.equal(c.items.length, 3); assert.ok(c.total_vnd <= c.budget_vnd); assert.ok(THEME_BUDGETS.includes(c.budget_vnd)); }
 const ids = new Set(pool.map(p => p.id)); for (const c of combos) for (const i of c.items) assert.ok(ids.has(i.id));
 assert.deepEqual(themeComboErrors(combos, shelves(pool)), []);
 for (const theme of new Set(combos.map(c => c.theme))) { const keys = combos.filter(c => c.theme === theme).map(c => c.items.map(i => i.id).sort().join()); assert.equal(new Set(keys).size, keys.length); }
});
test('một mốc: hai chủ đề không dùng chung một món', () => {
 const pool = [item('s1', 'Sách A', 30000), item('s2', 'Sách B', 31000), item('s3', 'Sách C', 32000), item('s4', 'Sách D', 33000), item('s5', 'Sách E', 34000), item('s6', 'Sách F', 35000), item('c1', 'Cà phê G', 36000)];
 for (const budget of THEME_BUDGETS) { const used = new Set(); for (const c of themeCombos(shelves(pool)).filter(c => c.budget_vnd === budget)) for (const i of c.items) { assert.equal(used.has(i.id), false); used.add(i.id); } }
});
test('thiếu đủ 3 món thật -> không có combo; thiếu giá/goPath/hết hạn -> món bị loại', () => {
 assert.deepEqual(themeCombos(shelves([item('s1', 'Sách A', 50000), item('s2', 'Sách B', 60000)])), []);
 const bad = [item('s1', 'Sách A', 50000), item('s2', 'Sách B', 60000), item('s3', 'Sách C', 70000, {goPath: ''}), item('s4', 'Sách D', null), item('s5', 'Sách E', 80000, {status: 'EXPIRED'})];
 assert.deepEqual(themeCombos(shelves(bad)), []);
});
test('cổng bắt combo sai tổng hoặc món không tồn tại; đột biến: bỏ kiểm tra thì combo sai lọt', () => {
 const pool = [item('s1', 'Sách A', 30000), item('s2', 'Sách B', 31000), item('s3', 'Sách C', 32000)];
 const [combo] = themeCombos(shelves(pool)); assert.ok(combo);
 assert.deepEqual(themeComboErrors([{...combo, total_vnd: combo.total_vnd + 1}], shelves(pool)), ['THEME_COMBO_INVALID']);
 assert.deepEqual(themeComboErrors([combo], shelves(pool.slice(0, 2))), ['THEME_COMBO_INVALID']);
});
test('build-snapshot: category_tags đúng schema và qua cổng; snapshot không có combo thì không có khối', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
 assert.equal(Object.hasOwn(snapshot, 'themeCombos'), false);
 snapshot.themeCombos = [{theme: 'ban-hoc', label: 'Bàn học', budget_vnd: 100000, total_vnd: 3, images: ['/a', '/b', '/c'], items: [1, 2, 3].map(n => ({id: 'x' + n, title: 't', priceVnd: 1, goPath: '/go/snapshot-x' + n}))}];
 assert.ok(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).errors.includes('THEME_COMBO_INVALID'));
});
test('đọc snapshot: combo còn khi cả ba món còn trên kệ, mất khi một món biến mất', () => {
 const pool = [item('s1', 'Sách A', 30000), item('s2', 'Sách B', 31000), item('s3', 'Sách C', 32000)];
 const combos = themeCombos(shelves(pool));
 assert.ok(combos.length);
 const gone = shelves(pool.slice(0, 2));
 assert.equal(combos.filter(c => !themeComboErrors([c], shelves(pool)).length).length, combos.length);
 assert.equal(combos.filter(c => !themeComboErrors([c], gone).length).length, 0);
});
 test('pool lớn: chọn món tiết kiệm nhất mà không khóa số lượng combo', () => {
  const pool = Array.from({length: 24}, (_, n) => item(`load-${String(n).padStart(2, '0')}`, `Sách ${n}`, 10000, {saving_vnd: n}));
  const [combo] = themeCombos(shelves(pool), {budgets: [100000], poolLimit: pool.length});
  assert.deepEqual(combo.items.map(i => i.id).sort(), pool.slice(-3).map(i => i.id).sort());
  assert.equal(combo.total_vnd, combo.items.reduce((sum, i) => sum + i.priceVnd, 0));
  const expanded = [...pool, item('extra', 'Sach extra', 10000, {saving_vnd: -1})];
  const [expandedCombo] = themeCombos(shelves(expanded), {budgets: [100000], poolLimit: expanded.length});
  assert.deepEqual(expandedCombo.items.map(i => i.id).sort(), combo.items.map(i => i.id).sort());
 });
