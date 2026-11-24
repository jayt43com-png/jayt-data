import assert from 'node:assert/strict';
import {test} from 'node:test';
import {declaredSale, DECLARED_SALE} from '../lib/declared-sale.mjs';

const ok = (price, listing, platform = 'tiki') => declaredSale({priceVnd: price, listingVnd: listing, platform});
test('a platform sale of 10-50% on a cheap item -> sale_pct_declared (rounded down) and the platform name', () => {
 assert.deepEqual(ok(80000, 100000), {sale_pct_declared: 20, sale_source: 'Tiki'});
 assert.deepEqual(ok(66667, 100000), {sale_pct_declared: 33, sale_source: 'Tiki'});
 assert.deepEqual(ok(290000, 390000, 'cellphones'), {sale_pct_declared: 25, sale_source: 'CellphoneS'});
});
test('boundaries: exactly 10% and exactly 50% pass, just outside do not', () => {
 assert.equal(ok(90000, 100000)?.sale_pct_declared, 10); assert.equal(ok(50000, 100000)?.sale_pct_declared, 50);
 assert.equal(ok(90001, 100000), null); assert.equal(ok(49999, 100000), null);
});
test('the listing may not exceed twice the current price (a plainly inflated anchor is refused)', () => {
 assert.equal(ok(40000, 100000), null); assert.equal(ok(50000, 100000) !== null, true);
});
test('junk and big tickets: price under 5.000đ refused; above 1 million refused by default, allowed with a higher ceiling', () => {
 assert.equal(ok(4999, 6000), null); assert.equal(ok(5000, 6000)?.sale_pct_declared, 16);
 assert.equal(ok(1000001, 1500000), null); assert.equal(ok(1000000, 1500000)?.sale_pct_declared, 33);
 assert.equal(declaredSale({priceVnd: 2000000, listingVnd: 3000000, platform: 'tiki', maxPriceVnd: 3000000})?.sale_pct_declared, 33);
 assert.equal(DECLARED_SALE.maxPriceVnd, 1000000);
});
test('no real reduction or invalid numbers -> null', () => {
 for (const [p, l] of [[100000, 100000], [100000, 90000], [0, 10], [1.5, 3], ['100', 200], [undefined, 200], [100000, undefined], [NaN, 5]]) assert.equal(ok(p, l), null, p + '/' + l);
});
test('unknown platform -> null (never a made-up source name)', () => { assert.equal(ok(80000, 100000, 'zzz'), null); assert.equal(declaredSale({priceVnd: 80000, listingVnd: 100000}), null); });
test('every known platform has its display name', () => {
 assert.deepEqual(['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'].map(p => ok(80000, 100000, p).sale_source), ['Shopee', 'TikTok Shop', 'Lazada', 'Tiki', 'CellphoneS']);
});
