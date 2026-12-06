import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const candidateUrls = [
 new URL('./community-deals-job.mjs', import.meta.url),
 new URL('../scripts/community-deals-job.mjs', import.meta.url),
 new URL('../jobs/community-deals-job.mjs', import.meta.url),
 new URL('../community-deals-job.mjs', import.meta.url)
];
const jobUrl = candidateUrls.find(u => fs.existsSync(fileURLToPath(u)));
assert.ok(jobUrl, 'Khong tim thay tep community-deals-job.mjs');

const {
 dedupDealFlashSaleItems,
 extractNestedRedirectUrls,
 fetchWithTimeout,
 resolveOneProductShortUrl,
 resolveShortProductLinks,
 runCommunityDealsJob
} = await import(jobUrl.href);

const mockExtractCanonical = (urlStr) => {
 const m = String(urlStr || '').match(/shopee\.vn\/product\/(\d+)\/(\d+)/i);
 if (!m) return null;
 return {
  canonical_platform: 'shopee',
  canonical_product_id: `${m[1]}.${m[2]}`,
  canonical_key: `shopee:${m[1]}.${m[2]}`
 };
};

const mockIsShortUrl = (urlStr) => /^https?:\/\/(s\.shopee\.vn|shope\.ee|vt\.tiktok\.com)\//i.test(String(urlStr || ''));

test('extractNestedRedirectUrls tach URL dich trong query va chan dia chi noi bo', () => {
 assert.deepEqual(extractNestedRedirectUrls(null), []);
 assert.deepEqual(extractNestedRedirectUrls('khong-phai-url'), []);

 const loginUrl = 'https://shopee.vn/buyer/login?next=https%3A%2F%2Fshopee.vn%2Fproduct%2F111%2F222';
 assert.deepEqual(extractNestedRedirectUrls(loginUrl), ['https://shopee.vn/product/111/222']);

 const ssrfUrl = 'https://go.example.com/r?url=http%3A%2F%2F127.0.0.1%2Fsecret&next=https%3A%2F%2Fshopee.vn%2Fproduct%2F333%2F444';
 assert.deepEqual(extractNestedRedirectUrls(ssrfUrl), ['https://shopee.vn/product/333/444']);
});

test('resolveOneProductShortUrl theo duoc redirect 3xx trung gian, tach query login va huy res.body', async () => {
 let canceledCount = 0;
 const routes = new Map([
  ['https://s.shopee.vn/abc', {status: 302, location: 'https://shopee.vn/universal-link/step1'}],
  ['https://shopee.vn/universal-link/step1', {status: 302, location: 'https://click.tracker.vn/step2'}],
  ['https://click.tracker.vn/step2', {status: 302, location: 'https://shopee.vn/buyer/login?next=https%3A%2F%2Fshopee.vn%2Fproduct%2F123%2F456'}]
 ]);

 const fetchImpl = async (url) => {
  const hit = routes.get(url);
  assert.ok(hit, `Unexpected URL: ${url}`);
  return {
   status: hit.status,
   headers: new Headers({location: hit.location}),
   body: {
    cancel() {
     canceledCount += 1;
     return Promise.resolve();
    }
   }
  };
 };

 const resolved = await resolveOneProductShortUrl('https://s.shopee.vn/abc', {
  fetchImpl,
  extractCanonical: mockExtractCanonical,
  isShortUrl: mockIsShortUrl
 });

 assert.deepEqual(resolved, {
  canonical_platform: 'shopee',
  canonical_product_id: '123.456',
  canonical_key: 'shopee:123.456'
 });
 assert.equal(canceledCount, 3);
});

test('resolveOneProductShortUrl chan vong lap redirect va SSRF noi bo', async () => {
 const fetchImpl = async (url) => {
  if (url === 'https://s.shopee.vn/loop1') return {status: 302, headers: new Headers({location: 'https://s.shopee.vn/loop2'})};
  if (url === 'https://s.shopee.vn/loop2') return {status: 302, headers: new Headers({location: 'https://s.shopee.vn/loop1'})};
  if (url === 'https://s.shopee.vn/ssrf') return {status: 302, headers: new Headers({location: 'http://169.254.169.254/latest/meta-data'})};
  return {status: 200, headers: new Headers()};
 };

 const loopRes = await resolveOneProductShortUrl('https://s.shopee.vn/loop1', {
  fetchImpl,
  extractCanonical: mockExtractCanonical,
  isShortUrl: mockIsShortUrl
 });
 assert.equal(loopRes, null);

 const ssrfRes = await resolveOneProductShortUrl('https://s.shopee.vn/ssrf', {
  fetchImpl,
  extractCanonical: mockExtractCanonical,
  isShortUrl: mockIsShortUrl
 });
 assert.equal(ssrfRes, null);
});

test('resolveShortProductLinks xu ly mang rong, giai ma deep-link va ghi stats', async () => {
 const emptyStats = {};
 assert.equal(await resolveShortProductLinks(null, {stats: emptyStats}), 0);
 assert.deepEqual(emptyStats, {attempted: 0, resolvedUrls: 0, failedUrls: 0, applied: 0});

 const mentions = [
  {raw_product_url: 'https://go.isclix.com/deep_link/1/2?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F77%2F88'},
  {raw_product_url: 'https://s.shopee.vn/dead'}
 ];
 const stats = {};
 const applied = await resolveShortProductLinks(mentions, {
  fetchImpl: async () => ({status: 200, headers: new Headers()}),
  extractCanonical: mockExtractCanonical,
  isShortUrl: mockIsShortUrl,
  stats
 });

 assert.equal(applied, 1);
 assert.equal(mentions[0].canonical_key, 'shopee:77.88');
 assert.equal(mentions[0].platform_hint, 'shopee');
 assert.equal(mentions[1].canonical_key, undefined);
 assert.deepEqual(stats, {attempted: 2, resolvedUrls: 1, failedUrls: 1, applied: 1});
});

test('dedupDealFlashSaleItems khong nuot mon thieu canonical_product_id va giu cac khung gio khac nhau', () => {
 assert.deepEqual(dedupDealFlashSaleItems(null), []);
 assert.deepEqual(dedupDealFlashSaleItems([]), []);

 const seen = new Set();
 const batch1 = dedupDealFlashSaleItems([
  {raw_product_url: 'https://s.shopee.vn/a'},
  {raw_product_url: 'https://s.shopee.vn/b'},
  {canonical_platform: 'shopee', canonical_product_id: '100', slot_label: '12:00-14:00'}
 ], seen);
 assert.equal(batch1.length, 3);

 const batch2 = dedupDealFlashSaleItems([
  {canonical_platform: 'shopee', canonical_product_id: '100', slot_label: '12:00-14:00'},
  {canonical_platform: 'shopee', canonical_product_id: '100', slot_label: '20:00-22:00'},
  {canonical_platform: 'lazada', canonical_product_id: '100', slot_label: '12:00-14:00'}
 ], seen);
 assert.equal(batch2.length, 2);
});

test('fetchWithTimeout thu lai 1 lan khi gap 503/loi mang va khong thu lai khi gap 403/429', async () => {
 let calls503 = 0;
 const r1 = await fetchWithTimeout(async () => {
  calls503 += 1;
  if (calls503 === 1) return {status: 503, text: async () => 'busy'};
  return {status: 200, text: async () => 'ok'};
 }, 'https://example.com/a', {}, 1000, {retries: 1, retryDelayMs: 0, sleepImpl: async () => {}});
 assert.equal(r1.status, 200);
 assert.equal(calls503, 2);

 let calls403 = 0;
 const r2 = await fetchWithTimeout(async () => {
  calls403 += 1;
  return {status: 403, text: async () => 'forbidden'};
 }, 'https://example.com/b', {}, 1000, {retries: 1, retryDelayMs: 0, sleepImpl: async () => {}});
 assert.equal(r2.status, 403);
 assert.equal(calls403, 1);

 const rInvalid = await fetchWithTimeout(null, '');
 assert.equal(rInvalid.status, 0);
});

test('runCommunityDealsJob giu nguyen nguong va ghi diagnostics khi nguon rong', async () => {
 const res = await runCommunityDealsJob({
  sources: [],
  localCatalog: [],
  write: false,
  resolveShortLinks: false,
  now: Date.parse('2026-12-06T15:00:00.000Z')
 });
 assert.equal(res.ok, false);
 assert.equal(res.code, 'ZERO_MATCHED_ITEMS');
 assert.equal(res.payload.min_items, 10);
 assert.deepEqual(res.payload.diagnostics, {
  shortlinks_attempted: 0,
  shortlinks_resolved_urls: 0,
  shortlinks_failed_urls: 0,
  at_calls: 0,
  zero_mention_sources: [],
  drop_counts: {
   community_oos: 0,
   community_unmatched: 0,
   community_duplicate: 0,
   community_format_rejected: 0,
   flash_oos: 0,
   flash_unmatched: 0,
   flash_duplicate: 0,
   flash_format_rejected: 0
  }
 });
});
