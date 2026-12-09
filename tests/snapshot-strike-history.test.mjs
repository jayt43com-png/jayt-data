import test from 'node:test'; import assert from 'node:assert/strict';
import {guardSnapshotStrike, snapshotStrikeItems, histKey, judgeStrike} from '../lib/strike-history-guard.mjs';

const now = Date.parse('2026-12-09T09:00:00Z');
const lock = () => ({id: 'tiki:tiki.vn:62_1454601', priceVnd: 338720, price_original: 584000, sale_pct_declared: 42, deal_tier: 'B',
  reason: 'Giảm 42% · tiết kiệm 245.280đ · kiểm chưa đầy 1 giờ trước',
  discountEvidence: {listingPrice: 584000, salePrice: 338720, basis: 'SAME_LISTING_SAME_OBSERVATION'}});
const snap = () => ({shelves: [{id: 'deals', items: [lock(), {id: 'shopee:shopee.vn:1_2', priceVnd: 90000, price_original: 200000}]}], hero: {items: [lock()]}});

test('Lock&Lock dung gia 338.720d tu 02/11: gia gach 584.000d bi go o moi ke, ke ca o lon', () => {
  const s = snap();
  const r = guardSnapshotStrike(s, new Map([[histKey('tiki.vn', '62_1454601'), {mx: 338720, n: 1, tu: '2026-11-02T12:03:16.710Z'}]]), now);
  assert.equal(r.flagged, 2);
  for (const it of [s.shelves[0].items[0], s.hero.items[0]]) {
    assert.equal(it.price_original, undefined); assert.equal(it.discountEvidence, undefined);
    assert.equal(it.unverifiedDiscount, true); assert.equal(it.sale_pct_declared, 0); assert.equal(it.history_peak_vnd, 338720);
    assert.equal(it.listed_price_original, 584000); assert.equal(it.reason, 'kiểm chưa đầy 1 giờ trước');
  }
  assert.equal(s.shelves[0].items[1].price_original, 200000);
});
test('gia gach trong khoang lich su thi giu', () => {
  const s = snap();
  assert.equal(guardSnapshotStrike(s, new Map([[histKey('tiki.vn', '62_1454601'), {mx: 560000, n: 4, tu: '2026-10-01T00:00:00Z'}]]), now).flagged, 0);
  assert.equal(s.shelves[0].items[0].price_original, 584000);
});
test('khong co lich su hoac moi do < 3 ngay: khong doan', () => {
  assert.equal(guardSnapshotStrike(snap(), new Map(), now).flagged, 0);
  assert.equal(judgeStrike({mx: 338720, n: 1, tu: '2026-12-08T00:00:00Z'}, 584000, 338720, now), null);
});
test('giam that tinh theo dinh lich su', () => {
  assert.deepEqual(judgeStrike({mx: 2340000, n: 3, tu: '2026-11-01T00:00:00Z'}, 4618000, 1872000, now), {peak: 2340000, real: 20});
  assert.equal(snapshotStrikeItems(snap()).length, 3);
});
test('SH781: price_original 653.000d hop le, bang chung 1.550.000d treo -> chi go bang chung', () => {
  const it = {id: 'tiki:tiki.vn:62_580004', priceVnd: 604000, price_original: 653000, deal_tier: 'A', discountEvidence: {listingPrice: 1550000, salePrice: 604000}};
  const s = {shelves: [{id: 'deals', items: [it]}]};
  assert.equal(guardSnapshotStrike(s, new Map([[histKey('tiki.vn', '62_580004'), {mx: 653000, n: 3, tu: '2026-10-20T00:00:00Z'}]]), now).flagged, 1);
  assert.equal(it.discountEvidence, undefined); assert.equal(it.price_original, 653000); assert.equal(it.unverifiedDiscount, undefined);
});
import {guardCatalogStrike} from '../lib/strike-history-guard.mjs';
test('bang tra resolver.catalog: SH781 listing 1.550.000d, dinh 825.000d -> go', () => {
  const body = {resolver: {catalog: [{domain: 'tiki.vn', product_id: '62_580004', price_vnd: 604000, listing_price_vnd: 1550000, discount_rate: 61}, {domain: 'tiki.vn', product_id: '62_1', price_vnd: 100, listing_price_vnd: 110, discount_rate: 9}]}};
  const h = new Map([[histKey('tiki.vn', '62_580004'), {mx: 825000, n: 14, tu: '2026-11-05T00:50:18Z'}], [histKey('tiki.vn', '62_1'), {mx: 110, n: 2, tu: '2026-11-01T00:00:00Z'}]]);
  assert.equal(guardCatalogStrike(body, h, now).flagged, 1);
  const r = body.resolver.catalog[0];
  assert.equal(r.listing_price_vnd, null); assert.equal(r.discount_rate, 27); assert.equal(r.listed_listing_price_vnd, 1550000); assert.equal(r.unverifiedDiscount, true);
  assert.equal(body.resolver.catalog[1].listing_price_vnd, 110);
});
import {pickStrikeFixes} from '../scripts/deal-feed-strike-guard.mjs';
test('deal_feed nguong 2 lan dinh: 2,2 lan bi ha, 1,88 lan (SH781) giu', () => {
  const rows = [{domain: 'tiki.vn', product_id: '62_580004', price_vnd: 604000, listing_price_vnd: 1550000}, {domain: 'tiki.vn', product_id: '62_9', price_vnd: 500, listing_price_vnd: 800}, {domain: 'tiki.vn', product_id: '62_7', price_vnd: 400000, listing_price_vnd: 990000}];
  const h = new Map([[histKey('tiki.vn', '62_580004'), {mx: 825000, n: 14, tu: '2026-11-05T00:00:00Z'}], [histKey('tiki.vn', '62_9'), {mx: 790, n: 3, tu: '2026-11-01T00:00:00Z'}], [histKey('tiki.vn', '62_7'), {mx: 450000, n: 2, tu: '2026-11-01T00:00:00Z'}]]);
  assert.deepEqual(pickStrikeFixes(rows, h, now).map((f) => f.product_id), ['62_7']);
});
