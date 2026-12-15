// 15/12 M1 (TĐH S70): radar deal sốc từ kênh công khai.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {docKenh, maMon, chuyenHuongDau, kiemMon, xepRadar, giaTrongBai, monTuBai, chonTuBai, monChoGia} from '../scripts/radar-deal-soc.mjs';

const NOW = Date.parse('2026-12-15T08:00:00Z');
const html = `<div class="tgme_widget_message_wrap"><div class="tgme_widget_message_text js-message_text" dir="auto">🔥deal áo khoát Bomber rẻ: <a href="https://s.shopee.vn/1gKxxtMYDq" target="_blank">https://s.shopee.vn/1gKxxtMYDq</a></div><time datetime="2026-12-15T07:10:06+00:00"></time></div>
<div class="tgme_widget_message_wrap"><div class="tgme_widget_message_text">🔹 Nước xả vải Downy: <a href="https://tuicheck.co/tcsobm">https://tuicheck.co/tcsobm</a><br/>• Áp list: s.shopee.vn/3VmbDzFxMT &amp; xem</div><time datetime="2026-12-15T07:08:35+00:00"></time></div>`;

test('doc kenh: gio dang, link kem ten mon tren cung dong, link khong co giao thuc van nhan', () => {
 const b = docKenh(html, 'hoisanma1');
 assert.equal(b.length, 2); assert.equal(b[0].luc, '2026-12-15T07:10:06.000Z');
 assert.deepEqual(b[0].links.map(({url, ten}) => ({url, ten})), [{url: 'https://s.shopee.vn/1gKxxtMYDq', ten: 'deal áo khoát Bomber rẻ'}]);
 assert.deepEqual(b[1].links.map(l => l.url), ['https://tuicheck.co/tcsobm', 'https://s.shopee.vn/3VmbDzFxMT']);
 assert.equal(b[1].links[0].ten, 'Nước xả vải Downy');
});

test('ma mon: chi trang mon; tim kiem, bo suu tap, trang ma, shop thi khong', () => {
 assert.deepEqual(maMon('https://shopee.vn/opaanlp/1561975221/47767997731?__mobile__=1'), {san: 'Shopee', shop: '1561975221', item: '47767997731'});
 assert.deepEqual(maMon('https://shopee.vn/product/88201679/26841370473'), {san: 'Shopee', shop: '88201679', item: '26841370473'});
 assert.equal(maMon('https://shopee.vn/Ao-thun-i.123456.7891011?x=1')?.item, '7891011');
 for (const u of ['https://shopee.vn/search?keyword=SHOPEESALE1512', 'https://shopee.vn/collections/24490428?x', 'https://shopee.vn/m/goi-ShopeeVIP', 'https://shopee.vn/shop/999426490?x', 'https://evil.example/opaanlp/1561975221/47767997731']) assert.equal(maMon(u), null, u);
});

test('chuyen huong dau: mot lan goi, redirect manual, khong di tiep', async () => {
 const goi = [];
 const r = await chuyenHuongDau('https://s.shopee.vn/x', async (u, o) => { goi.push([u, o.redirect]); return {status: 301, headers: new Headers({location: 'https://shopee.vn/a/1/2345678'})}; });
 assert.deepEqual(goi, [['https://s.shopee.vn/x', 'manual']]); assert.equal(r.loc, 'https://shopee.vn/a/1/2345678');
});

test('kiem gia: khong thay, het khuyen mai, giam duoi 30 thi khong len; qua thi khong co gia goc', () => {
 const row = {product_id: '322_2345678', name: 'Bánh quy bơ hộp thiếc 454g', price: 89000, discount: 40, url: 'https://shopee.vn/product/1/2345678', image: 'https://down-vn.img.susercontent.com/file/a', update_time: '15-12-2026T10:00:00', status_discount: 1};
 assert.equal(kiemMon(null, NOW).ly_do, 'KHONG_THAY_GIA');
 assert.equal(kiemMon({...row, status_discount: 0}, NOW).ly_do, 'HET_KHUYEN_MAI');
 assert.equal(kiemMon({...row, discount: 20}, NOW).ly_do, 'GIAM_DUOI_30');
 assert.equal(kiemMon({...row, update_time: '01-12-2021T10:00:00'}, NOW).ly_do, 'NGOAI_CONG_GOM_DEAL');
 const d = kiemMon(row, NOW).d; assert.equal(d.priceVnd, 89000); assert.equal(d.listingPriceVnd, null);
});

test('xep: an vat, tieu dung va duoi 200K len truoc', () => {
 const x = (name, priceVnd, discountRate) => ({name, priceVnd, discountRate, platform: 'Shopee'});
 assert.deepEqual(xepRadar([x('Áo khoác bomber nam', 150000, 50), x('Tai nghe bluetooth', 400000, 55), x('Nước giặt OMO 3kg', 120000, 31)]).map(d => d.name), ['Nước giặt OMO 3kg', 'Áo khoác bomber nam', 'Tai nghe bluetooth']);
});

test('workflow: chay moi gio, co khoa AccessTrade, test truoc khi ghi', () => {
 const y = readFileSync(new URL('../.github/workflows/radar-deal-soc.yml', import.meta.url), 'utf8');
 assert.match(y, /cron: '8 \* \* \* \*'/); assert.match(y, /ACCESSTRADE_API_TOKEN/); assert.match(y, /node --test tests\/radar-deal-soc\.test\.mjs/);
});

test('S71: mon khong co trong AccessTrade lay gia, ten, anh tu bai; khong gia, khong ten mon thi bo', () => {
 assert.equal(giaTrongBai('iPhone 17 256GB còn 23tr: s.shopee.vn/x'), 23000000); assert.equal(giaTrongBai('Áo bomber 119k'), 119000); assert.equal(giaTrongBai('Nồi 1.250.000đ'), 1250000); assert.equal(giaTrongBai('deal áo khoát Bomber rẻ'), null);
 const m = {item: '47767997731', shop: '1561975221', luc: '2026-12-15T07:10:06.000Z', anh: 'https://cdn5.telesco.pe/file/a.jpg'};
 const d = monTuBai({...m, ten: 'iPhone 17 256GB còn 23tr', dong: '15h: iPhone 17 256GB còn 23tr: https://s.shopee.vn/x'}, NOW).d;
 assert.equal(d.priceVnd, 23000000); assert.equal(d.listingPriceVnd, null); assert.equal(d.discountRate, null); assert.equal(d.sourceUrl, 'https://shopee.vn/product/1561975221/47767997731');
 assert.equal(monTuBai({...m, ten: 'deal áo khoát Bomber rẻ', dong: 'deal áo khoát Bomber rẻ: x'}, NOW).ly_do, 'KHONG_GIA_TRONG_BAI');
 assert.equal(monTuBai({...m, ten: 'Lên sẵn đơn lụm deal SVIP 15H', dong: 'Lên sẵn đơn lụm deal SVIP 15H 99k'}, NOW).ly_do, 'KHONG_TEN_MON');
 assert.equal(monTuBai({...m, luc: '2026-12-13T07:00:00.000Z', ten: 'Áo bomber nam', dong: 'Áo bomber nam 119k'}, NOW).ly_do, 'BAI_QUA_24_GIO');
});

test('S71 vong 2: ghep gia cheo giua bai; khong gia thi cho gia, van co ten, link san, han 24 gio', () => {
 const luc = '2026-12-15T07:10:06.000Z', m = {item: '47767997731', shop: '1561975221', luc, kenh: 'hoisanma1', ten: 'deal chảo Elmich rẻ',
  cac: [{ten: 'deal chảo Elmich rẻ', dong: 'deal chảo Elmich rẻ: x', anh: null, luc}, {ten: 'Chảo Elmich 26cm', dong: 'Chảo Elmich 26cm chỉ 199k: x', anh: 'https://cdn5.telesco.pe/file/a.jpg', luc}]};
 assert.equal(chonTuBai(m, NOW).d.priceVnd, 199000);
 const k = {...m, cac: [m.cac[0]]};
 assert.equal(chonTuBai(k, NOW).ly_do, 'KHONG_GIA_TRONG_BAI');
 const c = monChoGia(k, '2026-12-15T08:00:00.000Z');
 assert.equal(c.trang_thai, 'cho-gia'); assert.equal(c.priceVnd, null); assert.equal(c.name, 'chảo Elmich rẻ'); assert.equal(c.het_han, '2026-12-16T07:10:06.000Z'); assert.equal(c.sourceUrl, 'https://shopee.vn/product/1561975221/47767997731');
});
