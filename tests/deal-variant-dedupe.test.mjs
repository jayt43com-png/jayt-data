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

test('fix: cùng món, sàn, người bán, biến thể -> một bản giá thấp hơn', () => {
 const cheaper = row('cheap', {priceVnd: 90000});
 assert.deepEqual(rank([row('first'), cheaper]), [{...cheaper, variants_count: 2}]);
});

test('fix: tên tiếng Việt giống nhau, khác SKU -> gom một thẻ', () => {
 assert.deepEqual(ids([row('a'), row('b', {item_id: 'other'})]), ['a']);
});

test('fix: id chuẩn khác nhau, tên chuẩn hóa giống nhau -> gom một thẻ', () => {
 assert.deepEqual(ids([row('a', {item_id: undefined, product_id: 'shared'}),
  row('b', {item_id: undefined, product_id: 'shared'})]), ['a']);
});

for (const field of ['platform', 'seller_key', 'shop_id', 'capacity', 'storage', 'ram', 'plug', 'power', 'edition', 'language']) {
 test(`danh tính: khác ${field} -> giữ cả hai hành động`, () => {
  assert.deepEqual(ids([row('a', {[field]: 'one'}), row('b', {[field]: 'two'})]), ['a', 'b']);
 });
}

test('fix: thiếu mọi danh tính hoặc sàn -> không gom', () => {
 for (const extra of [{id: undefined, item_id: undefined, title: undefined}, {platform: undefined},
  {item_id: '', id: '', title: ''}]) {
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

test('fix: product_id và nguồn riêng -> gom trong luồng rankDeals thật', () => {
 const rows = [row('a'), row('b', {priceVnd: 90000})].map(({item_id, platform, ...value}) => value);
 assert.deepEqual(rank(rows, {source: value => ({product_id: 'feed-item', merchant: 'tiki', source: 'fixture',
  observed_at: at(0), variant_key: 'feed-variant'})}), [{...rows[1], variants_count: 2}]);
});

test('fix: đủ bốn bậc -> ưu tiên original trước giá rẻ và hoa hồng', () => {
 const original = row('original', {priceVnd: 200000, commission: 0});
 const rows = ['drop_week', 'cross_platform', 'min30'].map((evidence_level, index) =>
  row('weaker' + index, {evidence_level, priceVnd: 10000 + index, commission: 999999}));
 assert.deepEqual(rank([...rows, original]), [{...original, variants_count: 4}]);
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

test('fix: cùng bậc và giá -> giữ dữ liệu, nguồn và link bản mới kèm số biến thể', () => {
 const newer = row('new', {source: {label: 'fixture', checkedAt: at(0)}});
 assert.deepEqual(rank([row('old', {observed_at: at(1)}), newer]), [{...newer, variants_count: 2}]);
});

test('fix: cùng giá và giờ -> ổn định bản đầu', () => {
 const first = row('first');
 assert.deepEqual(rank([first, row('second')]), [{...first, variants_count: 2}]);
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

test('fix: rỗng và 2000 bản trùng -> giữ bản rẻ nhất, đếm đủ và không sửa đầu vào', () => {
 assert.deepEqual(rank([]), []);
 const rows = Array.from({length: 2000}, (_, i) => Object.freeze(row('r' + i, {priceVnd: 100000 - i})));
 Object.freeze(rows);
 assert.deepEqual(rank(rows), [{...rows.at(-1), variants_count: 2000}]);
});

test('biên tải: tất cả thiếu khóa -> giữ mọi hành động, không tự tạo danh tính', () => {
 const rows = Array.from({length: 100}, (_, i) => row('r' + i, {platform: undefined}));
 assert.deepEqual(new Set(rank(rows)), new Set(rows));
});

test('fix: bỏ sàn khỏi khóa gom -> kiểm thử bắt mất đường mua ở sàn khác', async () => {
 const source = await readFile(new URL('../lib/rank-deals.mjs', import.meta.url), 'utf8');
 const importPath = new URL('../lib/catalog-hygiene-and-diversity.mjs', import.meta.url).href;
 const mutant = source.replace("'./catalog-hygiene-and-diversity.mjs'", JSON.stringify(importPath))
  .replace('JSON.stringify([platform, identity,', 'JSON.stringify([identity,');
 assert.ok(mutant.includes('JSON.stringify([identity,'));
 const {rankDeals: changed} = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
 const rows = [row('shopee'), row('tiki', {platform: 'tiki'})];
 const check = ranker => assert.deepEqual(ranker(rows, {now}), rows);
 check(rankDeals);
 assert.throws(() => check(changed), assert.AssertionError);
});

for (const field of ['variant_key', 'variant_id', 'variantId', 'sku', 'spid', 'variant', 'color', 'size']) {
 test(`fix: cùng sản phẩm khác ${field} -> một thẻ, đếm hai biến thể`, () => {
  const first = Object.freeze(row('a', {[field]: 'one'}));
  const cheaper = Object.freeze(row('b', {[field]: 'two', priceVnd: 90000}));
  assert.deepEqual(rank([first, cheaper]), [{...cheaper, variants_count: 2}]);
  assert.equal(first.variants_count, undefined);
  assert.equal(cheaper.variants_count, undefined);
 });
}

test('fix: parent gom khác item và tên, kể cả khi source tách riêng', () => {
 for (const field of ['parent_id', 'parent_item_id', 'parentId', 'parent_product_id']) {
  const rows = [row('a', {item_id: 'one', title: 'Áo thun đen'}),
   row('b', {item_id: 'two', title: 'Áo cotton trắng', priceVnd: 90000})];
  assert.deepEqual(rank(rows, {source: value => ({...value, [field]: 'parent'})}),
   [{...rows[1], variants_count: 2}]);
 }
});

test('fix: tên chỉ khác màu size -> gom; khác dung lượng model -> giữ riêng', () => {
 for (const titles of [['Áo thun màu đen size M', 'ÁO THUN MÀU TRẮNG SIZE XL'],
  ['Áo thun xanh dương', 'Áo thun hồng'], ['Áo thun size 38', 'Áo thun size 40']]) {
  assert.deepEqual(ids([row('a', {item_id: 'one', title: titles[0]}),
   row('b', {item_id: 'two', title: titles[1], priceVnd: 90000})]), ['b']);
 }
 for (const field of ['model', 'model_id', 'capacity', 'storage', 'ram']) {
  assert.deepEqual(ids([row('a', {[field]: 'one'}), row('b', {[field]: 'two'})]), ['a', 'b']);
 }
 for (const titles of [['iPhone 16 128GB đen', 'iPhone 16 256GB trắng'],
  ['iPhone 15 đen', 'iPhone 16 trắng']]) {
  assert.deepEqual(ids([row('a', {item_id: 'one', title: titles[0]}),
   row('b', {item_id: 'two', title: titles[1]})]), ['a', 'b']);
 }
});

test('fix: danh tính nối hai nhóm -> đếm cả nhóm và giữ bản có bằng chứng mạnh', () => {
 const rows = [row('a', {item_id: 'one', title: 'Áo thun đen'}),
  row('b', {item_id: 'two', title: 'Áo cotton trắng', evidence_level: 'min30'}),
  row('c', {item_id: 'two', title: 'Áo thun trắng', priceVnd: 90000})];
 assert.deepEqual(rank(rows), [{...rows[2], variants_count: 3}]);
});

test('fix: model trong tên giữ riêng khi trùng item hoặc parent, vẫn gom màu size', () => {
 for (const identity of [{item_id: 'shared'}, {parent_id: 'shared'}, {item_id: 'shared', parent_id: 'shared'}]) {
  for (const separateSource of [false, true]) {
   const options = separateSource ? {source: value => ({...value, ...identity})} : {};
   for (const other of ['iPhone 16 trắng', 'iPhone 15 Pro trắng']) {
    const rows = [row('a', {item_id: 'one', ...identity, title: 'iPhone 15 đen'}),
     row('b', {item_id: 'two', ...identity, title: other})];
    assert.deepEqual(rank(rows, options), rows);
   }
   for (const titles of [['iPhone 15 đen', 'IPHONE 15 trắng'], ['Áo thun size 38', 'Áo thun size 40']]) {
    const rows = [row('a', {item_id: 'one', ...identity, title: titles[0]}),
     row('b', {item_id: 'two', ...identity, title: titles[1], priceVnd: 90000})];
    assert.deepEqual(rank(rows, options), [{...rows[1], variants_count: 2}]);
   }
  }
 }
});
