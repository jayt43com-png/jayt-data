import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {canonicalSkuKey} from '../lib/sku-key-canonical.mjs';

const key = canonicalSkuKey;
const base = 'https://shopee.vn/product/12/34';

test('tracking: known campaign parameters -> same exact product key', () => {
 for (const name of ['utm_source', 'UTM_MEDIUM', 'af_sub1', 'fbclid', 'gclid', 'dclid', 'msclkid',
  'ttclid', 'spm', 'scm', 'affiliate_id', 'aff_id', 'publisher_id', 'click_id', 'uls_trackid'])
  assert.equal(key(`${base}?${name}=one&${name}=two#share`), base, name);
});

test('tracking: missing or unsafe URL -> no key', () => {
 for (const value of [undefined, null, '', ' ', 0, {}, [], 'not a URL', '/product/12/34',
  'http://shopee.vn/product/12/34', 'javascript:alert(1)', 'https://a:b@shopee.vn/product/12/34',
  'https://shopee.vn:8443/product/12/34']) assert.equal(key(value), null);
});

test('tracking: meaningful and unknown query fields -> preserved, sorted and distinct', () => {
 for (const field of ['sku_id', 'model_id', 'variation_id', 'spid', 'seller_id', 'shop_id', 'unknown']) {
  assert.equal(key(`${base}?utm_source=a&${field}=0`), `${base}?${field}=0`);
  assert.notEqual(key(`${base}?${field}=0`), key(`${base}?${field}=1`));
 }
 assert.equal(key(`${base}?z=2&a=1&a=0`), `${base}?a=1&a=0&z=2`);
 assert.notEqual(key(`${base}?a=1&a=0`), key(`${base}?a=0&a=1`));
});

test('tracking: large independent batch with invalid entries -> valid keys still stable', () => {
 const inputs = Array.from({length: 2000}, (_, i) => i % 2 ? null : `${base}?utm_source=${i}`);
 const keys = inputs.map(key);
 assert.deepEqual(keys, inputs.map(value => value === null ? null : base));
});

test('URL forms: case, known host aliases, port, slug, slash and fragment -> stable key', () => {
 for (const value of [base, 'https://www.shopee.vn/product/12/34/',
  'HTTPS://M.SHOPEE.VN:443/ten-mon-i.12.34///?utm_source=share#section']) assert.equal(key(value), base);
 assert.equal(key('https://www.tiktok.com/view/product/123/'), 'https://tiktok.com/product/123');
 assert.equal(key('https://m.tiktok.com/shop/product/123'), 'https://tiktok.com/product/123');
 assert.equal(key('https://www.lazada.vn/products/ten-i123-s456.html/'), 'https://lazada.vn/products/-i123-s456.html');
 assert.equal(key('https://tiki.vn/ten-p123.html?spid=456'), 'https://tiki.vn/-p123.html?spid=456');
});

test('URL forms: different product, seller, platform or Lazada variant -> distinct keys', () => {
 for (const value of ['https://shopee.vn/product/12/35', 'https://shopee.vn/product/13/34',
  'https://tiki.vn/product/12/34', 'https://shopee.vn.evil.test/product/12/34']) assert.notEqual(key(value), base);
 assert.notEqual(key('https://lazada.vn/products/a-i1-s2.html'), key('https://lazada.vn/products/b-i1-s3.html'));
 assert.notEqual(key('https://lazada.vn/products/a-i1.html'), key('https://lazada.vn/products/a-i1-s0.html'));
});

test('URL forms: root, Unicode, encoded separators and unknown hosts -> conservative identity', () => {
 assert.equal(key('https://example.test///'), 'https://example.test/');
 assert.equal(key('https://example.test/món/?q=áo%20đỏ'), key('https://example.test/món?q=áo+đỏ'));
 assert.notEqual(key('https://example.test/a%2Fb'), key('https://example.test/a/b'));
 assert.notEqual(key('https://example.test/A'), key('https://example.test/a'));
 assert.notEqual(key('https://www.example.test/a'), key('https://example.test/a'));
 assert.notEqual(key('https://s.shopee.vn/abc'), key('https://shopee.vn/abc'));
 assert.notEqual(key('https://go.isclix.com/deep_link/1/2?url=one'), key('https://go.isclix.com/deep_link/1/2?url=two'));
});

test('URL forms: repeated canonicalization -> unchanged output and original input', () => {
 const value = 'https://www.shopee.vn/title-i.12.34/?sku_id=0&utm_source=share';
 const output = key(value);
 assert.equal(output, `${base}?sku_id=0`);
 assert.equal(key(output), output);
 assert.equal(value, 'https://www.shopee.vn/title-i.12.34/?sku_id=0&utm_source=share');
 for (const url of ['https://tiki.vn/name-p1.html', 'https://lazada.vn/products/name-i1-s2.html'])
  assert.equal(key(key(url)), key(url));
});

test('mutation: disabled tracking removal -> equality contract catches regression', async () => {
 const source = await readFile(new URL('../lib/sku-key-canonical.mjs', import.meta.url), 'utf8');
 const changed = source.replace('if (tracking.test(name))', 'if (false)');
 assert.notEqual(changed, source);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
 assert.throws(() => assert.equal(mutant.canonicalSkuKey(`${base}?utm_source=share`), base), assert.AssertionError);
});

test('tracking: encoded names and empty campaign values -> removed without losing SKU fields', () => {
 assert.equal(key(`${base}?%75tm_source=share&af_sub1=&sku_id=0&seller_id=`), `${base}?seller_id=&sku_id=0`);
 assert.equal(key(`${base}?utm_source&%75tm_source=again&sku_id=0`), `${base}?sku_id=0`);
});

test('tracking: absent campaign or lookalike name -> significant query remains intact', () => {
 assert.equal(key(base), base);
 for (const name of ['utm_', 'af_', 'my_utm_source', 'affiliate_id_extra', 'click_id_extra'])
  assert.equal(key(`${base}?${name}=0`), `${base}?${name}=0`);
});

test('URL forms: renamed product across supported markets -> same exact identity', () => {
 for (const [left, right, expected] of [
  ['https://shopee.vn/old-i.12.34', 'https://m.shopee.vn/new-i.12.34/?utm_source=a', base],
  ['https://tiktok.com/view/product/123', 'https://www.tiktok.com/shop/product/123/#share', 'https://tiktok.com/product/123'],
  ['https://lazada.vn/products/old-i123-s456.html', 'https://m.lazada.vn/products/new-i123-s456.html/?spm=a', 'https://lazada.vn/products/-i123-s456.html'],
  ['https://tiki.vn/old-p123.html?spid=456', 'https://www.tiki.vn/new-p123.html/?utm_source=a&spid=456', 'https://tiki.vn/-p123.html?spid=456'],
  ['https://cellphones.com.vn/phone.html', 'https://www.cellphones.com.vn/phone.html/?utm_source=a', 'https://cellphones.com.vn/phone.html']
 ]) {
  assert.equal(key(left), expected);
  assert.equal(key(right), expected);
  assert.equal(key(expected), expected);
 }
});

test('URL forms: incomplete product paths and unrecognized subdomains -> no invented identity', () => {
 for (const path of ['/product/12', '/product/12/34/extra', '/name-i.12.34extra'])
  assert.equal(key(`https://shopee.vn${path}`), `https://shopee.vn${path}`);
 for (const host of ['shop.shopee.vn', 'shopee.vn.evil.test', 'www.shopee.vn.evil.test'])
  assert.equal(key(`https://${host}/name-i.12.34`), `https://${host}/name-i.12.34`);
 assert.notEqual(key('https://tiktok.com/product/123?sku_id=1'), key('https://tiktok.com/product/123?sku_id=2'));
});

test('SKU identity: missing, empty, zero and repeated Tiki seller IDs -> remain distinct', () => {
 const product = 'https://tiki.vn/-p123.html';
 const queries = ['', '?spid=', '?spid=0', '?spid=1', '?spid=0&spid=1', '?spid=1&spid=0'];
 for (const query of queries) {
  assert.equal(key(`https://tiki.vn/name-p123.html${query}`), product + query);
  for (const other of queries.filter(value => value !== query))
   assert.notEqual(key(product + query), key(product + other));
 }
});

test('SKU identity: long numeric IDs and leading zero -> preserved without numeric rounding', () => {
 const shop = '9007199254740992', item = '9007199254740993';
 assert.equal(key(`https://shopee.vn/name-i.${shop}.${item}`), `https://shopee.vn/product/${shop}/${item}`);
 assert.notEqual(key(`https://shopee.vn/name-i.${shop}.${item}`), key(`https://shopee.vn/name-i.${shop}.${shop}`));
 assert.equal(key('https://shopee.vn/name-i.0.01'), 'https://shopee.vn/product/0/01');
 assert.notEqual(key('https://shopee.vn/name-i.0.01'), key('https://shopee.vn/name-i.0.1'));
});

test('URL forms: large batch with different products and rejected inputs -> no cross-SKU merging', () => {
 for (const values of [[], Array(2000).fill(null), Array.from({length: 2000}, (_, i) =>
  `https://m.shopee.vn/name-i.12.${i}/?utm_source=${i}&sku_id=0`)]) {
  const expected = values.map((value, i) => value === null ? null : `https://shopee.vn/product/12/${i}?sku_id=0`);
  assert.deepEqual(values.map(key), expected);
  assert.deepEqual(values.map(key).map(key), expected);
 }
});

test('mutation: disabled slash removal -> equivalent URL contract catches regression', async () => {
 const source = await readFile(new URL('../lib/sku-key-canonical.mjs', import.meta.url), 'utf8');
 const changed = source.replace("url.pathname = url.pathname.replace(/\\/+$/, '') || '/';", '');
 assert.notEqual(changed, source);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
 assert.throws(() => assert.equal(mutant.canonicalSkuKey(`${base}/`), base), assert.AssertionError);
});

test('mutation: seller ID removed as tracking -> distinct-SKU contract catches regression', async () => {
 const source = await readFile(new URL('../lib/sku-key-canonical.mjs', import.meta.url), 'utf8');
 const changed = source.replace('if (tracking.test(name))', "if (tracking.test(name) || name === 'spid')");
 assert.notEqual(changed, source);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
 const product = 'https://tiki.vn/-p123.html';
 assert.throws(() => assert.notEqual(mutant.canonicalSkuKey(`${product}?spid=0`),
  mutant.canonicalSkuKey(`${product}?spid=1`)), assert.AssertionError);
});
