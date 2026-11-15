import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolveProductIdentity} from '../lib/product-identity.mjs';

const row = extra => ({name: 'Anker A123', brand: 'Anker', category: 'phone', model: 'A123', ...extra});
const assertMatched = resolve => {
 const result = resolve([row({id: 0}), row({id: -1})]);
 assert.equal(result.groups.length, 1);
 assert.equal(result.groups[0].items.length, 2);
 assert.equal(result.groups[0].confidence, 0.9);
 assert.deepEqual(result.rejected, []);
};

test('danh tính: cùng model -> ghép đúng', () => assertMatched(resolveProductIdentity));
test('danh tính: bỏ trống hoặc mảng rỗng -> không nhóm', () => {
 assert.deepEqual(resolveProductIdentity(), {groups: [], rejected: []});
 assert.deepEqual(resolveProductIdentity([]), {groups: [], rejected: []});
});
test('danh tính: null và số không phải danh sách -> báo lỗi', () => {
 for (const input of [null, 0, -1, Number.MAX_SAFE_INTEGER, {}]) assert.throws(() => resolveProductIdentity(input), TypeError);
});
test('danh tính: bản ghi null hoặc sai cấu trúc specs -> báo lỗi khi so sánh', () => {
 for (const invalid of [null, row({specs: {}})]) {
  assert.throws(() => resolveProductIdentity([row(), invalid]), TypeError);
 }
});
test('danh tính: thiếu thương hiệu hoặc danh mục -> không ghép', () => {
 for (const change of [{brand: null}, {category: ''}]) {
  const result = resolveProductIdentity([row(), row(change)]);
  assert.equal(result.groups.length, 2);
  assert.equal(result.rejected[0].reason, 'brand_or_category');
 }
});
test('danh tính: biến thể khác nhau -> từ chối dù cùng model', () => {
 const first = row({name: 'Anker A123 128GB đen'});
 const second = row({name: 'Anker A123 256GB đen'});
 const result = resolveProductIdentity([first, second]);
 assert.deepEqual(result.groups.map(group => group.items), [[first], [second]]);
 assert.deepEqual(result.rejected, [{items: [first, second], reason: 'variant'}]);
});
test('danh tính: mã số biên khác nhau -> không ghép', () => {
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER]) {
  const result = resolveProductIdentity([row({model: value}), row({model: value + 1})]);
  assert.equal(result.groups.length, 2);
  assert.equal(result.rejected[0].reason, 'identifier_conflict');
 }
});
test('danh tính: điều kiện ghép bị đảo -> kiểm tra phát hiện đột biến', async () => {
 const source = await readFile(new URL('../lib/product-identity.mjs', import.meta.url), 'utf8');
 const original = 'if (candidates.length === 1)';
 assert.ok(source.includes(original));
 const mutant = source.replace(original, 'if (candidates.length === 0)')
  .replace("'./canonical-matcher.mjs'", JSON.stringify(new URL('../lib/canonical-matcher.mjs', import.meta.url).href));
 const module = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 assert.throws(() => assertMatched(module.resolveProductIdentity));
});
