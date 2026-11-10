import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {collectShopeeProducts} from '../scripts/shopee-product-job.mjs';
import {collectTikTokShopProducts} from '../scripts/tiktokshop-feed-job.mjs';
import {collectLazadaProducts} from '../scripts/lazada-feed-job.mjs';
import {parseDealRow} from '../scripts/deal-feed-job.mjs';
export const now = Date.parse('2026-11-07T04:00:00Z');

// Synthetic raw adapter inputs, not live offers or real redirect evidence.
// Each offer owns its destination, issued-link fixture and redirect capture.
const titles = [
 'E-voucher GoGi House', 'E-voucher Kichi Kichi', 'E-voucher Manwah', 'E-voucher Poseidon',
 'E-voucher iSushi', 'E-voucher Sumo Yakiniku', 'E-voucher Highlands', 'E-voucher The Coffee House',
 'E-voucher Phê La', 'E-voucher Starbucks', 'E-voucher Every Half', 'E-voucher Golden Gate',
 'Combo bộ sách NXB Kim Đồng', 'Vé xe Vexere', 'Đặt phòng khách sạn Agoda Đà Nẵng'
];
export async function partnerMarketplaceSample() {
 const records = [], links = [], raw = [];
 const observed_at = new Date(now - 3600000).toISOString(), expires_at = new Date(now + 3600000).toISOString();
 for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']) {
  const policy = permissions.channels[platform];
  for (const [index, name] of titles.entries()) {
   const product_id = String(990001 + index), slug = 'testonly-partner-' + index;
   const destination = platform === 'shopee' ? `https://shopee.vn/product/880001/${product_id}` :
    platform === 'lazada' ? `https://www.lazada.vn/products/${slug}-i${product_id}-s880001.html` :
    platform === 'tiktokshop' ? `https://www.tiktok.com/view/product/${product_id}` :
    platform === 'tiki' ? `https://tiki.vn/${slug}-p${product_id}.html?spid=880001` : `https://cellphones.com.vn/${slug}.html`;
   const aff_link = platform === 'lazada' ? 'https://s.lazada.vn/s.TESTONLY' + product_id :
    `https://go.isclix.com/deep_link/${permissions.publisherId}/${policy.campaignId}?url=${encodeURIComponent(destination)}`;
   const source = {name, title: name, domain: policy.domain, product_id, shop_id: '880001',
    url: destination, product_url: destination, aff_link, member_id: permissions.channels.lazaffiliate.memberId,
    shop_name: 'TESTONLY', cate: 'Đời sống', category: 'Đời sống', currency: 'VND',
    price: 200000, discount: 100000, sale_price: 100000, discount_rate: 0.5,
    image: 'https://example.invalid/TESTONLY.jpg', image_url: 'https://example.invalid/TESTONLY.jpg',
    observed_at, expires_at, update_time: '07-11-2026T09:00:00', fixtureOnly: true,
    merchant: platform, terms: 'Điều kiện giả lập, không phải ưu đãi thật. Áp dụng tại Đà Nẵng; xem phạm vi và giờ sử dụng trên phiếu.'};
   raw.push({platform, ...source});
   const feed = {fixtureOnly: true, observed_at, data: [source]};
   const result = platform === 'shopee' ? collectShopeeProducts(feed, {now}) :
    platform === 'tiktokshop' ? collectTikTokShopProducts(feed, {now}) :
    platform === 'lazada' ? collectLazadaProducts({lazaffiliate: feed}, {now}) :
    (() => {const parsed = parseDealRow(source, policy.domain, [], now); return {records: parsed.record ? [{...parsed.record,
     id: platform + '-' + product_id, platform, aff_link: parsed.record.affiliate_url,
     product_url: destination, fixtureOnly: true}] : [], held: parsed.held};})();
   if (result.records.length !== 1) throw Error(platform + ': ' + JSON.stringify(result.held));
   const row = result.records[0];
   records.push(row);
   const final_url = destination + (destination.includes('?') ? '&' : '?') + 'af_siteid=' + permissions.publisherId;
   links.push({platform, destination_url: destination, aff_link: row.aff_link, affiliateEvidence: row.affiliateEvidence,
    status: 'verified', goPath: '/go/snapshot-TESTONLY-partner-' + platform + '-' + index, fixtureOnly: true,
    redirect_report: {schema: 'jayt-redirect-evidence-v1', mode: 'FIXTURE', fixtureOnly: true, channel: platform, checked_at: observed_at,
     results: [{source_url: destination, start_url: row.aff_link, final_url, status: 'PASS', http_status: 200,
      affiliateEvidence: row.affiliateEvidence, steps: [{url: row.aff_link, status: 302, location: final_url}, {url: final_url, status: 200, location: null}]}]}});
  }
 }
 return {fixtureOnly: true, notice: 'Fixture qua adapter; cấm xuất bản, không chứng minh có feed ưu đãi thật.', raw, records, links};
}
