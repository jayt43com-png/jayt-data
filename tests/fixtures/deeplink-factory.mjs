import permissions from '../../config/campaign-permissions.json' with {type: 'json'};

// Mẫu tự dựng theo cấu trúc issued-link trong affiliate-and-truth-guard.json.
// Không phải mẫu được AccessTrade cấp phép tạo link trên production.
export const now = Date.parse('2026-11-08T03:00:00Z');
export const channels = ['shopee', 'tiktokshop', 'tiki', 'cellphones', 'lazada'];
export const templates = Object.fromEntries(channels.map(channel => [channel, {
 url: 'https://go.isclix.com/deep_link/{publisherId}/{campaignId}?url={url}',
 verified: true, fixtureOnly: true, source: 'Mẫu tự dựng; tests/fixtures/affiliate-and-truth-guard.json'
}]));
export const source = (channel, index = 1) => 'https://' + permissions.channels[channel].domain + '/test-product-' + index;
export const aff = (channel, url = source(channel)) => 'https://go.isclix.com/deep_link/' + permissions.publisherId + '/' + permissions.channels[channel].campaignId + '?url=' + encodeURIComponent(url);
export function catalogSample(count = 1000) {
 return {fixtureOnly: true, note: 'Mẫu tự dựng, không xuất bản', templates, catalog: {items: Array.from({length: count}, (_, i) => {
  const platform = channels[i % 4], product_url = source(platform, i);
  return {id: String(i), platform, product_url, aff_link: i % 2 ? aff(platform, product_url) : null};
 })}, coupons: [{id: 'missing-coupon', platform: 'shopee', source_url: source('shopee', 1001)},
  {id: 'pending-coupon', platform: 'lazada', source_url: source('lazada')}]};
}
export function redirectSample() {
 const records = [], responses = {};
 for (const channel of channels.slice(0, 4)) for (let i = 1; i <= 4; i++) {
  const product_url = source(channel, i), aff_link = aff(channel, product_url);
  const final = product_url + '?af_siteid=' + permissions.publisherId;
  records.push({platform: channel, product_url, aff_link});
  responses[aff_link] = {status: 302, headers: {location: final}};
  responses[final] = {status: 200};
 }
 return {fixtureOnly: true, note: 'Mẫu tự dựng; tham số dựa trên scripts/source-audit.mjs', records, responses};
}
