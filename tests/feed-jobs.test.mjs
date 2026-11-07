import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {collectFeedJobs, runFeedJobs, JOBS} from '../scripts/feed-jobs.mjs';
import {PARTNER_OFFERS_ENDPOINT} from '../scripts/partner-offers-job.mjs';
import {discoveryReason} from '../src/discovery.js';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const partners = JSON.parse(await readFile(new URL('../fixtures/partner-offers.sample.json', import.meta.url), 'utf8'));
const now = Date.parse(partners.now), observed_at = '2026-11-07T02:00:00Z';
const publisher = '7056405346456083290';
const source = 'https://tiki.vn/mau-p1.html?spid=1';
const aff = 'https://go.isclix.com/deep_link/' + publisher + '/4348614231480407268?url=' + encodeURIComponent(source);
function input() {
 const cinema = {id: 'cinema-test', bucket: 'cinema_dn', title: 'Lịch mẫu kiểm thử', status: 'AVAILABLE', cinema: 'cgv',
  source_url: 'https://www.cgv.vn/default/cinox/site/', action_url: 'https://www.cgv.vn/default/cinox/site/',
  link_policy: 'OFFICIAL_NO_AFFILIATE', reviewed_by: 'Mẫu kiểm thử', no_affiliate_reason: 'Chỉ kiểm hợp đồng cũ', observed_at, expires_at: '2026-11-08T02:00:00Z'};
 return {fixtureOnly: true, partnerOffers: structuredClone(partners), tiki: {observed_at,
  csv: 'sku,name,url,price,discount,image,desc,category\n1,Sách mẫu kiểm thử,' + source + ',100000,80000,https://vcdn.tikicdn.com/test.png,,Nhà Sách Tiki > Sách tiếng Việt\n',
  affiliates: {'1': aff}, products: {'1': {status: 200, observed_at, body: {id: 1, name: 'Sách mẫu kiểm thử', price: 80000, original_price: 100000,
   inventory_status: 'available', current_seller: {name: 'Nhà bán kiểm thử', product_id: 1, price: 80000},
   authors: [{name: 'Tác giả kiểm thử'}], images: [{base_url: 'https://vcdn.tikicdn.com/test.png'}]}}}},
  manual: {records: [cinema, {...cinema, id: 'event-test', bucket: 'events_dn', title: 'Sự kiện mẫu kiểm thử',
   source_url: 'https://danangfantasticity.com/test-only', action_url: 'https://danangfantasticity.com/test-only',
   location: 'Địa điểm kiểm thử', start_at: '2026-11-07T01:00:00Z', end_at: '2026-11-08T02:00:00Z'}]}};
}

test('dry-run creates correct records, seven job statuses and four truthful bucket counts', async () => {
 const result = await collectFeedJobs(input(), {jobs: JOBS, now});
 assert.equal(result.mode, 'DRY_RUN'); assert.equal(result.writes, 0);
 assert.equal(result.publication, 'HELD_FIXTURE'); assert.equal(result.held.length, 0);
 assert.equal(result.partnerRecords.length, 3); assert.equal(result.sources.length, 7);
 assert.deepEqual(result.buckets.map(row => [row.bucket_key, row.fresh_count, row.total_tracked]),
  [['coffee_offers', 2, 2], ['cinema_dn', 1, 1], ['books', 1, 1], ['events_dn', 1, 1]]);
 assert.ok(result.buckets.every(row => row.active_count === null));
 for (const name of ['phela', 'samsungstudent', 'vexere']) {
  const job = result.sources.find(row => row.job === 'partner-offers-' + name);
  assert.equal(job.source_status, 'chưa có nguồn'); assert.equal(job.input_count, null); assert.equal(job.fresh_count, null);
 }
 assert.deepEqual(result.schedule.hours, [0, 4, 8, 12, 16, 20]);
});

test('honesty-gate: expired end_time removed individually, 72-hour book boundary, cleanup even with jobs disabled', async () => {
 const bundle = input();
 const row = bundle.partnerOffers.responses[PARTNER_OFFERS_ENDPOINT].body.data[1];
 row.end_time = '2026/11/07 00:00';
 const result = await collectFeedJobs(bundle, {jobs: JOBS, now});
 const coffee = result.buckets.find(row => row.bucket_key === 'coffee_offers');
 assert.equal(coffee.fresh_count, 1); assert.equal(coffee.total_tracked, 2);
 assert.equal(result.partnerRecords.length, 2);
 const book = result.records.find(row => row.bucket === 'books');
 book.expires_at = '2026-11-10T02:00:00Z';
 assert.equal(discoveryReason(book, Date.parse(book.observed_at) + 72 * 3600000), 'STALE_OR_EXPIRED');
 const cleaned = await collectFeedJobs({fixtureOnly: true}, {previous: result, now: now + 73 * 3600000});
 assert.equal(cleaned.records.length, 0); assert.equal(cleaned.partnerRecords.length, 0);
 assert.ok(cleaned.cleanup.removed.length >= result.records.length);
 assert.equal(cleaned.buckets.find(row => row.bucket_key === 'books').fresh_count, 0);
 assert.equal(cleaned.honestyGate.status, 'NO_DATA');
});

test('source errors preserve still-valid records without renewing source timestamps; missing is null', async () => {
 const previous = await collectFeedJobs(input(), {jobs: JOBS, now});
 const next = await collectFeedJobs({fixtureOnly: true, tiki: {}}, {jobs: JOBS, previous, now: now + 3600000});
 assert.equal(next.sources.find(row => row.job === 'books-tiki').status, 'SOURCE_ERROR');
 assert.deepEqual(next.records, previous.records);
 const missing = await collectFeedJobs({}, {jobs: JOBS, now});
 assert.ok(missing.sources.every(row => row.status === 'MISSING_SOURCE'));
 assert.ok(missing.buckets.every(row => row.fresh_count === null && row.total_tracked === null));
 assert.equal(missing.publication, 'HELD_REDIRECT_NOT_CHECKED');
 const invalid = await collectFeedJobs({tiki: {}}, {jobs: JOBS, now});
 assert.equal(invalid.buckets.find(row => row.bucket_key === 'books').total_tracked, null);
});

test('affiliate-gate: raw source, wrong publisher, campaign and destination rejected, valid siblings survive', async () => {
 for (const mutate of [row => { row.aff_link = row.link; }, row => { row.aff_link = row.aff_link.replace(publisher, '123'); },
  row => { row.aff_link = row.aff_link.replace('6709203674879803188', '123'); }, row => { row.aff_link = row.aff_link.replace('test-only', 'wrong'); }]) {
  const bundle = input(); mutate(bundle.partnerOffers.responses[PARTNER_OFFERS_ENDPOINT].body.data[0]);
  const result = await collectFeedJobs(bundle, {jobs: JOBS, now});
  assert.equal(result.partnerRecords.length, 2); assert.equal(result.buckets[0].fresh_count, 1);
  assert.equal(result.affiliateGate.status, 'PASS'); assert.equal(result.affiliateGate.redirectVerification, 'NOT_CHECKED_OFFLINE');
 }
 const bundle = input(); bundle.tiki.affiliates['1'] = source;
 const result = await collectFeedJobs(bundle, {jobs: JOBS, now});
 assert.equal(result.buckets.find(row => row.bucket_key === 'books').fresh_count, 0);
 for (const row of result.partnerRecords) assert.equal(row.publicLinks.source, row.aff_link);
});

test('individual enable flags, missing Phe La, and fixture isolation', async () => {
 const result = await collectFeedJobs(input(), {jobs: ['partner-offers-highlands'], now});
 assert.equal(result.partnerRecords.length, 1); assert.equal(result.records.filter(row => row.bucket === 'books').length, 0);
 assert.equal(result.sources.find(row => row.job === 'books-tiki').status, 'DISABLED');
 const real = await collectFeedJobs({}, {previous: result, jobs: JOBS, now});
 assert.equal(real.records.length, 0); assert.equal(real.partnerRecords.length, 0); assert.equal(real.fixtureOnly, false);
 await assert.rejects(collectFeedJobs({}, {jobs: ['unknown'], now}), /ARGUMENT_INVALID/);
});

test('Phe La, Samsung Student and Vexere require supplied campaign and affiliate witnesses', async () => {
 const bundle = input(), feed = bundle.partnerOffers.responses[PARTNER_OFFERS_ENDPOINT].body;
 for (const [merchant, name, domain, campaign] of [['test_phela', 'Phê La', 'phela.vn', '9000000000000000004'],
  ['test_samsung', 'Samsung Student', 'samsung.com', '9000000000000000002'], ['test_vexere', 'Vexere', 'vexere.com', '9000000000000000003']]) {
  bundle.partnerOffers.campaigns.data.push({id: campaign, merchant, name, approval: 'successful', status: 1});
  const link = 'https://' + domain + '/test-only';
  feed.data.push({...feed.data[0], id: 'TEST-' + merchant, merchant, campaign_id: campaign, domain, link,
   aff_link: 'https://go.isclix.com/deep_link/' + publisher + '/' + campaign + '?url=' + encodeURIComponent(link)});
 }
 feed.count = feed.data.length;
 const result = await collectFeedJobs(bundle, {jobs: JOBS, now});
 assert.equal(result.partnerRecords.length, 6); assert.equal(result.buckets[0].fresh_count, 3);
 assert.ok(result.sources.every(row => row.status === 'READY_OFFLINE'));
 for (const campaign of bundle.partnerOffers.campaigns.data) campaign.approval = 'pending';
 const held = await collectFeedJobs(bundle, {jobs: JOBS, now});
 assert.equal(held.partnerRecords.length, 0);
 assert.ok(held.sources.filter(row => row.job !== 'books-tiki').every(row => row.source_status === 'chưa có nguồn'));
});

test('JSON and append-only FEED_JOBS log agree; rerun automatically cleans expired output', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-feed-jobs-'));
 try {
  const inputFile = join(dir, 'input.json'), statusFile = join(dir, 'status.json'), logFile = join(dir, 'FEED_JOBS.log');
  await writeFile(inputFile, JSON.stringify(input()));
  const first = await runFeedJobs({inputFile, statusFile, logFile, jobs: JOBS, now});
  const json = JSON.parse(await readFile(statusFile, 'utf8'));
  assert.deepEqual(json.buckets, first.buckets);
  const log = (await readFile(logFile, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(log.filter(row => row.event === 'FEED_SOURCE_STATUS').length, 7);
  assert.deepEqual(log.filter(row => row.event === 'FEED_BUCKET_STATUS').map(row => row.fresh_count), [2, 1, 1, 1]);
  await writeFile(inputFile, JSON.stringify({fixtureOnly: true}));
  const second = await runFeedJobs({inputFile, statusFile, logFile, now: now + 73 * 3600000});
  assert.equal(second.records.length, 0); assert.equal(second.partnerRecords.length, 0);
  assert.ok(second.cleanup.removed.length > 0);
  if (process.platform === 'win32') {
   const cli = spawnSync('powershell.exe', ['-NoProfile', '-File', 'feed-jobs.ps1', '-InputFile', inputFile,
    '-StatusFile', statusFile, '-LogFile', logFile, '-Highlands', '-Now', partners.now], {encoding: 'utf8'});
   assert.equal(cli.status, 0, cli.stderr);
   assert.equal(JSON.parse(await readFile(statusFile, 'utf8')).sources.filter(row => row.enabled).length, 1);
   const locked = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    "$mutex = New-Object System.Threading.Mutex($false, 'Local\\JayTFeedJobs'); $null = $mutex.WaitOne(); try { & powershell.exe -NoProfile -File feed-jobs.ps1; exit $LASTEXITCODE } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }"], {encoding: 'utf8'});
   assert.equal(locked.status, 1);
   assert.match(locked.stderr, /FEED_JOBS_ALREADY_RUNNING/);
  }
 } finally { await rm(dir, {recursive: true, force: true}); }
});
