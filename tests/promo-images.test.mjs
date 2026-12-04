import test from 'node:test';
import assert from 'node:assert/strict';
import {proofTokens, ocrMatches, pageImages} from '../scripts/promo-images-job.mjs';
import {pasgoGallery} from '../scripts/pasgo-venues-job.mjs';

test('tờ khuyến mãi: chỉ nhận khi chữ trong ảnh khớp số tiền/nội dung ưu đãi', () => {
  const phuclong = proofTokens({promo_badge: 'Hoàn đến 105.000đ · hạn 17/02', promo_type: 'vnd'});
  assert.equal(ocrMatches('CHAM APPLE PAY HOAN TIEN LEN TOI 105.000 VND', phuclong), '105.000');
  assert.equal(ocrMatches('PHUC LONG TRA SUA', phuclong), null);
  const dominos = proofTokens({promo_type: 'bogo', promo_label: 'Mua 1 tặng 1', promo_badge: 'Mua 1 tặng 1 · hạn 06/12'});
  // OCR hay đọc 1 thành I, 0 thành O
  assert.ok(ocrMatches('DEAL NGONMIJA TÅNGI 2 PIZZA BUYIGETII CHi TIJ 215.OOOVND', dominos));
  assert.equal(ocrMatches('PIZZA HẢI SẢN ĐẶC BIỆT', dominos), null);
  const pct = proofTokens({discount_pct: 20, promo_badge: 'Giảm 20%'});
  assert.ok(ocrMatches('GIAM 20% THU 4', pct));
  assert.equal(ocrMatches('GIAM 10% THU 4', pct), null);
});

test('ảnh trên trang khuyến mãi: bỏ logo/icon, gỡ ảnh _next, đổi đường tương đối', () => {
  const html = '<img src="/img/logo.png"><img data-src="https://cdn.x.vn/promo/banner-1.jpg"><img src="/_next/image?url=https%3A%2F%2Fcdn.y.vn%2Fhome%2Fdeal.webp&amp;w=320"><img src="/a/b.png">';
  assert.deepEqual(pageImages(html, 'https://x.vn/khuyen-mai/1'), ['https://cdn.x.vn/promo/banner-1.jpg', 'https://cdn.y.vn/home/deal.webp', 'https://x.vn/a/b.png']);
});

test('thư viện PasGo: lấy ảnh lớn của quán, không lấy ảnh nhỏ/ảnh quán khác', () => {
  const html = '<img data-src="https://pasgo.vn/Upload/anh-chi-tiet/q-side-1-normal-1.webp"><img data-src="https://pasgo.vn/Upload/anh-chi-tiet/q-side-1-300-1.webp"><img data-src="https://pasgo.vn/Upload/anh-diem-den/quan-khac-300-9.webp"><img data-src="https://quantri.pasgo.vn/content/uploads/articles/Q/q-1.jpg">';
  assert.deepEqual(pasgoGallery(html), ['https://pasgo.vn/Upload/anh-chi-tiet/q-side-1-normal-1.webp', 'https://quantri.pasgo.vn/content/uploads/articles/Q/q-1.jpg']);
});
