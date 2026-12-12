import test from 'node:test';
import assert from 'node:assert/strict';
import {tikiFields, cpsFields, locThongSo, nguonTuGo, tyLe} from '../scripts/pdp-enrich.mjs';

const AT = '2026-12-11T04:00:00.000Z';

test('Tiki: lấy thông số, sao, đã bán, bảo hành, chính hãng; ghi nguồn và giờ', () => {
  const f = tikiFields({name: 'Bình giữ nhiệt', rating_average: 4.66, review_count: 120, quantity_sold: {value: 3400},
    specifications: [{attributes: [{name: 'Dung tích', value: '500ml'}, {name: 'Chất liệu', value: 'Inox 304'}, {name: 'SKU', value: '123'}]}],
    warranty_info: [{name: 'Thời gian bảo hành', value: '12 Tháng'}], current_seller: {name: 'Tiki Trading'}, brand: {name: 'Lock&Lock'}}, AT);
  assert.deepEqual(f.specs, [['Dung tích', '500ml'], ['Chất liệu', 'Inox 304']]);
  assert.deepEqual(f.rating, {star: 4.7, count: 120});
  assert.equal(f.sold, 3400); assert.equal(f.warranty, '12 Tháng'); assert.equal(f.official, true); assert.equal(f.brand, 'Lock&Lock');
  assert.deepEqual(f.nguon, {source: 'api.tiki.vn', observed_at: AT});
});

test('Tiki: không có số thì không có trường (không bịa 0); dưới 2 dòng thông số thì bỏ', () => {
  const f = tikiFields({name: 'X', rating_average: 0, review_count: 0, specifications: [{attributes: [{name: 'Màu', value: 'Đen'}]}], current_seller: {name: 'Shop ABC'}, brand: {name: 'OEM'}}, AT);
  assert.equal(f.rating, undefined); assert.equal(f.sold, undefined); assert.equal(f.specs, undefined); assert.equal(f.official, undefined); assert.equal(f.brand, undefined);
});

test('lọc thông số: bỏ chữ quảng cáo, dòng trùng tên món, dòng trùng tên', () => {
  assert.deepEqual(locThongSo([['Công suất', '65W'], ['Loại', 'Hàng chính hãng cao cấp'], ['Tên', 'Sạc Anker'], ['Công suất', '20W'], ['Cổng', '2 USB-C']], 'Sạc Anker'),
    [['Công suất', '65W'], ['Cổng', '2 USB-C']]);
});

test('CellphoneS: đọc JSON-LD Product (additionalProperty, aggregateRating, gtin)', () => {
  const html = '<script type="application/ld+json">{"@type":"BreadcrumbList"}</script><script type="application/ld+json">' + JSON.stringify({
    '@type': 'Product', name: 'Pin Aukey', brand: {name: 'Aukey'}, gtin13: '8934567890123', aggregateRating: {ratingValue: '4.8', reviewCount: '25'},
    additionalProperty: [{name: 'Dung lượng pin', value: '20000mAh'}, {name: 'Công suất sạc', value: '65W'}]}) + '</script>';
  const f = cpsFields(html, AT);
  assert.deepEqual(f.specs, [['Dung lượng pin', '20000mAh'], ['Công suất sạc', '65W']]);
  assert.deepEqual(f.rating, {star: 4.8, count: 25}); assert.equal(f.gtin, '8934567890123'); assert.equal(f.brand, 'Aukey'); assert.equal(f.sold, undefined);
});

test('CellphoneS: không có JSON-LD Product thì null', () => { assert.equal(cpsFields('<html></html>', AT), null); });

test('lấy link sàn từ deep link /go (url= và url_enc)', () => {
  assert.equal(nguonTuGo('https://go.isclix.com/deep_link/1/2?url=https%3A%2F%2Ftiki.vn%2Fa-p123.html%3Fspid%3D9'), 'https://tiki.vn/a-p123.html?spid=9');
  const enc = Buffer.from('https://cellphones.com.vn/x.html').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(nguonTuGo('https://go.isclix.com/deep_link/v6/1/2?url_enc=' + enc), 'https://cellphones.com.vn/x.html');
  assert.equal(nguonTuGo('nope'), null);
});

test('tỉ lệ theo sàn: đủ 3 trường cần cả thông số, sao, đã bán', () => {
  const ke = [{id: 'a', platform: 'tiki'}, {id: 'b', platform: 'tiki'}, {id: 'c', platform: 'cellphones'}];
  const items = {a: {specs: [[1, 2], [3, 4]], rating: {}, sold: 5}, b: {specs: [[1, 2], [3, 4]], rating: {}}, c: {specs: [[1, 2], [3, 4]]}};
  const r = tyLe(ke, items);
  assert.equal(r.Tiki.ke, 2); assert.equal(r.Tiki.du3, 1); assert.equal(r.Tiki.du2, 2); assert.equal(r.CellphoneS.du3, 0); assert.equal(r.CellphoneS.specs, 1);
});

// 12/12 M3 (B1): sao thật của sàn từ dòng deal /mua vào pdp:<id>; không bịa, không đè nguồn đọc trực tiếp.
test('napDanhGiaTuDeal: dương - Lazada có sao + số lượt thì vào pdp, giữ nguồn và giờ nguồn', async () => {
 const {napDanhGiaTuDeal} = await import('../scripts/pdp-enrich.mjs');
 const items = {};
 const n = napDanhGiaTuDeal([{id: 'lz1', platform: 'Lazada', ratingAvg: 4.82, reviewCount: 170, sourceUpdatedAt: '2026-12-11T18:00:00Z', observedAt: '2026-12-11T19:00:00Z'}], items);
 assert.equal(n.length, 1);
 assert.deepEqual(items.lz1.rating, {star: 4.8, count: 170, nguon: 'datafeed'});
 assert.equal(items.lz1.nguon.observed_at, '2026-12-11T18:00:00Z');
});
test('napDanhGiaTuDeal: âm - không có sao, sao 0, số lượt 0, sao > 5, thiếu giờ thì bỏ', async () => {
 const {napDanhGiaTuDeal} = await import('../scripts/pdp-enrich.mjs');
 const items = {}, at = '2026-12-11T18:00:00Z';
 const n = napDanhGiaTuDeal([{id: 'a', observedAt: at}, {id: 'b', ratingAvg: 0, reviewCount: 3, observedAt: at}, {id: 'c', ratingAvg: 4.5, reviewCount: 0, observedAt: at},
  {id: 'd', ratingAvg: 5.5, reviewCount: 3, observedAt: at}, {id: 'e', ratingAvg: 4.5, reviewCount: 3}], items);
 assert.equal(n.length, 0); assert.deepEqual(items, {});
});
test('napDanhGiaTuDeal: biên - món đã có sao từ api.tiki.vn không bị đè; món có thông số chưa có sao thì giữ thông số và nguồn cũ', async () => {
 const {napDanhGiaTuDeal} = await import('../scripts/pdp-enrich.mjs');
 const items = {t1: {rating: {star: 4.9, count: 10}, nguon: {source: 'api.tiki.vn', observed_at: 'x'}}, c1: {specs: [1, 2], nguon: {source: 'cellphones.com.vn JSON-LD', observed_at: 'y'}}};
 const n = napDanhGiaTuDeal([{id: 't1', ratingAvg: 3, reviewCount: 5, observedAt: '2026-12-11T18:00:00Z'}, {id: 'c1', rating_value: 5, rating_count: 1, observedAt: '2026-12-11T18:00:00Z'}], items);
 assert.deepEqual(n, ['c1']);
 assert.equal(items.t1.rating.star, 4.9);
 assert.deepEqual(items.c1.specs, [1, 2]); assert.equal(items.c1.nguon.source, 'cellphones.com.vn JSON-LD'); assert.equal(items.c1.rating.count, 1);
});

// 12/12 TĐH: cổng không-tệ-hơn khi ghi pdp:<id>.
test('khongTeHon: dương - bản mới đủ trường thì lấy bản mới', async () => {
 const {khongTeHon} = await import('../scripts/pdp-enrich.mjs');
 assert.deepEqual(khongTeHon({specs: [1], rating: {star: 4, count: 2}}, {specs: [2], rating: {star: 5, count: 3}}), {specs: [2], rating: {star: 5, count: 3}});
});
test('khongTeHon: âm - bản mới mất thông số/sao thì giữ của bản cũ, không ghi trống', async () => {
 const {khongTeHon} = await import('../scripts/pdp-enrich.mjs');
 const out = khongTeHon({specs: [1, 2], rating: {star: 4.5, count: 9}, sold: 30}, {specs: [], rating: null, nguon: {observed_at: 'm'}});
 assert.deepEqual(out.specs, [1, 2]); assert.equal(out.rating.count, 9); assert.equal(out.sold, 30); assert.equal(out.nguon.observed_at, 'm');
});
test('khongTeHon: biên - không có bản cũ thì giữ bản mới; không có bản mới thì giữ bản cũ', async () => {
 const {khongTeHon} = await import('../scripts/pdp-enrich.mjs');
 assert.deepEqual(khongTeHon(undefined, {specs: [1]}), {specs: [1]});
 assert.deepEqual(khongTeHon({specs: [1]}, undefined), {specs: [1]});
});
