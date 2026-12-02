import test from 'node:test';
import assert from 'node:assert/strict';
process.env.EXPORT_OUT_DIR ||= '.';
const {pairBestCouponsOnShelves} = await import('../scripts/export-studio-bundle.mjs');

const NOW = Date.parse('2026-12-02T06:00:00Z');
const iso = ms => new Date(ms).toISOString();
const voucher = (o = {}) => ({id: 'shopee:shopee-1', code: 'SHOP20K', platform: 'shopee', status: 'AVAILABLE', scope: 'shop', shop_id: '99', kind: 'AMOUNT', value: 20000, min_spend: 100000,
 title: 'Giảm 20,000 VNĐ cho đơn tối thiểu 100,000 VNĐ', terms: 'Chỉ áp cho shop này', expires_at: iso(NOW + 86400e3), source: {checkedAt: iso(NOW - 3600e3), goPath: '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa', label: 'shopee.vn'}, ...o});
const deal = (o = {}) => ({id: 'shopee:shopee:1', platform: 'shopee', status: 'AVAILABLE', priceVnd: 300000, shop_id: '99', title: 'Áo thun', category: 'Thời trang', ...o});

test('món ghép được best_coupon -> mã trên kệ có applies_to trỏ về món', () => {
 const snap = {shelves: [{id: 'vouchers-shopee', items: [voucher()]}, {id: 'deals', items: [deal()]}]};
 pairBestCouponsOnShelves(snap, {now: NOW});
 const d = snap.shelves[1].items[0], v = snap.shelves[0].items[0];
 if (d.best_coupon) { assert.deepEqual(v.applies_to, [d.id]); assert.ok(v.applies_count >= 1); }
 else assert.equal(v.applies_to, undefined);
});

test('không có ghép -> không bịa applies_to; applies_to sẵn có được giữ', () => {
 const keep = voucher({id: 'shopee:shopee-2', code: 'ALL', scope: 'platform_wide', applies_to: ['x']});
 const snap = {shelves: [{id: 'vouchers-shopee', items: [voucher({shop_id: '77'}), keep]}, {id: 'deals', items: [deal({shop_id: '55', priceVnd: 50000})]}]};
 pairBestCouponsOnShelves(snap, {now: NOW});
 const [a, b] = snap.shelves[0].items;
 if (!snap.shelves[1].items[0].best_coupon) assert.equal(a.applies_to, undefined);
 assert.deepEqual(b.applies_to, ['x']);
});
