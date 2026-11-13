import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {buildProductDetails, productDetailErrors, currentProductDetails} from '../lib/product-details.mjs';
import {detailSample, now} from './fixtures/V2-316/detail.sample.mjs';

const setup = async () => {
 const input = await detailSample();
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 return {input, snapshot, options: {records: input.catalog.records, priceObservations: input.catalog.priceObservations, links: input.links, now}};
};

async function mutant(original, replacement) {
 const url = new URL('../lib/product-details.mjs', import.meta.url);
 let source = await readFile(url, 'utf8');
 assert.ok(source.includes(original), 'mutation target must exist');
 source = source.replace(original, replacement).replace(/from '(\.\/[^']+)'/g,
  (_, path) => `from '${new URL(path, url).href}'`);
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('buildProductDetails: đầu vào và giá biên', async () => {
 const {snapshot, options} = await setup();
 assert.ok(buildProductDetails(snapshot, options).length > 0);
 assert.deepEqual(buildProductDetails(snapshot, {...options, records: []}), []);
 for (const value of [null, 0, -1, Number.MAX_SAFE_INTEGER]) {
  const copy = structuredClone(snapshot);
  copy.shelves.forEach(shelf => shelf.items.forEach(item => { item.priceVnd = value; }));
  assert.deepEqual(buildProductDetails(copy, options), []);
 }
 assert.throws(() => buildProductDetails(null, options), TypeError);
 assert.throws(() => buildProductDetails(snapshot, {...options, records: null}), TypeError);
});

test('productDetailErrors: dữ liệu rỗng và đầu vào sai', async () => {
 const {snapshot, options} = await setup();
 assert.deepEqual(productDetailErrors(snapshot, options), []);
 for (const value of [null, []]) assert.deepEqual(productDetailErrors({...snapshot, productDetails: value}, options), []);
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER]) {
  const copy = structuredClone(snapshot);
  copy.productDetails[0].price_series[0].price_vnd = value;
  const errors = productDetailErrors(copy, options);
  assert.equal(errors.includes('PRODUCT_DETAIL_SERIES'), value !== Number.MAX_SAFE_INTEGER);
 }
 assert.throws(() => productDetailErrors(null, options), TypeError);
 assert.throws(() => productDetailErrors({...snapshot, shelves: null}, options), TypeError);
});

test('currentProductDetails: giữ món hợp lệ và loại món sai', async () => {
 const {snapshot, options} = await setup();
 assert.deepEqual(currentProductDetails(snapshot, options), snapshot.productDetails);
 for (const value of [null, []]) assert.deepEqual(currentProductDetails({...snapshot, productDetails: value}, options), []);
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER]) {
  const copy = structuredClone(snapshot);
  copy.productDetails[0].price_series[0].price_vnd = value;
  const result = currentProductDetails(copy, options);
  assert.equal(result.some(row => row.itemId === copy.productDetails[0].itemId), value === Number.MAX_SAFE_INTEGER);
 }
 assert.throws(() => currentProductDetails(null, options), TypeError);
 assert.throws(() => currentProductDetails({...snapshot, shelves: null}, options), TypeError);
});

test('đột biến: đổi điều kiện trong từng hàm -> kiểm thử phát hiện', async () => {
 const {snapshot, options} = await setup();
 const buildMutation = await mutant("item.status !== 'AVAILABLE'", "item.status === 'AVAILABLE'");
 assert.notDeepEqual(buildMutation.buildProductDetails(snapshot, options), buildProductDetails(snapshot, options));
 const errorMutation = await mutant('point.price_vnd <= 0', 'point.price_vnd < 0');
 const invalid = structuredClone(snapshot);
 invalid.productDetails[0].price_series[0].price_vnd = 0;
 assert.notDeepEqual(errorMutation.productDetailErrors(invalid, options), productDetailErrors(invalid, options));
 const currentMutation = await mutant("item.status === 'AVAILABLE'))\n  .map", "item.status !== 'AVAILABLE'))\n  .map");
 assert.notDeepEqual(currentMutation.currentProductDetails(snapshot, options), currentProductDetails(snapshot, options));
});
