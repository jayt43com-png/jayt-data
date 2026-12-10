import test from 'node:test';
import assert from 'node:assert/strict';
import {tikiApiUrl, parseTiki, parseCellphones, parseLazada, judge, verifyBundle} from '../scripts/live-deal-verify.mjs';

const ld = (offers) => `<script type="application/ld+json">${JSON.stringify({'@type': 'Product', name: 'x', offers})}</script>`;

test('tiki: dung URL API tu sourceUrl, doc gia + con hang', () => {
  assert.equal(tikiApiUrl('https://tiki.vn/binh-p73124602.html?spid=1734499'), 'https://tiki.vn/api/v2/products/73124602?spid=1734499');
  assert.equal(tikiApiUrl('https://tiki.vn/khong-co-id'), null);
  assert.deepEqual(parseTiki('{"price":440220,"list_price":759000,"inventory_status":"available"}'), {state: 'read', price: 440220, listPrice: 759000, inStock: true});
  assert.equal(parseTiki('{"price":1,"inventory_status":"out_of_stock"}').inStock, false);
  assert.equal(parseTiki('<html>chan</html>').state, 'blocked');
});

test('cellphones: JSON-LD offers', () => {
  assert.deepEqual(parseCellphones(ld({price: '4990000', availability: 'https://schema.org/InStock'})), {state: 'read', price: 4990000, inStock: true});
  assert.equal(parseCellphones(ld({price: '4990000', availability: 'https://schema.org/OutOfStock'})).inStock, false);
  assert.equal(parseCellphones('<html></html>').state, 'blocked');
});

test('cellphones: public crossed-out VND price verifies AccessTrade original and sale price', () => {
  const html = ld({price: '7000000', availability: 'https://schema.org/InStock'}) + '<del>10.000.000đ</del>';
  const page = parseCellphones(html);
  assert.deepEqual(page, {state: 'read', price: 7000000, listPrice: 10000000, inStock: true});
  const deal = {priceVnd: 7000000, listingPriceVnd: 10000000};
  assert.equal(judge(deal, page).verdict, 'dung');
  assert.equal(judge(deal, {...page, listPrice: 10500000}).verdict, 'dung'); // exactly 5%
  assert.equal(judge(deal, {...page, listPrice: 10500001}).verdict, 'gia-goc-doi');
});

test('cellphones: no currency-marked strikethrough price -> no guessed list price', () => {
  const page = parseCellphones(ld({price: '7000000', availability: 'https://schema.org/InStock'}) + '<del>10% off</del>');
  assert.deepEqual(page, {state: 'read', price: 7000000, inStock: true});
});

test('lazada: con hang tu LD, gia goc tu pdt_price, captcha = chan', () => {
  const html = ld({'@type': 'AggregateOffer', availability: 'https://schema.org/InStock'}) + 'x pdt_price\\":\\"122.000 ₫\\"';
  assert.deepEqual(parseLazada(html), {state: 'read', price: null, listPrice: 122000, inStock: true});
  assert.equal(parseLazada('<title>Security Check</title>').state, 'blocked');
  assert.equal(parseLazada(html + '"operation":{"disable":true').inStock, false);
});

test('judge: het hang, gia tang > 5%, gia goc doi, dung, khong soat duoc', () => {
  const d = {priceVnd: 100000, listingPriceVnd: 200000};
  assert.equal(judge(d, {state: 'read', price: 100000, inStock: false}).verdict, 'het-hang');
  assert.equal(judge(d, {state: 'read', price: 106000, inStock: true}).verdict, 'gia-tang');
  assert.equal(judge(d, {state: 'read', price: 105000, inStock: true}).verdict, 'dung'); // bien 5%
  assert.equal(judge(d, {state: 'read', price: null, listPrice: 260000, inStock: true}).verdict, 'gia-goc-doi');
  assert.equal(judge(d, {state: 'read', price: null, listPrice: 200000, inStock: true}).verdict, 'dung');
  assert.equal(judge(d, {state: 'gone'}).verdict, 'het-ban');
  assert.equal(judge(d, {state: 'blocked'}).verdict, 'khong-soat-duoc');
});

const deal = (id, platform, extra = {}) => ({id, platform, priceVnd: 100000, listingPriceVnd: 200000, discountRate: 50, sourceUrl: `https://x/${id}-p1.html`, ...extra});

test('verifyBundle: bo deal sai, giu deal dung (gia giam thi cap nhat), san khong co may soat giu nguyen', async () => {
  const obs = {a: {state: 'read', price: 90000, inStock: true}, b: {state: 'read', price: 100000, inStock: false}, c: {state: 'read', price: 150000, inStock: true}};
  const fetcher = async (url, parse) => obs[(url.match(/\/(\w)-p1/) || url.match(/\/(\w)$/) || [])[1]] || {state: 'blocked'};
  const bundle = {liveDealsMulti: [deal('a', 'CellphoneS'), deal('b', 'CellphoneS'), deal('c', 'CellphoneS'), deal('s', 'Shopee')]};
  const {kept, report} = await verifyBundle(bundle, {fetcher, now: new Date('2026-12-08T10:00:00Z')});
  assert.deepEqual(kept.map((d) => d.id), ['a', 's']);
  assert.equal(kept[0].priceVnd, 100000); assert.equal(kept[0].verifiedPriceVnd, 90000); assert.equal(kept[0].discountRate, 50); assert.equal(kept[0].verifiedAt, '2026-12-08T10:00:00.000Z');
  assert.equal(kept[1].verifiedAt, undefined);
  assert.deepEqual(report.perPlatform.CellphoneS.lyDo, {'het-hang': 1, 'gia-tang': 1});
  assert.equal(report.perPlatform.Shopee.nguon, 'chua-soat-trang');
});

test('verifyBundle: san chan may doc > 50% thi khong bo deal nao cua san do', async () => {
  let k = 0;
  const fetcher = async () => (k++ === 0 ? {state: 'read', price: 100000, inStock: false} : {state: 'blocked'});
  const bundle = {liveDealsMulti: [deal('a', 'Lazada'), deal('b', 'Lazada'), deal('c', 'Lazada')]};
  const {kept, report} = await verifyBundle(bundle, {fetcher, concurrency: 1});
  assert.equal(kept.length, 3);
  assert.equal(report.perPlatform.Lazada.sanBiChan, true);
});

// 10/12 M3: so luong that tu API Tiki co gio doc; thieu so thi khong tao truong (cam so gia).
test('tiki: stock_left + sold co nguon va gio doc, het qty = het hang', async () => {
  const {parseTiki, applyResults, judge} = await import('../scripts/live-deal-verify.mjs');
  const obs = parseTiki(JSON.stringify({price: 90000, list_price: 150000, inventory_status: 'available', stock_item: {qty: 12}, quantity_sold: {value: 340}}));
  assert.deepEqual([obs.stockLeft, obs.sold, obs.inStock], [12, 340, true]);
  assert.equal(parseTiki(JSON.stringify({price: 1, inventory_status: 'available', stock_item: {qty: 0}})).inStock, false);
  assert.equal('stockLeft' in parseTiki(JSON.stringify({price: 1, inventory_status: 'available'})), false);
  const d = {id: 't1', platform: 'Tiki', priceVnd: 90000, listingPriceVnd: 150000, sourceUrl: 'https://tiki.vn/a-p1.html?spid=2'};
  const {kept} = applyResults([d], {Tiki: [{id: 't1', j: judge(d, obs)}]}, '2026-12-10T06:00:00.000Z');
  assert.equal(kept[0].stock_left, 12);
  assert.equal(kept[0].stock_read_at, '2026-12-10T06:00:00.000Z');
  assert.equal(kept[0].stock_source, 'https://tiki.vn/api/v2/products/1?spid=2');
  assert.equal(kept[0].sold, 340);
});
