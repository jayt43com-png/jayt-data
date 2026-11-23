import test from 'node:test';
import assert from 'node:assert/strict';
import {publicationGate} from '../scripts/cloud-feed-jobs.mjs';

// V2-11180: Shopee and TikTok Shop records must carry their own product_url (registry); the product is never read back out of the affiliate link's `url` parameter.
const NOW = Date.parse('2026-11-23T12:00:00Z'), OBS = new Date(NOW - 3600000).toISOString();
const shopeeLink = 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent('https://shopee.vn/product/1/2000001');
const tiktokLink = 'https://go.isclix.com/deep_link/7056405346456083290/6648523843406889655?url=' + encodeURIComponent('https://shop.tiktok.com/view/product/1735575053963528024?region=VN&local=en');
const gate = async records => {
 try { return {ok: await publicationGate({records, guard: {status: 'AVAILABLE'}, total_rows: records.length}, {now: NOW, minimumRecords: 1, http: {get: async () => ({status: 500})}, budgetMs: 1000})}; }
 catch (error) { return {error}; }
};
test('Shopee/TikTok không có product_url trong registry => NO_PRODUCT_URL, không đi kiểm redirect bằng URL lấy từ aff_link', async () => {
 for (const [aff_link, platform] of [[shopeeLink, 'shopee'], [tiktokLink, 'tiktokshop']]) {
  const out = await gate([{id: platform + ':x', platform, aff_link, observed_at: OBS, fixtureOnly: false}]);
  assert.ok(out.error, platform); assert.equal(out.error.detail.reasons.NO_PRODUCT_URL, 1, platform); assert.equal(out.error.detail.redirectChecked, 0);
 }
});
test('có product_url thì được đi kiểm (không bị chặn bởi NO_PRODUCT_URL); Tiki/CellphoneS vẫn dùng url của aff_link như trước', async () => {
 const withUrl = await gate([{id: 'shopee:y', platform: 'shopee', aff_link: shopeeLink, product_url: 'https://shopee.vn/product/1/2000001', observed_at: OBS, fixtureOnly: false}]);
 assert.ok(!withUrl.error?.detail?.reasons?.NO_PRODUCT_URL);
 const tiki = await gate([{id: 'tiki:z', platform: 'tiki', aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent('https://tiki.vn/x-p1.html?spid=2'), observed_at: OBS, fixtureOnly: false}]);
 assert.ok(!tiki.error?.detail?.reasons?.NO_PRODUCT_URL);
});
