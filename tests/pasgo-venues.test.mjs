import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePasgoVenue, isDaNangPasgoPage, decodeEntities} from '../lib/pasgo-venues.mjs';
import {runPasgoVenuesJob} from '../scripts/pasgo-venues-job.mjs';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const now = Date.parse('2026-12-04T03:00:00Z');
const page = (body) => `<html><body><h1>Thai Market - Trần Quốc Toản</h1><div>${body}</div></body></html>`;
const HEAD = 'Thai Market - Trần Quốc Toản Số 04 Trần Quốc Toản, P. Hải Châu, Đà Nẵng Loại hình: Gọi món Thái Khoảng giá : 250.000 - 350.000 đ/người Đang mở cửa: 10:00 - 22:30 Đề xuất';

test('quán có ưu đãi theo thứ: tách từng thứ, giữ giá, giờ, món đặc sắc', () => {
  const html = page(HEAD + ' Ưu đãi tặng kèm: Thực đơn chính - 15% T2 Đặt chỗ trước ít nhất 01 tiếng Thực đơn chính - 10% T3 - T5 Thực đơn chính - 5% T6 -CN Tóm tắt Món đặc sắc: - Pad Thái Hải Sản, Canh TomYum Hải Sản, Gỏi Cá Hồi... Không gian: rộng');
  const v = parsePasgoVenue(html, {pageUrl: 'https://pasgo.vn/nha-hang/thai-market-tran-quoc-toan-2420', now});
  assert.equal(v.id, 'pasgo:thai-market-tran-quoc-toan-2420');
  assert.equal(v.district, 'Hải Châu');
  assert.equal(v.open_label, '10:00 - 22:30');
  assert.deepEqual([v.price_range.min_vnd, v.price_range.max_vnd], [250000, 350000]);
  assert.deepEqual(v.venue_promos.map((p) => p.promo_badge), ['Thứ 2 giảm 15%', 'Thứ 3 – Thứ 5 giảm 10%', 'Thứ 6 – Chủ nhật giảm 5%']);
  assert.match(v.venue_promos[0].conditions, /Đặt bàn qua PasGo trước 1 tiếng/);
  assert.deepEqual(v.dishes.map((d) => d.name), ['Pad Thái Hải Sản', 'Canh TomYum Hải Sản', 'Gỏi Cá Hồi']);
  assert.ok(Date.parse(v.venue_promos[0].expires_at) > now);
});

test('giảm phẳng trên hóa đơn + không áp dụng ngày Lễ', () => {
  const html = page(HEAD + ' Ưu đãi trên tổng hóa đơn Giảm 5% trên tổng hóa đơn Ưu đãi không áp dụng ngày Lễ, Tết Chọn &amp; Đặt chỗ Tóm tắt');
  const v = parsePasgoVenue(html, {pageUrl: 'https://pasgo.vn/nha-hang/x-1', now});
  assert.equal(v.venue_promos.length, 1);
  assert.match(v.venue_promos[0].promo_badge, /^Giảm 5% trên tổng hóa đơn/);
  assert.match(v.venue_promos[0].conditions, /không áp dụng ngày Lễ, Tết/);
});

test('không lấy ưu đãi của quán khác trong "Có thể bạn quan tâm"; thiếu giá/giờ/địa chỉ Đà Nẵng thì bỏ', () => {
  const v = parsePasgoVenue(page(HEAD + ' Tóm tắt Có thể bạn quan tâm Sushi World Giảm 5% Gọi món hải sản Đặt chỗ ngay'), {pageUrl: 'https://pasgo.vn/nha-hang/x-2', now});
  assert.equal(v.venue_promos.length, 0);
  assert.equal(parsePasgoVenue(page(HEAD.replace('Khoảng giá : 250.000 - 350.000 đ/người', '')), {pageUrl: 'https://pasgo.vn/nha-hang/x-3', now}), null);
  assert.equal(parsePasgoVenue(page(HEAD.replace('P. Hải Châu, Đà Nẵng', 'Q. Hoàn Kiếm, Hà Nội')), {pageUrl: 'https://pasgo.vn/nha-hang/x-4', now}), null);
  assert.equal(parsePasgoVenue(page(HEAD), {pageUrl: 'https://example.com/x', now}), null);
  assert.equal(parsePasgoVenue(page(HEAD.replace('Đề xuất', 'Tạm dừng nhận khách từ ngày 11/5/2021 Đề xuất')), {pageUrl: 'https://pasgo.vn/nha-hang/x-5', now}), null);
});

test('nhận trang Đà Nẵng, giải mã chữ có dấu', () => {
  assert.ok(isDaNangPasgoPage(page(HEAD)));
  assert.ok(!isDaNangPasgoPage('<p>Q. Hoàn Kiếm, Hà Nội</p>'));
  assert.equal(decodeEntities('kh&ocirc;ng &aacute;p d&#7909;ng'), 'không áp dụng');
});

test('ảnh quán: ảnh nhỏ/không phải ảnh thì bỏ, không thay ảnh khác; quán vẫn giữ ưu đãi', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pasgo-anh-'));
  const venueHtml = (slug, img) => '<html><head><meta property="og:image" content="' + img + '"></head><body><h1>Thai Market - Trần Quốc Toản</h1><div>' + HEAD + ' Ưu đãi trên tổng hóa đơn Giảm 5% trên tổng hóa đơn Tóm tắt</div></body></html>';
  const pages = {};
  // hai chi nhánh khác địa chỉ (cùng tên + cùng địa chỉ là một quán, job bỏ bản lặp)
  for (let i = 0; i < 2; i++) pages['https://pasgo.vn/nha-hang/q-' + i] = venueHtml('q-' + i, 'https://pasgo.vn/Upload/anh-' + i + '.jpg').replace('Số 04', 'Số 4' + i);
  const fetchImpl = async (url) => {
    if (url.includes('/Upload/anh-0')) return {ok: true, status: 200, headers: {get: () => 'image/jpeg'}, arrayBuffer: async () => new ArrayBuffer(500)};
    if (url.includes('/Upload/anh-1')) return {ok: true, status: 200, headers: {get: () => 'text/html'}, arrayBuffer: async () => new ArrayBuffer(20000)};
    if (pages[url]) return {ok: true, status: 200, text: async () => pages[url]};
    return {ok: true, status: 200, text: async () => Object.keys(pages).map((u) => '<a href="' + u + '">x</a>').join('')};
  };
  const r = await runPasgoVenuesJob({root, fetchImpl, now, delayMs: 0, minVenues: 2});
  assert.equal(r.ok, true);
  assert.equal(r.stats.venues, 2);
  assert.equal(r.stats.withPhoto, 0);
  const doc = JSON.parse(readFileSync(join(root, 'state/out/pasgo-venues.json'), 'utf8'));
  assert.ok(doc.venues.every((v) => !v.image && v.venue_promos.length === 1));
});

test('một quán ở hai đường dẫn (PasGo cho đường dẫn cũ hiện quán khác) -> giữ một, không lặp trên kệ', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pasgo-trung-'));
  const html = page(HEAD + ' Ưu đãi trên tổng hóa đơn Giảm 5% trên tổng hóa đơn Tóm tắt');
  const urls = ['https://pasgo.vn/nha-hang/thai-market-tran-quoc-toan-2420', 'https://pasgo.vn/nha-hang/son-duong-2-xo-viet-nghe-tinh-4120'];
  const fetchImpl = async (url) => ({ok: true, status: 200, text: async () => (urls.includes(url) ? html : urls.map((u) => '<a href="' + u + '">x</a>').join(''))});
  const r = await runPasgoVenuesJob({root, fetchImpl, now, delayMs: 0, minVenues: 1, withPhotos: false});
  assert.equal(r.stats.venues, 1);
  assert.equal(r.stats.dupes, 1);
  const doc = JSON.parse(readFileSync(join(root, 'state/out/pasgo-venues.json'), 'utf8'));
  assert.deepEqual(doc.venues.map((v) => v.id), ['pasgo:thai-market-tran-quoc-toan-2420']);
});
