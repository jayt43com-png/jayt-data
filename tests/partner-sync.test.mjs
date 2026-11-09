import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {runPartnerSync, portalExport, campaignReport, imageTerms} from '../scripts/partner-sync-job.mjs';
import {applyImageTermsReviews, campaignImageTermsReason} from '../lib/campaign-image-terms.mjs';
import {snapshotInputs} from '../scripts/build-snapshot.mjs';
import {lintWorkflow} from '../scripts/lint-workflows.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const fixture = JSON.parse(await readFile(new URL('../fixtures/partner-sync.sample.json', import.meta.url), 'utf8'));
const now = Date.parse(fixture.observed_at);
test('automatic fixture sync writes terms and all statuses without network or live cache', async () => {
 const root = await mkdtemp(new URL('../.tmp-partner-sync-', import.meta.url));
 try {
  const report = await runPartnerSync({root, fixture, now});
  assert.equal(report.fixtureOnly, true);
  assert.equal(report.sources['at-shopee'].status, 'READY');
  assert.equal(report.sources['at-tiktokshop'].status, 'READY');
  assert.equal(report.sources['direct-lazada'].reason, 'PORTAL_EXPORT_NOT_CONFIGURED');
  const terms = JSON.parse(await readFile(join(root, 'state/out/campaign-image-terms.json'), 'utf8'));
  assert.equal(terms.schema, 'jayt-campaign-image-terms-v1');
  assert.ok(terms.campaigns.every(row => row.permission === 'NOT_VERIFIED'));
  assert.equal(report.campaigns.find(row => row.key === 'highlands').status, 'approved');
  assert.equal(report.campaigns.find(row => row.key === 'lazada-143').status, 'unknown');
  assert.equal(report.shopeeOpenApi.status, 'unknown');
  assert.equal((await snapshotInputs({root})).catalog, undefined);
 } finally { await rm(root, {recursive: true, force: true}); }
});
test('missing token/login preserves accepted batches and original clocks; secrets never reach output', async () => {
 const root = await mkdtemp(new URL('../.tmp-partner-sync-', import.meta.url));
 try {
  const old = {schema: 'jayt-partner-accepted-v1', fixtureOnly: false, sources: {'at-shopee': {fixtureOnly: false, records: [{id: 'old', observedAt: fixture.observed_at}], links: []}}};
  await mkdir(join(root, 'state/cloud/partners'), {recursive: true});
  await writeFile(join(root, 'state/cloud/partners/accepted.json'), JSON.stringify(old));
  let calls = 0;
  const report = await runPartnerSync({root, now, env: {LAZAFFILIATE_EXPORT_URL: 'https://adsense.lazada.vn/export', LAZAFFILIATE_EXPORT_TOKEN: 'secret-test'},
   fetchImpl: async (_url, options) => {calls++; assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual'); return new Response('login', {status: 302});}});
  assert.equal(calls, 1); assert.equal(report.status, 'HELD');
  assert.equal(report.sources['direct-lazada'].reason, 'PORTAL_EXPORT_LOGIN_OR_HTTP');
  assert.deepEqual(JSON.parse(await readFile(join(root, 'state/cloud/partners/accepted.json'), 'utf8')), old);
  assert.ok(!JSON.stringify(report).includes('secret-test'));
  for (const host of ['http://adsense.lazada.vn/export', 'https://evil.test/export', 'https://adsense.lazada.vn.evil.test/export']) {
   await assert.rejects(portalExport('lazada', {LAZAFFILIATE_EXPORT_URL: host}, () => {throw Error('must not call');}), /ORIGIN_REJECTED/);
  }
 } finally { await rm(root, {recursive: true, force: true}); }
});
test('campaign approval is observed and never inferred from a missing or partial page', () => {
 const row = {id: permissions.channels.lazada.campaignId, approval: 'successful', status: 1};
 assert.equal(campaignReport([row], {now, complete: true})[0].status, 'approved');
 assert.equal(campaignReport([row], {now, complete: false})[0].status, 'unknown');
 assert.equal(campaignReport([{...row, approval: 'pending'}], {now, complete: true})[0].status, 'pending');
});
test('mock cloud transport checks every affiliate destination, stages snapshot input and rolls back failed refresh', async () => {
 const root = await mkdtemp(new URL('../.tmp-partner-sync-', import.meta.url));
 try {
  let broken = false, reads = 0, destinations = 0;
  const transport = async (value, options) => {
   const url = new URL(value);
   if (url.hostname === 'api.accesstrade.vn') {
    reads++; assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, 'token fixture-secret');
    if (broken && url.pathname !== '/v1/campaigns') return new Response('', {status: 403});
    const data = url.pathname === '/v1/campaigns' ? fixture.campaigns : url.pathname === '/v1/datafeeds' ? fixture.shopee : fixture.tiktokshop;
    return Response.json({data});
   }
   if (url.hostname === 'go.isclix.com') {
    const target = new URL(url.searchParams.get('url')); target.searchParams.set('af_siteid', permissions.publisherId);
    return new Response(null, {status: 302, headers: {location: target.href}});
   }
   destinations++;
   assert.equal(url.searchParams.get('af_siteid'), permissions.publisherId);
   return new Response('<title>Fixture product</title>', {headers: {'content-type': 'text/html'}});
  };
  const first = await runPartnerSync({root, now, env: {ACCESSTRADE_API_TOKEN: 'fixture-secret'}, fetchImpl: transport});
  assert.equal(first.sources['at-shopee'].status, 'READY');
  assert.equal(first.sources['at-tiktokshop'].status, 'READY');
  assert.equal(reads, 3); assert.equal(destinations, 2);
  const file = join(root, 'state/cloud/partners/accepted.json'), before = await readFile(file, 'utf8');
  const input = await snapshotInputs({root});
  assert.equal(input.catalog.records.length, 2); assert.equal(input.links.length, 2);
  assert.ok(input.links.every(link => link.redirect_report.results[0].status === 'PASS'));
  broken = true;
  const second = await runPartnerSync({root, now: now + 60000, env: {ACCESSTRADE_API_TOKEN: 'fixture-secret'}, fetchImpl: transport});
  assert.equal(second.sources['at-shopee'].status, 'HELD');
  assert.equal(await readFile(file, 'utf8'), before);
 } finally { await rm(root, {recursive: true, force: true}); }
});
test('image terms require exact reviewed source text, expiry and campaign binding', () => {
 const id = permissions.channels.shopee.campaignId, source_url = 'https://api.accesstrade.vn/v1/campaigns';
 const terms = imageTerms([{id, image_terms: 'Fixture: official matching product feed only.'}], {now});
 const image = {platform: 'shopee', campaignId: id};
 assert.equal(campaignImageTermsReason(terms, image, {now}), 'CAMPAIGN_IMAGE_TERMS_NOT_VERIFIED');
 const reviews = {campaigns: [{...image, terms: terms.campaigns.find(row => row.platform === 'shopee').terms, source_url,
  reviewer: 'Fixture reviewer', reviewed_at: fixture.observed_at, valid_until: new Date(now + 3600000).toISOString(), permission: 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY'}]};
 const accepted = applyImageTermsReviews(terms, reviews, {now});
 assert.equal(campaignImageTermsReason(accepted, image, {now}), null);
 assert.equal(campaignImageTermsReason(accepted, image, {now: now + 3600001}), 'CAMPAIGN_IMAGE_TERMS_STALE');
 assert.equal(campaignImageTermsReason({...accepted, fixtureOnly: true}, image, {now}), 'CAMPAIGN_IMAGE_TERMS_FIXTURE');
 assert.ok(campaignImageTermsReason(applyImageTermsReviews(imageTerms([{id, image_terms: 'changed'}], {now}), reviews, {now}), image, {now}));
});
test('workflow runs sync with scoped secrets and uploads both required outputs', async () => {
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.ok(workflow.includes('partner-sync-job.mjs --live') && workflow.includes('partner-sync-job.mjs --fixtures'));
 assert.ok(workflow.includes('state/out/campaign-image-terms.json') && workflow.includes('state/out/partner-sync-status.json'));
 assert.deepEqual(lintWorkflow('feed-jobs', workflow).filter(code => !code.endsWith('SECRET_NOT_ALLOWED:GEMINI_API_KEY')), []);
});
