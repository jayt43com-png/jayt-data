import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {normalizeCatalogItems, parseCliArgs, runCatalogCloudJob, LAZADA_CATALOG_QUERIES, DEFAULT_MIN_PCT, MAX_DEEP_PCT} from '../scripts/lazada-catalog-cloud.mjs';
import {loadLazadaPortalCandidates} from '../scripts/cloud-feed-jobs.mjs';

const item = (patch = {}) => ({
 itemId: '123456789012345', skuId: '987654321', name: 'Sữa rửa mặt dịu nhẹ', price: '70.000', originalPrice: '100.000',
 ratingScore: '4.8', review: '250', location: 'Vietnam', itemUrl: '//www.lazada.vn/products/san-pham-i123456789012345.html',
 image: '//sg-live.slatic.net/imgextra/i1/123.jpg', sellerName: 'Cửa hàng Việt', ...patch
});

describe('Lazada catalog cloud contract', () => {
 it('normalize: đủ dữ liệu listing trong nước -> deal giữ nguyên giá listing và bằng chứng nguồn', () => {
  const result = normalizeCatalogItems([item()], {observedAt: '2026-12-10T00:00:00.000Z', query: 'sữa rửa mặt', page: 2});
  assert.equal(result.records.length, 1);
  const [record] = result.records;
  assert.equal(record.price_vnd, 70000);
  assert.equal(record.listing_price_vnd, 100000);
  assert.equal(record.discountPct, 30);
  assert.equal(record.price_verification, 'LAZADA_SEARCH_LISTING_READ');
  assert.match(record.priceSource.source_url, /page=2$/);
  assert.equal(record.affiliate_url, null);
 });

 it('normalize: thiếu ảnh hoặc URL sản phẩm -> loại deal', () => {
  const result = normalizeCatalogItems([item({image: ''}), item({itemUrl: 'https://example.com/x'})]);
  assert.equal(result.records.length, 0);
  assert.equal(result.held.URL_INVALID, 2);
 });

 it('normalize: seller ngoài Việt Nam -> loại deal', () => {
  const result = normalizeCatalogItems([item({location: 'China'})]);
  assert.equal(result.records.length, 0);
  assert.equal(result.held.NOT_DOMESTIC, 1);
 });

 it('normalize: giá listing không cao hơn giá hiện tại -> loại, không dựng giá gốc', () => {
  const result = normalizeCatalogItems([item({originalPrice: '70.000'})]);
  assert.equal(result.records.length, 0);
  assert.equal(result.held.PRICE_INVALID, 1);
 });

 it('normalize: mặc định nhận ngưỡng 30 phần trăm và nhận đúng ranh giới 90 phần trăm', () => {
  assert.equal(DEFAULT_MIN_PCT, 30);
  const result = normalizeCatalogItems([item(), item({price: '20.000', originalPrice: '200.000', itemId: '123456789012346'})]);
  assert.deepEqual(result.records.map(record => record.discountPct).sort((a, b) => a - b), [30, 90]);
 });

 it('normalize: trên 90 phần trăm -> loại là giá nghi vấn', () => {
  const result = normalizeCatalogItems([item({price: '20.000', originalPrice: '300.000'})]);
  assert.equal(MAX_DEEP_PCT, 90);
  assert.equal(result.records.length, 0);
  assert.equal(result.held.SUSPECT_PRICE, 1);
 });

 it('normalize: thiếu xếp hạng hoặc số đánh giá -> loại, không điền mặc định', () => {
  const result = normalizeCatalogItems([item({ratingScore: ''}), item({review: ''})]);
  assert.equal(result.records.length, 0);
  assert.equal(result.held.SOCIAL_PROOF_LOW, 2);
 });

 it('cli: ngưỡng deal sâu tường minh -> chấp nhận giá trị và giữ ba truy vấn mỗi phiên', () => {
  assert.deepEqual(parseCliArgs(['--min-pct', '50']), {
   minPct: 50, pages: 2, perRun: 3, gapMs: 1500, maxRuntimeMs: 1200000, out: 'state/inbox/lazada/lazada-catalog-cloud.json', queries: 0
  });
  assert.equal(parseCliArgs(['--queries', '9']).queries, 9);
  assert.throws(() => parseCliArgs(['--per-run', '4']), /LAZADA_CATALOG_SESSION_LIMIT_INVALID/);
 });

 it('sessions: 26 truy vấn -> chín ngữ cảnh mới, tối đa ba truy vấn mỗi ngữ cảnh và có pages/total từng truy vấn', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lazada-catalog-sessions-'));
  const callsPerSession = [];
  const chromium = {launch: async () => ({
   newContext: async () => {
    const calls = {count: 0};
    callsPerSession.push(calls);
    return {
     addCookies: async () => {},
     newPage: async () => ({
      goto: async () => {}, waitForTimeout: async () => {},
      evaluate: async () => { calls.count++; return {ok: true, json: {mods: {listItems: [item()]}}}; }
     }),
     close: async () => {}
    };
   },
   close: async () => {}
  })};
  try {
   const out = join(root, 'lazada-catalog-cloud.json');
   const result = await runCatalogCloudJob({chromium, pages: 1, gapMs: 0, out, now: Date.parse('2026-12-10T00:00:00.000Z')});
   const saved = JSON.parse(await readFile(out, 'utf8'));
   assert.equal(result.status, 'OK');
   assert.equal(saved.count, 1);
   assert.equal(Object.keys(saved.query_stats).length, LAZADA_CATALOG_QUERIES.length);
   assert.ok(Object.values(saved.query_stats).every(stat => stat.pages === 1 && stat.total === 1));
   assert.equal(callsPerSession.length, Math.ceil(LAZADA_CATALOG_QUERIES.length / 3));
   assert.ok(callsPerSession.every(session => session.count <= 3));
  } finally { await rm(root, {recursive: true, force: true}); }
 });

 it('zero/captcha: không có deal hoặc bị challenge -> job fail-closed và không ghi đè inbox', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lazada-catalog-held-'));
  const chromiumFor = response => ({launch: async () => ({
   newContext: async () => ({
    addCookies: async () => {},
    newPage: async () => ({goto: async () => {}, waitForTimeout: async () => {}, evaluate: async () => response}),
    close: async () => {}
   }),
   close: async () => {}
  })});
  try {
   const zero = await runCatalogCloudJob({chromium: chromiumFor({ok: true, json: {mods: {listItems: []}}}), pages: 1, gapMs: 0, out: join(root, 'zero.json')});
   assert.equal(zero.status, 'ZERO_DEALS');
   assert.equal(zero.ok, false);
   assert.equal(zero.file, null);
   const blocked = await runCatalogCloudJob({chromium: chromiumFor({ok: false, captcha: true}), pages: 1, gapMs: 0, out: join(root, 'blocked.json')});
   assert.equal(blocked.status, 'BLOCKED');
   assert.equal(blocked.ok, false);
   assert.equal(blocked.file, null);
  } finally { await rm(root, {recursive: true, force: true}); }
 });

 it('integration: tệp cloud inbox -> luồng deal hiện tại dựng affiliate Lazada sẵn có', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lazada-catalog-cloud-'));
  try {
   const affiliateDir = join(root, 'inbox', 'lazada-affiliate');
   const cloudDir = join(root, 'inbox', 'lazada');
   await mkdir(cloudDir, {recursive: true});
   const observed = '2026-12-10T00:00:00.000Z';
   await writeFile(join(cloudDir, 'lazada-catalog-cloud.json'), JSON.stringify({
    schema: 'lazada-deals-v1', observed_at: observed, records: [{
     product_id: '123456789012345', name: 'Sữa rửa mặt dịu nhẹ', price_vnd: 70000, listing_price_vnd: 100000,
     sale_pct_declared: 30, image: 'https://sg-live.slatic.net/imgextra/i1/123.jpg',
     product_url: 'https://www.lazada.vn/products/san-pham-i123456789012345.html', rating: 4.8, reviews: 250
    }]
   }));
   const records = await loadLazadaPortalCandidates({now: Date.parse('2026-12-10T01:00:00.000Z'), directory: affiliateDir});
   assert.equal(records.length, 1);
   assert.equal(records[0].price_vnd, 70000);
   assert.match(records[0].affiliate_url, /^https:\/\/go\.isclix\.com\/deep_link\/\d+\/\d+\?url=/);
   assert.equal(records[0].product_url, 'https://www.lazada.vn/products/san-pham-i123456789012345.html');
  } finally { await rm(root, {recursive: true, force: true}); }
 });
});

describe('10/12 M1: cong don mon Lazada <= 24 gio giua cac luot', () => {
 it('giu mon cu con han, bo mon qua 24 gio va mon fixture, mon moi de len mon cu cung id', async () => {
  const {mergeCatalogRecords} = await import('../scripts/lazada-catalog-cloud.mjs');
  const now = Date.parse('2026-12-10T12:00:00Z');
  const old = (id, h, pct = 40) => ({id, observed_at: new Date(now - h * 3600000).toISOString(), discountPct: pct, review_count: 100});
  const out = mergeCatalogRecords([old('a', 2), old('b', 25), {...old('c', 1), fixtureOnly: true}, old('d', 3, 50)], [old('a', 0, 60), old('e', 0, 35)], now);
  assert.deepEqual(out.map(r => r.id), ['a', 'd', 'e']);
  assert.equal(out[0].discountPct, 60);
 });
 it('am: ban truoc rong hoac hong thi chi con mon moi', async () => {
  const {mergeCatalogRecords} = await import('../scripts/lazada-catalog-cloud.mjs');
  assert.deepEqual(mergeCatalogRecords(null, [{id: 'x', discountPct: 30, review_count: 1}], Date.now()).map(r => r.id), ['x']);
 });
});
