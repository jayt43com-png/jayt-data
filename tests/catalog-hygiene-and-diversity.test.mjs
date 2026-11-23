import {test} from 'node:test';
import assert from 'node:assert/strict';
import {catalogHygiene, catalogRejection, catalogSubType, semanticDuplicate, tokenJaccard} from '../lib/catalog-hygiene-and-diversity.mjs';
import {catalogHygieneSample, now} from '../fixtures/catalog-hygiene.sample.mjs';
import {dealSelectorSample, now as selectorNow} from '../fixtures/deal-selector.sample.mjs';
import {selectDeals, honestyGate} from '../scripts/deal-selector.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotRegistry} from '../lib/site-snapshot.mjs';
import {peakWindow, shieldInput} from '../lib/peak-sale-shield.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const options = {now, allowFixtures: true};
function assertShelf(rows, source = row => row) {
 const first = rows.slice(0, 12).map(source), counts = new Map();
 assert.equal(first.length, 12);
 for (let i = 0; i < first.length; i++) {
  assert.equal(catalogRejection(first[i]), null);
  const type = catalogSubType(first[i]);
  if (type) { counts.set(type, (counts.get(type) ?? 0) + 1); assert.ok(counts.get(type) <= 2, type); }
  for (const other of first.slice(i + 1)) assert.equal(semanticDuplicate(first[i], other), false);
 }
}
test('100 records: 15 reordered pairs, 8 cables, 5 sold out and 5 low ratings', async () => {
 const input = await catalogHygieneSample(), result = selectDeals(input.catalog, options);
 assert.equal(input.catalog.records.length, 100);
 assert.deepEqual(result.metrics.catalogHygiene, {duplicates: 15, outOfStock: 5, lowRating: 5});
 const byId = new Map(input.catalog.records.map(row => [row.id, row]));
 for (const shelf of [result.ranking, result.shelves.dealToday, result.shelves.dealOfDay, result.shelves.byPlatform.shopee]) {
  assertShelf(shelf, row => byId.get(row.id));
  assert.ok(shelf.filter(row => /pair-.*-best$/.test(row.id)).length > 0);
  assert.equal(shelf.some(row => /pair-.*-copy$/.test(row.id)), false);
 }
 assert.equal(result.honestyGate.status, 'PASS');
 assert.deepEqual(selectDeals({...input.catalog, records: [...input.catalog.records].reverse()}, options), result);
 const snapshot = buildSnapshot(input, options);
 assertShelf(snapshot.shelves.find(s => s.id === 'deals').items, row => byId.get(row.id.slice(row.id.indexOf(':') + 1)));
 const tampered = structuredClone(result);
 tampered.ranking[1] = {...tampered.ranking[0]};
 assert.equal(honestyGate(tampered, input.catalog, options).status, 'FAIL');
});
test('Vietnamese token sets and symmetric 15 percent boundary; missing evidence stays unknown', () => {
 const a = {name: 'Bình giữ nhiệt ĐỎ inox', salePrice: 100000};
 const b = {name: 'INOX đỏ nhiệt giữ bình', salePrice: 115000};
 assert.equal(tokenJaccard(a.name, b.name), 1);
 assert.equal(semanticDuplicate(a, b), true);
 assert.equal(semanticDuplicate(b, a), true);
 assert.equal(semanticDuplicate(a, {...b, salePrice: 115001}), false);
 assert.equal(semanticDuplicate(a, {...b, salePrice: null}), false);
 assert.equal(semanticDuplicate({name: '', salePrice: 1}, {name: '', salePrice: 1}), false);
 assert.equal(catalogRejection({rating_avg: 4.5}), null);
 for (const rating_avg of [undefined, null, '', 'unknown']) assert.equal(catalogRejection({rating_avg}), null);
 assert.equal(catalogRejection({rating_avg: '3.8'}), 'SOURCE_LOW_RATING');
 assert.equal(catalogSubType({name: 'CÁP SẠC nhanh'}), 'cap sac');
 assert.equal(catalogSubType({subType: 'cáp-sạc'}), 'cap sac');
 assert.equal(catalogSubType({name: 'Món chưa phân loại'}), null);
});
test('category cap looks beyond first 12, preserves deferred actions and allows honest short shelves', () => {
 const cables = Array.from({length: 8}, (_, i) => ({name: `Cáp mã${i}`, subType: 'cáp sạc', salePrice: 100}));
 const others = Array.from({length: 12}, (_, i) => ({name: `Món riêng${i}`, subType: `loại ${i}`, salePrice: 100}));
 const result = catalogHygiene([...cables, ...others]);
 assert.equal(result.records.length, 20);
 assert.equal(result.records.slice(0, 12).filter(row => row.subType === 'cáp sạc').length, 2);
 assert.equal(catalogHygiene(cables).records.length, 2);
});

test('travel duplicates require the same source listing, route and nonempty conditions', () => {
 for (const name of ['Vé xe Vexere', 'Vé xe Ve Xe Re', 'Đặt phòng Agoda']) {
  const ticket = {name, salePrice: 100000, product_url: 'https://example.invalid/TESTONLY-ticket',
   route: 'Đà Nẵng → Huế', terms: 'Điều kiện giả lập: chỉ dùng thứ hai.'};
  assert.equal(semanticDuplicate(ticket, {...ticket}), true);
  for (const patch of [
   {route: 'Đà Nẵng → Hội An'}, {route: undefined}, {terms: 'Điều kiện giả lập: chỉ dùng thứ ba.'},
   {terms: ''}, {terms: undefined}, {conditions: 'Không hoàn vé'},
   {name: name + ' tuyến khác'}, {product_url: 'https://example.invalid/TESTONLY-other'}, {product_url: undefined}
  ]) {
   const other = {...ticket, ...patch};
   assert.equal(semanticDuplicate(ticket, other), false, JSON.stringify(patch));
   assert.equal(semanticDuplicate(other, ticket), false, JSON.stringify(patch));
   assert.equal(catalogHygiene([ticket, other], {diversity: false}).records.length, 2);
  }
  const unknown = {name, salePrice: 100000};
  assert.equal(semanticDuplicate(unknown, {...unknown}), false);
 }
});

test('travel descriptions remain distinct even when explicit terms match', () => {
 for (const name of ['Vé xe Vexere', 'Vé xe Ve Xe Re', 'Đặt phòng Agoda']) {
  const ticket = {name, salePrice: 100000, product_url: 'https://example.invalid/TESTONLY-ticket',
   terms: 'Điều kiện giả lập: không hoàn vé.', description: 'Tuyến giả lập: Đà Nẵng → Huế.'};
  assert.equal(semanticDuplicate(ticket, {...ticket}), true);
  for (const description of ['Tuyến giả lập: Đà Nẵng → Hội An.', 'Điều kiện giả lập: chỉ dùng thứ ba.', '', undefined]) {
   const other = {...ticket, description};
   assert.equal(semanticDuplicate(ticket, other), false);
   assert.equal(semanticDuplicate(other, ticket), false);
   const result = catalogHygiene([ticket, other], {diversity: false});
   assert.deepEqual(result.records, [ticket, other]);
   assert.equal(result.counts.duplicates, 0);
  }
  const descriptionOnly = {...ticket, terms: undefined};
  assert.equal(semanticDuplicate(descriptionOnly, {...descriptionOnly}), true);
  assert.equal(semanticDuplicate(ticket, {...ticket, description: '  ' + ticket.description.normalize('NFD') + '\n'}), true);
 }
});

test('connector subtypes still share the cable cap inferred from titles', async () => {
 const input = await catalogHygieneSample();
 const connectors = ['USB-C', 'Lightning', 'Micro USB'];
 input.catalog.records = input.catalog.records.map(row => row.id.includes('cable-') ?
  {...row, subType: connectors[Number(row.id.slice(-1)) % connectors.length]} : row);
 for (const subType of connectors) {
  assert.equal(catalogSubType({subType, name: 'Cáp sạc nhanh'}), 'cap sac');
 }
 assert.equal(catalogSubType({subType: 'USB-C', title: 'Cáp sạc nhanh'}), 'cap sac');
 assert.equal(catalogSubType({subType: 'loại riêng', name: 'Sản phẩm chưa biết'}), 'loai rieng');
 const result = selectDeals(input.catalog, options);
 const byId = new Map(input.catalog.records.map(row => [row.id, row]));
 assertShelf(result.ranking, row => byId.get(row.id));
 assert.equal(result.ranking.slice(0, 12).filter(row => row.id.includes('cable-')).length, 2);
 const snapshot = buildSnapshot(input, options);
 const shelf = snapshot.shelves.find(row => row.id === 'deals').items;
 assertShelf(shelf, row => byId.get(row.id.slice(row.id.indexOf(':') + 1)));
 assert.equal(result.honestyGate.status, 'PASS');
});

test('balanced shelves refill from candidates beyond each platform top N', async () => {
 const input = await dealSelectorSample();
 input.coupons = [];
 input.records = input.records.map(row => {
  const index = Number(row.id.split('-').at(-1));
  return {...row, subType: index < 3 ? `shared ${index}` : `distinct ${row.platform} ${index}`};
 });
 const opts = {now: selectorNow, allowFixtures: true, topN: 3};
 const result = selectDeals(input, opts);
 for (const shelf of [result.ranking, result.shelves.dealToday, result.shelves.dealOfDay]) {
  assertShelf(shelf);
  assert.equal(shelf.length, 15);
  assert.ok(shelf.slice(0, 12).some(row => Number(row.id.split('-').at(-1)) >= 3));
  assert.deepEqual(shelf.map(row => row.rank), shelf.map((_, index) => index + 1));
 }
 assert.deepEqual(selectDeals({...input, records: [...input.records].reverse()}, opts), result);
 assert.equal(result.honestyGate.status, 'PASS');
});
test('snapshot book path filters unavailable and low rated rows independently of deal selector', async () => {
 const input = await catalogHygieneSample(), book = input.books.records[0];
 input.books.records = [{...book, id: 'sold', has_inventory: false}, {...book, id: 'low', rating_avg: 3.8}, {...book, id: 'good', rating_avg: 4.5}];
 const snapshot = buildSnapshot(input, options);
 assert.deepEqual(snapshot.shelves.find(s => s.id === 'books').items.map(row => row.id), ['tiki:good']);
});
test('fresh low ratings cannot be revived by golden snapshot fallback', async () => {
 const input = await catalogHygieneSample();
 const golden = {schema: 'jayt-golden-snapshot-v1', window: peakWindow(input.saleCalendar, options),
  snapshot: buildSnapshot(input, options), links: snapshotRegistry(input.links), input};
 const fresh = structuredClone(input);
 fresh.catalog.records = fresh.catalog.records.map(row => ({...row, rating_avg: 3.8}));
 const prepared = shieldInput(fresh, golden, {...options, failedPlatforms: ['shopee']});
 assert.ok(prepared.peakShield);
 const snapshot = buildSnapshot(prepared, options);
 assert.equal(snapshot.shelves.find(s => s.id === 'deals').items.length, 0);
});
test('best ranked semantic representative wins; newer bad observation hides older good offer', async () => {
 const best = {id: 'best', name: 'Tai nghe không dây', salePrice: 100, score: 10};
 const copy = {id: 'copy', name: 'Không dây tai nghe', salePrice: 110, score: 5};
 assert.deepEqual(catalogHygiene([copy, best], {compare: (a, b) => b.score - a.score}).records, [best]);
 const input = await catalogHygieneSample(), old = input.catalog.records[0];
 const newer = {...old, observed_at: new Date(now).toISOString(), observedAt: new Date(now).toISOString(), rating_avg: 3.8};
 const result = selectDeals({...input.catalog, records: [old, newer]}, options);
 assert.equal(result.ranking.length, 0);
 assert.equal(result.metrics.catalogHygiene.lowRating, 1);
});

test('21/11: wall decals, stationery, sports bands and saffron have their own sub-type (shelf diversity cap, product details)', async () => {
 const {catalogSubType: subType} = await import('../lib/catalog-hygiene-and-diversity.mjs');
 for (const [name, type] of [['Decal dán tường thước đo hươu cao cổ', 'decal'], ['100 ngôi sao dán tường phát sáng', 'decal'], ['Giấy dán kính - decal dán cửa kính', 'decal'],
  ['Hộp Bút Hít Nhựa No 3542', 'van phong pham'], ['Bộ 2 băng cổ tay thấm mồ hôi thể thao', 'phu kien the thao'], ['Combo 5 hộp nhụy hoa nghệ tây Kingdom Herb', 'thuc pham']])
  assert.equal(subType({name}), type, name);
 assert.equal(subType({name: 'Zzz Qqq 123'}), null);
});