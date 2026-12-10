// 10/12 M2 -> M4: nhãn kênh mã (live / flash / ngày), không gắn nhầm tên shop hay "áp trực tiếp".
import test from 'node:test';
import assert from 'node:assert/strict';
import {couponChannel, tagCouponChannels} from '../lib/coupon-channel.mjs';

test('flash sale và Lazada Flash Deals -> flash', () => {
  assert.deepEqual(couponChannel({title: '[12.12 Sale] Khuyến mãi TikTok Shop giảm đến 90% flash sale to chốt năm'}), {kenh: 'flash'});
  assert.deepEqual(couponChannel({title: 'Lazada Flash Deals'}), {kenh: 'flash'});
});
test('mã live thật -> live', () => {
  assert.deepEqual(couponChannel({title: 'Mã live giảm 50K', description: 'Chỉ dùng trong phiên livestream của shop'}), {kenh: 'live'});
});
test('thứ trong tuần -> ngay', () => {
  assert.deepEqual(couponChannel({title: '[Thứ 6] Khuyến mãi TikTok Shop giảm đến 50%'}), {kenh: 'ngay', ngay: 'thứ 6'});
});
test('âm tính: tên shop PINKFLASH, "áp trực tiếp", mã thường', () => {
  assert.equal(couponChannel({title: '[PINKFLASH Official Store]-Giảm 100,000 VNĐ'}), null);
  assert.equal(couponChannel({title: 'Voucher TikTok Shop giảm 30%', description: 'Lưu và áp trực tiếp trên TikTok Shop'}), null);
  assert.equal(couponChannel({title: 'Mã Shopee 7311250K · Giảm 30% tối đa 50.000đ'}), null);
});
test('tagCouponChannels gắn vào kệ vouchers-* và liveCouponsMulti, bỏ kệ deal', () => {
  const b = {snapshot: {shelves: [{id: 'vouchers-lazada', items: [{title: 'Lazada Flash Deals'}]}, {id: 'deals', items: [{title: 'flash sale nồi'}]}]},
    liveCouponsMulti: [{title: '[Thứ 2] Voucher'}]};
  assert.deepEqual(tagCouponChannels(b), {live: 0, flash: 1, ngay: 1});
  assert.equal(b.snapshot.shelves[1].items[0].kenh, undefined);
});
