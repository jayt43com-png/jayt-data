import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {rankDeals} from '../lib/rank-deals.mjs';

const now = Date.parse('2026-11-17T00:00:00Z');
const at = hours => new Date(now - hours * 3600000).toISOString();
const row = (id, extra = {}) => ({id, item_id: 'fixture-item', platform: 'shopee', seller_key: 'fixture-shop',
 variant_key: 'đen,128GB', title: 'Điện thoại đen', priceVnd: 100000, saving_vnd: 10000,
 evidence_level: 'original', source: 'fixture', observed_at: at(0),
 expires_at: new Date(now + 3600000).toISOString(), goPath: '/go/snapshot-' + id, ...extra});
const rank = (rows, options = {}) => rankDeals(rows, {now, ...options});
const ids = rows => rank(rows).map(value => value.id);

test('danh tính: cùng món, sàn, người bán, biến thể -> một bản giá thấp hơn', () => {
 const cheaper = row('cheap', {priceVnd: 90000});
 assert.deepEqual(rank([row('first'), cheaper]), [cheaper]);
});

test('danh tính: tên tiếng Việt giống nhau nhưng khác món -> giữ cả hai', () => {
 assert.deepEqual(ids([row('a'), row('b', {item_id: 'other'})]), ['a', 'b']);
});

test('danh tính: id chuẩn khác nhau dù chung product_id -> giữ thực thể riêng theo hợp đồng', () => {
 assert.deepEqual(ids([row('a', {item_id: undefined, product_id: 'shared'}),
  row('b', {item_id: undefined, product_id: 'shared'})]), ['a', 'b']);
});

for (const field of ['platform', 'seller_key', 'shop_id', 'variant_key', 'variant_id', 'variantId', 'sku',
 'spid', 'variant', 'color', 'size', 'capacity', 'storage', 'ram', 'plug', 'power', 'edition', 'language']) {
 test(`danh tính: khác ${field} -> giữ cả hai hành động`, () => {
  assert.deepEqual(ids([row('a', {[field]: 'one'}), row('b', {[field]: 'two'})]), ['a', 'b']);
 });
}

test('danh tính: thiếu khóa món hoặc sàn -> không gom theo tên', () => {
 for (const extra of [{id: undefined, item_id: undefined}, {platform: undefined}, {item_id: '', id: ''}]) {
  const first = row('a', extra), second = row('b', extra);
  assert.deepEqual(rank([first, second]), [first, second]);
 }
});

test('danh tính: khóa có dấu phẩy -> không va chạm giữa các trường', () => {
 assert.deepEqual(ids([row('a', {item_id: 'a,b', seller_key: 'c'}),
  row('b', {item_id: 'a', seller_key: 'b,c'})]), ['a', 'b']);
});

test('danh tính: id số 0 và chuỗi 0 -> cùng danh tính, không mất giá trị 0', () => {
 assert.deepEqual(ids([row('a', {item_id: 0}), row('b', {item_id: '0', priceVnd: 90000})]), ['b']);
});

test('danh tính: product_id và nguồn riêng -> gom trong luồng rankDeals thật', () => {
 const rows = [row('a'), row('b', {priceVnd: 90000})].map(({item_id, platform, ...value}) => value);
 assert.deepEqual(rank(rows, {source: value => ({product_id: 'feed-item', merchant: 'tiki', source: 'fixture',
  observed_at: at(0), variant_key: 'feed-variant'})}), [rows[1]]);
});

test('bằng chứng: đủ bốn bậc -> ưu tiên original trước giá rẻ và hoa hồng', () => {
 const original = row('original', {priceVnd: 200000, commission: 0});
 const rows = ['drop_week', 'cross_platform', 'min30'].map((evidence_level, index) =>
  row('weaker' + index, {evidence_level, priceVnd: 10000 + index, commission: 999999}));
 assert.deepEqual(rank([...rows, original]), [original]);
 for (const [strong, weak] of [['min30', 'cross_platform'], ['cross_platform', 'drop_week'], ['drop_week', 'none']]) {
  assert.deepEqual(ids([row('weak', {evidence_level: weak}), row('strong', {evidence_level: strong})]), ['strong']);
 }
});

test('bằng chứng: thiếu bậc -> không lấn át bằng chứng có thật', () => {
 assert.deepEqual(ids([row('missing', {evidence_level: undefined, priceVnd: 1}), row('proven')]), ['proven']);
});

test('giá: cùng bậc -> giá thấp trước lần kiểm mới hơn', () => {
 assert.deepEqual(ids([row('new'), row('cheap', {priceVnd: 90000, observed_at: at(1)})]), ['cheap']);
});

test('giá: thiếu, 0, âm hoặc chuỗi -> giữ cho cổng cũ, không che hành động đúng', () => {
 for (const priceVnd of [undefined, 0, -1, '1']) {
  const invalid = row('invalid', {priceVnd});
  assert.deepEqual(rank([invalid, row('good')]), [invalid, row('good')]);
 }
});

test('lần kiểm: cùng bậc và giá -> giữ nguyên dữ liệu, nguồn và link bản mới', () => {
 const newer = row('new', {source: {label: 'fixture', checkedAt: at(0)}});
 assert.deepEqual(rank([row('old', {observed_at: at(1)}), newer]), [newer]);
});

test('lần kiểm: cùng giá và giờ -> ổn định bản đầu', () => {
 const first = row('first');
 assert.deepEqual(rank([first, row('second')]), [first]);
});

test('nguồn: thiếu nhãn hoặc giờ kiểm -> giữ nhánh hiện có và hành động đúng', () => {
 for (const extra of [{source: undefined}, {source: {label: ' '}}, {observed_at: undefined}, {observed_at: 'invalid'}]) {
  const incomplete = row('incomplete', extra), good = row('good');
  const result = rank([incomplete, good]);
  assert.equal(result.length, 2);
  assert.ok(result.includes(incomplete)); assert.ok(result.includes(good));
 }
});

test('lần kiểm: đúng 72 giờ -> được gom; cũ hơn 1 ms hoặc tương lai -> giữ riêng', () => {
 assert.deepEqual(ids([row('edge', {observed_at: at(72)}), row('now')]), ['now']);
 for (const observed_at of [new Date(now - 72 * 3600000 - 1).toISOString(), new Date(now + 1).toISOString()]) {
  assert.deepEqual(new Set(ids([row('bad', {observed_at}), row('good')])), new Set(['bad', 'good']));
 }
});

test('hành động: hết hạn đúng ranh giới, thiếu link hoặc trạng thái riêng -> giữ nhánh cũ', () => {
 for (const extra of [{expires_at: new Date(now).toISOString()}, {expires_at: 'invalid'}, {goPath: null},
  {goPath: 'https://shopee.vn/raw'}, {status: 'NEEDS_AFFILIATE'}, {priceKind: 'LISTING'}, {priceKind: 'VARIANT_RANGE'}]) {
  const special = row('special', extra), good = row('good');
  const result = rank([special, good]);
  assert.equal(result.length, 2);
  assert.ok(result.includes(special)); assert.ok(result.includes(good));
 }
});

test('biên tải: rỗng và 2000 bản trùng -> giữ bản rẻ nhất, không sửa đầu vào', () => {
 assert.deepEqual(rank([]), []);
 const rows = Array.from({length: 2000}, (_, i) => Object.freeze(row('r' + i, {priceVnd: 100000 - i})));
 Object.freeze(rows);
 assert.deepEqual(rank(rows), [rows.at(-1)]);
});

test('biên tải: tất cả thiếu khóa -> giữ mọi hành động, không tự tạo danh tính', () => {
 const rows = Array.from({length: 100}, (_, i) => row('r' + i, {platform: undefined}));
 assert.deepEqual(new Set(rank(rows)), new Set(rows));
});

test('đột biến: bỏ sàn khỏi khóa gom -> kiểm thử bắt mất đường mua ở sàn khác', async () => {
 const source = await readFile(new URL('../lib/rank-deals.mjs', import.meta.url), 'utf8');
 const importPath = new URL('../lib/catalog-hygiene-and-diversity.mjs', import.meta.url).href;
 const mutant = source.replace("'./catalog-hygiene-and-diversity.mjs'", JSON.stringify(importPath))
  .replace('JSON.stringify([platform, item,', 'JSON.stringify([item,');
 assert.ok(mutant.includes('JSON.stringify([item,'));
 const {rankDeals: changed} = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
 const rows = [row('shopee'), row('tiki', {platform: 'tiki'})];
 const check = ranker => assert.deepEqual(ranker(rows, {now}), rows);
 check(rankDeals);
 assert.throws(() => check(changed), assert.AssertionError);
});
