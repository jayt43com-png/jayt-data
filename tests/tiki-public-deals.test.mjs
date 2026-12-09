import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {normalizeTikiListing, runTikiPublicDealsJob, scanTikiPublicDeals, TIKI_CATEGORIES_API} from '../scripts/tiki-public-deals-job.mjs';
import {collectAtDeepDeals, PLATFORM_CONFIGS} from '../scripts/at-deep-deals-job.mjs';

const NOW = Date.parse('2026-12-10T03:00:00Z');
const category = {id: 1789, name: 'Điện thoại', url_key: 'dien-thoai', product_count: 100};
const row = (id, price = 70_000, listPrice = 100_000, extra = {}) => ({
 id, name: `Sản phẩm ${id}`, url_path: `san-pham-${id}-p${id}.html?spid=${id + 1000}`,
 price, list_price: listPrice, availability: 1, inventory_status: '', seller_product_id: id + 1000,
 thumbnail_url: 'https://salt.tikicdn.com/cache/280x280/item.jpg', ...extra
});
const response = body => ({status: 200, headers: {get: () => 'application/json; charset=UTF-8'}, json: async () => body});
const pager = (page, products, lastPage = 1) => ({data: products, paging: {current_page: page, last_page: lastPage, per_page: 40, total: lastPage * 40}});
const fetchFor = productsByPage => async input => {
 const url = new URL(input);
 if (url.href === TIKI_CATEGORIES_API) return response({data: [category]});
 const page = Number(url.searchParams.get('page'));
 return response(pager(page, productsByPage[page] ?? [], Object.keys(productsByPage).length));
};

test('Tiki listing: giá list_price/price thật khớp và giảm đúng 30% -> giữ link AccessTrade có spid', () => {
 const result = normalizeTikiListing(row(11, 70_000, 100_000), {observedAt: new Date(NOW).toISOString(), category: 'Điện thoại'});
 assert.ok(result.record);
 assert.equal(result.record.price_vnd, 70_000);
 assert.equal(result.record.price_original, 100_000);
 assert.equal(result.record.sale_pct_declared, 30);
 assert.equal(new URL(result.record.aff_link).searchParams.get('url'), result.record.url);
 assert.equal(new URL(result.record.url).searchParams.get('spid'), '1011');
 assert.equal(result.record.source.provider, 'TIKI_PUBLIC_CATEGORY_API');
 const apiV2Row = {...row(18, 70_000, 0), original_price: 100_000};
 assert.equal(normalizeTikiListing(apiV2Row, {observedAt: new Date(NOW).toISOString()}).record.price_original, 100_000,
  'API v2 cung cấp original_price thay cho list_price trên danh sách sản phẩm');
});

test('Tiki listing: thiếu giá, giá bằng/nhỉnh hơn list_price, giảm dưới 30% hoặc trên 90%, hết hàng -> loại', () => {
 const normalize = value => normalizeTikiListing(value, {observedAt: new Date(NOW).toISOString()});
 assert.equal(normalize(row(12, 70_000, null)).held, 'PRICE_MISSING');
 assert.equal(normalize(row(13, 100_000, 100_000)).held, 'NO_REAL_DISCOUNT');
 assert.equal(normalize(row(14, 101_000, 100_000)).held, 'NO_REAL_DISCOUNT');
 assert.equal(normalize(row(15, 71_000, 100_000)).held, 'DISCOUNT_BELOW_THRESHOLD');
 assert.equal(normalize(row(16, 9_000, 100_000)).held, 'DISCOUNT_ABOVE_THRESHOLD');
 assert.equal(normalize(row(17, 70_000, 100_000, {availability: 0})).held, 'AVAILABILITY_UNCONFIRMED');
});

test('Tiki pages: đọc đủ total theo last_page kể cả trang cuối ngắn; dòng lỗi không dừng phần còn lại', async () => {
 let calls = 0;
 const fetchImpl = async url => {
  calls++;
  if (new URL(url).href === TIKI_CATEGORIES_API) return response({data: [category]});
  const page = Number(new URL(url).searchParams.get('page'));
  return response(pager(page, page === 1 ? [row(21), {id: 22}] : [row(23, 60_000, 100_000)], 2));
 };
 const result = await scanTikiPublicDeals({fetchImpl, wait: async () => {}, pauseMs: 0, now: NOW});
 assert.equal(calls, 3);
 assert.equal(result.pages, 2);
 assert.equal(result.pages_expected, 2);
 assert.equal(result.rows, 3);
 assert.deepEqual(result.items.map(item => item.product_id), ['23', '21']);
 assert.equal(result.held.TITLE_INVALID, 1);
 assert.equal(result.clickable_links, 2);
});

test('wiring: nguồn Tiki công khai vào at-deep-deals và đạt 100 giá thật kèm link bấm', async () => {
 const products = Array.from({length: 100}, (_, index) => row(index + 100, 70_000, 100_000));
 const byPage = {1: products.slice(0, 40), 2: products.slice(40, 80), 3: products.slice(80)};
 const scan = await scanTikiPublicDeals({fetchImpl: fetchFor(byPage), wait: async () => {}, pauseMs: 0, now: NOW, clock: () => NOW});
 const tikiConfig = PLATFORM_CONFIGS.find(item => item.platform === 'tiki');
 assert.deepEqual(tikiConfig.files, ['tiki-public.json']);
 const deep = collectAtDeepDeals({'tiki-public.json': {schema: scan.schema, at: scan.at, items: scan.items}}, {now: NOW});
 assert.ok(deep.counts.by_platform.tiki >= 100);
 assert.equal(deep.platforms.tiki.target_min_met, true);
 assert.ok(deep.records.filter(item => item.platform === 'tiki').every(item => item.aff_link && item.price_original > item.price_vnd));
});

test('Tiki pagination: sai số trang hoặc total thay giữa vòng -> lỗi, không trả scan chưa đầy', async () => {
 const fetchImpl = async url => {
  const parsed = new URL(url);
  if (parsed.href === TIKI_CATEGORIES_API) return response({data: [category]});
  const page = Number(parsed.searchParams.get('page'));
  return response(pager(page, [row(31)], page === 1 ? 2 : 3));
 };
 await assert.rejects(scanTikiPublicDeals({fetchImpl, wait: async () => {}, pauseMs: 0, now: NOW}), /TIKI_PUBLIC_PAGINATION_INVALID/);
});

test('Tiki block/captcha: dừng ngay và giữ nguyên scan đã có', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'tiki-public-'));
 const outFile = join(dir, 'tiki-public.json');
 try {
  await writeFile(outFile, 'previous\n');
  let calls = 0;
  const fetchImpl = async url => {
   calls++;
   if (new URL(url).href === TIKI_CATEGORIES_API) return response({data: [category]});
   return {status: 429, headers: {get: () => 'text/html'}, json: async () => ({})};
  };
  await assert.rejects(runTikiPublicDealsJob({outFile, fetchImpl, wait: async () => {}, pauseMs: 0, now: NOW}), /TIKI_PUBLIC_BLOCKED_429/);
  assert.equal(calls, 2);
  assert.equal(await readFile(outFile, 'utf8'), 'previous\n');
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('Tiki không có deal thật: trả số đo nhưng không ghi đè scan tốt bằng mảng rỗng', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'tiki-public-empty-'));
 const outFile = join(dir, 'tiki-public.json');
 try {
  await writeFile(outFile, 'previous\n');
  const fetchImpl = async url => {
   if (new URL(url).href === TIKI_CATEGORIES_API) return response({data: [category]});
   return response(pager(1, [row(51, 100_000, 100_000)], 1));
  };
  const result = await runTikiPublicDealsJob({outFile, fetchImpl, wait: async () => {}, pauseMs: 0, now: NOW});
  assert.equal(result.rows, 1);
  assert.equal(result.deep30, 0);
  assert.equal(result.target_min_met, false);
  assert.equal(await readFile(outFile, 'utf8'), 'previous\n');
 } finally { await rm(dir, {recursive: true, force: true}); }
});
