import test from 'node:test'; import assert from 'node:assert/strict';
import {pickShopeeFlashLive, makeLiveDealMulti, SHOPEE_FLASH_MIN_LEFT_MS} from '../scripts/export-studio-bundle.mjs';
const H = 3600e3, now = Date.parse('2026-12-10T08:00:00Z');
const rec = (id, exp) => ({id: `shopee:${id}`, product_id: String(id), platform: 'shopee', title: 'Binh giu nhiet inox 500ml', name: 'Binh giu nhiet inox 500ml', price_vnd: 99000, price_original: 199000, listing_price_vnd: 199000, sale_pct_declared: 50, image: 'https://down-vn.img.susercontent.com/file/abc', url: `https://shopee.vn/product/1/${id}`, product_url: `https://shopee.vn/product/1/${id}`, aff_link: `https://go.isclix.com/deep_link/7056405346456083290/47515844?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F1%2F${id}`, observed_at: new Date(now - 10 * 60e3).toISOString(), expires_at: exp});
const doc = recs => ({schema: 'jayt-at-deep-deals-v1', status: 'OK', observed_at: new Date(now - 10 * 60e3).toISOString(), records: recs});
test('flash: chi lay mon con >= 2 gio, giu expires_at', () => {
 const out = pickShopeeFlashLive(doc([rec(11, new Date(now + 3 * H).toISOString()), rec(12, new Date(now + 1 * H).toISOString()), rec(13, new Date(now - H).toISOString()), rec(14, '')]), now, 24 * H);
 assert.deepEqual(out.map(r => r.product_id), ['11']);
 assert.equal(out[0].expires_at, new Date(now + 3 * H).toISOString());
 assert.equal(SHOPEE_FLASH_MIN_LEFT_MS, 2 * H);
});
test('flash: tep rong/sai thi khong bia', () => {
 assert.deepEqual(pickShopeeFlashLive(null, now, 24 * H), []);
 assert.deepEqual(pickShopeeFlashLive({schema: 'x', records: [rec(1, new Date(now + 5 * H).toISOString())]}, now, 24 * H), []);
});
test('makeLiveDealMulti: co expiresAtIso thi xuat expiresAt, khong co thi khong', () => {
 const base = {id: 'shopee:shopee:11', platformKey: 'shopee', name: 'Binh', priceVnd: 99000, listingPriceVnd: 199000, route: {aff_link: 'https://s.shopee.vn/x', goPath: '/go/snapshot-0123456789abcdef01234567'}, localImagePath: '/assets/deals/a.webp', observedAtIso: new Date(now).toISOString(), sourceUpdatedAtIso: new Date(now).toISOString()};
 assert.equal(makeLiveDealMulti({...base, expiresAtIso: '2026-12-10T11:00:00.000Z'}).expiresAt, '2026-12-10T11:00:00.000Z');
 assert.equal('expiresAt' in makeLiveDealMulti(base), false);
});

