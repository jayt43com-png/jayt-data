// 12/12 M4: flash Tiki/CellphoneS đọc bằng trình duyệt chạy ngầm. robots.txt đúng chuẩn; thẻ CPS lấy giá flash + giờ thật.
import test from 'node:test';
import assert from 'node:assert/strict';
import {robotsAllows, cpsCard, tikiDeal} from '../lib/flash-browser.mjs';

const NOW = Date.UTC(2026, 11, 11, 17, 24, 0);

test('robots.txt: dấu * không chặn cả trang; dòng chặn khớp thì không cho', () => {
  const tiki = 'User-agent: *\nDisallow: /*đánh lô đề*\nDisallow: /*telegram*\nDisallow: /checkout\n';
  assert.equal(robotsAllows(tiki, '/deal-hot'), true);
  assert.equal(robotsAllows(tiki, '/checkout/cart'), false);
  assert.equal(robotsAllows('User-agent: Googlebot\nDisallow: /\n', '/deal-hot'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /\nAllow: /deal-hot\n', '/deal-hot'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /\n', '/'), false);
});

test('thẻ CellphoneS: giá flash sau chữ Flash Sale, giá niêm yết, giờ bắt đầu thật, link JayT', () => {
  const r = cpsCard({href: '/laptop-hp-250r-g10-c3sh6at.html', name: 'Laptop HP 250R G10 C3SH6AT', image: 'https://cdn2.cellphones.com.vn/insecure/rs:fill:358:358/q:90/plain/https://cellphones.com.vn/media/x.png',
    text: 'Laptop HP 250R G10 C3SH6AT\n18.990.000đ\n28.590.000đ\nFlash Sale\n17.790.000đ\n28.590.000đ\nBắt đầu sau:\n08\n:\n36\n:\n01\nGiảm 34%'}, NOW);
  const x = r.item;
  assert.equal(x.price, 17790000); assert.equal(x.before, 28590000); assert.equal(x.pct, 37);
  assert.equal(x.normalPrice, 18990000); assert.equal(x.pctVsNormal, 6);
  assert.equal(x.status, 'UPCOMING');
  assert.equal(x.startsAt, new Date(Math.round((NOW + (8 * 3600 + 36 * 60 + 1) * 1000) / 60000) * 60000).toISOString());
  assert.match(x.goUrl, /^https:\/\/go\.isclix\.com\/deep_link\/\d+\/\d+\?url=https%3A%2F%2Fcellphones\.com\.vn%2Flaptop/);
  assert.equal(cpsCard({href: '/a.html', image: 'https://cdn2.cellphones.com.vn/x.png', text: '1.000.000đ'}, NOW).drop, 'NOT_FLASH');
});

test('món Tiki: giá đặc biệt, giá niêm yết, suất còn; hết suất/hết hạn bỏ', () => {
  const base = {special_price: 99000, special_from_date: Math.floor(NOW / 1000) - 600, special_to_date: Math.floor(NOW / 1000) + 3600, progress: {qty: 50, qty_ordered: 20},
    product: {id: 123456, name: 'Bình giữ nhiệt', list_price: 199000, thumbnail_url: 'https://salt.tikicdn.com/cache/280x280/ts/product/ab/cd.jpg', url_path: 'binh-giu-nhiet-p123456.html'}};
  const x = tikiDeal(base, NOW).item;
  assert.equal(x.price, 99000); assert.equal(x.before, 199000); assert.equal(x.pct, 50);
  assert.equal(x.left, 30); assert.equal(x.total, 50); assert.equal(x.status, 'LIVE');
  assert.equal(x.url, 'https://tiki.vn/binh-giu-nhiet-p123456.html');
  assert.match(x.goUrl, /^https:\/\/go\.isclix\.com\/deep_link\//);
  assert.equal(tikiDeal({...base, progress: {qty: 50, qty_ordered: 50}}, NOW).drop, 'SOLD_OUT');
  assert.equal(tikiDeal({...base, special_to_date: Math.floor(NOW / 1000) - 1}, NOW).drop, 'ENDED');
});
