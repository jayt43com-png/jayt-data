// 11/12 M2: the pairing pool for Shopee shop codes came from state/out/coupons-optimized.json (git copy of 09/12)
// and vouchers-shopee-all.json (home machine only), so fresh coupon-shopee codes never reached deal cards.
// Real records from run 48677816133 (shop 125656249 had a deal at 120.000đ).
import test from 'node:test';
import assert from 'node:assert/strict';
import {shopeeGateCodesForPairing, pairBestCouponsOnShelves} from '../scripts/export-studio-bundle.mjs';

const NOW = Date.parse('2026-12-11T03:00:00Z');
const gates = {acceptedRecords: [
 {id: 'shopee-1', code: 'VUGI99KVG', shop_id: '125656249', scope: 'shop', minimum_spend: 99000, discount_value: 2500, discount_percentage: null, max_value: 0, expires_at: '2026-12-13T00:27:18.788Z', affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=https%3A%2F%2Fshopee.vn%2Fsearch%3FvoucherCode%3DVUGI99KVG', source_url: 'https://shopee.vn/search?voucherCode=VUGI99KVG', title: 'Giảm 2,500 VNĐ cho đơn tối thiểu 99,000 VNĐ'},
 {id: 'shopee-2', code: 'FSV-123', shop_id: '125656249', minimum_spend: 0, discount_value: 30000, expires_at: '2026-12-20T00:00:00Z', affiliate_url: 'https://go.isclix.com/x', source_url: 'https://shopee.vn/x'},
 {id: 'shopee-3', code: 'OTHER5K', shop_id: '999', minimum_spend: 0, discount_value: 5000, expires_at: '2026-12-20T00:00:00Z', affiliate_url: 'https://go.isclix.com/y', source_url: 'https://shopee.vn/y'},
 {id: 'shopee-4', code: 'SOON', shop_id: '125656249', minimum_spend: 0, discount_value: 9000, expires_at: '2026-12-11T12:00:00Z', affiliate_url: 'https://go.isclix.com/z', source_url: 'https://shopee.vn/z'}
]};
const routeFor = c => ({goPath: '/go/snapshot-' + String(c.code).toLowerCase().padEnd(24, '0').slice(0, 24)});

test('only codes of shops that have a deal, no freeship, > 1 day left', () => {
 const out = shopeeGateCodesForPairing(gates, {now: NOW, shops: new Set(['125656249']), routeFor, generatedAt: new Date(NOW).toISOString()});
 assert.deepEqual(out.map(c => c.code), ['VUGI99KVG']);
 assert.equal(out[0].shop_id, '125656249');
 assert.equal(out[0].min_spend, 99000);
 assert.equal(out[0].value, 2500);
});

test('a deal of that shop gets a best_coupon from the fresh codes', () => {
 const snapshot = {shelves: [{id: 'deals', items: [{id: 'shopee:shopee:1', platform: 'shopee', status: 'AVAILABLE', priceVnd: 120000, shop_id: '125656249', title: 'Hộp đựng', goPath: '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa'}]}]};
 const extra = shopeeGateCodesForPairing(gates, {now: NOW, shops: new Set(['125656249']), routeFor, generatedAt: new Date(NOW).toISOString()});
 pairBestCouponsOnShelves(snapshot, {now: NOW, extraCoupons: extra});
 const it = snapshot.shelves[0].items[0];
 assert.ok(it.best_coupon, 'best_coupon missing');
 assert.equal(it.price_after_coupon, 117500);
});
