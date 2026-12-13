// 13/12 M1 DS3: nhãn ảnh băng rôn và chia đều theo shop.
import test from 'node:test';
import assert from 'node:assert/strict';
import {bamAnh, chiaShop, docTsv, ganBangRon, laBangRon, laSach} from '../lib/anh-bang-ron.mjs';

const anh = (f) => { const data = Buffer.alloc(256 * 256 * 4, 255); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const c = f(x, y); if (c) data.set(c, (y * 256 + x) * 4); } return {width: 256, height: 256, data}; };
const sach = anh((x, y) => x > 60 && x < 196 && y > 40 && y < 216 && [40, 40, 44, 255]);
const vienDo = anh((x, y) => (y < 30 || y > 225) ? [230, 20, 20, 255] : x > 60 && x < 196 && y > 60 && y < 196 && [40, 40, 44, 255]);

test('anh mot mon nen trang khong phai bang ron; mang do day o mep la bang ron', () => {
  assert.equal(laBangRon(sach, {words: 2, text: 'ABC'}), null);
  assert.equal(laBangRon(vienDo, null), 'mau-mep');
});
test('nhieu chu hoac it chu ma toan chu quang cao la bang ron; sach thi bo qua chu', () => {
  assert.equal(laBangRon(sach, {words: 14, text: 'x'}), 'nhieu-chu');
  assert.equal(laBangRon(sach, {words: 6, text: 'FREESHIP TOAN QUOC CHINH HANG gia tot'}), 'chu-quang-cao');
  assert.equal(laBangRon(sach, {words: 30, text: 'x'}, {sach: true}), null);
});
test('doc tsv: chi tinh chu do tin >= 60, co chu cai', () => {
  const h = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
  assert.deepEqual(docTsv([h, '1\t1\t0\t0\t0\t0\t0\t0\t100\t50\t-1\t', '5\t1\t1\t1\t1\t1\t0\t0\t20\t10\t91\tFREESHIP', '5\t1\t1\t1\t1\t2\t0\t0\t1\t1\t30\tSALE', '5\t1\t1\t1\t1\t3\t0\t0\t1\t1\t95\t--', '4\t1\t1\t1\t1\t0\t0\t0\t1\t1\t-1\t'].join('\n')), {words: 1, text: 'FREESHIP', dt: 0.04, cao: 0.2});
});
// 13/12 TĐH: số chữ, diện tích chữ lấy từ lượt đo thật run 49050520916 (eng, 640px). Ảnh dùng nền trắng để màu mép không quyết định.
test('duong: lau kinh chu doc, cap 20W bang chu, dau goi chu phu anh, bia sach co MEGA SALE', () => {
  assert.equal(laBangRon(sach, {words: 3, text: 'aa ro im', dt: 0.009, xoay: {goc: -90, words: 7, dt: 0.038, text: 'BAM CHAT VAO KINH LAU SACH SE'}}), 'chu-doc');
  assert.equal(laBangRon(sach, {words: 4, text: 'hoco For Apple Original', dt: 0.023}), 'chu-quang-cao');
  assert.equal(laBangRon(sach, {words: 9, text: 'RY DAU GOl DAU HOA THORAKAO Nudi', dt: 0.047}), 'chu-phu-anh');
  assert.equal(laBangRon(sach, {words: 9, text: '12 12 MEGA SALE VOUCHER 20K TIENG ANH', dt: 0.05}, {sach: true}), 'chu-quang-cao');
});
test('am: anh san pham nen trang sach, bia sach that khong gan co', () => {
  assert.equal(laBangRon(sach, {words: 0, text: '', dt: 0}), null);
  assert.equal(laBangRon(sach, {words: 11, text: 'Nuol phit ewe cho be ach ing One Big phi Bie', dt: 0.018}), null);
  assert.equal(laBangRon(sach, {words: 9, text: 'im a aa BS Thi Theo con da san', dt: 0.025}), null);
  assert.equal(laBangRon(sach, {words: 30, text: 'Semantic Error Loi Logic Tap 2'}, {sach: true}), null);
});
test('bien: logo hang nho khong gan co', () => {
  assert.equal(laBangRon(sach, {words: 2, text: 'MENG aS', dt: 0.025}), null);
  assert.equal(laBangRon(sach, {words: 3, text: 'HANG GIA GOC', dt: 0.004}), null);
  assert.equal(laBangRon(sach, {words: 3, text: 'hoco Official', dt: 0.006}), null);
});
test('gan nhan theo bam anh, khong bo mon, khong go nhan cu', () => {
  const it = [{image: 'https://a/1.jpg'}, {image: 'https://a/2.jpg', imageKind: 'banner'}, {image: 'https://a/3.jpg'}];
  assert.equal(ganBangRon(it, new Set([bamAnh('https://a/1.jpg')])), 1);
  assert.deepEqual(it.map((x) => x.imageKind || ''), ['banner', 'banner', '']);
});
test('chia shop: cung bac 5% thi lan luot tung shop, bac cao van truoc, du so mon', () => {
  const it = [...Array(6)].map((_, i) => ({id: 'a' + i, shop_id: 'A', discountRate: 52})).concat([{id: 'b0', shop_id: 'B', discountRate: 51}, {id: 'c0', shop_id: 'C', discountRate: 50}, {id: 'd0', shop_id: 'D', discountRate: 40}]);
  const ra = chiaShop(it);
  assert.equal(ra.length, it.length); assert.deepEqual(ra.slice(0, 4).map((x) => x.shop_id), ['A', 'B', 'C', 'A']); assert.equal(ra.at(-1).id, 'd0');
});
test('nhan sach', () => { assert.ok(laSach({loai: 'sach'})); assert.ok(laSach({category: 'Sách kỹ năng'})); assert.ok(!laSach({category: 'Đồ bếp'})); });
