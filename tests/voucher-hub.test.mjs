import assert from 'node:assert/strict';
import {test} from 'node:test';
import {voucherHub} from '../lib/vouchers/voucher-hub.mjs';

const now = Date.parse('2026-11-16T03:00:00Z');
const item = (id, extra = {}) => ({id: 'shopee:' + id, platform: 'shopee', code: 'CODE' + id, goPath: '/go/snapshot-abc' + id, terms: 'Giảm ngay ₫20.000 cho đơn hàng từ ₫300.000',
 source: {label: 'shopee.vn', checkedAt: '2026-11-16T02:30:00Z'}, expires_at: '2026-11-18T00:00:00Z', ...extra});
const row = (id, extra = {}) => ({id, merchant: 'shopee', scope: 'shop', shop_id: '77', title: '[Shop Mẫu]-Giảm ngay ₫20.000', description: 'Giảm ngay ₫20.000 cho đơn hàng từ ₫300.000', minimum_spend: 300000, discount_value: 20000, max_value: 0, observed_at: '2026-11-16T02:30:00Z', ...extra});

test('hub: shop codes with a real value and /go path are shown, by segment, never as platform codes; an unknown minimum stays visible flagged min_known:false (17/11)', () => {
 const rows = new Map([['shopee:a', row('a')], ['shopee:b', row('b', {minimum_spend: 40000, discount_value: 5000})], ['shopee:c', row('c', {minimum_spend: null})], ['shopee:d', row('d', {title: 'Không có tên shop'})]]);
 const hub = voucherHub([item('a'), item('b'), item('c'), item('d'), item('e', {goPath: null})], rows, {now, minimumOf: r => r.minimum_spend ?? undefined});
 assert.equal(hub.platformVouchersCount, 0);
 assert.equal(hub.shopVouchersCount, 3);
 assert.equal(Object.values(hub.segments).flat().filter(x => x.min_known === false).length, 1);
 assert.ok(Object.values(hub.segments).flat().every(x => !/tối thiểu 0/i.test(x.terms)));
 assert.equal(hub.defaultTab, 'shop');
 assert.deepEqual(hub.segmentCounts, {under50k: 2, from50kTo200k: 0, over200k: 1});
 assert.ok(hub.honestBannerMessage.includes('0'), 'says that platform-wide codes are 0');
});
test('hub: nothing displayable gives an honest empty banner', () => {
 const hub = voucherHub([], new Map(), {now});
 assert.equal(hub.totalDisplayable, 0);
 assert.ok(hub.honestBannerMessage);
});