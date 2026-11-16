import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {join} from 'node:path';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {collectShopeeProducts, runShopeeProductJob} from '../scripts/shopee-product-job.mjs';
import {collectTikTokShopProducts, runTikTokShopFeedJob} from '../scripts/tiktokshop-feed-job.mjs';
import {collectLazadaProducts, parseLazAffiliateCsv, runLazadaFeedJob} from '../scripts/lazada-feed-job.mjs';
import {parseDealRow} from '../scripts/deal-feed-job.mjs';
import {collectFeed, csvRows} from '../scripts/price-feed-job.mjs';
import {listPriceEvidence, priceObservationsFor} from '../lib/list-price-evidence.mjs';
import {appendFeedPriceHistory, readFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {selectDeals} from '../scripts/deal-selector.mjs';
import {runFinalPriceJob} from '../scripts/final-price-job.mjs';
import {feedPriceEvidence} from '../lib/feed-price-evidence.mjs';

test('historical evidence: valid earlier observation and threshold -> available', () => {
 const base = {sale: 80, observedAt: '2026-11-07T04:00:00Z', historicalListing: 100, historicalObservedAt: '2026-11-06T04:00:00Z'};
 const evidence = feedPriceEvidence(base);
 assert.equal(evidence.discountEvidence.basis, 'HISTORICAL_SELF_OBSERVED');
 assert.equal(evidence.listingPrice, 100); assert.equal(evidence.salePrice, 80);
 for (const change of [{historicalObservedAt: undefined}, {historicalObservedAt: 'invalid'},
  {historicalObservedAt: '2026-11-08T04:00:00Z'}, {historicalListing: 99}, {historicalListing: 80}, {historicalListing: 0}])
  assert.equal(feedPriceEvidence({...base, ...change}).discountEvidenceState.reason, 'LISTING_PRICE_MISSING_OR_INVALID');
 for (let i = 0; i < 25; i++) assert.equal(feedPriceEvidence({...base, historicalListing: 99}).discountEvidence, null);
});

test('voucher evidence: valid code and discount -> available', () => {
 const base = {sale: 100, voucherDiscount: 20, voucherCode: 'SAVE'};
 const evidence = feedPriceEvidence(base);
 assert.equal(evidence.discountEvidence.basis, 'VOUCHER_VERIFIED');
 assert.equal(evidence.listingPrice, 100); assert.equal(evidence.salePrice, 80);
 for (const change of [{voucherCode: undefined}, {voucherCode: '  '}, {voucherDiscount: 0},
  {voucherDiscount: 100}, {voucherDiscount: 101}, {voucherDiscount: 1.5}])
  assert.equal(feedPriceEvidence({...base, ...change}).discountEvidenceState.reason, 'LISTING_PRICE_MISSING_OR_INVALID');
 assert.equal(feedPriceEvidence({...base, voucherDiscount: 99}).salePrice, 1);
 assert.equal(feedPriceEvidence({...base, range: true}).discountEvidenceState.reason, 'VARIANT_RANGE_NOT_SAME_LISTING');
 assert.equal(feedPriceEvidence({...base, listing: 200}).discountEvidence.basis, 'SAME_LISTING_SAME_OBSERVATION');
 for (let i = 0; i < 25; i++) assert.equal(feedPriceEvidence({...base, voucherCode: ''}).discountEvidence, null);
});

const fallbackInput = {sale: 80000, observedAt: '2026-11-07T04:00:00Z',
 sourceUpdatedAt: '2026-11-07T03:00:00Z', sourceKind: 'fixture', sourceUrl: 'https://example.test/fixture-item',
 historicalListing: 100000, historicalObservedAt: '2026-11-06T04:00:00Z'};
const heldFallback = (input, reason = 'LISTING_PRICE_MISSING_OR_INVALID') => {
 const result = feedPriceEvidence(input);
 assert.deepEqual(result.discountEvidenceState, {status: 'HELD', reason});
 assert.equal(result.listingPrice, null);
 assert.equal(result.salePrice, reason === 'VARIANT_RANGE_NOT_SAME_LISTING' || reason === 'SALE_PRICE_MISSING_OR_INVALID' ? null : input.sale);
 assert.equal(result.discountEvidence, null);
};

test('historical evidence: complete observation -> exact prices and source retained', () => {
 const result = feedPriceEvidence({...fallbackInput, historicalListing: '100000.00'});
 assert.deepEqual(result, {listingPrice: 100000, salePrice: 80000,
  discountEvidence: {basis: 'HISTORICAL_SELF_OBSERVED', listingPrice: 100000, salePrice: 80000,
   observedAt: fallbackInput.observedAt, source_updated_at: fallbackInput.sourceUpdatedAt,
   source_kind: 'fixture', source_url: fallbackInput.sourceUrl, historicalObservedAt: fallbackInput.historicalObservedAt},
  discountEvidenceState: {status: 'AVAILABLE', reason: null}});
});

test('historical evidence: missing or invalid amounts and times -> held with sale retained', () => {
 for (const historicalListing of [undefined, null, '', 0, -1, 1.5, '100,000', [100000],
  {toString: () => '100000'}, 100000n, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])
  heldFallback({...fallbackInput, historicalListing});
 for (const historicalObservedAt of [undefined, null, '', 'invalid', '0', '2026-02-30T04:00:00Z',
  '2026-11-06', '2026-11-06T04:00:00', '2026-11-06T04:00:00+14:01', '2026-11-08T04:00:00Z', 1793937600000])
  heldFallback({...fallbackInput, historicalObservedAt});
 for (const observedAt of [undefined, 'invalid', '2026-02-30T04:00:00Z', '2026-11-07T04:00:00'])
  heldFallback({...fallbackInput, observedAt});
});

test('historical evidence: 20 percent and safe integer boundaries -> exact comparison', () => {
 heldFallback({...fallbackInput, sale: 80001});
 heldFallback({...fallbackInput, historicalListing: 80000});
 assert.equal(feedPriceEvidence(fallbackInput).discountEvidenceState.status, 'AVAILABLE');
 const historicalListing = Number.MAX_SAFE_INTEGER, sale = Number(BigInt(historicalListing) * 80n / 100n);
 assert.equal(feedPriceEvidence({...fallbackInput, historicalListing, sale}).salePrice, sale);
 heldFallback({...fallbackInput, historicalListing, sale: sale + 1});
 const historicalObservedAt = '2026-11-07T10:59:59+07:00';
 assert.equal(feedPriceEvidence({...fallbackInput, historicalObservedAt}).discountEvidence.historicalObservedAt, historicalObservedAt);
 heldFallback({...fallbackInput, historicalObservedAt: '2026-11-07T11:00:00+07:00'});
 heldFallback({...fallbackInput, historicalObservedAt: '2026-11-07T04:00:00.001Z'});
});

test('historical evidence: batch of invalid anchors -> every result held without exceptions', () => {
 const results = Array.from({length: 256}, (_, i) => feedPriceEvidence({...fallbackInput,
  historicalListing: i % 2 ? [100000] : 99999}));
 assert.ok(results.every(result => result.discountEvidence === null && result.salePrice === 80000 &&
  result.discountEvidenceState.reason === 'LISTING_PRICE_MISSING_OR_INVALID'));
});

test('voucher evidence: verified amount and trimmed code -> exact net price and metadata', () => {
 const result = feedPriceEvidence({...fallbackInput, historicalListing: undefined, voucherDiscount: '10000.0', voucherCode: ' SAVE10 '});
 assert.deepEqual(result, {listingPrice: 80000, salePrice: 70000,
  discountEvidence: {basis: 'VOUCHER_VERIFIED', listingPrice: 80000, salePrice: 70000,
   observedAt: fallbackInput.observedAt, source_updated_at: fallbackInput.sourceUpdatedAt,
   source_kind: 'fixture', source_url: fallbackInput.sourceUrl, voucherCode: 'SAVE10', voucherDiscount: 10000},
  discountEvidenceState: {status: 'AVAILABLE', reason: null}});
});

test('voucher evidence: missing code or invalid amount -> held with original sale retained', () => {
 const base = {...fallbackInput, historicalListing: undefined, voucherDiscount: 10000, voucherCode: 'SAVE10'};
 for (const voucherCode of [undefined, null, '', ' \t\n ', 123, ['SAVE10'], {}]) heldFallback({...base, voucherCode});
 for (const voucherDiscount of [undefined, null, '', 0, -1, 1.5, '10,000', [10000],
  {toString: () => '10000'}, 10000n, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 80000, 80001])
  heldFallback({...base, voucherDiscount});
});

test('voucher evidence: smallest and largest positive net prices -> safe integer amounts', () => {
 const base = {...fallbackInput, historicalListing: undefined, voucherCode: 'SAVE'};
 assert.equal(feedPriceEvidence({...base, voucherDiscount: 1}).salePrice, 79999);
 assert.equal(feedPriceEvidence({...base, voucherDiscount: 79999}).salePrice, 1);
 heldFallback({...base, sale: 1, voucherDiscount: 1});
 const result = feedPriceEvidence({...base, sale: Number.MAX_SAFE_INTEGER, voucherDiscount: Number.MAX_SAFE_INTEGER - 1});
 assert.equal(result.listingPrice, Number.MAX_SAFE_INTEGER);
 assert.equal(result.salePrice, 1);
});

test('voucher evidence: batch of invalid vouchers -> every result held without exceptions', () => {
 const results = Array.from({length: 256}, (_, i) => feedPriceEvidence({...fallbackInput,
  historicalListing: undefined, voucherDiscount: i % 2 ? 80000 : [10000], voucherCode: 'SAVE'}));
 assert.ok(results.every(result => result.discountEvidence === null && result.salePrice === 80000 &&
  result.discountEvidenceState.reason === 'LISTING_PRICE_MISSING_OR_INVALID'));
});

test('evidence priority: listing then history then voucher -> original basis and held reasons preserved', () => {
 const base = {...fallbackInput, voucherDiscount: 10000, voucherCode: 'SAVE'};
 assert.equal(feedPriceEvidence({...base, listing: 90000}).discountEvidence.basis, 'SAME_LISTING_SAME_OBSERVATION');
 assert.equal(feedPriceEvidence(base).discountEvidence.basis, 'HISTORICAL_SELF_OBSERVED');
 assert.equal(feedPriceEvidence({...base, historicalListing: 99999}).discountEvidence.basis, 'VOUCHER_VERIFIED');
 assert.equal(feedPriceEvidence({...base, historicalObservedAt: undefined}).discountEvidence.basis, 'VOUCHER_VERIFIED');
 for (const listing of [80000, 79999]) heldFallback({...base, listing}, 'NO_HIGHER_LISTING_PRICE');
 heldFallback({...base, range: true}, 'VARIANT_RANGE_NOT_SAME_LISTING');
 for (const sale of [undefined, null, 0, -1, 1.5]) heldFallback({...base, sale}, 'SALE_PRICE_MISSING_OR_INVALID');
 heldFallback({sale: 80000});
});

test('fallback contracts: mutated threshold, date and voucher guards -> assertions catch defects', async () => {
 const source = await readFile(new URL('../lib/feed-price-evidence.mjs', import.meta.url), 'utf8');
 for (const [before, after, verify] of [
  ['MIN_HISTORICAL_DISCOUNT_PERCENT = 20', 'MIN_HISTORICAL_DISCOUNT_PERCENT = 19', fn => assert.equal(fn({...fallbackInput, sale: 80001}).discountEvidence, null)],
  ['instant(historicalObservedAt)', 'Date.parse(historicalObservedAt)', fn => assert.equal(fn({...fallbackInput, historicalObservedAt: '2026-02-30T04:00:00Z'}).discountEvidence, null)],
  ['discount < salePrice', 'discount <= salePrice', fn => assert.equal(fn({sale: 10, voucherDiscount: 10, voucherCode: 'SAVE'}).discountEvidenceState.reason, 'LISTING_PRICE_MISSING_OR_INVALID')],
  ["(typeof value === 'number' || typeof value === 'string') ?", 'true ?', fn => assert.equal(fn({...fallbackInput, historicalListing: [100000]}).discountEvidence, null)]
 ]) {
  const mutated = source.replace(before, after);
  assert.notEqual(mutated, source);
  const {feedPriceEvidence: copy} = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
  verify(feedPriceEvidence);
  assert.throws(() => verify(copy), assert.AssertionError);
 }
});

{
const evidenceInput = {sale: 80000, observedAt: '2026-11-07T04:00:00Z', sourceUpdatedAt: '2026-11-07T04:00:00Z',
 sourceUrl: 'https://example.test/item', sourceKind: 'FIXTURE_FEED'};
test('bằng chứng: giá cùng lần quan sát -> giữ basis cũ', () => {
 const result = feedPriceEvidence({...evidenceInput, listing: 100000});
 assert.equal(result.discountEvidence.basis, 'SAME_LISTING_SAME_OBSERVATION');
 assert.equal(result.listingPrice, 100000); assert.equal(result.salePrice, 80000);
});
test('lịch sử: giảm đúng ngưỡng -> bằng chứng tự quan sát', () => {
 const result = feedPriceEvidence({...evidenceInput, historicalListing: 100000, historicalObservedAt: '2026-11-06T04:00:00Z'});
 assert.equal(result.discountEvidence.basis, 'HISTORICAL_SELF_OBSERVED');
 assert.equal(result.discountEvidence.historicalObservedAt, '2026-11-06T04:00:00Z');
 assert.equal(result.listingPrice, 100000); assert.equal(result.salePrice, 80000);
});
test('lịch sử: thiếu giờ, giá thấp hơn hoặc chưa đạt ngưỡng -> giữ lại', () => {
 for (const input of [{historicalListing: 100000}, {historicalListing: 70000, historicalObservedAt: '2026-11-06T04:00:00Z'},
  {historicalListing: 99999, historicalObservedAt: '2026-11-06T04:00:00Z'},
  {historicalListing: 100000, historicalObservedAt: evidenceInput.observedAt}]) {
  assert.equal(feedPriceEvidence({...evidenceInput, ...input}).discountEvidenceState.reason, 'LISTING_PRICE_MISSING_OR_INVALID');
 }
});
test('voucher: mã và mức giảm hợp lệ -> bằng chứng và giá sau mã', () => {
 const result = feedPriceEvidence({...evidenceInput, voucherDiscount: 10000, voucherCode: 'SAVE'});
 assert.equal(result.discountEvidence.basis, 'VOUCHER_VERIFIED');
 assert.equal(result.listingPrice, 80000); assert.equal(result.salePrice, 70000);
 assert.equal(result.discountEvidence.voucherCode, 'SAVE');
});
test('voucher: thiếu mã hoặc giá sau mã không dương -> giữ lại', () => {
 for (const input of [{voucherDiscount: 10000}, {voucherDiscount: 80000, voucherCode: 'SAVE'},
  {voucherDiscount: 80001, voucherCode: 'SAVE'}, {voucherDiscount: 0, voucherCode: 'SAVE'}]) {
  assert.equal(feedPriceEvidence({...evidenceInput, ...input}).discountEvidenceState.reason, 'LISTING_PRICE_MISSING_OR_INVALID');
 }
});
test('bằng chứng: thiếu cả ba hoặc dải biến thể -> giữ lý do', () => {
 assert.equal(feedPriceEvidence(evidenceInput).discountEvidenceState.reason, 'LISTING_PRICE_MISSING_OR_INVALID');
 assert.equal(feedPriceEvidence({...evidenceInput, range: true, voucherDiscount: 1, voucherCode: 'SAVE'}).discountEvidenceState.reason, 'VARIANT_RANGE_NOT_SAME_LISTING');
 assert.equal(feedPriceEvidence({...evidenceInput, sale: 0, voucherDiscount: 1, voucherCode: 'SAVE'}).discountEvidenceState.reason, 'SALE_PRICE_MISSING_OR_INVALID');
});

const heldFallback = result => {
 assert.deepEqual(result.discountEvidenceState, {status: 'HELD', reason: 'LISTING_PRICE_MISSING_OR_INVALID'});
 assert.equal(result.discountEvidence, null);
 assert.equal(result.listingPrice, null);
 assert.equal(result.salePrice, evidenceInput.sale);
};
test('lịch sử: thiếu giá hoặc giờ sai, bằng hiện tại, tương lai -> giữ giá bán và lý do', () => {
 for (const input of [{historicalObservedAt: '2026-11-06T04:00:00Z'},
  ...[undefined, null, '', 'invalid', evidenceInput.observedAt, '2026-11-08T04:00:00Z']
   .map(historicalObservedAt => ({historicalListing: 100000, historicalObservedAt}))]) {
  heldFallback(feedPriceEvidence({...evidenceInput, ...input}));
 }
 for (const observedAt of [undefined, '', 'invalid']) {
  heldFallback(feedPriceEvidence({...evidenceInput, observedAt, historicalListing: 100000,
   historicalObservedAt: '2026-11-06T04:00:00Z'}));
 }
});
test('lịch sử: giảm dưới, đúng và trên 20 phần trăm -> chỉ nhận từ ngưỡng', () => {
 const history = {historicalListing: 100000, historicalObservedAt: '2026-11-06T04:00:00Z'};
 heldFallback(feedPriceEvidence({...evidenceInput, ...history, historicalListing: 99999}));
 for (const sale of [80000, 79999]) {
  const result = feedPriceEvidence({...evidenceInput, ...history, sale});
  assert.deepEqual(result.discountEvidenceState, {status: 'AVAILABLE', reason: null});
  assert.deepEqual(result.discountEvidence, {basis: 'HISTORICAL_SELF_OBSERVED', listingPrice: 100000, salePrice: sale,
   observedAt: evidenceInput.observedAt, source_updated_at: evidenceInput.sourceUpdatedAt,
   source_kind: evidenceInput.sourceKind, source_url: evidenceInput.sourceUrl,
   historicalObservedAt: history.historicalObservedAt});
 }
 const result = feedPriceEvidence({...evidenceInput, historicalListing: Number.MAX_SAFE_INTEGER,
  historicalObservedAt: history.historicalObservedAt, sale: 1});
 assert.equal(result.listingPrice, Number.MAX_SAFE_INTEGER);
 assert.equal(result.salePrice, 1);
});
test('voucher: thiếu mức giảm, mã trắng hoặc sai kiểu -> giữ giá bán và lý do', () => {
 for (const input of [{voucherCode: 'SAVE'}, ...[null, '', '  ', 123, [], {}]
  .map(voucherCode => ({voucherDiscount: 10000, voucherCode}))]) {
  heldFallback(feedPriceEvidence({...evidenceInput, ...input}));
 }
});
test('voucher: giảm một đồng hoặc còn một đồng -> giữ đúng số và nguồn', () => {
 for (const voucherDiscount of [1, 79999]) {
  const result = feedPriceEvidence({...evidenceInput, voucherDiscount, voucherCode: '  MÃ,TIẾT-KIỆM  '});
  assert.deepEqual(result.discountEvidenceState, {status: 'AVAILABLE', reason: null});
  assert.equal(result.listingPrice, 80000);
  assert.equal(result.salePrice, 80000 - voucherDiscount);
  assert.deepEqual(result.discountEvidence, {basis: 'VOUCHER_VERIFIED', listingPrice: 80000,
   salePrice: 80000 - voucherDiscount, observedAt: evidenceInput.observedAt,
   source_updated_at: evidenceInput.sourceUpdatedAt, source_kind: evidenceInput.sourceKind,
   source_url: evidenceInput.sourceUrl, voucherDiscount, voucherCode: 'MÃ,TIẾT-KIỆM'});
 }
});
test('bằng chứng: giá niêm yết hiện tại ưu tiên và không bị nguồn dự phòng ghi đè', () => {
 const fallback = {historicalListing: 100000, historicalObservedAt: '2026-11-06T04:00:00Z',
  voucherDiscount: 10000, voucherCode: 'SAVE'};
 const result = feedPriceEvidence({...evidenceInput, ...fallback, listing: 90000});
 assert.equal(result.discountEvidence.basis, 'SAME_LISTING_SAME_OBSERVATION');
 assert.equal(result.listingPrice, 90000); assert.equal(result.salePrice, 80000);
 for (const listing of [80000, 79999]) {
  const held = feedPriceEvidence({...evidenceInput, ...fallback, listing});
  assert.deepEqual(held.discountEvidenceState, {status: 'HELD', reason: 'NO_HIGHER_LISTING_PRICE'});
  assert.equal(held.discountEvidence, null); assert.equal(held.salePrice, 80000);
 }
 const historical = feedPriceEvidence({...evidenceInput, ...fallback});
 assert.equal(historical.discountEvidence.basis, 'HISTORICAL_SELF_OBSERVED');
 assert.equal(historical.salePrice, 80000);
 const voucher = feedPriceEvidence({...evidenceInput, ...fallback, historicalListing: 70000});
 assert.equal(voucher.discountEvidence.basis, 'VOUCHER_VERIFIED');
 assert.equal(voucher.salePrice, 70000);
 const range = feedPriceEvidence({...evidenceInput, ...fallback, range: true});
 assert.equal(range.salePrice, null); assert.equal(range.discountEvidence, null);
 assert.equal(range.discountEvidenceState.reason, 'VARIANT_RANGE_NOT_SAME_LISTING');
});
test('bằng chứng: nhiều đầu vào sai liên tiếp -> không làm mất kết quả hợp lệ tiếp theo', () => {
 const invalid = [undefined, null, '', '0', -1, 1.5, '1,000', [], {}, Number.MAX_SAFE_INTEGER + 1];
 for (let index = 0; index < 20; index++) {
  const value = invalid[index % invalid.length];
  heldFallback(feedPriceEvidence({...evidenceInput, historicalListing: value, historicalObservedAt: '2026-11-06T04:00:00Z'}));
  heldFallback(feedPriceEvidence({...evidenceInput, voucherDiscount: value, voucherCode: 'SAVE'}));
 }
 const result = feedPriceEvidence({...evidenceInput, voucherDiscount: '10000.00', voucherCode: 'SAVE'});
 assert.equal(result.salePrice, 70000);
 assert.equal(result.discountEvidence.voucherDiscount, 10000);
 assert.equal(result.discountEvidence.basis, 'VOUCHER_VERIFIED');
});
test('bằng chứng: cố làm sai ngưỡng lịch sử và biên giá sau mã -> hợp đồng bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/feed-price-evidence.mjs', import.meta.url), 'utf8');
 for (const [before, after, verify] of [
  ['MIN_HISTORICAL_DISCOUNT_PERCENT = 20', 'MIN_HISTORICAL_DISCOUNT_PERCENT = 19', fn =>
   heldFallback(fn({...evidenceInput, historicalListing: 99999, historicalObservedAt: '2026-11-06T04:00:00Z'}))],
  ['discount < salePrice', 'discount <= salePrice', fn =>
   heldFallback(fn({...evidenceInput, voucherDiscount: 80000, voucherCode: 'SAVE'}))]
 ]) {
  verify(feedPriceEvidence);
  const mutated = source.replace(before, after);
  assert.notEqual(mutated, source);
  const {feedPriceEvidence: copy} = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
  assert.throws(() => verify(copy), assert.AssertionError);
 }
});

}

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const load = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8'));
const now = Date.parse('2026-11-07T04:00:00Z');
const shopee = await load('fixtures/at-datafeed-shopee.sample.json');
const tiktok = await load('fixtures/tiktokshop-product-feeds.sample.json');
const lazada = await load('fixtures/at-datafeed-lazada.sample.json');
const config = {...permissions, lazada_at_approved: true};
const runShopee = row => collectShopeeProducts({...shopee, data: [row]}, {now}).records[0];
const runTikTok = row => collectTikTokShopProducts({...tiktok, data: [row]}, {now}).records[0];
const runLazada = row => collectLazadaProducts({accessTrade: {...lazada, data: [row]}}, {now, config}).records[0];

for (const [platform, seed, run, field] of [
 ['shopee', shopee.data[0], runShopee, 'price'],
 ['tiktokshop', tiktok.data[0], runTikTok, 'original_price'],
 ['lazada', lazada.data[0], runLazada, 'price']
]) test(platform + ': same row prices prove a discount; absent listing never does', () => {
 const record = run(seed);
 assert.equal(record.discountEvidence.basis, 'SAME_LISTING_SAME_OBSERVATION');
 assert.equal(listPriceEvidence(record, {now}).status, 'AVAILABLE');
 assert.equal(record.discountEvidence.observedAt, record.observedAt);
 const missing = {...seed}; delete missing[field];
 const held = run(missing);
 assert.ok(held, 'missing listing keeps the valid sale and affiliate action');
 assert.equal(held.discountEvidence, null);
 assert.equal(held.discountEvidenceState.reason, 'LISTING_PRICE_MISSING_OR_INVALID');
 assert.equal(listPriceEvidence(held, {now}).status, 'HELD');
 assert.equal(held.aff_link, record.aff_link);
 assert.equal(listPriceEvidence({...record, observedAt: new Date(now).toISOString()}, {now}).status, 'HELD');
});

test('TikTok ranges, Shopee zero-sale and LazAffiliate price-only rows cannot invent discounts', async () => {
 const range = runTikTok({...tiktok.data[0], priceMin: 99000, priceMax: 120000});
 assert.equal(range.salePrice, null); assert.equal(range.discountEvidence, null);
 assert.equal(range.discountEvidenceState.reason, 'VARIANT_RANGE_NOT_SAME_LISTING');
 const zero = collectShopeeProducts({...shopee, data: [{...shopee.data[0], discount: 0}]}, {now});
 assert.equal(zero.records.length, 0); assert.equal(zero.held[0].reason, 'NO_SALE_PRICE');
 const csv = await readFile(new URL('../fixtures/lazaffiliate-export.sample.csv', import.meta.url), 'utf8');
 const row = parseLazAffiliateCsv(csv)[0];
 const result = collectLazadaProducts({lazaffiliate: {fixtureOnly: true, data: [row]}}, {now});
 assert.equal(result.records[0].discountEvidence, null);
 assert.equal(result.records[0].discountEvidenceState.reason, 'LISTING_PRICE_MISSING_OR_INVALID');
});

const commerce = await load('test/fixtures/commerce-sample.json');
const captured = commerce.liveDeals.filter(row => row.domain === 'cellphones.com.vn');
const rawCellphone = row => {
 const vn = new Date(Date.parse(row.sourceUpdatedAt) + 7 * 3600000).toISOString();
 return {domain: row.domain, product_id: row.id.slice(row.domain.length + 1), merchant: row.merchant,
  name: row.name, cate: row.category, price: row.listingPriceVnd, discount: row.priceVnd,
  discount_rate: row.discountRate / 100, aff_link: row.affiliateUrl, image: row.image,
  update_time: `${vn.slice(8, 10)}-${vn.slice(5, 7)}-${vn.slice(0, 4)}${vn.slice(10, 19)}`};
};
test('CellphoneS: three captured historical rows retain evidence only at their real observation time', () => {
 assert.equal(captured.length, 3);
 for (const row of captured) {
  const at = Date.parse(row.observedAt), raw = rawCellphone(row);
  const {record} = parseDealRow(raw, row.domain, [], at);
  assert.equal(record.salePrice, row.priceVnd); assert.equal(record.listingPrice, row.listingPriceVnd);
  assert.equal(listPriceEvidence(record, {now: at}).status, 'AVAILABLE');
  assert.equal(listPriceEvidence(record, {now}).status, 'HELD');
  assert.equal(parseDealRow({...raw, price: undefined}, row.domain, [], at).held, 'PRICE_INVALID');
  assert.equal(parseDealRow({...raw, discount: 0}, row.domain, [], at).held, 'NO_SALE_PRICE');
  const reference = parseDealRow({...raw, discount: 0}, row.domain, [], at, true).record;
  assert.equal(reference.discountEvidence, null);
 }
});

test('Tiki CSV: keeps both prices with source time; rejects a missing listing', async () => {
 const text = await readFile(new URL('../test/fixtures/price-feed.csv', import.meta.url), 'utf8');
 const spids = await load('test/fixtures/price-feed-spids.json');
 const options = {spids, lastModified: new Date(now - 3600000).toUTCString(), previousRows: 1, now: () => now};
 const result = await collectFeed(Readable.from([Buffer.from(text)]), options);
 assert.ok(result.items.every(row => row.salePrice === row.price_vnd));
 assert.ok(result.items.some(row => listPriceEvidence(row, {now}).status === 'AVAILABLE'));
 assert.equal(result.items.filter(row => listPriceEvidence(row, {now}).status === 'AVAILABLE').length, 4);
 const rows = [];
 for await (const row of csvRows(Readable.from([Buffer.from(text)]))) rows.push(row);
 const bad = rows.map((row, index) => row.map((value, column) => '"' +
  (index && column === 3 ? '' : value).replaceAll('"', '""') + '"').join(',')).join('\n');
 await assert.rejects(collectFeed(Readable.from([Buffer.from(bad)]), options), /FEED_PRICE_INVALID/);
});

test('sample counts are explicitly fixture-only and selector honesty-gate passes', t => {
 const batches = [collectShopeeProducts(shopee, {now}), collectTikTokShopProducts(tiktok, {now}),
  collectLazadaProducts({accessTrade: lazada}, {now, config})];
 const counts = Object.fromEntries(batches.map(batch => [batch.records[0].platform,
  batch.records.filter(row => listPriceEvidence(row, {now}).status === 'AVAILABLE').length]));
 assert.deepEqual(counts, {shopee: 1, tiktokshop: 6, lazada: 1});
 t.diagnostic('Synthetic fixtures only: ' + JSON.stringify(counts) + '; captured historical CellphoneS: 3, current: 0.');
 const result = selectDeals({batches}, {now, allowFixtures: true});
 assert.equal(result.honestyGate.status, 'PASS'); assert.equal(result.publication, 'HELD_FIXTURE');
 assert.equal(selectDeals({batches}, {now}).ranking.length, 0);
});

test('CellphoneS synthetic history sample cannot become a live observation', async () => {
 const directory = await mkdtemp(new URL('../.tmp-v2-270-fixture-', import.meta.url));
 try {
  const text = await readFile(new URL('../fixtures/price-history/cellphones.sample.jsonl', import.meta.url), 'utf8');
  const point = JSON.parse(text.trim());
  assert.equal(point.fixtureOnly, true);
  // Even a misplaced fixture in a live filename must be rejected.
  await writeFile(join(directory, 'cellphones.jsonl'), text);
  assert.deepEqual(await readFeedPriceHistory({directory, now: Date.parse(point.observed_at), minimumDays: 0}), []);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('offline fixtures stay excluded even when a simulated live feed omits its fixture flag', async () => {
 const directory = await mkdtemp(new URL('../.tmp-fixture-history-', import.meta.url));
 try {
  const seed = {...runShopee(shopee.data[0]), id: 'cellphones:123', platform: 'cellphones', fixtureOnly: false,
   product_url: 'https://cellphones.com.vn/offline-fixture-123.html', source_kind: 'ACCESSTRADE_DATAFEED'};
  await appendFeedPriceHistory([seed], {directory});
  const text = await readFile(join(directory, 'cellphones.fixture.jsonl'), 'utf8');
  const point = JSON.parse(text.trim());
  assert.equal(point.fixtureOnly, true);
  await writeFile(join(directory, 'cellphones.jsonl'), JSON.stringify({...point, fixtureOnly: false}) + '\n');
  assert.deepEqual(await readFeedPriceHistory({directory, now, minimumDays: 0}), []);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('unchanged prices append; replays, conflicts and fixtures cannot fake seven days', async () => {
 const directory = await mkdtemp(new URL('../.tmp-v2-270-history-', import.meta.url));
 try {
  const seed = {...runShopee(shopee.data[0]), fixtureOnly: false}; // synthetic history test, temporary only
  const day = 86400000, at = Date.parse(seed.observedAt);
  for (let index = 0; index < 7; index++) await appendFeedPriceHistory([{...seed,
   observedAt: new Date(at + index * day).toISOString()}], {directory});
  assert.deepEqual(await readFeedPriceHistory({directory, now: at + 6 * day}), []);
  const last = {...seed, observedAt: new Date(at + 7 * day).toISOString()};
  await appendFeedPriceHistory([last, last], {directory});
  await appendFeedPriceHistory([{...last, fixtureOnly: true}], {directory});
  const points = await readFeedPriceHistory({directory, now: at + 7 * day});
  assert.equal(points.length, 8);
  assert.equal(priceObservationsFor(seed, {priceObservations: points, now: at + 7 * day}).length, 8);
  const lines = (await readFile(join(directory, 'shopee.jsonl'), 'utf8')).trim().split('\n');
  assert.equal(lines.length, 8, 'V2-334 retains unchanged daily prices but deduplicates replayed item/day');
  await appendFeedPriceHistory([{...seed, observedPrice: seed.observedPrice + 1}], {directory});
  assert.deepEqual(await readFeedPriceHistory({directory, now: at + 7 * day}), [], 'conflicting first instant cannot establish a week');
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('three offline file runners append tagged captures without a network or D1 call', async () => {
 const directory = await mkdtemp(new URL('../.tmp-v2-270-runners-', import.meta.url));
 try {
  await runShopeeProductJob({feedFile: new URL('../fixtures/at-datafeed-shopee.sample.json', import.meta.url), csvFiles: [], now, historyDir: directory});
  await runTikTokShopFeedJob({feedFile: new URL('../fixtures/tiktokshop-product-feeds.sample.json', import.meta.url), now, historyDir: directory});
  await runLazadaFeedJob({csvFile: new URL('../fixtures/lazaffiliate-export.sample.csv', import.meta.url), now, historyDir: directory});
  for (const platform of ['shopee', 'tiktokshop', 'lazada']) {
   const points = (await readFile(join(directory, platform + '.fixture.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
   assert.ok(points.every(point => point.fixtureOnly && point.observed_at.startsWith('2026-11-07')));
  }
  assert.deepEqual(await readFeedPriceHistory({directory, now}), []);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('final-price runner consumes collected history only after a full week', async () => {
 const directory = await mkdtemp(new URL('../.tmp-v2-270-consumer-', import.meta.url));
 try {
  const seed = {...runShopee(shopee.data[0]), fixtureOnly: false};
  const day = 86400000, start = Date.parse(seed.observedAt), inputFile = join(directory, 'input.json');
  const current = index => {
   const observedAt = new Date(start + index * day).toISOString();
   return {...seed, observedAt, source_updated_at: observedAt,
    priceSource: {...seed.priceSource, observed_at: observedAt, source_updated_at: observedAt},
    discountEvidence: {...seed.discountEvidence, observedAt, source_updated_at: observedAt}};
  };
  for (let index = 0; index < 7; index++) await appendFeedPriceHistory([current(index)], {directory});
  await writeFile(inputFile, JSON.stringify({records: [current(6)]}));
  const before = await runFinalPriceJob({inputFile, historyDir: directory, now: start + 6 * day});
  assert.equal(JSON.parse(before.records[0].pdp_payload_json).decision.canClaimLowest, false);
  await appendFeedPriceHistory([current(7)], {directory});
  await writeFile(inputFile, JSON.stringify({records: [current(7)]}));
  const after = await runFinalPriceJob({inputFile, historyDir: directory, now: start + 7 * day});
  assert.equal(JSON.parse(after.records[0].pdp_payload_json).decision.canClaimLowest, true);
  assert.equal(after.honestyGate.status, 'PASS');
 } finally { await rm(directory, {recursive: true, force: true}); }
});

// Synthetic feed rows only: exercise the same normalization before selector ranking.
test('deal feed keeps source Mall/Official evidence through selector and honesty-gate for configured brands', async () => {
 const rules = await load('config/brand-safety-rules.json');
 const flags = [{is_mall: true}, {isMall: '1'}, {is_official: 1}, {isOfficial: 'true'},
  {is_official_shop: 'yes'}, {shop: {is_mall: true}}, {shop: {is_official: 1}}];
 for (const brand of Object.keys(rules.brands)) for (const flag of flags) {
  const raw = {...shopee.data[0], name: 'Tai nghe ' + brand, price: 500000, discount: 350000,
   discount_rate: 0.3, ...flag};
  const parsed = parseDealRow(raw, 'shopee.vn', [raw.cate], now);
  assert.ok(parsed.record, brand + ': ' + parsed.held);
  const row = {...parsed.record, id: 'shopee:' + raw.product_id, platform: 'shopee', merchant: undefined, fixtureOnly: true};
  const result = selectDeals({fixtureOnly: true, records: [row]}, {now, allowFixtures: true});
  assert.equal(result.ranking.length, 1, brand + ': ' + JSON.stringify(result.exclusions));
  assert.equal(result.honestyGate.status, 'PASS');
  for (const key of Object.keys(flag)) assert.deepEqual(row[key], flag[key]);
  const unsupported = {...raw, ...Object.fromEntries(Object.keys(flag).map(key => [key, key === 'shop' ? {} : false]))};
  assert.equal(parseDealRow(unsupported, 'shopee.vn', [raw.cate], now).held, 'BRAND_PRICE_REFERENCE_REQUIRED');
 }
});

test('deal feed retains same-model official price evidence without assuming Mall status', () => {
 const officialPriceEvidence = {brand: 'sony', model: 'offline-model', verified: true, is_official: true,
  source_url: 'https://example.test/official-price', floorPriceVnd: 500000, checked_at: new Date(now).toISOString()};
 const raw = {...shopee.data[0], name: 'Tai nghe Sony', model: 'offline-model', officialPriceEvidence,
  price: 500000, discount: 350000, discount_rate: 0.3};
 const parsed = parseDealRow(raw, 'shopee.vn', [raw.cate], now);
 assert.ok(parsed.record, parsed.held);
 const row = {...parsed.record, id: 'shopee:' + raw.product_id, platform: 'shopee', merchant: undefined, fixtureOnly: true};
 const result = selectDeals({fixtureOnly: true, records: [row]}, {now, allowFixtures: true});
 assert.equal(result.ranking.length, 1, JSON.stringify(result.exclusions));
 assert.equal(result.honestyGate.status, 'PASS');
 assert.equal(row.is_mall, undefined);
 assert.equal(selectDeals({fixtureOnly: true, records: [{...row, model: 'different-model'}]},
  {now, allowFixtures: true}).exclusions[0].reason, 'BRAND_PRICE_REFERENCE_REQUIRED');
});
