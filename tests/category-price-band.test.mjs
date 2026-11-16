import test from 'node:test';
import assert from 'node:assert/strict';
import {
 calculatePercentile,
 calculateCategoryPriceBands,
 attachCategoryPriceBands,
 pricePosition,
 recordCategoryId,
 recordHasEvidence
} from '../lib/category-price-band.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

test('calculatePercentile: 7 items return null, 8 items return exact hand-calculated 25th/75th percentiles', () => {
 const seven = [10000, 20000, 30000, 40000, 50000, 60000, 70000];
 assert.equal(calculatePercentile(seven, 0.25), null);
 assert.equal(calculatePercentile(seven, 0.75), null);

 // Example 1: 8 items [10k, 20k, 30k, 40k, 50k, 60k, 70k, 80k]
 // Lower half: [10k, 20k, 30k, 40k] -> median is (20k + 30k) / 2 = 25000
 // Upper half: [50k, 60k, 70k, 80k] -> median is (60k + 70k) / 2 = 65000
 const eight1 = [10000, 20000, 30000, 40000, 50000, 60000, 70000, 80000];
 assert.equal(calculatePercentile(eight1, 0.25), 25000);
 assert.equal(calculatePercentile(eight1, 0.75), 65000);

 // Example 2: Charging cable 20W [50k, 60k, 60k, 70k, 80k, 90k, 90k, 100k]
 // Lower half: [50k, 60k, 60k, 70k] -> median is (60k + 60k) / 2 = 60000 (60K)
 // Upper half: [80k, 90k, 90k, 100k] -> median is (90k + 90k) / 2 = 90000 (90K)
 const eight2 = [50000, 60000, 60000, 70000, 80000, 90000, 90000, 100000];
 assert.equal(calculatePercentile(eight2, 0.25), 60000);
 assert.equal(calculatePercentile(eight2, 0.75), 90000);
});

test('calculateCategoryPriceBands: category with 7 items has NO band, 8 items has band matching hand calculation', () => {
 const makeRow = (id, cat, price, platform = 'shopee') => ({
  id: `item-${id}`,
  product_id: `prod-${id}`,
  platform,
  name: `Sản phẩm ${cat} ${id}`,
  category_id: cat,
  observedPrice: price,
  salePrice: price,
  observed_at: new Date(now - 3600000).toISOString(),
  product_url: `https://${platform}.vn/item-${id}`,
  aff_link: `https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=https%3A%2F%2F${platform}.vn%2Fitem-${id}`,
  fixtureOnly: true
 });

 const prices7 = [50000, 60000, 65000, 70000, 80000, 85000, 90000];
 const rows7 = prices7.map((p, i) => makeRow(`7-${i}`, 'cat-under-8', p, ['shopee', 'lazada', 'tiki', 'tiktokshop'][i % 4]));
 const bands7 = calculateCategoryPriceBands(rows7, {now, allowFixtures: true});
 assert.equal(bands7.has('cat-under-8'), false);
 assert.equal(bands7.size, 0);

 const prices8 = [50000, 60000, 60000, 70000, 80000, 90000, 90000, 100000];
 const rows8 = prices8.map((p, i) => makeRow(`8-${i}`, 'cap-sac-20w', p, ['shopee', 'lazada', 'tiki', 'tiktokshop', 'cellphones'][i % 5]));
 const bands8 = calculateCategoryPriceBands(rows8, {now, allowFixtures: true});
 assert.equal(bands8.has('cap-sac-20w'), true);
 const band = bands8.get('cap-sac-20w');
 assert.equal(band.min, 60000);
 assert.equal(band.max, 90000);
 assert.equal(band.n, 8);
 assert.equal(band.as_of, new Date(now).toISOString());
});

test('pricePosition: labels "rẻ", "vừa", "đắt" assigned correctly relative to band', () => {
 const band = {min: 60000, max: 90000, n: 8, as_of: new Date(now).toISOString()};

 assert.equal(pricePosition(50000, band), 'rẻ');
 assert.equal(pricePosition(59999, band), 'rẻ');
 assert.equal(pricePosition(60000, band), 'vừa');
 assert.equal(pricePosition(75000, band), 'vừa');
 assert.equal(pricePosition(90000, band), 'vừa');
 assert.equal(pricePosition(90001, band), 'đắt');
 assert.equal(pricePosition(120000, band), 'đắt');

 assert.equal(pricePosition(null, band), null);
 assert.equal(pricePosition(-100, band), null);
});

test('attachCategoryPriceBands attaches band and price_position to matching items and skips others', () => {
 const bands = new Map([
  ['cap-sac-20w', {min: 60000, max: 90000, n: 8, as_of: new Date(now).toISOString()}]
 ]);
 const shelves = [
  {
   id: 'deals',
   items: [
    {id: 'item-1', priceVnd: 50000, category_id: 'cap-sac-20w'},
    {id: 'item-2', priceVnd: 75000, category_id: 'cap-sac-20w'},
    {id: 'item-3', priceVnd: 100000, category_id: 'cap-sac-20w'},
    {id: 'item-4', priceVnd: 70000, category_id: 'chuot-7mon'}
   ]
  }
 ];
 attachCategoryPriceBands(shelves, bands, {now});
 assert.equal(shelves[0].items[0].category_price_band.min, 60000);
 assert.equal(shelves[0].items[0].price_position, 'rẻ');
 assert.equal(shelves[0].items[1].price_position, 'vừa');
 assert.equal(shelves[0].items[2].price_position, 'đắt');
 assert.equal(shelves[0].items[3].category_price_band, undefined);
 assert.equal(shelves[0].items[3].price_position, undefined);
});

test('invalid bands: min >= max or n < 8 is NOT exported', () => {
 const makeRow = (id, cat, price) => ({
  id: `item-${id}`,
  product_id: `prod-${id}`,
  platform: 'shopee',
  name: `Sản phẩm ${cat} ${id}`,
  category_id: cat,
  observedPrice: price,
  salePrice: price,
  observed_at: new Date(now - 3600000).toISOString(),
  product_url: `https://shopee.vn/item-${id}`,
  aff_link: `https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=https%3A%2F%2Fshopee.vn%2Fitem-${id}`,
  fixtureOnly: true
 });

 // 8 items all identical price 50000 -> min = 50000, max = 50000 -> min >= max
 const identicalRows = Array.from({length: 8}, (_, i) => makeRow(`id-${i}`, 'same-price', 50000));
 const bandsIdentical = calculateCategoryPriceBands(identicalRows, {now, allowFixtures: true});
 assert.equal(bandsIdentical.has('same-price'), false);
 assert.equal(bandsIdentical.size, 0);

 // pricePosition returns null for invalid bands
 assert.equal(pricePosition(50000, {min: 50000, max: 50000, n: 8}), null);
 assert.equal(pricePosition(50000, {min: 60000, max: 50000, n: 8}), null);
 assert.equal(pricePosition(50000, {min: 40000, max: 60000, n: 7}), null);
});

test('buildSnapshot integration: 7 items have no band; 8 items have band and valid schema', async () => {
 const input = await snapshotSample();
 const makeDeal = (id, cat, price, platform, index) => {
  const seed = input.catalog.records.find(r => r.platform === platform);
  const observedAt = new Date(now - (index + 1) * 3600000).toISOString();
  return {
   ...structuredClone(seed),
   id: `TESTONLY-${platform}-${cat}-${index}`,
   name: `Món ${cat} ${index}`,
   category_id: cat,
   observed_at: observedAt,
   observedAt,
   observedPrice: price,
   salePrice: price,
   listingPrice: price * 2,
   discountEvidence: {
    basis: 'SAME_LISTING_SAME_OBSERVATION',
    sourceKind: 'TEST_API',
    sourceUrl: seed.product_url || seed.priceSource?.source_url,
    observedAt,
    observedPrice: price,
    listingPrice: price * 2
   },
   fixtureOnly: true
  };
 };

 const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 const prices8 = [50000, 60000, 60000, 70000, 80000, 90000, 90000, 100000];
 const rows8 = prices8.map((p, i) => makeDeal(`cable-${i}`, 'cap-sac-20w', p, platforms[i % platforms.length], i));

 const prices7 = [50000, 60000, 65000, 70000, 80000, 85000, 90000];
 const rows7 = prices7.map((p, i) => makeDeal(`mouse-${i}`, 'chuot-7mon', p, platforms[i % platforms.length], i));

 input.catalog.records = [...rows8, ...rows7];
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});

 const validation = validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true});
 assert.equal(validation.status, 'PASS', validation.errors?.join(','));

 const deals = snapshot.shelves.find(s => s.id === 'deals').items;

 const cableItems = deals.filter(item => item.id.includes('cap-sac-20w'));
 assert.ok(cableItems.length > 0);
 for (const item of cableItems) {
  assert.ok(item.category_price_band);
  assert.equal(item.category_price_band.min, 60000);
  assert.equal(item.category_price_band.max, 90000);
  assert.equal(item.category_price_band.n, 8);
  assert.ok(['rẻ', 'vừa', 'đắt'].includes(item.price_position));
  if (item.priceVnd < 60000) assert.equal(item.price_position, 'rẻ');
  else if (item.priceVnd > 90000) assert.equal(item.price_position, 'đắt');
  else assert.equal(item.price_position, 'vừa');
 }

 const mouseItems = deals.filter(item => item.id.includes('chuot-7mon'));
 for (const item of mouseItems) {
  assert.equal(item.category_price_band, undefined);
  assert.equal(item.price_position, undefined);
 }
});

for (const {name, prices, expected} of [
 {name: 'equal quartiles', prices: Array(8).fill(70000)},
 {name: 'different extremes but equal quartiles', prices: [50000, ...Array(6).fill(70000), 100000]},
 {name: 'seven observations', prices: [50000, 60000, 60000, 70000, 80000, 90000, 90000]},
 {name: 'one dong between quartiles', prices: [59999, 60000, 60000, 60000, 60001, 60001, 60001, 60002], expected: {min: 60000, max: 60001}}
]) {
 test(`category band snapshot: ${name} -> ${expected ? 'exact band' : 'fields absent'}`, async () => {
  const input = await snapshotSample();
  const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki'];
  input.catalog.records = prices.map((price, index) => {
   const seed = input.catalog.records.find(row => row.platform === platforms[index % platforms.length]);
   const observedAt = new Date(now - 3600000).toISOString();
   return {
    ...structuredClone(seed),
    id: `TESTONLY-band-${index}`,
    category_id: 'v2-376-cable',
    observed_at: observedAt,
    observedAt,
    observedPrice: price,
    salePrice: price,
    listingPrice: price * 2,
    discountEvidence: {
     basis: 'SAME_LISTING_SAME_OBSERVATION', sourceKind: 'TEST_API',
     sourceUrl: seed.product_url || seed.priceSource?.source_url,
     observedAt, observedPrice: price, listingPrice: price * 2
    },
    fixtureOnly: true
   };
  });
  const snapshot = buildSnapshot(input, {now, allowFixtures: true});
  const validation = validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true});
  assert.equal(validation.status, 'PASS', validation.errors?.join(','));
  const items = snapshot.shelves.flatMap(shelf => shelf.items).filter(item => item.id.includes('TESTONLY-band-'));
  assert.ok(items.length > 0, 'must exercise selected snapshot items');
  for (const item of items) {
   if (expected) {
    assert.deepEqual(item.category_price_band, {...expected, n: 8, as_of: new Date(now).toISOString()});
    assert.equal(item.price_position, pricePosition(item.priceVnd, item.category_price_band));
   } else {
    assert.equal(Object.hasOwn(item, 'category_price_band'), false);
    assert.equal(Object.hasOwn(item, 'price_position'), false);
   }
  }
 });
}

test('category band attachment: 200 invalid bands -> stale fields removed and valid neighbor retained', () => {
 const valid = {min: 60000, max: 90000, n: 8, as_of: new Date(now).toISOString()};
 const bands = new Map([['valid', valid]]);
 const items = Array.from({length: 200}, (_, index) => {
  const category_id = `invalid-${index}`;
  bands.set(category_id, {...valid, min: index % 2 ? 90001 : 90000});
  return {id: category_id, category_id, priceVnd: 70000, category_price_band: valid, price_position: 'vừa'};
 });
 items.push({id: 'valid', category_id: 'valid', priceVnd: 70000});
 const expectedIds = items.map(item => item.id);
 const output = attachCategoryPriceBands([{items}], bands, {now})[0].items;
 const checkIds = rows => assert.deepEqual(rows.map(item => item.id), expectedIds);
 checkIds(output);
 assert.throws(() => checkIds(output.slice(1)), assert.AssertionError);
 for (const item of output.filter(item => item.id !== 'valid')) {
  assert.equal(Object.hasOwn(item, 'category_price_band'), false);
  assert.equal(Object.hasOwn(item, 'price_position'), false);
 }
 assert.deepEqual(output.find(item => item.id === 'valid').category_price_band, valid);
 assert.equal(output.find(item => item.id === 'valid').price_position, 'vừa');
});

test('validateSnapshot rejects mutated category_price_band or price_position', async () => {
 const input = await snapshotSample();
 const makeDeal = (id, cat, price, platform, index) => {
  const seed = input.catalog.records.find(r => r.platform === platform);
  const observedAt = new Date(now - (index + 1) * 3600000).toISOString();
  return {
   ...structuredClone(seed),
   id: `TESTONLY-${platform}-${cat}-${index}`,
   name: `Món ${cat} ${index}`,
   category_id: cat,
   observed_at: observedAt,
   observedAt,
   observedPrice: price,
   salePrice: price,
   listingPrice: price * 2,
   discountEvidence: {
    basis: 'SAME_LISTING_SAME_OBSERVATION',
    sourceKind: 'TEST_API',
    sourceUrl: seed.product_url || seed.priceSource?.source_url,
    observedAt,
    observedPrice: price,
    listingPrice: price * 2
   },
   fixtureOnly: true
  };
 };

 const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 const prices8 = [50000, 60000, 60000, 70000, 80000, 90000, 90000, 100000];
 const rows8 = prices8.map((p, i) => makeDeal(`cable-${i}`, 'cap-sac-20w', p, platforms[i % platforms.length], i));
 input.catalog.records = rows8;
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});

 const check = s => validateSnapshot(s, schema, {now, links: input.links, allowFixtures: true}).status;
 assert.equal(check(snapshot), 'PASS');

 // Mutate 1: min >= max
 const bad1 = structuredClone(snapshot);
 bad1.shelves[0].items[0].category_price_band.min = 90000;
 bad1.shelves[0].items[0].category_price_band.max = 60000;
 assert.equal(check(bad1), 'FAIL');

 // Mutate 2: min == max
 const bad2 = structuredClone(snapshot);
 bad2.shelves[0].items[0].category_price_band.min = 70000;
 bad2.shelves[0].items[0].category_price_band.max = 70000;
 assert.equal(check(bad2), 'FAIL');

 // Mutate 3: n < 8
 const bad3 = structuredClone(snapshot);
 bad3.shelves[0].items[0].category_price_band.n = 7;
 assert.equal(check(bad3), 'FAIL');

 // Mutate 4: price_position mismatch
 const bad4 = structuredClone(snapshot);
 bad4.shelves[0].items[0].price_position = 'đắt';
 bad4.shelves[0].items[0].priceVnd = 50000; // < min 60000 should be 'rẻ'
 assert.equal(check(bad4), 'FAIL');

 // Mutate 5: invalid price_position enum
 const bad5 = structuredClone(snapshot);
 bad5.shelves[0].items[0].price_position = 'quá_đắt';
 assert.equal(check(bad5), 'FAIL');
});
