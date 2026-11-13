import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as resolver from '../lib/link-resolver.mjs';
import {resolverSample, now} from '../fixtures/link-resolver.sample.mjs';

const url = 'https://shopee.vn/product/12/34';
const reply = (status, location) => ({status, headers: new Headers(location ? {location} : {}), body: null});
const options = sample => ({now, fixtureOnly: true, links: sample.bundle.links, fetchImpl: sample.fetchImpl});

// Import an in-memory copy; production source and its dependencies remain untouched.
async function mutant(before, after) {
 let source = await readFile(new URL('../lib/link-resolver.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(before), 'mutation target exists');
 source = source.replace(before, after).replace(/from '(\.\/[^']+)'/g,
  (_, path) => `from '${new URL(path, new URL('../lib/link-resolver.mjs', import.meta.url)).href}'`);
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

const contracts = {
 identifyProduct: m => assert.throws(() => m.identifyProduct('http://shopee.vn/product/12/34'), /UNSAFE_URL/),
 expandProduct: async m => assert.rejects(m.expandProduct(url, {fetchImpl: async () => reply(300)}), /PRODUCT_REDIRECT_REQUIRED/),
 verifyAffiliate: async m => assert.rejects(m.verifyAffiliate(null, {fetchImpl: async () => { throw Error('fetched'); }}), /AFFILIATE_INVALID/),
 resolverCouponAction: m => {
  const sample = resolverSample(), coupon = {...sample.bundle.coupons[0], validation: 'HELD'};
  assert.equal(m.resolverCouponAction(coupon, options(sample)), null);
 },
 selectResolverCoupons: m => {
  const sample = resolverSample(), product = m.identifyProduct(sample.products.tiki);
  assert.deepEqual(m.selectResolverCoupons(product, {coupons: [sample.bundle.coupons[0]], ...options(sample)}), []);
 },
 resolveProduct: async m => assert.rejects(m.resolveProduct(url, {bundle: {fixtureOnly: true}, fetchImpl: async () => reply(200)}), /RESOLVER_DATA_REQUIRED/)
};

test('identifyProduct: identifiants limites et URLs invalides', () => {
 for (const id of ['0', '999999999999999999999999999999']) assert.equal(resolver.identifyProduct(`https://shopee.vn/product/0/${id}`).itemId, id);
 for (const value of ['', null, 0, -1, Number.MAX_VALUE, 'pas une URL']) assert.throws(() => resolver.identifyProduct(value), /INVALID_URL/);
 for (const value of ['http://shopee.vn/', 'https://evil.test/']) assert.throws(() => resolver.identifyProduct(value), /UNSAFE_URL/);
 assert.equal(resolver.identifyProduct('https://shopee.vn/product/1/-2').itemId, null);
});

test('expandProduct: limites HTTP et redirections rejetées', async () => {
 assert.equal((await resolver.expandProduct(url, {fetchImpl: async () => reply(200)})).itemId, '34');
 for (const value of ['', null, 0, -1, Number.MAX_VALUE]) await assert.rejects(resolver.expandProduct(value), /INVALID_URL/);
 for (const status of [0, -1, 300, 999999]) await assert.rejects(resolver.expandProduct(url, {fetchImpl: async () => reply(status)}), /PRODUCT_REDIRECT_REQUIRED/);
 await assert.rejects(resolver.expandProduct(url, {fetchImpl: async () => reply(302)}), /REDIRECT_LOCATION_REQUIRED/);
 await assert.rejects(resolver.expandProduct(url, {fetchImpl: async () => reply(302, url)}), /REDIRECT_LOOP/);
});

test('verifyAffiliate: preuve valide et entrées invalides', async () => {
 const sample = resolverSample(), link = sample.bundle.links[0];
 const record = {platform: link.platform, product_url: link.destination_url, aff_link: link.aff_link, affiliateEvidence: link.affiliateEvidence};
 assert.equal((await resolver.verifyAffiliate(record, options(sample))).results[0].status, 'PASS');
 for (const value of [null, {}, 0, -1, Number.MAX_VALUE, '']) await assert.rejects(resolver.verifyAffiliate(value, options(sample)), /AFFILIATE_INVALID/);
 await assert.rejects(resolver.verifyAffiliate({...record, aff_link: 'https://evil.test/'}, options(sample)), /AFFILIATE_INVALID/);
});

test('resolverCouponAction: coupon valide, limites et refus', () => {
 const sample = resolverSample(), coupon = sample.bundle.coupons[0], opts = options(sample);
 assert.equal(resolver.resolverCouponAction(coupon, opts), sample.bundle.links[0].goPath);
 for (const value of [null, {}, 0, -1, Number.MAX_VALUE, '']) assert.equal(resolver.resolverCouponAction(value, opts), null);
 for (const minimum_spend of [-1, Number.MAX_VALUE, null]) assert.equal(resolver.resolverCouponAction({...coupon, classification: {...coupon.classification, minimum_spend}}, opts), null);
 assert.equal(resolver.resolverCouponAction({...coupon, classification: {...coupon.classification, minimum_spend: 0}}, opts), sample.bundle.links[0].goPath);
 assert.equal(resolver.resolverCouponAction({...coupon, validation: 'HELD'}, opts), null);
 assert.equal(resolver.resolverCouponAction({...coupon, expires_at: new Date(now).toISOString()}, opts), null);
});

test('selectResolverCoupons: prix limites et incompatibilité', () => {
 const sample = resolverSample(), product = resolver.identifyProduct(sample.products.shopee), opts = {coupons: sample.bundle.coupons, ...options(sample)};
 assert.equal(resolver.selectResolverCoupons(product, opts)[0].id, sample.bundle.coupons[0].id);
 for (const observedPrice of [0, -1, Number.MAX_VALUE, null, '']) assert.ok(Array.isArray(resolver.selectResolverCoupons({...product, observedPrice}, opts)));
 assert.deepEqual(resolver.selectResolverCoupons(product, {...opts, coupons: []}), []);
 assert.deepEqual(resolver.selectResolverCoupons({...product, platform: 'unknown'}, opts), []);
 assert.deepEqual(resolver.selectResolverCoupons(product, {...opts, coupons: [null, {}]}), []);
});

test('resolveProduct: achat et rejets sans données autorisées', async () => {
 const sample = resolverSample(), opts = {...options(sample), bundle: sample.bundle};
 const result = await resolver.resolveProduct(sample.products.shopee, opts);
 assert.equal(result.product.itemId, '987654321');
 for (const value of ['', null, 0, -1, Number.MAX_VALUE]) await assert.rejects(resolver.resolveProduct(value, opts), /INVALID_URL/);
 await assert.rejects(resolver.resolveProduct(url), /RESOLVER_DATA_REQUIRED/);
 await assert.rejects(resolver.resolveProduct(url, {bundle: {fixtureOnly: true}}), /RESOLVER_DATA_REQUIRED/);
});

for (const [name, before, after] of [
 ['identifyProduct', "url.protocol === 'https:'", "url.protocol === 'http:'"],
 ['expandProduct', 'redirects.includes(response.status)', '(redirects.includes(response.status) || response.status === 300)'],
 ['verifyAffiliate', "guardRecord(record, {now}).status === 'AVAILABLE'", "guardRecord(record, {now}).status !== 'AVAILABLE'"],
 ['resolverCouponAction', "coupon.validation !== 'PUBLISHED'", "coupon.validation === 'PUBLISHED'"],
 ['selectResolverCoupons', 'coupon.platform !== product.platform', 'false'],
 ['resolveProduct', '(fixtureOnly || bundle.fixtureOnly !== true)', 'true']
]) test(`${name}: la mutation est détectée`, async () => {
 await assert.rejects(async () => contracts[name](await mutant(before, after)), assert.AssertionError);
});
