import test from 'node:test';
import assert from 'node:assert/strict';
import {themeCombos, themeComboErrors} from '../lib/theme-combos.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const item = (id, extra = {}) => ({id, title: 'Sách tiếng Việt số ' + id, priceVnd: 10000, saving_vnd: 2000, status: 'AVAILABLE', goPath: '/go/snapshot-' + id, source: {name: 'fixture', checkedAt: '2026-11-15T00:00:00Z'}, media: {src: '/images/' + id + '.webp'}, ...extra});
const shelves = rows => [{id: 'deals', items: rows}];
const build = rows => themeCombos(shelves(rows), {budgets: [100000]})[0];
const rows = () => [item('a'), item('b'), item('c')];
test('ảnh và tổng: đủ dữ liệu -> đúng ba ảnh và tổng tiết kiệm', () => {
 const c = build(rows()); assert.deepEqual(c.images, ['/images/a.webp', '/images/b.webp', '/images/c.webp']); assert.equal(c.total_vnd, 30000); assert.equal(c.saving_vnd, 6000);
});
test('tiết kiệm: thiếu dữ liệu -> không có trường', () => {
 const c = build(rows().map(({saving_vnd, ...rest}) => rest)); assert.equal(Object.hasOwn(c, 'saving_vnd'), false); assert.ok(c.items.every(i => !Object.hasOwn(i, 'saving_vnd')));
});
test('tên: tiếng Việt dài và ranh giới -> tối đa 28 ký tự', () => {
 const c = build([item('a', {title: 'Sách ' + 'ấ'.repeat(40)}), item('b', {title: 'Sách ' + 'b'.repeat(23)}), item('c')]); assert.equal(Array.from(c.items[0].title).length, 28); assert.equal(c.items[1].title, 'Sách ' + 'b'.repeat(23));
});
test('ảnh: món thiếu ảnh -> thay bằng món kế cùng chủ đề', () => {
 const c = build([item('a', {media: {src: null}}), item('b'), item('c'), item('d'), item('e', {title: 'Máy giặt'})]); assert.deepEqual(c.items.map(i => i.id), ['b', 'c', 'd']);
});
test('ảnh: tất cả thiếu ảnh hoặc ảnh dự phòng -> không có combo', () => {
 assert.equal(build(Array.from({length: 20}, (_, i) => item(String(i), {media: {src: '/fallback.webp', fallback: {active: true}}}))), undefined);
});
test('schema và cổng: đầu ra hợp lệ; ảnh hoặc tổng bị sửa -> lỗi', () => {
 const pool = rows(), c = build(pool);
 assert.deepEqual(schemaErrors([c], schema.properties.themeCombos, schema), []); assert.deepEqual(themeComboErrors([c], shelves(pool)), []);
 assert.deepEqual(themeComboErrors([{...c, images: ['/wrong.webp', ...c.images.slice(1)]}], shelves(pool)), ['THEME_COMBO_INVALID']);
 assert.deepEqual(themeComboErrors([{...c, total_vnd: c.total_vnd + 1}], shelves(pool)), ['THEME_COMBO_INVALID']);
 const duplicated = [...shelves(pool), {id: 'books', items: [item('a', {media: {src: '/images/other.webp'}})]}];
 assert.deepEqual(themeComboErrors(themeCombos(duplicated, {budgets: [100000]}), duplicated), []);
});
