import test from 'node:test';
import assert from 'node:assert/strict';
import {identifyProduct, expandProduct, marketplaceURL, productIdentity, expandLink, registeredProduct, resolveCoupons, resolveProduct} from '../lib/link-resolver.mjs';

const product = 'https://shopee.vn/product/12/34';
const reply = (status, location) => ({status, headers: new Headers(location ? {location} : {}), body: null});
const fails = (code, fn) => assert.rejects(fn, {message: code});

test('identity: supported marketplaces preserve exact identifiers and remove tracking', () => {
 for (const [url, platform, itemId, shopId, variantId] of [
  ['https://www.shopee.vn/product/12/34?utm_source=x&z=2', 'shopee', '34', '12', null],
  ['https://www.tiktok.com/shop/product/123?shop_id=45', 'tiktokshop', '123', '45', null],
  ['https://www.lazada.vn/a-i123-s456.html', 'lazada', '123', null, '456'],
  ['https://tiki.vn/a-p123.html', 'tiki', '123', null, null],
  ['https://cellphones.com.vn/phone-1.html', 'cellphones', 'phone-1', null, null]
 ]) {
  const found = identifyProduct(url);
  assert.deepEqual([found.platform, found.itemId, found.shopId, found.variantId], [platform, itemId, shopId, variantId]);
  assert.equal(found.url.includes('utm_'), false);
 }
});

test('identity: invalid, unsafe and missing identities fail with their contract codes', () => {
 for (const value of ['', 'not a url', null]) assert.throws(() => identifyProduct(value), {message: 'INVALID_URL'});
 for (const value of ['http://shopee.vn/product/1/2', 'https://evil.test/', 'https://user@shopee.vn/', 'https://shopee.vn:444/', 'https://shopee.vn/cart', 'https://shopee.vn/#x'])
  assert.throws(() => identifyProduct(value), {message: 'UNSAFE_URL'});
 assert.throws(() => identifyProduct('https://www.tiktok.com/product/1?shop_id=abc'), {message: 'INVALID_URL'});
 assert.throws(() => productIdentity('https://shopee.vn/'), {message: 'PRODUCT_LINK_REQUIRED'});
});

test('marketplace URL: length boundary, fragment and hostile hosts', () => {
 const prefix = 'https://shopee.vn/?q=';
 assert.equal(marketplaceURL(prefix + 'a'.repeat(4096 - prefix.length)).platform, 'shopee');
 assert.throws(() => marketplaceURL(prefix + 'a'.repeat(4097 - prefix.length)), {message: 'INVALID_LINK'});
 assert.throws(() => marketplaceURL(prefix + 'a'.repeat(1024 * 1024 - prefix.length)), {message: 'INVALID_LINK'});
 assert.equal(marketplaceURL(product + '#fragment').url.hash, '');
 for (const value of ['', 'https://shopee.vn.evil.test/', 'https://shopee.vn/login', new URL(product)])
  assert.throws(() => marketplaceURL(value), {message: 'INVALID_LINK'});
});

test('expandProduct: follows same-platform relative redirect with safe fetch options', async () => {
 const calls = [], signal = new AbortController().signal;
 const found = await expandProduct('https://shopee.vn/start', {signal, fetchImpl: async (url, options) => {
  calls.push([url, options]); return calls.length === 1 ? reply(302, '/product/12/34') : reply(200);
 }});
 assert.equal(found.itemId, '34');
 assert.equal(calls.length, 2);
 assert.deepEqual(calls[0][1], {redirect: 'manual', credentials: 'omit', signal});
});

test('expandProduct: rejects loops, missing locations, unsafe hops and non-product responses', async () => {
 await fails('REDIRECT_LOOP', () => expandProduct(product, {fetchImpl: async () => reply(302, product)}));
 await fails('REDIRECT_LOCATION_REQUIRED', () => expandProduct(product, {fetchImpl: async () => reply(302)}));
 let calls = 0;
 await fails('UNSAFE_URL', () => expandProduct(product, {fetchImpl: async () => { calls++; return reply(302, 'https://evil.test/'); }}));
 assert.equal(calls, 1);
 await fails('PRODUCT_REDIRECT_REQUIRED', () => expandProduct('https://shopee.vn/', {fetchImpl: async () => reply(200)}));
 await fails('PRODUCT_REDIRECT_REQUIRED', () => expandProduct(product, {fetchImpl: async () => reply(500)}));
});

test('expandProduct: accepts blocked product pages and stops at seven redirects', async () => {
 for (const status of [200, 299, 401, 403, 429]) assert.equal((await expandProduct(product, {fetchImpl: async () => reply(status)})).itemId, '34');
 let count = 0;
 await fails('REDIRECT_LIMIT', () => expandProduct(product, {fetchImpl: async () => reply(302, '/step' + ++count)}));
 assert.equal(count, 7);
});

test('expandLink: rejects cross-platform, loops, missing location and HTTP errors', async () => {
 let calls = 0;
 await fails('REDIRECT_PLATFORM_MISMATCH', () => expandLink(product, {fetchImpl: async () => { calls++; return reply(302, 'https://tiki.vn/a-p1.html'); }}));
 assert.equal(calls, 1);
 await fails('REDIRECT_LOOP', () => expandLink(product, {fetchImpl: async () => reply(301, product)}));
 await fails('REDIRECT_LOCATION_REQUIRED', () => expandLink(product, {fetchImpl: async () => reply(308)}));
 await fails('REDIRECT_HTTP_ERROR', () => expandLink(product, {fetchImpl: async () => reply(500)}));
 assert.equal((await expandLink(product, {fetchImpl: async () => reply(429)})).itemId, '34');
 let count = 0;
 await fails('REDIRECT_LIMIT', () => expandLink(product, {fetchImpl: async () => reply(307, '/step' + ++count)}));
 assert.equal(count, 8);
});

test('public selectors: empty, invalid and duplicate inputs do not create actions', async () => {
 const target = identifyProduct(product);
 assert.equal(registeredProduct(target, [], {}), null);
 assert.equal(registeredProduct(target, [{destination_url: 'invalid'}], {}), null);
 assert.equal(registeredProduct(target, [{destination_url: product}, {destination_url: product}], {}), null);
 assert.deepEqual(resolveCoupons(target), {primaryCoupon: null, backupCoupons: []});
 await fails('RESOLVER_DATA_REQUIRED', () => resolveProduct(product));
 await fails('RESOLVER_DATA_REQUIRED', () => resolveProduct(product, {bundle: {fixtureOnly: true}}));
});
