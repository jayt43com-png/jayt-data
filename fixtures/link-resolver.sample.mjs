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

import {buildSnapshot} from '../scripts/build-snapshot.mjs';

// Machine-generated TESTONLY data; never publish or reuse these links as real evidence.
export const mainNow = Date.parse('2026-11-09T10:00:00Z');
export function resolverMainSample() {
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
    checked_at: new Date(mainNow - 60000).toISOString(), results: [{source_url: url, start_url: aff_link, final_url: final,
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
    observed_at: new Date(mainNow - 60000).toISOString(), not_before: new Date(mainNow - 3600000).toISOString(),
    expires_at: new Date(mainNow + 3600000).toISOString(), stop_display_at: new Date(mainNow + 3600000).toISOString(),
    classification: {kind: 'AMOUNT', discount_value: i * 10000, minimum_spend: 100000,
     all_categories: true, new_customer_only: false}});
  }
 }
 const snapshot = buildSnapshot({fixtureOnly: true, links, feeds: {coupons: {records: coupons}}}, {now: mainNow, allowFixtures: true});
 // Published-product cases must be on a shelf, not just present in the route registry.
 const shelf = snapshot.shelves.find(row => row.id === 'deals');
 const base = snapshot.shelves.find(row => row.id === 'vouchers-shopee').items[0];
 shelf.items = cases.map((row, index) => ({...base, id: row.platform + ':' + (index + 1),
  platform: row.platform, rank: index + 1, goPath: row.goPath, source: {...base.source, goPath: row.goPath}}));
 shelf.status = 'READY'; shelf.emptyReason = null;
 const bundle = {snapshot, routes: links, resolver: {coupons, products: []}};
 const fetchImpl = async (url, options) => {
  if (options.redirect !== 'manual') throw Error('AUTO_REDIRECT_FORBIDDEN');
  const response = responses.get(url);
  if (!response) throw Error('UNEXPECTED_TEST_REQUEST');
  return new Response(null, response);
 };
 return {bundle, cases, responses, fetchImpl};
}
