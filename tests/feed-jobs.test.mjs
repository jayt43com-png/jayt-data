import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {collectFeedJobs, runFeedJobs, JOBS} from '../scripts/feed-jobs.mjs';
import {PARTNERS, PARTNER_OFFERS_ENDPOINT} from '../scripts/partner-offers-job.mjs';
import {discoveryReason} from '../src/discovery.js';
import {campaignWitness} from '../fixtures/coffee-cross-sell.sample.mjs';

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
  csv: 'sku,name,url,price,discount,image,desc,category\n1,Sách mẫu kiểm thử,' + source + ',100000,80000,https://vcdn.tikicdn.com/test.png,,Nhà Sách Tiki > Sách kỹ năng\n',
  affiliates: {'1': aff}, products: {'1': {status: 200, observed_at, body: {id: 1, name: 'Sách mẫu kiểm thử', price: 80000, original_price: 100000,
   inventory_status: 'available', current_seller: {name: 'Nhà bán kiểm thử', product_id: 1, price: 80000},
   authors: [{name: 'Tác giả kiểm thử'}], images: [{base_url: 'https://vcdn.tikicdn.com/test.png'}],
   specifications: [{attributes: [{code: 'isbn13', name: 'ISBN', value: '9780306406157'},
    {code: 'publisher_vn', name: 'Nhà xuất bản', value: 'NXB mẫu kiểm thử'},
    {code: 'number_of_page', name: 'Số trang', value: '120'}, {code: 'book_cover', name: 'Loại bìa', value: 'Bìa mềm'}]}]}}}},
  manual: {records: [cinema, {...cinema, id: 'event-test', bucket: 'events_dn', title: 'Sự kiện mẫu kiểm thử',
   source_url: 'https://danangfantasticity.com/test-only', action_url: 'https://danangfantasticity.com/test-only',
   location: 'Địa điểm kiểm thử', start_at: '2026-11-07T01:00:00Z', end_at: '2026-11-08T02:00:00Z'}]}};
}

test('dry-run creates correct records, every job status and four truthful bucket counts', async () => {
 const result = await collectFeedJobs(input(), {jobs: JOBS, now});
 assert.equal(result.mode, 'DRY_RUN'); assert.equal(result.writes, 0);
 assert.equal(result.publication, 'HELD_FIXTURE'); assert.equal(result.held.length, 0);
 assert.equal(result.partnerRecords.length, 3);
 // The merged partner registry can grow; every configured job still needs exactly one status.
 assert.deepEqual(result.sources.map(row => row.job).sort(), [...JOBS].sort());
 assert.deepEqual(result.buckets.map(row => [row.bucket_key, row.fresh_count, row.total_tracked]),
  [['coffee_offers', 2, 2], ['cinema_dn', 1, 1], ['books', 1, 1], ['events_dn', 1, 1]]);
 assert.ok(result.buckets.every(row => row.active_count === null));
 for (const name of ['phela', 'samsungstudent', 'vexere']) {
  const job = result.sources.find(row => row.job === 'partner-offers-' + name);
  assert.equal(job.source_status, 'chưa có nguồn'); assert.equal(job.input_count, null); assert.equal(job.fresh_count, null);
 }
 assert.deepEqual(result.schedule.hours, [0, 4, 8, 12, 16, 20]);
});

test('partner job opt-in: selected extra partner without source -> explicit missing source', async () => {
 const result = await collectFeedJobs({}, {jobs: ['partner-offers-gogi'], now});
 assert.deepEqual(result.sources.filter(row => row.enabled).map(row => [row.job, row.status, row.fresh_count]),
  [['partner-offers-gogi', 'MISSING_SOURCE', null]]);
 assert.ok(JOBS.every(job => result.sources.some(row => row.job === job && row.status === 'DISABLED')));
});

test('partner job opt-in: unknown partner -> rejected', async () => {
 await assert.rejects(collectFeedJobs({}, {jobs: ['partner-offers-unknown'], now}), /FEED_JOBS_ARGUMENT_INVALID/);
});

test('partner job opt-in: duplicate selection -> one status per job', async () => {
 const result = await collectFeedJobs({}, {jobs: ['partner-offers-agoda', 'partner-offers-agoda'], now});
 assert.deepEqual(result.sources.filter(row => row.enabled).map(row => row.job), ['partner-offers-agoda']);
 assert.equal(new Set(result.sources.map(row => row.job)).size, result.sources.length);
});

test('partner job opt-in: all extra sources missing -> every selected job retained and held', async () => {
 const jobs = ['gogi', 'kichi', 'manwah', 'poseidon', 'isushi', 'sumo', 'goldengate', 'starbucks', 'everyhalf', 'agoda'].map(key => 'partner-offers-' + key);
 const result = await collectFeedJobs({}, {jobs, now});
 assert.deepEqual(result.sources.filter(row => row.enabled).map(row => row.job).sort(), [...jobs].sort());
 assert.ok(result.sources.filter(row => row.enabled).every(row => row.status === 'MISSING_SOURCE' && row.fresh_count === null));
 assert.deepEqual(result.partnerRecords, []);
 assert.equal(result.writes, 0);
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

test('a newer source expiry withdraws the cached homepage and partner offer together', async () => {
 const previous = await collectFeedJobs(input(), {jobs: JOBS, now});
 const bundle = input(), response = bundle.partnerOffers.responses[PARTNER_OFFERS_ENDPOINT];
 response.observed_at = new Date(now).toISOString();
 response.body.data[0].end_date = '2026-11-07T02:30:00Z';
 const result = await collectFeedJobs(bundle, {jobs: JOBS, previous, now});
 assert.equal(result.buckets.find(row => row.bucket_key === 'coffee_offers').fresh_count, 1);
 assert.equal(result.buckets.find(row => row.bucket_key === 'coffee_offers').total_tracked, 2);
 assert.ok(!result.records.some(row => row.id === 'partner-TEST-HIGHLANDS'));
 assert.ok(!result.partnerRecords.some(row => row.id === 'TEST-HIGHLANDS'));
 assert.deepEqual(result.cleanup.removed.map(row => row.id).sort(), ['TEST-HIGHLANDS', 'partner-TEST-HIGHLANDS']);
 assert.equal(result.sources.find(row => row.job === 'partner-offers-highlands').fresh_count, 0);
 // Failed or older snapshots cannot retract a newer valid cached record.
 response.status = 500;
 const failed = await collectFeedJobs(bundle, {jobs: JOBS, previous, now});
 assert.equal(failed.buckets[0].fresh_count, 2);
 response.status = 200;
 response.observed_at = '2026-11-07T01:00:00Z';
 const older = await collectFeedJobs(bundle, {jobs: JOBS, previous, now});
 assert.equal(older.buckets[0].fresh_count, 2);
});

test('non-array API data writes SOURCE_ERROR and still cleans expired cached data', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-feed-jobs-invalid-'));
 try {
  const inputFile = join(dir, 'input.json'), statusFile = join(dir, 'status.json'), logFile = join(dir, 'FEED_JOBS.log');
  const previous = await collectFeedJobs(input(), {jobs: JOBS, now});
  await writeFile(statusFile, JSON.stringify(previous));
  const bundle = input();
  bundle.partnerOffers.responses[PARTNER_OFFERS_ENDPOINT].body.data = {};
  await writeFile(inputFile, JSON.stringify(bundle));
  const result = await runFeedJobs({inputFile, statusFile, logFile, jobs: JOBS, now});
  assert.deepEqual(result.records, previous.records);
  assert.ok(result.sources.filter(row => row.job.startsWith('partner-offers-')).every(row => row.status === 'SOURCE_ERROR'));
  const cleaned = await runFeedJobs({inputFile, statusFile, logFile, jobs: JOBS, now: now + 73 * 3600000});
  assert.equal(cleaned.records.length, 0); assert.equal(cleaned.partnerRecords.length, 0);
  assert.equal(cleaned.cleanup.removed.length, previous.records.length + previous.partnerRecords.length);
  assert.deepEqual(JSON.parse(await readFile(statusFile, 'utf8')).cleanup, cleaned.cleanup);
  const log = (await readFile(logFile, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.ok(log.some(row => row.event === 'FEED_SOURCE_STATUS' && row.status === 'SOURCE_ERROR'));
  assert.equal(log.at(-1).removed_count, cleaned.cleanup.removed.length);
 } finally { await rm(dir, {recursive: true, force: true}); }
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
  bundle.partnerOffers.campaignStatus.campaigns.push(campaignWitness(bundle.partnerOffers.campaigns.data.at(-1), link, feed.data.at(-1).aff_link));
 }
 feed.count = feed.data.length;
 const result = await collectFeedJobs(bundle, {jobs: JOBS, now});
 assert.equal(result.partnerRecords.length, 6); assert.equal(result.buckets[0].fresh_count, 3);
 assert.ok(result.sources.filter(row => row.fresh_count > 0).every(row => row.status === 'READY_OFFLINE'));
 assert.ok(result.sources.filter(row => row.fresh_count === null).every(row => row.status === 'MISSING_SOURCE'));
 const witnessedJobs = new Set(['books-tiki', ...PARTNERS.filter(partner =>
  bundle.partnerOffers.campaigns.data.some(campaign => partner.match.test(campaign.name))).map(partner => 'partner-offers-' + partner.key)]);
 for (const row of result.sources) {
  if (witnessedJobs.has(row.job)) assert.equal(row.status, 'READY_OFFLINE', row.job);
  else { assert.equal(row.status, 'MISSING_SOURCE', row.job); assert.equal(row.input_count, null); }
 }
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
 assert.deepEqual(log.filter(row => row.event === 'FEED_SOURCE_STATUS').map(row => row.job).sort(), [...JOBS].sort());
  assert.deepEqual(log.filter(row => row.event === 'FEED_SOURCE_STATUS').map(({at, event, mode, fixtureOnly, ...source}) => source), json.sources);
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
    "$mutex = New-Object System.Threading.Mutex($false, 'Local\\JayTFeedJobs'); $null = $mutex.WaitOne(); try { & powershell.exe -NoProfile -File feed-jobs.ps1; exit $LASTEXITCODE } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }"],
   {encoding: 'utf8', env: {...process.env, JAYT_FEED_JOBS_MUTEX: 'Local\\JayTFeedJobs'}});
   assert.equal(locked.status, 1);
   assert.match(locked.stderr, /FEED_JOBS_ALREADY_RUNNING/);
   // 11/11: parallel lanes ran this suite at once and collided on the ONE global mutex. JAYT_FEED_JOBS_MUTEX gives each run its own name; a holder of the default name must not block a run with another name.
   const run = (hold, use) => spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `$mutex = New-Object System.Threading.Mutex($false, '${hold}'); $null = $mutex.WaitOne(); try { $env:JAYT_FEED_JOBS_MUTEX = '${use}'; & powershell.exe -NoProfile -File feed-jobs.ps1 -InputFile '${inputFile}' -StatusFile '${statusFile}' -LogFile '${logFile}' -Highlands -Now '${partners.now}'; exit $LASTEXITCODE } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }`], {encoding: 'utf8'});
   const sameName = run('Local\\JayTFeedJobs-lane-a', 'Local\\JayTFeedJobs-lane-a');
   assert.equal(sameName.status, 1); assert.match(sameName.stderr, /FEED_JOBS_ALREADY_RUNNING/);
   const otherName = run('Local\\JayTFeedJobs', 'Local\\JayTFeedJobs-lane-b');
   assert.equal(otherName.status, 0, otherName.stderr);
   const badName = run('Local\\JayTFeedJobs', 'Global\\Somebody-else');   // names outside the Local\JayTFeedJobs* family are ignored: the default name stays, so the held default blocks
   assert.equal(badName.status, 1); assert.match(badName.stderr, /FEED_JOBS_ALREADY_RUNNING/);  }
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('CLI entry points call feed jobs and FABLE with isolated fixture output', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-feed-cli-'));
 try {
  const inputFile = join(dir, 'input.json'), statusFile = join(dir, 'status.json');
  await writeFile(inputFile, JSON.stringify({fixtureOnly: true}));
  for (const entry of ['scripts/feed-jobs-cli.mjs', 'scripts/feed-jobs.mjs']) {
   const cli = spawnSync(process.execPath, [entry, '--fable', '--dry-run', '--input', inputFile,
    '--status-file', statusFile, '--log-file', join(dir, 'feed.log'), '--now', partners.now], {encoding: 'utf8'});
   assert.equal(cli.status, 0, cli.stderr);
   const status = JSON.parse(await readFile(statusFile, 'utf8'));
   assert.deepEqual(Object.keys(status.internal_jobs.fable), ['conversions', 'tikiCoupons', 'walletOffers']);
   assert.equal(status.internal_jobs.fable.tikiCoupons.reason, 'OFFLINE_NO_API');
   const snapshot = JSON.parse(await readFile(join(dir, 'site-snapshot.json'), 'utf8'));
   assert.ok(snapshot.shelves.every(shelf => shelf.items.length === 0));
   assert.equal(snapshot.conversions, undefined);
  }
 } finally { await rm(dir, {recursive: true, force: true}); }
});
