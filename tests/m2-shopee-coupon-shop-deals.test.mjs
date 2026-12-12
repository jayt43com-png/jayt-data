// 11/12 M2 (B): 102 Shopee deals came from 20 shops, only 2 of which had live codes (4998 codes / 1175 shops).
// This job adds deep deals (>= 30%) from shops that have a code the item price can actually use. Adds, never replaces.
import test from 'node:test';
import assert from 'node:assert/strict';
import {bestShopCode, selectCouponShopDeals, mergeCandidates, runShopeeCouponShopDeals} from '../scripts/shopee-coupon-shop-deals-job.mjs';

const code = (shop, c, min, val, extra = {}) => ({id: 'shopee-' + c, code: c, shop_id: String(shop), scope: 'shop', minimum_spend: min, discount_value: val, discount_percentage: null, max_value: 0, expires_at: '2099-01-01T00:00:00Z', ...extra});
// 12/12: datafeed Shopee thật: price = giá bán, discount = % sàn khai (không có giá gốc).
const feed = (shop, pid, sale, pct, extra = {}) => ({domain: 'shopee.vn', product_id: '322_' + pid, url: `https://shopee.vn/product/${shop}/${pid}?x=1`, name: 'Bình giữ nhiệt ' + pid, cate: '', price: sale, discount: pct, image: 'https://cf.shopee.vn/file/a' + pid, aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=x', shop_id: String(shop), shop_name: 'S' + shop, update_time: '2026-12-11T01:00:00Z', ...extra});
const NOW = Date.parse('2026-12-11T03:00:00Z');

test('best code: amount codes need min spend <= sale price; FSV and expired never count', () => {
 const codes = [code(1, 'A10', 100000, 10000), code(1, 'B30', 300000, 30000), code(1, 'FSV-1', 0, 50000), code(1, 'OLD', 0, 90000, {expires_at: '2026-12-11T05:00:00Z'})];
 assert.equal(bestShopCode(codes, 150000, NOW).code, 'A10');
 assert.equal(bestShopCode(codes, 350000, NOW).code, 'B30');
 assert.equal(bestShopCode(codes, 50000, NOW), null);
});

test('best code: percent with cap', () => {
 const c = code(2, 'P10', 0, 0, {discount_percentage: 10, max_value: 20000});
 assert.equal(bestShopCode([c], 500000, NOW).save_vnd, 20000);
 assert.equal(bestShopCode([c], 100000, NOW).save_vnd, 10000);
});

test('select: only shops with a usable code, discount >= 30, sorted by deepest first then lowest final price', () => {
 const byShop = new Map([['1', [code(1, 'A10', 0, 10000)]], ['2', [code(2, 'Z5', 0, 5000)]]]);
 const rows = [feed(1, 11, 100000, 50), feed(1, 12, 180000, 10), feed(3, 13, 60000, 70), feed(2, 14, 40000, 60), feed(2, 15, 50000, 50)];
 const out = selectCouponShopDeals(rows, byShop, {now: NOW});
 assert.deepEqual(out.map(r => r.product_id), ['322_14', '322_15', '322_11']);
 const r = out[0];
 assert.equal(r.price_vnd, 40000);
 assert.equal(r.listing_price_vnd, null);
 assert.equal(r.discount_rate, 60);
 assert.equal(r.sale_pct_declared, 60);
 assert.equal(r.shop_id, '2');
 assert.equal(r.product_url, 'https://shopee.vn/product/2/14');
 assert.equal(r.coupon_hint.code, 'Z5');
 assert.equal(r.coupon_hint.price_after_coupon, 35000);
 assert.equal(r.id, 'shopee:14');
});

test('merge adds, never removes existing records (luat 22), newer copy of the same id wins', () => {
 const prev = {schema: 'jayt-shopee-history-deals-v1', records: [{id: 'shopee:1', observed_at: '2026-12-09T00:00:00Z'}, {id: 'shopee:2', observed_at: '2026-12-09T00:00:00Z'}]};
 const merged = mergeCandidates(prev, [{id: 'shopee:2', observed_at: '2026-12-11T00:00:00Z'}, {id: 'shopee:3', observed_at: '2026-12-11T00:00:00Z'}]);
 assert.deepEqual(merged.records.map(r => r.id).sort(), ['shopee:1', 'shopee:2', 'shopee:3']);
 assert.equal(merged.records.find(r => r.id === 'shopee:2').observed_at, '2026-12-11T00:00:00Z');
});

test('run: cursor + cap, writes merged file, reports pages/total', async () => {
 const pages = {1: [...Array(50)].map((_, i) => feed(1, 100 + i, 100000, 50)), 2: [feed(1, 999, 90000, 55)]};
 const fetchImpl = async url => { const p = Number(new URL(url).searchParams.get('page')); return {ok: true, status: 200, json: async () => ({data: pages[p] || [], total: 51})}; };
 let state = null, out = null;
 const r = await runShopeeCouponShopDeals({token: 't', fetchImpl, pauseMs: 0, now: () => NOW, gates: {acceptedRecords: [code(1, 'A10', 0, 10000)]}, readState: async () => state, writeState: async s => { state = s; }, readPrev: async () => ({schema: 'jayt-shopee-history-deals-v1', records: [{id: 'shopee:old'}]}), write: async b => { out = b; }});
 assert.equal(r.lap_done, true);
 assert.equal(r.total, 51);
 assert.equal(r.added, 51);
 assert.equal(out.records.length, 52);
 assert.equal(state.next_page, 1);
});

// 11/12: AT datafeed returns empty shop_id for the whole feed (run 48741620458: row_shops 1, in_code_shop 0).
test('shop comes from the product link when shop_id is empty (also -i.<shop>.<item> inside aff_link)', async () => {
 const {shopItemFromRow} = await import('../scripts/shopee-coupon-shop-deals-job.mjs');
 const byShop = new Map([['2', [code(2, 'AAA', 0, 10000)]]]);
 const a = feed(2, 21, 50000, 50, {shop_id: ''});
 const b = feed(2, 22, 50000, 50, {shop_id: '', url: '', aff_link: 'https://go.isclix.com/deep_link/1/2?url=' + encodeURIComponent('https://shopee.vn/binh-i.2.22')});
 assert.deepEqual(shopItemFromRow(b), {shop: '2', item: '22'});
 const out = selectCouponShopDeals([a, b], byShop, {now: Date.parse('2026-12-11T00:00:00Z')});
 assert.deepEqual(out.map(r => r.shop_id + '/' + r.product_url.split('/').pop()), ['2/21', '2/22']);
});

// 12/12 M2 (run 48924733381: code_ok 0/320): discount la % chu khong phai gia ban; doc nham thi gia ban = 45d, khong ma nao du don.
test('regression: discount is the declared %, price is the sale price -> codes with min spend match', () => {
 const byShop = new Map([['7', [code(7, 'LATR5K0', 120000, 5000)]]]);
 const out = selectCouponShopDeals([feed(7, 71, 200000, 45)], byShop, {now: NOW});
 assert.equal(out.length, 1);
 assert.equal(out[0].price_vnd, 200000);
 assert.equal(out[0].coupon_hint.price_after_coupon, 195000);
 assert.deepEqual(selectCouponShopDeals([feed(7, 72, 100000, 45)], byShop, {now: NOW}), []); // duoi don toi thieu: khong ghep
 assert.deepEqual(selectCouponShopDeals([feed(7, 73, 200000, 0)], byShop, {now: NOW}), []); // khong co % khai: bo
});