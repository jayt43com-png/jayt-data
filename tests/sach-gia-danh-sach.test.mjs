import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chaySach, xacNhanTuDanhSach} from '../scripts/sach-gia-danh-sach.mjs';

const at = '2026-12-14T15:00:00.000Z', now = Date.parse(at), hoSo = JSON.parse(await readFile('config/books-ho-so.json', 'utf8')).candidates, h = hoSo[0];
const mon = (o = {}, x = h) => ({id: Number(x.product_id), seller_product_id: Number(x.spid), name: x.title, url_key: 'sach-thu', price: 80000, original_price: 120000, inventory_status: '', availability: 1, quantity_sold: {value: 500}, rating_average: 4.8, ...o});
const opt = {prefix: 'https://go.isclix.com/deep_link/1/2?url=', category: 'Kinh tế', api: 'https://tiki.vn/x', observedAt: at};

test('dương: trùng mã, người bán, tên -> giá mới, hạn 72 giờ, giữ hồ sơ và link đã kiểm', () => {
 const r = xacNhanTuDanhSach(h, mon(), opt);
 assert.equal(r.price_vnd, 80000); assert.equal(r.listing_price_vnd, 120000); assert.equal(r.book.author, h.book.author); assert.equal(r.affiliate_url, h.affiliate_url);
 assert.equal(Date.parse(r.expires_at) - now, 72 * 3600000); assert.equal(r.price_source.provider, 'TIKI_LISTING');
});
test('âm: khác người bán, khác tên, hết hàng, thiếu tình trạng hàng, bớt dưới 20%, không có hồ sơ', () => {
 for (const o of [{seller_product_id: 999}, {name: h.title + ' (Tái Bản)'}, {inventory_status: 'out_of_stock'}, {availability: 0}, {availability: undefined}, {price: 96001}]) assert.equal(xacNhanTuDanhSach(h, mon(o), opt), null);
 assert.equal(xacNhanTuDanhSach(undefined, mon(), opt), null);
 assert.ok(xacNhanTuDanhSach(h, mon({price: 96000}), opt));
});
test('chạy: gộp sách cũ còn hạn, bỏ sách cũ hết hạn; nguồn chặn thì 0 sách mới', async () => {
 const http = {get: async () => ({status: 200, observed_at: at, body: {data: [mon()]}})};
 const cu = {candidates: [{...hoSo[1], status: 'AVAILABLE', observed_at: at, confirmed_at: at, expires_at: '2026-12-15T00:00:00.000Z'}, {...hoSo[2], status: 'AVAILABLE', expires_at: '2026-12-14T14:00:00.000Z'}]};
 const r = await chaySach({hoSo, cu, http, now, trang: 1, nghi: 0});
 assert.equal(r.kho.stats.books, 1); assert.equal(r.kho.stats.giu_cu, 1); assert.equal(r.kho.candidates.length, 2);
 const b = await chaySach({hoSo, http: {get: async () => { throw Error('SOURCE_HTTP_INVALID'); }}, now, trang: 1, nghi: 0});
 assert.equal(b.tuoi, 0); assert.ok(b.dem.loi >= 3);
});
