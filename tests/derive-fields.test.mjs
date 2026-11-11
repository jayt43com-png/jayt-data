import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {deriveFields, deriveSnapshotFields} from '../scripts/copy-engine.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const seed = JSON.parse(await readFile(new URL('./fixtures/v2-344/derive.json', import.meta.url), 'utf8'));
const fixture = () => structuredClone(seed);
const output = ({snapshot, raw}) => deriveFields(snapshot, {sources: new Map([['deals:shopee:fixture', raw]])});
const first = value => output(value).items.find(row => row.itemId === value.snapshot.shelves[0].items[0].id);
const comparison = value => value.snapshot.productDetails[0].platform_prices[0];
const clock = value => Date.parse(value.snapshot.generatedAt);
const absent = (value, key) => assert.equal(Object.hasOwn(first(value), key), false);

test('deriveFields: đủ bằng chứng -> sáu trường đúng số, không sinh câu hay sửa đầu vào', () => {
 const value = fixture(), before = structuredClone(value), result = output(value);
 assert.deepEqual(result.items[0], {shelfId: 'deals', itemId: 'shopee:fixture',
  sources: [{shelfId: 'deals', itemId: 'shopee:fixture', ...value.snapshot.shelves[0].items[0].source},
   {shelfId: 'deals', itemId: 'lazada:fixture', label: 'fixture', checkedAt: value.raw.observed_at,
    goPath: '/go/snapshot-fixture-other'}],
  saving: 60000, gap: 80000, diff: 30000, unit_price: 40000, minutes_left: 75});
 assert.deepEqual(result.shelves[0].nearest_alternative, {shelfId: 'books', count: 1,
  sources: [{shelfId: 'books', itemId: 'tiki:fixture', ...value.snapshot.shelves.at(-1).items[0].source}]});
 assert.deepEqual(value, before);
 assert.equal(deriveSnapshotFields, deriveFields);
});

test('deriveFields(snapshot): thiếu toán hạng gốc -> chỉ giữ số có bằng chứng trong snapshot', () => {
 const value = fixture(), result = deriveFields(value.snapshot);
 const item = result.items.find(row => row.itemId === 'shopee:fixture');
 assert.equal(item.diff, 30000);
 for (const key of ['saving', 'gap', 'unit_price', 'minutes_left']) assert.equal(Object.hasOwn(item, key), false);
 assert.equal(result.shelves[0].nearest_alternative.shelfId, 'books');
});

test('nearest_alternative: chỉ còn chính kệ có món -> không tự trỏ lại chính nó', () => {
 const value = fixture(); value.snapshot.shelves = [value.snapshot.shelves[0]];
 assert.deepEqual(output(value).shelves, []);
});

for (const [field, expected, missing, boundary] of [
 ['saving', value => value.raw.listing_price_vnd - value.raw.price_vnd,
  value => delete value.raw.discountEvidence, value => { value.raw.listing_price_vnd = value.raw.price_vnd; }],
 ['gap', value => Math.max(0, value.raw.min_spend - value.raw.basket_total),
  value => { value.raw.min_spend = null; }, value => { value.raw.basket_total = value.raw.min_spend; }],
 ['diff', value => comparison(value).price_vnd - value.raw.price_vnd,
  value => { value.snapshot.productDetails = []; }, value => { comparison(value).price_vnd = value.raw.price_vnd; }],
 ['unit_price', value => value.raw.price_vnd / value.raw.quantity,
  value => delete value.raw.quantity, value => { value.raw.quantity = 0; }],
 ['minutes_left', value => Math.floor((Date.parse(value.raw.expires_at) - clock(value)) / 60000),
  value => delete value.raw.expires_at, value => { value.raw.expires_at = value.snapshot.generatedAt; }]
]) {
 test(`${field}: đủ nguồn và toán hạng -> đúng quan hệ số`, () => {
  const value = fixture();
  assert.equal(first(value)[field], expected(value));
 });
 test(`${field}: thiếu toán hạng -> trường vắng mặt`, () => {
  const value = fixture(); missing(value); absent(value, field);
 });
 test(`${field}: ranh giới -> không tạo giá trị giả`, () => {
  const value = fixture(); boundary(value);
  if (['gap', 'diff'].includes(field)) assert.equal(first(value)[field], expected(value));
  else absent(value, field);
 });
 test(`${field}: nhiều bản ghi thiếu nguồn -> chỉ giữ số có nguồn`, () => {
  const value = fixture(), shelf = value.snapshot.shelves[0];
  const invalid = Array.from({length: 150}, (_, i) => ({...structuredClone(shelf.items[0]), id: `invalid-${i}`, source: null}));
  shelf.items.push(...invalid);
  const result = output(value);
  assert.equal(result.items.length, value.snapshot.shelves.flatMap(row => row.items).length - invalid.length);
  assert.equal(first(value)[field], expected(value));
  assert.ok(result.items.every(row => row.sources.every(source => source.label && source.checkedAt)));
 });
}

test('nearest_alternative: kệ kế rỗng -> bỏ qua và đếm món thật', () => {
 const value = fixture(), target = value.snapshot.shelves.at(-1);
 const actual = output(value).shelves.find(row => row.shelfId === value.snapshot.shelves[0].id).nearest_alternative;
 assert.equal(actual.shelfId, target.id);
 assert.equal(actual.count, target.items.length);
 assert.equal(actual.sources.length, actual.count);
});
test('nearest_alternative: mọi kệ rỗng -> trường vắng mặt', () => {
 const value = fixture(); value.snapshot.shelves.forEach(shelf => { shelf.items = []; });
 assert.deepEqual(output(value).shelves, []);
});
test('nearest_alternative: cuối danh sách và mã trùng -> quay vòng, đếm một lần', () => {
 const value = fixture(), target = value.snapshot.shelves[0];
 target.items.push(structuredClone(target.items[0]));
 const actual = output(value).shelves.find(row => row.shelfId === value.snapshot.shelves.at(-1).id).nearest_alternative;
 assert.equal(actual.shelfId, target.id);
 assert.equal(actual.count, new Set(target.items.map(item => item.id)).size);
});
test('nearest_alternative: nhiều kệ không mua được -> giữ lối ra có nguồn', () => {
 const value = fixture(), invalid = Array.from({length: 150}, (_, i) => ({id: `empty-${i}`, items: [{...structuredClone(value.snapshot.shelves[0].items[0]), status: 'NEEDS_AFFILIATE'}]}));
 value.snapshot.shelves.splice(1, 0, ...invalid);
 const actual = output(value).shelves.find(row => row.shelfId === value.snapshot.shelves[0].id).nearest_alternative;
 assert.equal(actual.shelfId, value.snapshot.shelves.at(-1).id);
 assert.equal(actual.count, value.snapshot.shelves.at(-1).items.length);
});

test('deriveSnapshotFields: nguồn sai giờ, tương lai, quá cũ hoặc hết hạn -> bỏ số', () => {
 const mismatched = fixture(); mismatched.raw.observed_at = mismatched.snapshot.generatedAt;
 for (const field of ['saving', 'gap', 'diff', 'unit_price', 'minutes_left']) absent(mismatched, field);
 for (const patch of [{source: null}, {expiresAt: seed.snapshot.generatedAt},
  {source: {...seed.snapshot.shelves[0].items[0].source, checkedAt: seed.raw.expires_at}},
  {source: {...seed.snapshot.shelves[0].items[0].source, checkedAt: new Date(clock(seed) - 4 * 86400000).toISOString()}}]) {
  const value = fixture(); Object.assign(value.snapshot.shelves[0].items[0], patch);
  assert.ok(output(value).items.every(row => row.itemId !== value.snapshot.shelves[0].items[0].id));
 }
});
test('diff: khác mẫu, cùng sàn, thiếu nguồn hoặc giá lỗi -> trường vắng mặt', () => {
 for (const patch of [{canonical_group_key: 'other-model'}, {platform: seed.raw.platform}, {source: null},
  {price_vnd: null}, {expiresAt: seed.snapshot.generatedAt}, {goPath: 'https://lazada.vn/fixture'}]) {
  const value = fixture(); Object.assign(comparison(value), patch); absent(value, 'diff');
 }
 const value = fixture(); comparison(value).price_vnd = value.raw.price_vnd / 2;
 assert.equal(first(value).diff, comparison(value).price_vnd - value.raw.price_vnd);
});
test('diff: thiếu danh tính mẫu hoặc sàn và nguồn không phải nhãn -> trường vắng mặt', () => {
 for (const key of [undefined, null, '', ' ']) {
  const value = fixture();
  value.snapshot.productDetails[0].canonical_group_key = key;
  comparison(value).canonical_group_key = key;
  absent(value, 'diff');
 }
 for (const patch of [{platform: undefined}, {platform: 'unknown'}, {source: {}}, {source: ' '}]) {
  const value = fixture(); Object.assign(comparison(value), patch); absent(value, 'diff');
 }
});

test('gap và unit_price: null, số âm, chuỗi và đơn vị rỗng -> trường vắng mặt', () => {
 for (const basket_total of [null, -1, '120000']) {
  const value = fixture(); value.raw.basket_total = basket_total; absent(value, 'gap');
 }
 for (const patch of [{quantity: -1}, {quantity: '3'}, {quantity: Infinity}, {quantity: Number.MIN_VALUE}, {unit: ''}]) {
  const value = fixture(); Object.assign(value.raw, patch); absent(value, 'unit_price');
 }
 const value = fixture(); value.raw.basket_total = value.raw.min_spend * 2;
 assert.equal(first(value).gap, Math.max(0, value.raw.min_spend - value.raw.basket_total));
});
test('minutes_left: dưới một phút và hạn hiển thị -> dùng riêng hạn thật', () => {
 const value = fixture(); value.raw.expires_at = new Date(clock(value) + 30000).toISOString();
 assert.equal(first(value).minutes_left, Math.floor((Date.parse(value.raw.expires_at) - clock(value)) / 60000));
 delete value.raw.expires_at; absent(value, 'minutes_left');
});

test('deriveFields: nguồn gốc còn hạn -> giữ đúng các số dẫn xuất', () => {
 const value = fixture();
 value.raw.expires_at = new Date(clock(value) + 60000).toISOString();
 const actual = first(value);
 assert.equal(actual.saving, 60000);
 assert.equal(actual.gap, 80000);
 assert.equal(actual.diff, 30000);
 assert.equal(actual.unit_price, 40000);
 assert.equal(actual.minutes_left, 1);
});

test('deriveFields: hạn gốc lỗi, đã qua hoặc đúng lúc kiểm -> bỏ mọi số từ nguồn gốc', () => {
 for (const expires_at of ['invalid', new Date(clock(seed) - 1).toISOString(), seed.snapshot.generatedAt]) {
  const value = fixture(); value.raw.expires_at = expires_at;
  const actual = first(value);
  for (const field of ['saving', 'gap', 'diff', 'unit_price', 'minutes_left']) {
   assert.equal(Object.hasOwn(actual, field), false, `${expires_at}: ${field}`);
  }
  assert.deepEqual(actual.sources, [{shelfId: 'deals', itemId: 'shopee:fixture', ...value.snapshot.shelves[0].items[0].source}]);
 }
});

test('deriveFields: thiếu hạn thật -> giữ số có nguồn nhưng không đếm phút', () => {
 const value = fixture(); delete value.raw.expires_at;
 const actual = first(value);
 assert.equal(actual.saving, 60000);
 assert.equal(actual.gap, 80000);
 assert.equal(actual.diff, 30000);
 assert.equal(actual.unit_price, 40000);
 assert.equal(Object.hasOwn(actual, 'minutes_left'), false);
});

test('deriveFields: nhiều nguồn gốc hết hạn -> không làm mất món và kệ còn hợp lệ', () => {
 const value = fixture(), shelf = value.snapshot.shelves[0], sources = new Map();
 for (let i = 0; i < 150; i++) {
  const item = {...structuredClone(shelf.items[0]), id: `expired-${i}`};
  shelf.items.push(item);
  sources.set(`${shelf.id}:${item.id}`, {...value.raw, expires_at: value.snapshot.generatedAt});
 }
 sources.set('deals:shopee:fixture', value.raw);
 const actual = deriveFields(value.snapshot, {sources});
 assert.equal(actual.items.filter(row => Object.hasOwn(row, 'saving')).length, 1);
 assert.equal(actual.items.find(row => row.itemId === 'shopee:fixture').saving, 60000);
 assert.equal(actual.shelves.find(row => row.shelfId === 'deals').nearest_alternative.shelfId, 'books');
});

test('nearest_alternative: nhãn nguồn thiếu, rỗng hoặc sai kiểu -> bỏ kệ không có nguồn', () => {
 for (const label of [undefined, null, '', ' \t', {}, 1]) {
  const value = fixture(); value.snapshot.shelves.at(-1).items[0].source.label = label;
  const actual = output(value);
  assert.equal(actual.items.some(row => row.itemId === 'tiki:fixture'), false);
  assert.equal(actual.shelves.some(row => row.shelfId === 'deals'), false);
 }
});

test('nearest_alternative: nhãn tiếng Việt có dấu -> giữ nguồn và số món đúng', () => {
 const value = fixture(), target = value.snapshot.shelves.at(-1);
 target.items[0].source.label = 'Nguồn sách';
 const actual = output(value).shelves.find(row => row.shelfId === 'deals').nearest_alternative;
 assert.equal(actual.count, 1);
 assert.equal(actual.sources[0].label, 'Nguồn sách');
});

test('nearest_alternative: nhiều kệ có nhãn trắng -> vẫn tới kệ có nguồn', () => {
 const value = fixture();
 value.snapshot.shelves.splice(1, 0, ...Array.from({length: 150}, (_, i) => ({id: `blank-${i}`,
  items: [{...structuredClone(value.snapshot.shelves[0].items[0]), source: {label: ' ',
   checkedAt: value.raw.observed_at, goPath: '/go/snapshot-fixture'}}]})));
 const actual = output(value).shelves.find(row => row.shelfId === 'deals').nearest_alternative;
 assert.equal(actual.shelfId, 'books');
 assert.equal(actual.count, 1);
});
test('buildSnapshot: nối trước sinh câu và qua schema -> giữ trường dẫn xuất có nguồn', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 assert.ok(snapshot.copyFields.items.length > 0);
 assert.ok(snapshot.copyFields.items.some(row => Object.hasOwn(row, 'minutes_left')));
 const invalid = structuredClone(snapshot);
 invalid.copyFields.items[0].saving = -snapshot.shelves.flatMap(shelf => shelf.items).find(item => item.priceVnd).priceVnd;
 assert.ok(schemaErrors(invalid, schema).length > schemaErrors(snapshot, schema).length);
});
