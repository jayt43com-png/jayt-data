import test from 'node:test';
import assert from 'node:assert/strict';
import {
 extractNestedRedirectUrls,
 resolveOneProductShortUrl,
 dedupDealFlashSaleItems
} from '../scripts/community-deals-job.mjs';

test('extractNestedRedirectUrls chặn các URL SSRF và giữ tên miền công khai bắt đầu bằng fc/fd', () => {
 const blocked = [
  'http://[::ffff:127.0.0.1]/admin',
  'http://[::ffff:169.254.169.254]/latest/meta-data/',
  'http://[::]/',
  'http://localhost./',
  'http://a.localhost/',
  'http://redis/',
  'http://100.100.100.200/latest/meta-data/',
  'http://[fe81::1]/',
  'https://example.com:6379/secret',
  'https://user:pass@example.com/x'
 ];
 for (const target of blocked) {
  const wrapped = `https://example.com/go?url=${encodeURIComponent(target)}`;
  assert.deepEqual(extractNestedRedirectUrls(wrapped), [], target);
 }
 assert.deepEqual(
  extractNestedRedirectUrls('https://example.com/go?url=https%3A%2F%2Ffcdn.vn%2Fdeal'),
  ['https://fcdn.vn/deal']
 );
 assert.deepEqual(
  extractNestedRedirectUrls('https://example.com/go?url=https%3A%2F%2Ffd.nl%2Fitem'),
  ['https://fd.nl/item']
 );
 assert.deepEqual(extractNestedRedirectUrls(null), []);
});

test('resolveOneProductShortUrl không theo redirect 302 sang đích nội bộ', async () => {
 const badTargets = [
  'http://[::ffff:127.0.0.1]/secret',
  'http://localhost./admin',
  'http://100.100.100.200/latest/meta-data/',
  'http://redis/info'
 ];
 for (const location of badTargets) {
  const called = [];
  const fetchImpl = async (url) => {
   called.push(url);
   return {
    status: 302,
    headers: new Headers({ location }),
    body: { cancel: async () => {} }
   };
  };
  const out = await resolveOneProductShortUrl('https://short.example.com/x', {
   fetchImpl,
   extractCanonical: () => null,
   isShortUrl: (u) => u.startsWith('https://short.example.com/')
  });
  assert.equal(out, null);
  assert.deepEqual(called, ['https://short.example.com/x'], location);
 }
});

test('dedupDealFlashSaleItems không nuốt món thiếu id và xử lý dữ liệu rỗng an toàn', () => {
 assert.deepEqual(dedupDealFlashSaleItems(null), []);
 const items = [
  { raw_product_url: 'https://s.shopee.vn/a', slot_label: '12:00' },
  { raw_product_url: 'https://s.shopee.vn/b', slot_label: '12:00' },
  { raw_product_url: 'https://s.shopee.vn/a', slot_label: '12:00' },
  { title: 'khong co khoa 1' },
  { title: 'khong co khoa 2' }
 ];
 const out = dedupDealFlashSaleItems(items);
 assert.equal(out.length, 4);
});
