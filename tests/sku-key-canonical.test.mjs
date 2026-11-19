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
