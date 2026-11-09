import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {buildSnapshot} from '../scripts/build-snapshot.mjs';

// Machine-generated TESTONLY data; never publish or reuse these links as real evidence.
export const now = Date.parse('2026-11-09T10:00:00Z');
export function resolverSample() {
 const links = [], coupons = [], cases = [], responses = new Map();
 const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 const destination = (platform, i) => ({shopee: `https://shopee.vn/product/123/${i}`,
  tiktokshop: `https://www.tiktok.com/view/product/${i}`, lazada: `https://www.lazada.vn/products/testonly-i${i}-s42.html`,
  tiki: `https://tiki.vn/testonly-p${i}.html`, cellphones: `https://cellphones.com.vn/testonly-${i}.html`})[platform];
 const add = (platform, url, suffix) => {
  const aff_link = platform === 'lazada' ? `https://s.lazada.vn/s.TESTONLY${suffix}` :
   `https://go.isclix.com/deep_link/${permissions.publisherId}/${permissions.channels[platform].campaignId}?url=${encodeURIComponent(url)}`;
  const affiliateEvidence = platform === 'lazada' ? {provider: 'LAZAFFILIATE', memberId: '262501305', issuedLink: aff_link} : undefined;
  const final = url + '?af_siteid=' + permissions.publisherId;
  const link = {platform, destination_url: url, aff_link, affiliateEvidence, status: 'verified',
   fixtureOnly: true, goPath: '/go/snapshot-TESTONLY-' + suffix,
   redirect_report: {schema: 'jayt-redirect-evidence-v1', mode: 'FIXTURE', fixtureOnly: true, channel: platform,
    checked_at: new Date(now - 60000).toISOString(), results: [{source_url: url, start_url: aff_link, final_url: final,
     affiliateEvidence, status: 'PASS', http_status: 200,
     steps: [{url: aff_link, status: 302, location: final}, {url: final, status: 200, location: null}]}]}};
  links.push(link); return link;
 };
 for (const platform of platforms) {
  for (let i = 1; i <= 5; i++) {
   const url = destination(platform, i), entry = add(platform, url, platform + i);
   const short = {shopee: `https://s.shopee.vn/TESTONLY${i}`, tiktokshop: `https://vt.tiktok.com/TESTONLY${i}`,
    lazada: `https://s.lazada.vn/s.INPUT${i}`, tiki: `https://ti.ki/TESTONLY${i}`, cellphones: url}[platform];
   const input = i % 2 ? short : url;
   if (input !== url) responses.set(input, {status: 302, headers: {location: url}});
   responses.set(url, {status: 200, headers: {'content-type': 'text/html'}});
   cases.push({platform, input, goPath: entry.goPath});
  }
  for (let i = 1; i <= 3; i++) {
   const link = add(platform, destination(platform, i + 100), 'coupon' + platform + i);
   coupons.push({id: 'TESTONLY-' + platform + i, platform, code: 'TESTONLY' + i, fixtureOnly: true,
    title: 'Mã giảm tiền mẫu kiểm thử', terms: 'Mọi ngành hàng, mọi khách hàng. Đơn từ 100.000đ.',
    scope: 'toan_san', validation: 'PUBLISHED', source_url: link.destination_url,
    aff_link: link.aff_link, affiliateEvidence: link.affiliateEvidence,
    observed_at: new Date(now - 60000).toISOString(), not_before: new Date(now - 3600000).toISOString(),
    expires_at: new Date(now + 3600000).toISOString(), stop_display_at: new Date(now + 3600000).toISOString(),
    classification: {kind: 'AMOUNT', discount_value: i * 10000, minimum_spend: 100000,
     all_categories: true, new_customer_only: false}});
  }
 }
 const snapshot = buildSnapshot({fixtureOnly: true, links, feeds: {coupons: {records: coupons}}}, {now, allowFixtures: true});
 const bundle = {snapshot, routes: links, resolver: {coupons, products: []}};
 const fetchImpl = async (url, options) => {
  if (options.redirect !== 'manual') throw Error('AUTO_REDIRECT_FORBIDDEN');
  const response = responses.get(url);
  if (!response) throw Error('UNEXPECTED_TEST_REQUEST');
  return new Response(null, response);
 };
 return {bundle, cases, responses, fetchImpl};
}
