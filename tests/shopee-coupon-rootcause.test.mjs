import test from 'node:test';
import assert from 'node:assert/strict';
import {openShopVoucher} from '../lib/deal-coupon-matcher.mjs';
import {shopCouponKeys} from '../scripts/build-snapshot.mjs';
import {collectShopeeProducts} from '../scripts/shopee-product-job.mjs';

const shop = (description, extra = {}) => ({scope: 'shop', shop_id: '125656249', description, ...extra});
test('mã shop chỉ có điều kiện "đơn tối thiểu" -> mở cho mọi người mua trong shop', () => {
 assert.equal(openShopVoucher(shop('Giảm 3,500 VNĐ cho đơn tối thiểu 99,000 VNĐ')), true);
 assert.equal(openShopVoucher(shop('Giảm 10%-tối đa 20,000 VNĐ cho đơn tối thiểu 199,000 VNĐ')), true);
 assert.equal(openShopVoucher({scope: 'shop', shop_id: '1', title: '[Điện Tử Vũ Gia]-Giảm 5,000 VNĐ cho đơn tối thiểu 299,000 VNĐ'}), true);
});
test('có từ hạn chế (người mua mới, thanh toán, app, livestream, follow) hoặc ngoài mẫu -> không tự suy', () => {
 for (const text of ['Giảm 5,000 VNĐ cho đơn tối thiểu 99,000 VNĐ cho người mua mới', 'Giảm 5,000 VNĐ khi thanh toán bằng ví cho đơn tối thiểu 99,000 VNĐ',
  'Giảm 5,000 VNĐ cho đơn tối thiểu 99,000 VNĐ trên ứng dụng', 'Giảm 5,000 VNĐ cho đơn tối thiểu 99,000 VNĐ khi theo dõi shop', 'Tặng quà cho mọi đơn', ''])
  assert.equal(openShopVoucher(shop(text)), false, text);
});
test('đột biến: không phải mã shop hoặc thiếu shop_id -> không mở', () => {
 assert.equal(openShopVoucher({scope: 'toan_san', shop_id: '1', description: 'Giảm 3,500 VNĐ cho đơn tối thiểu 99,000 VNĐ'}), false);
 assert.equal(openShopVoucher({scope: 'shop', description: 'Giảm 3,500 VNĐ cho đơn tối thiểu 99,000 VNĐ'}), false);
 assert.equal(openShopVoucher(null), false);
});
test('shopCouponKeys: giữ trên kệ mã của shop có sản phẩm trong catalog (theo shop_id hoặc URL)', () => {
 const coupons = [{id: 'a', platform: 'shopee', shop_id: '10'}, {id: 'b', platform: 'shopee', shop_id: '20'}, {id: 'c', platform: 'tiki', shop_id: '10'}];
 const keys = shopCouponKeys(coupons, [{platform: 'shopee', shop_id: '10'}, {platform: 'shopee', product_url: 'https://shopee.vn/product/20/999'}, {platform: 'shopee', shop_id: '0'}]);
 assert.deepEqual([...keys].sort(), ['shopee:a', 'shopee:b']);
 assert.deepEqual([...shopCouponKeys([], [])], []);
});
const feedRow = (price, discount) => ({domain: 'shopee.vn', url: 'https://shopee.vn/product/125656249/4139541873', name: 'Remote tivi', cate: 'Công nghệ', price, discount,
 image: 'https://cf.shopee.vn/file/x', update_time: '12-11-2026T01:30:22', aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent('https://shopee.vn/product/125656249/4139541873')});
test('giá bán giả của feed (14đ cho món 100.000đ) bị loại, giảm thật (30%) vẫn nhận', () => {
 const now = Date.parse('2026-11-13T05:00:00Z'), feed = rows => ({success: true, observed_at: '2026-11-13T04:00:00Z', data: rows});
 const bad = collectShopeeProducts(feed([feedRow(100000, 14)]), {now});
 assert.equal(bad.records.length, 0); assert.deepEqual(bad.held.map(h => h.reason), ['IMPLAUSIBLE_SALE_PRICE']);
 const good = collectShopeeProducts(feed([feedRow(100000, 70000)]), {now});
 assert.equal(good.records.length, 1);
});