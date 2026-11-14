import {test} from 'node:test';
import assert from 'node:assert/strict';
import {platformKey, prepareOffer, compareCustomerBenefit, fairPlatformInterleave, PLATFORM_TARGETS} from '../lib/fair-ranking.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {freshTime} from '../lib/importers/shopee-csv-importer.mjs';
import {multiplatform105, now} from './fixtures/multiplatform-105.mjs';

const base = (await multiplatform105()).find(row => row.platform === 'shopee');
const options = {now};
const offer = patch => ({...base, ...patch});
const copied = (fn, from, to, names = [], values = []) => {
 const source = fn.toString();
 assert.ok(source.includes(from), 'mutation target exists');
 return Function(...names, `return (${source.replace(from, to)})`)(...values);
};

test('platformKey: normalize aliases and empty fallback', () => {
 assert.equal(platformKey({platform: ' TikTok Shop '}), 'tiktokshop');
 assert.equal(platformKey({platform: '', merchant: 'TIKIVN'}), 'tiki');
 assert.equal(platformKey({}), '');
 assert.equal(platformKey({platform: 0}), '');
 assert.equal(platformKey({platform: -1}), '-1');
 assert.equal(platformKey({platform: Number.MAX_SAFE_INTEGER}), String(Number.MAX_SAFE_INTEGER));
});
test('platformKey: invalid records throw', () => {
 assert.throws(() => platformKey(null), TypeError);
 assert.throws(() => platformKey(undefined), TypeError);
});
test('platformKey: removing trim is detected', () => {
 const mutant = copied(platformKey, '.trim()', '', ['aliases'], [{'tiktok shop': 'tiktokshop'}]);
 assert.throws(() => assert.equal(mutant({platform: ' TikTok Shop '}), 'tiktokshop'), assert.AssertionError);
});

test('prepareOffer: positive and price boundaries', () => {
 assert.equal(prepareOffer(offer({observedPrice: 1}), options).price, 1);
 assert.equal(prepareOffer(offer({observedPrice: Number.MAX_SAFE_INTEGER}), options).price, Number.MAX_SAFE_INTEGER);
 for (const price of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
  assert.equal(prepareOffer(offer({observedPrice: price}), options).reason, 'MISSING_PRICE');
 }
});
test('prepareOffer: invalid and absent input is rejected', () => {
 assert.equal(prepareOffer(null, options).reason, 'INVALID_OFFER');
 assert.equal(prepareOffer(offer({id: ''}), options).reason, 'INVALID_OFFER');
 assert.equal(prepareOffer(offer({name: ' '}), options).reason, 'INVALID_OFFER');
 assert.equal(prepareOffer(offer({historical: true}), options).reason, 'STALE_OR_HISTORICAL_OFFER');
});
test('prepareOffer: changing stock boundary is detected', () => {
 const mutant = copied(prepareOffer, 'record.stock === 0', 'record.stock === 1',
  ['platformKey', 'freshTime', 'money', 'guardRecord'],
  [platformKey, freshTime, value => Number.isSafeInteger(value) && value > 0 ? value : null, guardRecord]);
 assert.throws(() => assert.equal(mutant(offer({stock: 0}), options).reason, 'SOURCE_OUT_OF_STOCK'), assert.AssertionError);
});

test('compareCustomerBenefit: price, clock and identity boundaries', () => {
 assert.ok(compareCustomerBenefit({id: 'a', observedPrice: 0}, {id: 'b', observedPrice: 1}) < 0);
 assert.ok(compareCustomerBenefit({id: 'a', observedPrice: -1}, {id: 'b', observedPrice: Number.MAX_SAFE_INTEGER}) < 0);
 assert.ok(compareCustomerBenefit({id: 'a'}, {id: 'b', price_vnd: 1}) > 0);
 assert.ok(compareCustomerBenefit({id: 'a', observed_at: '2026-01-02T00:00:00Z'}, {id: 'b', observed_at: '2026-01-01T00:00:00Z'}) < 0);
 assert.equal(compareCustomerBenefit({id: 'a'}, {id: 'a'}), 0);
});
test('compareCustomerBenefit: invalid records throw', () => {
 assert.throws(() => compareCustomerBenefit(null, {}), TypeError);
 assert.throws(() => compareCustomerBenefit({}, undefined), TypeError);
});
test('compareCustomerBenefit: reversed price order is detected', () => {
 const mutant = copied(compareCustomerBenefit, 'price(a) - price(b)', 'price(b) - price(a)');
 assert.throws(() => assert.ok(mutant({observedPrice: 1}, {observedPrice: 2}) < 0), assert.AssertionError);
});

test('fairPlatformInterleave: empty, invalid and duplicate candidates', () => {
 assert.deepEqual(fairPlatformInterleave([], options), []);
 assert.deepEqual(fairPlatformInterleave([null, {}, offer({observedPrice: 0})], options), []);
 const rows = [offer({id: 'a', canonical_group_key: 'same'}), offer({id: 'b', canonical_group_key: 'same'})];
 assert.equal(fairPlatformInterleave(rows, options).length, 1);
 assert.equal(fairPlatformInterleave([offer({observedPrice: Number.MAX_SAFE_INTEGER})], options)[0].id, base.id);
});
test('fairPlatformInterleave: invalid collections throw', () => {
 assert.throws(() => fairPlatformInterleave(null, options), TypeError);
 assert.throws(() => fairPlatformInterleave({}, options), TypeError);
});
test('fairPlatformInterleave: disabling deduplication is detected', () => {
 const mutant = copied(fairPlatformInterleave, 'seen.has(groupKey(bucket[0]))', 'false',
  ['PLATFORM_TARGETS', 'prepareOffer', 'compareCustomerBenefit'], [PLATFORM_TARGETS, prepareOffer, compareCustomerBenefit]);
 const rows = [offer({id: 'a', canonical_group_key: 'same'}), offer({id: 'b', canonical_group_key: 'same'})];
 assert.throws(() => assert.equal(mutant(rows, options).length, 1), assert.AssertionError);
});
