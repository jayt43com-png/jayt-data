// Synthetic transport/data only. Never publish these receipts or coupon codes.
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
export const now = Date.parse('2026-11-09T05:00:00Z');
const checked = new Date(now - 3600000).toISOString(), expiry = new Date(now + 3600000).toISOString();
const aff = (url, platform) => 'https://go.isclix.com/deep_link/' + permissions.publisherId + '/' +
 permissions.channels[platform].campaignId + '?url=' + encodeURIComponent(url);
export function resolverSample() {
 const bundle = {fixtureOnly: true, catalog: [], coupons: [], links: [], templates: {}, issuedLinks: []};
 const redirects = new Map(), finals = new Map(), cases = [];
 const products = {
  shopee: 'https://shopee.vn/product/123456789/987654321',
  tiktokshop: 'https://www.tiktok.com/view/product/9876543210123456789',
  lazada: 'https://www.lazada.vn/products/TESTONLY-i987654321-s123456789.html',
  tiki: 'https://tiki.vn/TESTONLY-p987654321.html', cellphones: 'https://cellphones.com.vn/testonly-phone.html'
 };
 const addLink = (url, platform, id) => {
  const aff_link = platform === 'lazada' ? 'https://s.lazada.vn/s.TESTONLY' + id.replace(/[^a-z0-9]/gi, '') : aff(url, platform);
  const affiliateEvidence = platform === 'lazada' ? {provider: 'LAZAFFILIATE', memberId: '262501305', issuedLink: aff_link} : undefined;
  const final_url = url + (url.includes('?') ? '&' : '?') + 'af_siteid=' + permissions.publisherId;
  redirects.set(aff_link, final_url); finals.set(final_url, '<html><title>TESTONLY product</title></html>');
  return {platform, destination_url: url, aff_link, affiliateEvidence, goPath: '/go/snapshot-TESTONLY-' + id,
   status: 'verified', fixtureOnly: true, redirect_report: {schema: 'jayt-redirect-evidence-v1', channel: platform,
    mode: 'FIXTURE', fixtureOnly: true, checked_at: checked,
    results: [{source_url: url, start_url: aff_link, final_url, status: 'PASS', http_status: 200, affiliateEvidence,
     steps: [{url: aff_link, status: 302, location: final_url}, {url: final_url, status: 200, location: null}]}]}};
 };
 for (const [platform, url] of Object.entries(products)) {
  const short = {shopee: 'https://s.shopee.vn/TESTONLY', tiktokshop: 'https://vt.tiktok.com/TESTONLY/',
   lazada: 'https://s.lazada.vn/s.TESTONLYinput', tiki: 'https://ti.ki/TESTONLY'}[platform];
  const intermediate = {shopee: 'https://shope.ee/TESTONLY', tiktokshop: 'https://vm.tiktok.com/TESTONLY/',
   lazada: 'https://s.lazada.vn/s.TESTONLYmiddle', tiki: 'https://ti.ki/TESTONLYmiddle'}[platform];
  if (short) { redirects.set(short, intermediate); redirects.set(intermediate, url); }
  const alternate = url.replace('://www.', '://');
  const www = url.includes('://www.') ? url : url.replace('://', '://www.');
  const inputs = short ? [url, short, intermediate, www === url ? alternate : www, alternate + '?utm_source=TESTONLY&utm_medium=social'] :
   [url, url + '?utm_source=TESTONLY', www, url + '?utm_medium=TESTONLY', www + '?gclid=TESTONLY'];
  for (const input of inputs) {
   cases.push({platform, input, url});
   if (!redirects.has(input)) finals.set(input, '<html><title>TESTONLY product</title></html>');
  }
  if (platform === 'lazada') {
   const entry = addLink(url, platform, 'product');
   bundle.issuedLinks.push({url, aff_link: entry.aff_link, affiliateEvidence: entry.affiliateEvidence,
    verified: true, source: 'TESTONLY synthetic receipt', fixtureOnly: true});
  } else {
   bundle.templates[platform] = {url: 'https://go.isclix.com/deep_link/{publisherId}/{campaignId}?url={url}',
    verified: true, source: 'TESTONLY synthetic template', fixtureOnly: true};
   addLink(url, platform, 'product-' + platform);
  }
  for (let i = 0; i < 3; i++) {
   const source_url = new URL('/TESTONLY-voucher-' + i, url).href;
   const entry = addLink(source_url, platform, platform + '-coupon-' + i); bundle.links.push(entry);
   bundle.coupons.push({id: platform + '-TESTONLY-' + i, code: 'TESTONLY' + i, platform, scope: 'toan_san',
    validation: 'PUBLISHED', terms: 'Giảm tiền đơn từ 100.000đ, mọi ngành hàng và mọi khách hàng.', fixtureOnly: true,
    source_url, aff_link: entry.aff_link, affiliateEvidence: entry.affiliateEvidence,
    observed_at: checked, not_before: checked, stop_display_at: expiry, expires_at: expiry,
    classification: {kind: 'AMOUNT', discount_value: (3 - i) * 10000, discount_percentage: null, max_value: null,
     minimum_spend: 100000, all_categories: true, new_customer_only: false}});
  }
 }
 const calls = [];
 const fetchImpl = async (url, options) => {
  calls.push({url, options});
  if (redirects.has(url)) return new Response(null, {status: 302, headers: {location: redirects.get(url)}});
  if (finals.has(url)) return new Response(finals.get(url), {headers: {'content-type': 'text/html'}});
  throw Error('UNEXPECTED_FIXTURE_REQUEST');
 };
 return {bundle, cases, redirects, finals, calls, fetchImpl, products};
}
