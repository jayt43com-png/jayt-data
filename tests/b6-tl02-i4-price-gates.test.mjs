import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
 resolveDealSourceUrl,
 makeLiveDealMulti,
 evaluatePriceHistoryCoverage,
 canClaimLowestPriceHistory,
 stripUnprovenLowestPriceClaims,
 dealHeat
} from '../scripts/export-studio-bundle.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';

const VALID_ROUTE = {
 goPath: '/go/snapshot-0123456789abcdef01234567',
 aff_link: 'https://go.isclix.com/deep_link/v6/5678?url=https%3A%2F%2Ftiki.vn%2Fp-999.html',
 destination_url: 'https://tiki.vn/p-999.html'
};

test('TL-02 resolveDealSourceUrl (duong tinh): lay dung link trang san goc cho ca 5 san', () => {
 assert.equal(
  resolveDealSourceUrl({product_url: 'https://tiki.vn/sach-hay-p123.html'}, 'tiki'),
  'https://tiki.vn/sach-hay-p123.html'
 );
 assert.equal(
  resolveDealSourceUrl({source: {url: 'https://cellphones.com.vn/tai-nghe.html'}}, 'cellphones'),
  'https://cellphones.com.vn/tai-nghe.html'
 );
 assert.equal(
  resolveDealSourceUrl({marketplaceEvidence: {sourceUrl: 'https://shopee.vn/item-i.1.2'}}, 'shopee'),
  'https://shopee.vn/item-i.1.2'
 );
 assert.equal(
  resolveDealSourceUrl({discountEvidence: {source_url: 'https://www.lazada.vn/products/p1.html'}}, 'lazada'),
  'https://www.lazada.vn/products/p1.html'
 );
 assert.equal(
  resolveDealSourceUrl({source_url: 'https://shop.tiktok.com/view/product/12345'}, 'tiktokshop'),
  'https://shop.tiktok.com/view/product/12345'
 );
 // Fallback qua route.destination_url, route.aff_link?url= va extra gate record
 assert.equal(
  resolveDealSourceUrl({}, 'tiki', VALID_ROUTE),
  'https://tiki.vn/p-999.html'
 );
 assert.equal(
  resolveDealSourceUrl({}, 'tiki', {aff_link: VALID_ROUTE.aff_link}),
  'https://tiki.vn/p-999.html'
 );
 assert.equal(
  resolveDealSourceUrl({}, 'cellphones', null, {product_url: 'https://cellphones.com.vn/sac-nhanh.html'}),
  'https://cellphones.com.vn/sac-nhanh.html'
 );
});

test('TL-02 resolveDealSourceUrl (am tinh): tu choi http, link trung gian, sai ten mien, san la', () => {
 assert.equal(resolveDealSourceUrl({product_url: 'http://tiki.vn/p1.html'}, 'tiki'), null);
 assert.equal(resolveDealSourceUrl({product_url: 'https://go.isclix.com/deep_link/v6/123'}, 'tiki'), null);
 assert.equal(resolveDealSourceUrl({product_url: 'https://tiki.vn/p1.html'}, 'cellphones'), null);
 assert.equal(resolveDealSourceUrl({product_url: 'https://eviltiki.vn/p1.html'}, 'tiki'), null);
 assert.equal(resolveDealSourceUrl({product_url: 'https://shopee.vn.evil.com/x'}, 'shopee'), null);
 assert.equal(resolveDealSourceUrl({product_url: 'javascript:alert(1)'}, 'tiki'), null);
 assert.equal(resolveDealSourceUrl({product_url: 'not-a-url'}, 'tiki'), null);
 assert.equal(resolveDealSourceUrl(null, 'tiki'), null);
 assert.equal(resolveDealSourceUrl({product_url: 'https://tiki.vn/p1.html'}, 'sendo'), null);
});

test('TL-02 resolveDealSourceUrl (bien): ten mien phu hop le va giu nguyen query', () => {
 assert.equal(
  resolveDealSourceUrl({sourceUrl: 'https://www.tiki.vn/p-1.html?spid=42'}, 'tiki'),
  'https://www.tiki.vn/p-1.html?spid=42'
 );
 assert.equal(
  resolveDealSourceUrl({url: 'https://m.shopee.vn/product/1/2?utm=a'}, 'shopee'),
  'https://m.shopee.vn/product/1/2?utm=a'
 );
 assert.equal(
  resolveDealSourceUrl({url: 'https://pages.lazada.vn/wow/gcp/route'}, 'lazada'),
  'https://pages.lazada.vn/wow/gcp/route'
 );
 assert.equal(
  resolveDealSourceUrl({url: 'https://vt.tiktok.com/ZSabc123/'}, 'tiktokshop'),
  'https://vt.tiktok.com/ZSabc123/'
 );
});

test('TL-02 makeLiveDealMulti: gan sourceUrl hop le cung gia gach ngang va bo sourceUrl sai', () => {
 const base = {
  id: 'tiki:tiki.vn:1001',
  platformKey: 'tiki',
  name: 'Bình giữ nhiệt LocknLock 500ml',
  category: 'Gia dụng',
  priceVnd: 249000,
  listingPriceVnd: 399000,
  discountRate: 38,
  route: VALID_ROUTE,
  localImagePath: '/assets/deals/tiki-1001.webp',
  observedAtIso: '2026-12-02T10:00:00.000Z',
  sourceUpdatedAtIso: '2026-12-02T09:30:00.000Z'
 };
 const ok = makeLiveDealMulti({...base, sourceUrl: 'https://tiki.vn/binh-giu-nhiet-p1001.html'});
 assert.equal(ok.sourceUrl, 'https://tiki.vn/binh-giu-nhiet-p1001.html');
 assert.equal(ok.listingPriceVnd, 399000);
 assert.equal(ok.priceVnd, 249000);

 // Âm tính: truyền link http hoặc sai sàn -> không ghi sourceUrl
 const badRoute = {goPath: VALID_ROUTE.goPath, aff_link: 'https://go.isclix.com/deep_link/v6/5678', destination_url: 'http://tiki.vn/p1.html'};
 const dropped = makeLiveDealMulti({...base, route: badRoute, sourceUrl: 'https://shopee.vn/wrong-host'});
 assert.equal('sourceUrl' in dropped, false);
});

test('TL-02 schema site-snapshot-v1: source.url hop le dat, http hoac truong la bi chan', async () => {
 const schema = JSON.parse(await readFile(new URL('../config/site-snapshot-v1.schema.json', import.meta.url), 'utf8'));
 const sourceDef = schema.$defs.source;
 assert.ok(sourceDef.properties.url, 'source schema phai khai bao truong url');

 const validSource = {
  label: 'tiki.vn',
  checkedAt: '2026-12-02T10:00:00.000Z',
  goPath: '/go/snapshot-0123456789abcdef01234567',
  url: 'https://tiki.vn/sach-hay-p123.html'
 };
 assert.deepEqual(schemaErrors(validSource, sourceDef, schema, 'source'), []);

 // Không có url vẫn hợp lệ (tương thích ngược)
 const {url: _unused, ...noUrl} = validSource;
 assert.deepEqual(schemaErrors(noUrl, sourceDef, schema, 'source'), []);

 // Âm tính: http:// không qua pattern https://
 const httpErrs = schemaErrors({...validSource, url: 'http://tiki.vn/p1.html'}, sourceDef, schema, 'source');
 assert.ok(httpErrs.length > 0);

 // Âm tính: additionalProperties vẫn false
 const extraErrs = schemaErrors({...validSource, bogusField: 1}, sourceDef, schema, 'source');
 assert.ok(extraErrs.length > 0);
});

test('I4 evaluatePriceHistoryCoverage: 100% >= 7 ngay dat; 90/391 hoac rong bi chan; bien 6 vs 7 ngay', () => {
 const ready = evaluatePriceHistoryCoverage([
  {id: 'a', price_history_summary: {days_observed: 7}},
  {id: 'b', price_history_summary: {days_observed: 30}}
 ], 7);
 assert.deepEqual(ready, {total: 2, days7: 2, allReady: true});

 const partial = evaluatePriceHistoryCoverage([
  ...Array.from({length: 90}, (_, i) => ({id: `ok-${i}`, price_history_summary: {days_observed: 10}})),
  ...Array.from({length: 301}, (_, i) => ({id: `short-${i}`, price_history_summary: {days_observed: 6}}))
 ], 7);
 assert.deepEqual(partial, {total: 391, days7: 90, allReady: false});

 // Biên: 1 mục đúng 6 ngày -> allReady phải false
 const edge6 = evaluatePriceHistoryCoverage([
  {id: 'a', price_history_summary: {days_observed: 7}},
  {id: 'b', price_history_summary: {days_observed: 6}}
 ], 7);
 assert.deepEqual(edge6, {total: 2, days7: 1, allReady: false});

 // Âm tính: rỗng / null
 assert.deepEqual(evaluatePriceHistoryCoverage([], 7), {total: 0, days7: 0, allReady: false});
 assert.deepEqual(evaluatePriceHistoryCoverage(null, 7), {total: 0, days7: 0, allReady: false});
});

test('I4 canClaimLowestPriceHistory: chan khi danh muc chua du 7 ngay; tach bien 6/7/29/30 ngay va gia == min vs min+1', () => {
 const readyCov = {total: 10, days7: 10, allReady: true};
 const incompleteCov = {total: 391, days7: 90, allReady: false};

 // Dương tính: đủ 30 ngày & giá bằng đáy
 assert.deepEqual(
  canClaimLowestPriceHistory({priceVnd: 100000, priceMin30dVnd: 100000, priceHistoryDays: 30}, readyCov),
  {allowed: true, allowed30d: true, days: 30, reason: 'OK_30D'}
 );

 // Dương tính + biên: đủ 7..29 ngày -> chỉ được nói N ngày, KHÔNG được nói 30 ngày
 assert.deepEqual(
  canClaimLowestPriceHistory({priceVnd: 99000, priceMin30dVnd: 100000, priceHistoryDays: 7}, readyCov),
  {allowed: true, allowed30d: false, days: 7, reason: 'OK_NDAYS'}
 );
 assert.deepEqual(
  canClaimLowestPriceHistory({priceVnd: 100000, priceMin30dVnd: 100000, priceHistoryDays: 29}, readyCov),
  {allowed: true, allowed30d: false, days: 29, reason: 'OK_NDAYS'}
 );

 // Biên âm tính: 6 ngày -> chặn
 assert.equal(
  canClaimLowestPriceHistory({priceVnd: 100000, priceMin30dVnd: 100000, priceHistoryDays: 6}, readyCov).allowed,
  false
 );

 // Biên âm tính: giá cao hơn đáy 1đ -> chặn
 assert.equal(
  canClaimLowestPriceHistory({priceVnd: 100001, priceMin30dVnd: 100000, priceHistoryDays: 30}, readyCov).allowed,
  false
 );

 // Âm tính: danh mục chưa đủ 100% 7 ngày -> chặn kể cả món có 45 ngày
 assert.deepEqual(
  canClaimLowestPriceHistory({priceVnd: 100000, priceMin30dVnd: 100000, priceHistoryDays: 45}, incompleteCov),
  {allowed: false, allowed30d: false, days: 0, reason: 'CATALOG_HISTORY_INCOMPLETE'}
 );

 // Âm tính: thiếu giá / giá <= 0 / NaN / row null
 assert.equal(canClaimLowestPriceHistory({priceVnd: 0, priceMin30dVnd: 100000, priceHistoryDays: 30}, readyCov).allowed, false);
 assert.equal(canClaimLowestPriceHistory({priceVnd: 100000, priceMin30dVnd: NaN, priceHistoryDays: 30}, readyCov).allowed, false);
 assert.equal(canClaimLowestPriceHistory(null, readyCov).allowed, false);
});

test('I4 stripUnprovenLowestPriceClaims: go sach tuyen bo chua du chung cu, giu nguyen nhan khac va giu khi du 30 ngay', () => {
 const snapIncomplete = {
  productDetails: [
   {id: 'd1', price_history_summary: {days_observed: 30}},
   {id: 'd2', price_history_summary: {days_observed: 3}}
  ],
  shelves: [{
   id: 'deals',
   items: [
    {id: 'd1', priceVnd: 100000, price_min_30d: 100000, price_history_days: 30, priceIntegrityBadge: 'Đúng giá đáy 30 ngày'},
    {id: 'd2', priceVnd: 120000, price_min_30d: 110000, price_history_days: 10, priceIntegrityBadge: 'Rẻ hơn trung bình tháng 50.000đ'}
   ]
  }]
 };
 const liveIncomplete = [
  {id: 'd1', priceVnd: 100000, priceMin30dVnd: 100000, priceHistoryDays: 30, priceIntegrityBadge: 'Đúng giá đáy 30 ngày', atLowest30d: true},
  {id: 'd3', priceVnd: 100000, priceMin30dVnd: 100000, priceHistoryDays: 13, atLowestInDays: true, lowestHistoryDays: 13, priceIntegrityBadge: 'Thấp nhất 13 ngày'}
 ];

 const res = stripUnprovenLowestPriceClaims(snapIncomplete, liveIncomplete);
 assert.equal(res.coverage.allReady, false);
 assert.equal(res.strippedShelfBadges, 1);
 assert.equal(res.strippedLiveBadges, 2);
 assert.equal(res.strippedLiveLowest, 1);
 assert.equal('priceIntegrityBadge' in snapIncomplete.shelves[0].items[0], false);
 assert.equal(snapIncomplete.shelves[0].items[1].priceIntegrityBadge, 'Rẻ hơn trung bình tháng 50.000đ');
 assert.equal('atLowest30d' in liveIncomplete[0], false);
 assert.equal('priceIntegrityBadge' in liveIncomplete[0], false);
 assert.equal('atLowestInDays' in liveIncomplete[1], false);
 assert.equal('lowestHistoryDays' in liveIncomplete[1], false);
 assert.equal('priceIntegrityBadge' in liveIncomplete[1], false);

 // Dương tính: khi 100% productDetails >= 7 ngày và món đủ 30 ngày -> giữ nguyên; món mới 13 ngày -> vẫn gỡ "đáy 30 ngày"
 const snapReady = {
  productDetails: [
   {id: 'd1', price_history_summary: {days_observed: 30}},
   {id: 'd2', price_history_summary: {days_observed: 13}}
  ],
  shelves: [{
   id: 'deals',
   items: [
    {id: 'd1', priceVnd: 100000, price_min_30d: 100000, price_history_days: 30, priceIntegrityBadge: 'Đúng giá đáy 30 ngày'},
    {id: 'd2', priceVnd: 100000, price_min_30d: 100000, price_history_days: 13, priceIntegrityBadge: 'Đúng giá đáy 30 ngày'}
   ]
  }]
 };
 const liveReady = [
  {id: 'd1', priceVnd: 100000, priceMin30dVnd: 100000, priceHistoryDays: 30, atLowest30d: true, priceIntegrityBadge: 'Đúng giá đáy 30 ngày'},
  {id: 'd2', priceVnd: 100000, priceMin30dVnd: 100000, priceHistoryDays: 13, atLowestInDays: true, lowestHistoryDays: 13}
 ];
 const resReady = stripUnprovenLowestPriceClaims(snapReady, liveReady);
 assert.equal(resReady.coverage.allReady, true);
 assert.equal(snapReady.shelves[0].items[0].priceIntegrityBadge, 'Đúng giá đáy 30 ngày');
 assert.equal('priceIntegrityBadge' in snapReady.shelves[0].items[1], false);
 assert.equal(liveReady[0].atLowest30d, true);
 assert.equal(liveReady[1].atLowestInDays, true);
 assert.equal(liveReady[1].lowestHistoryDays, 13);
});

test('I4 dealHeat: phan biet Thap nhat 30 ngay voi Thap nhat N ngay va bo qua bien loi', () => {
 assert.deepEqual(
  dealHeat({discountRate: 35, atLowest30d: true}),
  {hotLevel: 'cuc-hot', hotWhy: ['Giảm 35%', 'Thấp nhất 30 ngày']}
 );
 assert.deepEqual(
  dealHeat({discountRate: 35, atLowestInDays: true, lowestHistoryDays: 13}),
  {hotLevel: 'cuc-hot', hotWhy: ['Giảm 35%', 'Thấp nhất 13 ngày']}
 );
 // Biên: lowestHistoryDays = 6 (< 7) hoặc 30 (>= 30) không tạo nhãn N ngày
 assert.deepEqual(dealHeat({discountRate: 35, atLowestInDays: true, lowestHistoryDays: 6}), {});
 assert.deepEqual(dealHeat({discountRate: 35, atLowestInDays: true, lowestHistoryDays: 30}), {});
});
