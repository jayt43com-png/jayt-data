import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {coffeeVouchers, coffeeGoods, coffeeInventoryStatus} from '../lib/coffee-inventory.mjs';
import {sampleDeal, sampleMarketplaceFeed, sampleNow as now} from '../fixtures/coffee-cross-sell.sample.mjs';

const voucher = () => sampleMarketplaceFeed().records.find(row => row.id === 'shopee-201');
const goods = () => sampleDeal(300, 'coffee instant', 'coffee');
const opts = {now};
const accepted = fn => fn({records: [fn === coffeeVouchers ? voucher() : goods()]}, opts).records;

for (const [name, fn, make] of [['voucher', coffeeVouchers, voucher], ['goods', coffeeGoods, goods]]) {
 test(`${name}: valid fixture -> sourced offer`, () => {
  const result = fn({records: [make()]}, opts);
  assert.equal(result.records[0].kind, name === 'voucher' ? 'E_VOUCHER' : 'COFFEE_GOODS');
  assert.equal(result.records[0].price_vnd, 80000);
  assert.equal(result.tracked[0].merchant, 'shopee');
 });
 test(`${name}: empty and invalid feed -> no records`, () => {
  for (const feed of [[], null, {records: []}]) assert.deepEqual(fn(feed, opts).records, []);
  for (const feed of [{records: 0}, {records: 'invalid'}]) {
   assert.deepEqual(fn(feed, opts).held, [{reason: 'MARKETPLACE_FEED_INVALID'}]);
  }
 });
 test(`${name}: invalid prices and categories -> excluded`, () => {
  for (const price_vnd of [null, 0, -1, Number.MAX_SAFE_INTEGER + 1]) {
   assert.deepEqual(fn({records: [{...make(), price_vnd}]}, opts).records, []);
  }
  for (const change of [{category: 'other'}, {affiliate_url: make().source_url}]) {
   assert.deepEqual(fn({records: [{...make(), ...change}]}, opts).records, []);
  }
 });
}

test('voucher: missing terms or expiry boundary -> held', () => {
 for (const change of [{terms: ''}, {provider_end_time: new Date(now).toISOString()}, {provider_end_time: null}]) {
  assert.deepEqual(coffeeVouchers({records: [{...voucher(), ...change}]}, opts).records, []);
 }
});

test('inventory: zero, boundary and large input -> accurate status', () => {
 const row = accepted(coffeeGoods)[0];
 for (const count of [0, 1, 4, 5, 101]) {
  const result = coffeeInventoryStatus(Array.from({length: count}, () => row), opts);
  assert.equal(result.fresh_count, count);
  assert.equal(result.total_count, count);
  assert.equal(result.status, count >= 5 ? 'ENOUGH_CANDIDATES' : count ? 'LOW' : 'MISSING_DATA');
 }
});

test('inventory: invalid arguments -> rejected; non-coffee and stale -> excluded', () => {
 for (const input of [null, 0, -1, Number.MAX_SAFE_INTEGER, 'invalid', {}]) assert.throws(() => coffeeInventoryStatus(input, opts), TypeError);
 const row = accepted(coffeeGoods)[0];
 const result = coffeeInventoryStatus([{...row, bucket: 'books'}, {...row, expires_at: new Date(now).toISOString()}], opts);
 assert.equal(result.fresh_count, 0);
 assert.equal(result.total_count, 1);
 assert.equal(result.status, 'MISSING_DATA');
});

test('mutation: each exported function has a test that detects a changed operator or constant', async () => {
 const url = new URL('../lib/coffee-inventory.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 const cases = [
  ['sourceTime(row.provider_expires_at) > now', 'sourceTime(row.provider_expires_at) < now', mod => assert.equal(mod.coffeeVouchers({records: [voucher()]}, opts).records[0]?.kind, 'E_VOUCHER')],
  ["id: 'coffee-' + row.id", "id: 'changed-' + row.id", mod => assert.equal(mod.coffeeGoods({records: [goods()]}, opts).records[0]?.id, 'coffee-shopee-300')],
  ["fresh.length >= 5 ? 'ENOUGH_CANDIDATES'", "fresh.length > 5 ? 'ENOUGH_CANDIDATES'", mod => assert.equal(mod.coffeeInventoryStatus(Array.from({length: 5}, () => accepted(coffeeGoods)[0]), opts).status, 'ENOUGH_CANDIDATES')]
 ];
 for (const [before, after, check] of cases) {
  assert.ok(source.includes(before));
  const copy = source.replace(before, after).replace(/from '([^']+)'/g, (match, path) => path.startsWith('.') ? `from '${new URL(path, url).href}'` : match);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(copy).toString('base64'));
  assert.throws(() => check(mutant), assert.AssertionError);
 }
});
