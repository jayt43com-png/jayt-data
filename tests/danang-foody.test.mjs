import test from 'node:test'; import assert from 'node:assert/strict';
import {parseHours, parsePrice, foodyRow, chonQuan, districtOf} from '../lib/danang-foody.mjs';
import {selectVenueQuality} from '../lib/venue-quality-gate.mjs';
import {quanDat} from '../scripts/dn-keo-d1.mjs';

const NOW = '2026-12-10T05:00:00.000Z';
const page = (gio = '06:00 - 14:00</span> <span>17:00 - 21:00', gia = '<span>25.000đ - <span>35.000</span>đ') =>
 `<div class="micro-timesopen"> <span class="itsopen">Đang mở cửa</span> <span>&nbsp;${gio}</span> <span class="opening-time-btn"></span><div>{{x}} 00:00 - 23:59</div></div>
  <span itemprop="priceRange"> ${gia}</span>`;
const item = (o = {}) => ({Id: 1, Name: 'Quán Ăn Dimsum - Ngô Gia Tự', DetailUrl: '/da-nang/dimsum', Address: '25 Ngô Gia Tự', District: 'Quận Hải Châu', City: 'Đà Nẵng',
 Latitude: 16.07, Longitude: 108.22, PicturePathLarge: 'https://down-vn.img.susercontent.com/vn-11134513-abc@resize_ss640x400', AvgRatingOriginal: 7.6, TotalReview: 309,
 MainCategoryId: 1, HasDelivery: true, DeliveryUrl: 'https://shopeefood.vn/da-nang/dimsum', ...o});

test('giờ mở đọc đủ từng khung, không lấy giờ trong hộp ẩn', () => {
 assert.deepEqual(parseHours(page()), [['06:00', '14:00'], ['17:00', '21:00']]);
 assert.deepEqual(parseHours(page('07:00 - 24:00')), [['07:00', '23:59']]);
 assert.deepEqual(parseHours('<div>không có giờ</div>'), []);
});
test('giá món đọc min-max, giá lạ thì bỏ', () => {
 assert.deepEqual(parsePrice(page()), {min: 25000, max: 35000});
 assert.equal(parsePrice(page(undefined, '<span>0đ</span>')), null);
 assert.equal(parsePrice('<p>x</p>'), null);
});
test('quận: chỉ 6 quận nội thành', () => {
 assert.equal(districtOf('Quận Liên Chiểu'), 'Liên Chiểu');
 assert.equal(districtOf('Huyện Hòa Vang'), null);
});
test('dòng Foody đủ trường thì qua cổng chất lượng, có nguồn cho ảnh, giá, giờ, điểm', () => {
 const {row} = foodyRow(item(), page(), NOW);
 assert.equal(row.shelf, 'danang-places'); assert.equal(row.name_vi, 'Quán Ăn Dimsum - Ngô Gia Tự'); assert.equal(row.title, row.name_vi); assert.equal(row.open_label, '06:00 - 14:00, 17:00 - 21:00');
 assert.equal(row.imageSource, 'https://www.foody.vn/da-nang/dimsum'); assert.equal(row.price_range.min_vnd, 25000);
 assert.equal(row.review_note, 'Foody 7,6/10 từ 309 lượt đánh giá');
 const gate = selectVenueQuality([row], {now: Date.parse(NOW)});
 assert.equal(gate.venues.length, 1, JSON.stringify(gate.report));
});
test('thiếu ảnh, ít đánh giá, ngoài nội thành, thiếu giờ, thiếu giá thì không thành dòng', () => {
 assert.equal(foodyRow(item({PicturePathLarge: 'https://www.foody.vn/style/images/deli-dish-no-image.png'}), page(), NOW).loi, 'anh');
 assert.equal(foodyRow(item({TotalReview: 12}), page(), NOW).loi, 'diem_it');
 assert.equal(foodyRow(item({District: 'Huyện Hòa Vang'}), page(), NOW).loi, 'ngoai_noi_thanh');
 assert.equal(foodyRow(item(), '<span itemprop="priceRange"><span>25.000đ</span></span>', NOW).loi, 'gio');
 assert.equal(foodyRow(item(), page(undefined, ''), NOW).loi, 'gia');
});
test('cà phê nhận theo MainCategoryId hoặc mảng Categories', () => {
 assert.equal(foodyRow(item({MainCategoryId: 2}), page(), NOW).row.shelf, 'danang-coffee');
 assert.equal(foodyRow(item({MainCategoryId: 9, Categories: [{Name: 'Café/Dessert'}]}), page(), NOW).row.shelf, 'danang-coffee');
});
test('chọn tối đa 15 mỗi loại, đủ quận, không quán quá túi', () => {
 const rows = [];
 for (let i = 0; i < 40; i++) rows.push(foodyRow(item({Id: i + 1, District: 'Quận ' + ['Hải Châu', 'Liên Chiểu', 'Sơn Trà'][i % 3], MainCategoryId: i % 2 ? 2 : 1, TotalReview: 60 + i}), page(), NOW).row);
 rows.push(foodyRow(item({Id: 99}), page(undefined, '<span>150.000đ - <span>300.000</span>đ'), NOW).row);
 const c = chonQuan(rows, {perKind: 15});
 assert.ok(c.length <= 30); assert.ok(!c.some(r => r.id === 'foody:99'));
 assert.ok(new Set(c.map(r => r.district)).size === 3);
});
test('gói dnQuan: <= 30 quán, đủ ảnh, giá, giờ, quận, còn hạn mới ghi D1', () => {
 const rows = Array.from({length: 14}, (_, i) => foodyRow(item({Id: i + 1}), page(), NOW).row);
 const now = Date.parse(NOW) + 3600e3;
 assert.equal(quanDat({luc: NOW, items: rows}, now), '');
 assert.equal(quanDat({luc: NOW, items: rows.slice(0, 5)}, now), 'it quan');
 assert.match(quanDat({luc: NOW, items: [...rows.slice(1), {...rows[0], image: ''}]}, now), /thieu truong/);
 // 18/12: quá hạn đọc lại thì còn 30 ngày không kèm giá (Foody chặn 403); quá nữa là gói cũ
 assert.equal(quanDat({luc: NOW, items: rows}, Date.parse(NOW) + 9 * 864e5), '');
 assert.equal(quanDat({luc: NOW, items: rows}, Date.parse(NOW) + 38 * 864e5), 'goi cu');
});
test('cổng giữ ngưỡng cũ cho thang 5, thang 10 cần >= 7/10 và >= 50 lượt', () => {
 const {row} = foodyRow(item(), page(), NOW);
 assert.equal(selectVenueQuality([{...row, rating_avg: 6.5}], {now: Date.parse(NOW)}).venues.length, 0);
 assert.equal(selectVenueQuality([{...row, rating_scale: undefined, rating_avg: 7.6}], {now: Date.parse(NOW)}).venues.length, 1);
 assert.equal(selectVenueQuality([{...row, rating_scale: undefined, rating_avg: 4.0}], {now: Date.parse(NOW)}).venues.length, 0);
});

test('Foody chặn (403, 429, trang xác minh) thì job biết là bị chặn, 404 và 500 thì không', async () => {
 const {biChan} = await import('../scripts/danang-foody-job.mjs');
 assert.equal(biChan(403), true); assert.equal(biChan(429), true); assert.equal(biChan(200, '<title>Just a moment...</title>'), true);
 assert.equal(biChan(404), false); assert.equal(biChan(500), false); assert.equal(biChan(200, '{"searchItems":[]}'), false);
});
