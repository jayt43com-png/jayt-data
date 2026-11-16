import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogHygiene, catalogSubType} from '../lib/catalog-hygiene-and-diversity.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {evidenceSample, historyFor, quickRow, now} from './fixtures/V2-335/evidence.mjs';

const row = (id, title, price) => ({id, title, name: title, platform: 'tiki', price_vnd: price, priceVnd: price});
test('tiểu mục gia dụng được nhận ra: máy giặt, tủ lạnh, nồi, lau nhà, đồng hồ', () => {
 assert.equal(catalogSubType(row('a', 'Máy giặt LG cửa ngang 14kg')), 'may giat');
 assert.equal(catalogSubType(row('b', 'Tủ lạnh Samsung 655 lít')), 'tu lanh');
 assert.equal(catalogSubType(row('c', 'Bộ Nồi 5 Đáy Sunhouse')), 'noi');
 assert.equal(catalogSubType(row('d', 'Bộ Cây Lau Nhà Lock&Lock')), 'lau nha');
 assert.equal(catalogSubType(row('e', 'Apple Watch Ultra 2')), 'dong ho');
 assert.equal(catalogSubType(row('f', 'Món lạ không thuộc loại nào')), null);
});
test('trần 2 món mỗi tiểu mục trong đầu kệ: 6 máy giặt + 6 loại khác -> 8 thẻ đầu có ≤ 2 máy giặt', () => {
 const washers = [1, 2, 3, 4, 5, 6].map(i => row('w' + i, `Máy giặt hãng ${i} model ${i * 7}kg`, 9000000 + i * 1000000));
 const others = [['f1', 'Tủ lạnh LG 266 lít'], ['f2', 'Bộ Nồi 5 Đáy'], ['f3', 'Bộ Cây Lau Nhà'], ['f4', 'Apple Watch Ultra'], ['f5', 'Sách Collins'], ['f6', 'Tai nghe Sony']].map(([id, name], i) => row(id, name, 200000 + i * 150000));
 const ordered = [...washers, ...others];
 const head = catalogHygiene(ordered).records.slice(0, 8);
 assert.ok(head.filter(r => catalogSubType(r) === 'may giat').length <= 2);
 assert.ok(new Set(head.map(r => catalogSubType(r))).size >= 5);
});
test('đột biến: tắt đa dạng thì 6 máy giặt chiếm đầu kệ (test phải phân biệt được)', () => {
 const washers = [1, 2, 3, 4, 5, 6].map(i => row('w' + i, `Máy giặt hãng ${i} model ${i * 7}kg`, 9000000 + i * 1000000));
 const head = catalogHygiene(washers, {diversity: false}).records.slice(0, 8);
 assert.equal(head.filter(r => catalogSubType(r) === 'may giat').length, 6);
});
test('một item_id chỉ nằm trên một kệ trong snapshot', async () => {
 const input = await evidenceSample(), r = input.catalog.records[0];
 input.catalog.priceObservations = historyFor(r, 7);
 input.quickPicks.records = [quickRow(input, r)];
 const snapshot = buildSnapshot(input, {now, allowFixtures: true}), owner = new Map();
 for (const shelf of snapshot.shelves) for (const item of shelf.items) {
  if (owner.has(item.id)) assert.equal(owner.get(item.id), shelf.id, item.id + ' lên hai kệ');
  owner.set(item.id, shelf.id);
 }
 const dealIds = new Set(snapshot.shelves.find(s => s.id === 'deals').items.map(i => i.id));
 for (const item of snapshot.shelves.find(s => s.id === 'quick-picks').items) assert.equal(dealIds.has(item.id), false);
});