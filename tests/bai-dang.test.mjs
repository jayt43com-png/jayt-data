import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {khungLuc, dien, giamThat, chonDeal, chonMa, dungBai, soatChu, htmlBai, tenNgan, vnd} from '../scripts/bai-dang.mjs';

const mau = JSON.parse(readFileSync('data/copy/bai-dang.json', 'utf8'));
const NOW = Date.parse('2026-12-12T01:00:00Z'); // 08:00 VN
const deal = (o = {}) => ({id: 'tiki:1', platform: 'Tiki', name: 'Sách Hay', priceVnd: 40000, listingPriceVnd: 100000, discountRate: 60, unverifiedDiscount: false, goPath: '/go/snapshot-a', image: 'https://salt.tikicdn.com/a.jpg', ...o});
const ma = (o = {}) => ({platform: 'shopee', status: 'AVAILABLE', code: 'ABC10', discount_vnd: 30000, min_known: true, min_spend: 100000, expiresAt: '2026-12-20T00:00:00Z', goPath: '/go/snapshot-m', ...o});

test('khung theo giờ VN, ngoài khung thì null', () => {
  assert.equal(khungLuc(NOW), '0800');
  assert.equal(khungLuc(Date.parse('2026-12-12T12:35:00Z')), '1945');
  assert.equal(khungLuc(Date.parse('2026-12-12T16:00:00Z')), null);
});

test('chỗ {..} không có số thật thì không điền', () => {
  assert.equal(dien('Còn {gia}.', {gia: null}), null);
  assert.equal(dien('Còn {gia}.', {gia: '9.000đ'}), 'Còn 9.000đ.');
});

test('chỉ món giảm thật: bỏ giá đứng yên >= 7 ngày, gạch không có trong lịch sử, giảm chưa kiểm', () => {
  assert.ok(giamThat(deal()));
  assert.ok(!giamThat(deal({gia_dung_yen_ngay: 7})));
  assert.ok(!giamThat(deal({gach_co_trong_lich_su: false})));
  assert.ok(!giamThat(deal({unverifiedDiscount: true})));
  assert.ok(!giamThat(deal({discountRate: 20})));
});

test('ưu tiên giá <= 1 triệu, giảm sâu trước', () => {
  const {mon} = chonDeal([deal({id: 'a', priceVnd: 2e6, listingPriceVnd: 9e6, platform: 'Lazada'}), deal({id: 'b'})], 1);
  assert.equal(mon[0].id, 'b');
});

test('bài deal đủ số, có link JayT kèm from/b/p, qua copy-gate', () => {
  const b = dungBai('0800', {deals: [deal(), deal({id: 'l', platform: 'Lazada', goPath: '/go/snapshot-b'})], ma: [ma()]}, mau, NOW);
  assert.ok(!b.bo, b.bo);
  assert.deepEqual(soatChu(b.dong), []);
  assert.ok(b.dong.length <= 7);
  assert.equal(b.dong[1].href, 'https://jayt43.com/go/snapshot-a'); // /go?query 404 trên production -> link trơn
  assert.match(b.dong.at(-2).href, /^https:\/\/jayt43\.com\/mua\?from=telegram&b=0800$/);
  assert.equal(b.anh, 'https://salt.tikicdn.com/a.jpg');
  assert.match(htmlBai(b.dong), /<a href="https:\/\/jayt43\.com\/go\/snapshot-a">/);
});

test('không có số thật thì bỏ bài, không đăng bài rỗng', () => {
  assert.ok(dungBai('0800', {deals: [deal({unverifiedDiscount: true})], ma: []}, mau, NOW).bo);
  assert.ok(dungBai('1145', {ma: [ma({min_known: false})]}, mau, NOW).bo);
  assert.ok(dungBai('1945', {flash: [], dealsShopee: []}, mau, NOW).bo);
  assert.ok(dungBai('1030', {fnb: {generated_at: '2026-12-01T00:00:00Z', offers: []}}, mau, NOW).bo);
});

test('mã: hết hạn trong 1 giờ hoặc không rõ đơn tối thiểu thì bỏ', () => {
  assert.equal(chonMa([ma({expiresAt: '2026-12-12T01:30:00Z'}), ma({min_known: false})], NOW).length, 0);
});

test('copy-gate chặn chữ cấm và IN HOA', () => {
  assert.ok(soatChu([{text: 'Nhanh tay kẻo sắp hết!'}]).length);
  assert.ok(soatChu([{text: 'SALE KHỦNG HÔM NAY giảm 50%.'}]).length);
});

test('tên món IN HOA đổi chữ thường, giữ mã thương hiệu ngắn', () => {
  assert.equal(tenNgan('ÁO THUN CỔ TRÒN NAM NỮ'), 'Áo thun cổ tròn nam nữ');
  assert.equal(tenNgan('Máy giặt LG 14kg cửa trước'), 'Máy giặt LG 14kg cửa trước');
  assert.equal(vnd(11590000), '11.590.000đ');
});
