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
   if (mode === 'cap') return response({count: 5633, data: Array.from({length: 50}, (_, i) => ({id: page * 50 + i, merchant: 'shopee', coupons: []}))});
   return response({count: 1, data: [{id: 'coupon-1', merchant: 'shopee', coupons: [{coupon_code: 'FAKE20'}]}]});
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
  const otherPublisher = await compareShopee({...product, aff_link: product.aff_link.replace('7056405346456083290', '111')}, budgetFetch(() => assert.fail('Wrong publisher must not be opened')));
  assert.equal(otherPublisher.reason, 'AUDIT_AFFILIATE_INVALID');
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
