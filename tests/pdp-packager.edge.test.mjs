import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {packagePdp, packageCatalog} from '../lib/pdp-packager.mjs';
import {multiplatform105, now} from './fixtures/multiplatform-105.mjs';

const base = (await multiplatform105()).find(row => row.platform === 'shopee');
const payload = (fn, item, options = {}) => JSON.parse(fn(item, {now, ...options}).pdp_payload_json);

async function mutant(before, after) {
 const url = new URL('../lib/pdp-packager.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 assert.equal(source.split(before).length, 2, 'mutation target must be unique');
 const changed = source.replace(before, after).replace(/from '(\.\.?\/[^']+)'/g,
  (_, path) => `from '${new URL(path, url).href}'`);
 return import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
}

test('packagePdp: empty and null fields -> explicit missing data', () => {
 const result = payload(packagePdp, {...base, images: [], image: null, specs: [], book: null, pdp: {}});
 assert.deepEqual(result.images, []);
 assert.ok(result.missing.includes('images'));
 assert.ok(result.missing.includes('details'));
 assert.equal(result.canDrawPriceHistory, false);
});

test('packagePdp: numeric boundaries -> preserve supplied metrics', () => {
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER]) assert.throws(() => packagePdp({...base, stock: value}, {now}));
 for (const value of [null]) {
  const result = payload(packagePdp, {...base, stock: value});
  assert.equal(result.offer.metrics.stock, value);
 }
});

test('packagePdp: invalid records -> reject instead of packaging', () => {
 assert.throws(() => packagePdp(null, {now}));
 assert.throws(() => packagePdp({...base, aff_link: null, affiliate_url: null}, {now}));
});

test('packageCatalog: empty and invalid entries -> held without writes', () => {
 const empty = packageCatalog([], {now});
 assert.deepEqual(empty.records, []); assert.deepEqual(empty.held, []); assert.equal(empty.writes, 0);
 const result = packageCatalog([null, {}, {...base, aff_link: null, affiliate_url: null}], {now});
 assert.deepEqual(result.records, []);
 assert.equal(result.held.length, 3);
 assert.ok(result.held.every(row => row.reason));
});

test('packageCatalog: duplicate and numeric boundaries -> preserve one offer', () => {
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER]) {
  const result = packageCatalog([{...base, stock: value}], {now});
  assert.deepEqual(result.records, []);
  assert.ok(result.held[0].reason);
 }
 for (const value of [null]) {
  const item = {...base, stock: value};
  const result = packageCatalog([item, {...item}], {now});
  assert.equal(result.records.length, 1);
  assert.equal(result.held[0].reason, 'DUPLICATE_OFFER');
  assert.equal(JSON.parse(result.records[0].pdp_payload_json).offer.metrics.stock, value);
 }
});

test('packageCatalog: wrong collection types -> reject', () => {
 assert.throws(() => packageCatalog(null, {now}), TypeError);
 assert.throws(() => packageCatalog({}, {now}), TypeError);
});

test('packagePdp: mutated history threshold -> assertion detects defect', async () => {
 const changed = await mutant('history.length >= 2', 'history.length >= 0');
 const check = fn => assert.equal(payload(fn, base).canDrawPriceHistory, false);
 check(packagePdp);
 assert.throws(() => check(changed.packagePdp), assert.AssertionError);
});

test('packageCatalog: mutated write count -> assertion detects defect', async () => {
 const changed = await mutant('writes: 0,', 'writes: 1,');
 const check = fn => assert.equal(fn([], {now}).writes, 0);
 check(packageCatalog);
 assert.throws(() => check(changed.packageCatalog), assert.AssertionError);
});
