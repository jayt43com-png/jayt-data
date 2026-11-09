'use strict';

// Machine-generated test data only; never loaded by production or as fallback.
const now = Date.parse('2026-11-09T12:00:00+07:00');
const checkedAt = new Date(now - 3600000).toISOString();
const expiresAt = new Date(now + 3600000).toISOString();
function fixture() {
 const item = (id, extra = {}) => ({id, rank: 1, title: `Món thử ${id}`, platform: 'shopee', image: null,
  source: {label: 'Nguồn thử nghiệm', checkedAt, goPath: `/go/snapshot-fixture-${id}`}, expiresAt,
  reason: 'Dữ liệu giả lập kiểm thử', status: 'AVAILABLE', statusReason: 'Đã kiểm trong mẫu thử',
  goPath: `/go/snapshot-fixture-${id}`, priceVnd: 200000, terms: 'Chỉ dùng trong kiểm thử', code: null, ...extra});
 const products = Array.from({length: 5}, (_, i) => item(`product-${i + 1}`));
 const coupon = (id, value) => item(id, {priceVnd: null, code: id.toUpperCase(), personalization: {
  applicableItemIds: products.map(row => row.id), voucher: {scope: 'item', kind: 'fixed', value, minSpendVnd: 100000, minPeople: 1}
 }});
 const oldCoupons = [coupon('coupon-1', 30000), coupon('coupon-2', 40000), coupon('coupon-3', 50000)];
 const venue = item('restaurant', {platform: 'partner', personalization: {district: 'hai-chau'}});
 const hours = {schedule: {week: Object.fromEntries(Array.from({length: 7}, (_, day) => [day, [['08:00', '22:00']]]))}, checkedAt, expiresAt};
 const coffee = item('coffee', {title: 'Cà phê mẫu thử', platform: 'partner', openingHours: hours, isOpenNow: true,
  personalization: {district: 'hai-chau', tastes: ['ít ngọt']}});
 const groupCoupon = item('group', {platform: 'partner', code: 'NHOM100', priceVnd: null, personalization: {
  district: 'hai-chau', applicableItemIds: [venue.id], voucher: {scope: 'group', kind: 'fixed', value: 100000, minSpendVnd: 600000, minPeople: 5}
 }});
 const shelf = (id, items) => ({id, title: id, status: items.length ? 'READY' : 'EMPTY', emptyReason: items.length ? null : `Lý do riêng ${id}`, items});
 const ids = ['deals', 'vouchers-shopee', 'vouchers-tiktokshop', 'vouchers-lazada', 'vouchers-tiki', 'vouchers-cellphones',
  'danang-places', 'danang-cinemas', 'danang-events', 'danang-coffee', 'books', 'countdown11', 'quick-picks', 'my-cabinet'];
 const initial = {schema: 'site-snapshot-v1', fixtureOnly: true, generatedAt: new Date(now - 1800000).toISOString(),
  shelves: ids.map(id => shelf(id, id === 'deals' ? products : id === 'vouchers-shopee' ? oldCoupons :
   id === 'danang-places' ? [venue, groupCoupon] : id === 'danang-coffee' ? [coffee] : []))};
 const current = structuredClone(initial);
 current.generatedAt = new Date(now).toISOString();
 current.shelves[0].items[0].priceVnd = 170000;
 current.shelves[0].items[1].priceVnd = 180000;
 current.shelves[1].items.push(coupon('coupon-4', 60000), coupon('coupon-5', 20000));
 return {now, initial, current, savedIds: [...products.map(row => row.id), ...oldCoupons.map(row => row.id)],
  bill: {now, totalVnd: 650000, people: 5, venueId: venue.id}};
}
module.exports = {fixture};
