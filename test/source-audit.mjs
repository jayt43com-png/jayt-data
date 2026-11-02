import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {CAMPAIGNS, budgetFetch, compareShopee, discountPercent, sourceAudit, summarize, writeAudit} from '../scripts/source-audit.mjs';
import {writeFile} from 'node:fs/promises';

export async function testSourceAudit() {
 const directory = await mkdtemp(join(tmpdir(), 'jayt-source-audit-'));
 const token = 'fixture-secret-never-output';
 const envFile = join(directory, 'credentials');
 const now = () => Date.parse('2026-11-02T12:10:00Z');
 const response = (body, status = 200) => ({status, headers: new Headers({'content-type': 'application/json'}), text: async () => JSON.stringify(body)});
 const row = (domain, id, extra = {}) => ({domain, product_id: String(id), price: 100000, discount: 70000,
  discount_rate: 0.3, status_discount: 1, update_time: '02-11-2026', ...extra});
 await writeFile(envFile, ['ACCESSTRADE', 'API', 'TOKEN'].join('_') + '=' + token + '\n');
 let calls = [];
 function transport(mode = 'normal') {
  return async (input, options) => {
   const url = new URL(input); calls.push(url);
   assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual');
   assert.equal(url.origin, 'https://api.accesstrade.vn');
   assert.equal(options.headers.Authorization, 'token ' + token);
   if (mode === 'throw') throw Error(token);
   if (mode === 'forbidden') return response({}, 403);
   if (url.pathname === '/v1/offers_informations/merchant_list') {
    if (mode === 'merchant-failure') return response({}, 403);
    return response({data: CAMPAIGNS.filter(([name]) => mode !== 'unlisted' || name !== 'tikivn')
     .map(([login_name], i) => ({login_name, id: String(1000 + CAMPAIGNS.findIndex(([name]) => name === login_name))}))});
   }
   const page = Number(url.searchParams.get('page'));
   if (url.pathname === '/v1/datafeeds') {
    const domain = url.searchParams.get('domain');
    assert.ok(page <= 2);
    if (mode === 'cap' || mode === 'repeat' || mode === 'changed') return response({count: mode === 'changed' ? 1000 + page : 12664,
     data: Array.from({length: 50}, (_, i) => row(domain, (mode === 'repeat' ? 0 : page * 50) + i))});
    if (mode === 'mismatch') return response({count: 1, data: [row('other.invalid', 1)]});
    return response({count: 3, data: [row(domain, 1), row(domain, 2, {discount: 0, discount_rate: 1}),
     row(domain, 3, {update_time: '02-11-2021', discount: 80000, discount_rate: 0.2})]});
   }
   if (url.pathname === '/v1/tiktokshop_product_feeds') return response({data: {products: [], total_count: 0}});
   assert.ok(['/v1/offers_informations', '/v1/offers_informations/coupon'].includes(url.pathname));
   const merchantId = url.searchParams.get('merchant');
   assert.ok(merchantId, 'Every coupon probe must be merchant scoped');
   const merchant = CAMPAIGNS[Number(merchantId) - 1000][0];
   assert.equal(page, 1);
   if (mode === 'merchant-mismatch') return response({count: 1, data: [{id: 'wrong', merchant: 'other', coupons: [{coupon_code: 'WRONG'}]}]});
   if (mode === 'cap') return response({count: 5633, data: Array.from({length: 50}, (_, i) => ({id: page * 50 + i, merchant, coupons: []}))});
   // In the unfiltered API these Tiki rows would follow 5,542 Shopee rows.
   if (mode === 'late-tiki' && merchant === 'tikivn') return response({count: 91, data: Array.from({length: 50}, (_, i) => ({id: 'tiki-' + i, merchant, coupons: [{coupon_code: 'TIKI20'}]}))});
   return response({count: merchant === 'shopee' ? 1 : 0, data: merchant === 'shopee' ? [{id: 'coupon-1', merchant, coupons: [{coupon_code: 'FAKE20'}]}] : []});
  };
 }
 try {
  assert.equal(CAMPAIGNS.length, 27);
  assert.equal(new Set(CAMPAIGNS.map(x => x[0])).size, 27);
  for (const extra of [{discount: 0}, {discount: null}, {discount: 100000}, {discount: -1}, {discount_rate: 1}, {status_discount: 0}]) assert.equal(discountPercent(row('shopee.vn', 1, extra)), null);
  assert.equal(discountPercent(row('shopee.vn', 1)), 30);
  const stats = summarize([row('x', 1, {discount: 70001, discount_rate: 0.3}), row('x', 2, {update_time: '31-02-2026'})], now());
  assert.equal(stats.discount_30_rows, 1); assert.equal(stats.updated_within_30_days, 1);
  assert.equal(summarize([], now()).latest_update, null);
  const result = await sourceAudit({envFile}, {fetchImpl: transport(), now});
  assert.equal(result.campaigns.length, 27); assert.equal(result.writes, 0);
  assert.equal(result.campaigns[0].coupon_source, true);
  assert.equal(result.campaigns[1].coupon_source, false);
  assert.deepEqual(result.campaigns[0].observed_domains, ['shopee.vn']);
  assert.equal(result.campaigns[0].feed.discount_20_rows, 2);
  assert.equal(result.campaigns[0].feed.discount_30_rows, 1);
  assert.equal(result.campaigns[0].feed.updated_within_30_days, 2);
  assert.equal(result.campaigns[0].feed.latest_update, '2026-11-01T17:00:00.000Z');
  assert.equal(result.campaigns.find(x => x.campaign === 'oneat_referral_firebase').feed.reason, 'AUDIT_DOMAIN_UNKNOWN');
  assert.equal(result.calls, calls.length);
  assert.ok(!JSON.stringify(result).includes(token));
  const output = await writeAudit(result, pathToFileURL(directory + '/'));
  assert.ok(output.pathname.endsWith('source-audit-2026-11-02.json'));
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), result);
  for (const [mode, reason] of [['repeat', 'AUDIT_REPEATED_PAGE'], ['changed', 'AUDIT_TOTAL_CHANGED'], ['forbidden', 'DEAL_SOURCE_FORBIDDEN_403'], ['throw', 'AUDIT_SOURCE_FAILED'], ['mismatch', 'AUDIT_DOMAIN_MISMATCH']]) {
   calls = [];
   const report = await sourceAudit({envFile}, {fetchImpl: transport(mode), now});
   assert.equal(report.campaigns[0].feed.reason, reason);
   assert.equal(report.campaigns[0].feed.complete, false);
   assert.equal(report.shopee_coverage.full_feed_discount_ratio, null);
   assert.ok(!JSON.stringify(report).includes(token));
  }
  calls = [];
  const capped = await sourceAudit({envFile}, {fetchImpl: transport('cap'), now});
  assert.equal(capped.campaigns[0].feed.provider_total, 12664);
  assert.equal(capped.campaigns[0].feed.sample_rows, 100);
  assert.equal(capped.shopee_coverage.full_feed_discount_ratio, null);
  assert.equal(capped.campaigns[1].coupon_source, null);
  assert.equal(capped.endpoints['/v1/offers_informations/coupon'].complete, false);
  assert.ok(capped.calls <= 120);
  calls = [];
  const lateTiki = await sourceAudit({envFile}, {fetchImpl: transport('late-tiki'), now});
  const tiki = lateTiki.campaigns.find(entry => entry.campaign === 'tikivn');
  assert.equal(tiki.coupon_source, true);
  assert.equal(tiki.coupon_rows, 50, 'Deduplicate both scoped APIs');
  assert.equal(tiki.coupon_sources['/v1/offers_informations/coupon'].provider_total, 91);
  assert.equal(tiki.coupon_sources['/v1/offers_informations/coupon'].complete, false);
  assert.ok(lateTiki.calls <= 120);
  for (const mode of ['unlisted', 'merchant-failure', 'merchant-mismatch']) {
   calls = [];
   const report = await sourceAudit({envFile}, {fetchImpl: transport(mode), now});
   assert.equal(report.campaigns.find(entry => entry.campaign === 'tikivn').coupon_source, null);
   assert.ok(report.calls <= 120);
  }
  calls = [];
  const small = await sourceAudit({envFile, maxCalls: 1}, {fetchImpl: transport(), now});
  assert.equal(small.calls, 1); assert.equal(calls.length, 1);
  const missing = await sourceAudit({}, {fetchImpl: () => assert.fail('No network without credentials'), now});
  assert.equal(missing.campaigns.length, 27); assert.equal(missing.calls, 0);
  assert.equal(missing.campaigns[0].coupon_source, null);

  const product = row('shopee.vn', 1, {aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=' + encodeURIComponent('https://shopee.vn/san-pham-i.11.22')});
  let publicCalls = 0;
  const comparison = await compareShopee(product, budgetFetch(async (input, options) => {
   publicCalls++; assert.equal(options.headers.Authorization, undefined);
   assert.equal(options.redirect, 'manual');
   if (new URL(input).hostname === 'go.isclix.com') return {status: 302, headers: new Headers({location: 'https://shopee.vn/san-pham-i.11.22?uls_trackid=fixture-tracking'})};
   return {status: 200, headers: new Headers({'content-type': 'text/html'}), text: async () => '<script type="application/ld+json">' + JSON.stringify({'@type': 'Product', url: 'https://shopee.vn/san-pham-i.11.22', offers: {priceCurrency: 'VND', price: 70000}}) + '</script>'};
  }));
  assert.equal(comparison.status, 'COMPARED'); assert.equal(comparison.matches, true); assert.equal(publicCalls, 2);
  for (const path of ['/deep_link/123456/4751584435713464237', '/deep_link/123456']) {
   let hops = 0;
   const wrapped = await compareShopee({...product, aff_link: 'https://go.isclix.com' + path + '?url=' + encodeURIComponent('https://shopee.vn/san-pham-i.11.22')}, budgetFetch(async input => {
    if (++hops === 1) {
     assert.equal(input, product.aff_link, 'Source publisher must be replaced by JayT before requesting');
     return {status: 302, headers: new Headers({location: 'https://shopee.vn/san-pham-i.11.22?af_siteid=7056405346456083290'})};
    }
    return {status: 200, headers: new Headers({'content-type': 'text/html'}), text: async () => '<script type="application/ld+json">' + JSON.stringify({'@type': 'Product', url: 'https://shopee.vn/san-pham-i.11.22', offers: {priceCurrency: 'VND', price: 70000}}) + '</script>'};
   }));
   assert.equal(wrapped.status, 'COMPARED'); assert.equal(wrapped.tracking_confirmed, true); assert.equal(hops, 2);
  }
  for (const aff_link of [product.aff_link.replace('4751584435713464237', '999'), product.aff_link + '&url=https://shopee.vn/', product.aff_link + '&extra=1', product.aff_link.replace('go.isclix.com', 'go.isclix.com:444'), product.aff_link.replace('go.isclix.com', 'user@go.isclix.com')]) {
   const invalid = await compareShopee({...product, aff_link}, budgetFetch(() => assert.fail('Invalid affiliate must not be opened')));
   assert.equal(invalid.reason, 'AUDIT_AFFILIATE_INVALID');
  }
  const denied = await compareShopee(product, budgetFetch(async () => ({status: 302, headers: new Headers({location: 'https://evil.invalid/'})})));
  assert.equal(denied.reason, 'AUDIT_REDIRECT_REJECTED');
  const noTracking = await compareShopee(product, budgetFetch(async () => ({status: 302, headers: new Headers({location: 'https://shopee.vn/san-pham-i.11.22'})})));
  assert.equal(noTracking.status, 'UNAVAILABLE');
  let budgetCalls = 0;
  const hardBudget = budgetFetch(async () => { budgetCalls++; return {}; }, 1);
  await hardBudget.fetch('fixture'); await assert.rejects(hardBudget.fetch('fixture'), /AUDIT_CALL_CAP/);
  assert.equal(budgetCalls, 1);
 } finally { await rm(directory, {recursive: true, force: true}); }
 console.log('source-audit: PASS');
}
