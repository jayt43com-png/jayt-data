import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm, readdir} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {runCouponSnapshotJob} from '../scripts/coupon-snapshot-job.mjs';
import {ENDPOINT} from '../scripts/coupon-job.mjs';
import {collectMarketplaceCoupons} from '../scripts/marketplace-coupon-job.mjs';
import {runD5DataJob} from '../scripts/d5-data-job.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
// Explicitly simulated API responses, reusing the existing local coupon schema.
// These are never evidence of real offers, campaign approval or redirect tracking.
const sample = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
const now = Date.parse(sample.accessTrade.observed_at);
const tokenName = ['ACCESSTRADE', 'API', 'TOKEN'].join('_');
const rows = sample.accessTrade.data.slice(0, 4);
const response = body => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}});
async function workspace(run) {
 const dir = await mkdtemp(new URL('../.tmp-coupon-snapshot-', import.meta.url));
 try { await run(dir); } finally { await rm(dir, {recursive: true, force: true}); }
}
async function fixtureFile(dir, pages) {
 const file = join(dir, 'api.json');
 await writeFile(file, JSON.stringify({fixtureOnly: true, now: sample.accessTrade.observed_at, pages}));
 return file;
}

test('paginated fixture: approved Lazada passes gates while fixture publication stays held', async () => workspace(async dir => {
 const irrelevant = Array.from({length: 50}, (_, i) => ({id: 'OTHER' + i, merchant: 'other'}));
 const fixture = await fixtureFile(dir, [{success: true, data: {data: irrelevant, count: 54}}, {success: true, data: rows, count: 54}]);
 const outputFile = join(dir, 'inbox', 'coupons-accesstrade.json');
 const result = await runCouponSnapshotJob({fixtureFile: fixture, outputFile, dryRun: true});
 const snapshot = JSON.parse(await readFile(outputFile, 'utf8'));
 assert.equal(result.rows, 4);
 assert.equal(result.d1Writes, 0);
 assert.equal(snapshot.endpoint, ENDPOINT + '?is_next_day_coupon=false');
 assert.equal(snapshot.fixtureOnly, true);
 assert.equal(snapshot.acquisition.pages_fetched, 2);
 assert.equal(snapshot.acquisition.unique_rows, 54);
 assert.equal(snapshot.observed_at, new Date(now).toISOString());
 assert.deepEqual(snapshot.data.map(row => row.aff_link), rows.map(row => row.aff_link));
 const inputFile = join(dir, 'd5-input.json');
 await writeFile(inputFile, JSON.stringify({...sample, accessTrade: snapshot}));
 const d5 = await runD5DataJob({inputFile, now});
 assert.deepEqual(d5.coupons.map(job => job.records.length), [2, 2, 2]);
 assert.ok(d5.coupons.every(job => job.records.length > 0));
 assert.equal(d5.opc.honestyGate, 'PASS');
 assert.equal(d5.opc.affiliateGate, 'PASS');
 assert.equal(d5.publication, 'HELD_FIXTURE');
 assert.equal(d5.writes, 0);
 assert.ok(d5.coupons[0].records.some(row => row.provider === 'ACCESSTRADE'));
 assert.ok(d5.coupons[0].records.some(row => row.provider === 'LAZAFFILIATE'));
 assert.ok(!d5.coupons[0].held.some(row => row.reason === 'CAMPAIGN_NOT_APPROVED'));
 for (const job of d5.coupons) for (const record of job.records) {
  assert.equal(guardRecord(record, {now}).status, 'AVAILABLE');
  assert.equal(record.publicLinks.source, record.affiliate_url);
 }
 // Acquisition preserves Lazada rows without inventing campaign approval.
 const approved = collectMarketplaceCoupons({accessTrade: snapshot}, {job: 'coupon-lazada', now,
  config: {...permissions, lazada_at_approved: true}});
 assert.equal(approved.records.length, 1);
 assert.equal(approved.affiliateGate.status, 'PASS');
 assert.equal(permissions.lazada_at_approved, true);
}));

test('host path reads token only from env file, supports merchant and per-page capture times', async () => workspace(async dir => {
 const secret = randomUUID(), envFile = join(dir, 'local.env'), outputFile = join(dir, 'snapshot.json');
 await writeFile(envFile, tokenName + '=' + secret + '\n');
 const first = Array.from({length: 50}, (_, i) => ({...rows[0], id: 'TK' + i, ignored_secret: secret}));
 const calls = [];
 let tick = 0;
 const result = await runCouponSnapshotJob({fetch: true, merchantId: 'campaign-id', outputFile}, {
  env: {ACCESSTRADE_ENV_FILE: envFile}, now: () => now + tick++ * 1000,
  fetchImpl: async (url, init) => {
   calls.push(url);
   assert.equal(init.headers.Authorization, 'token ' + secret);
   assert.equal(init.redirect, 'manual');
   assert.equal(new URL(url).searchParams.get('merchant'), 'campaign-id');
   assert.equal(new URL(url).searchParams.get('is_next_day_coupon'), 'false');
   assert.ok(!url.includes(secret));
   return response({data: calls.length === 1 ? first : [rows[2]], count: 51});
  }
 });
 const text = await readFile(outputFile, 'utf8'), snapshot = JSON.parse(text);
 assert.equal(calls.length, 2);
 assert.equal(snapshot.fixtureOnly, false);
 assert.equal(snapshot.publication, 'HELD_REDIRECT_NOT_CHECKED');
 assert.ok(!text.includes(secret));
 assert.ok(!JSON.stringify(result).includes(secret));
 assert.equal(snapshot.data[0].observed_at, new Date(now).toISOString());
 assert.equal(snapshot.observed_at, new Date(now + 1000).toISOString());
 assert.equal(collectMarketplaceCoupons({accessTrade: snapshot}, {job: 'coupon-tiktokshop', now: now + 1000}).held.length, 49);
 // 49 duplicate codes are held; both page captures remain current.
 assert.equal(collectMarketplaceCoupons({accessTrade: snapshot}, {job: 'coupon-tiktokshop', now: now + 1000}).records.length, 2);
}));

test('unfiltered requests omit merchant, select exact campaigns/freeship and deduplicate ids', async () => workspace(async dir => {
 const envFile = join(dir, 'local.env'), outputFile = join(dir, 'snapshot.json');
 await writeFile(envFile, tokenName + '=' + randomUUID() + '\n');
 const raw = [...rows, rows[0], {...rows[0], id: 'WRONG', campaign_id: '123'},
  {...rows[1], id: 'NONSHIP', name: 'Giảm 20K'}, {...rows[0], id: 'NOCODE', coupons: []},
  {...rows[0], id: 'ALIAS', merchant: 'tiktok_cps'}];
 await runCouponSnapshotJob({fetch: true, outputFile}, {env: {ACCESSTRADE_ENV_FILE: envFile}, now: () => now,
  fetchImpl: async url => {
   assert.equal(new URL(url).searchParams.has('merchant'), false);
   return response({data: raw});
  }});
 const snapshot = JSON.parse(await readFile(outputFile, 'utf8'));
 assert.deepEqual(snapshot.data.map(row => row.id), [...rows.map(row => row.id), 'ALIAS']);
}));

test('failed, repeated, capped and count-incomplete fetches preserve the previous snapshot', async () => workspace(async dir => {
 const outputFile = join(dir, 'snapshot.json');
 await writeFile(outputFile, 'previous complete capture');
 const full = Array.from({length: 50}, (_, i) => ({...rows[0], id: String(i)}));
 for (const [pages, maxPages] of [
  [[{success: false}], undefined],
  [[{data: rows, count: 100}], undefined],
  [[{data: full}, {data: full}, {data: full}, {data: full}], undefined],
  [[{data: full}], 1]
 ]) {
  const fixture = await fixtureFile(dir, pages);
  await assert.rejects(runCouponSnapshotJob({fixtureFile: fixture, outputFile, maxPages}));
  assert.equal(await readFile(outputFile, 'utf8'), 'previous complete capture');
  assert.ok(!(await readdir(dir)).some(name => name.endsWith('.tmp')));
 }
 // A complete empty result really clears stale codes rather than preserving them.
 const fixture = await fixtureFile(dir, [{data: [], count: 0}]);
 await runCouponSnapshotJob({fixtureFile: fixture, outputFile});
 assert.deepEqual(JSON.parse(await readFile(outputFile, 'utf8')).data, []);
}));

test('fixture and merchant captures require separate output and leave the shared inbox untouched', async () => workspace(async dir => {
 const inbox = fileURLToPath(new URL('../state/inbox/coupons-accesstrade.json', import.meta.url));
 const readInbox = () => readFile(inbox, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
 });
 const before = await readInbox(), fixture = await fixtureFile(dir, [{data: rows}]);
 for (const options of [{fixtureFile: fixture, dryRun: true}, {fetch: true, merchantId: 'tiktok_cps'}]) {
  for (const outputFile of [undefined, inbox, resolve('state/inbox/../inbox/coupons-accesstrade.json')]) {
   await assert.rejects(runCouponSnapshotJob({...options, outputFile}), /SEPARATE_OUTPUT_REQUIRED/);
  }
 }
 // Separate merchant files keep their own capture times and do not overwrite each other.
 const firstFile = join(dir, 'tiktok.json'), secondFile = join(dir, 'lazada.json');
 await runCouponSnapshotJob({fixtureFile: await fixtureFile(dir, [{data: [rows[0]]}]), merchantId: 'tiktok_cps', outputFile: firstFile});
 const first = await readFile(firstFile, 'utf8');
 const later = new Date(now + 60000).toISOString();
 await writeFile(fixture, JSON.stringify({fixtureOnly: true, now: later, pages: [{data: [rows[2]]}]}));
 await runCouponSnapshotJob({fixtureFile: fixture, merchantId: 'lazada', outputFile: secondFile});
 assert.equal(await readFile(firstFile, 'utf8'), first);
 assert.equal(JSON.parse(first).observed_at, new Date(now).toISOString());
 assert.equal(JSON.parse(await readFile(secondFile, 'utf8')).observed_at, later);
 assert.equal(await readInbox(), before);
 if (process.platform === 'win32') {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-File', 'feed-jobs.ps1',
   '-CouponSnapshot', '-DryRun', '-CouponSnapshotFixture', fixture], {encoding: 'utf8'});
  assert.equal(result.status, 1, result.error?.message);
  assert.match(result.stderr, /COUPON_SNAPSHOT_SEPARATE_OUTPUT_REQUIRED/);
  assert.equal(await readInbox(), before);
 }
}));

test('invalid/expired/unwrapped neighbours remain held by the existing marketplace parser', async () => workspace(async dir => {
 const bad = [{...rows[0], id: 'EXPIRED', end_time: '2026/11/07 16:00'},
  {...rows[0], id: 'BADLINK', aff_link: rows[0].link}, {...rows[0], id: 'BADPERCENT', discount_percentage: 120}];
 const fixture = await fixtureFile(dir, [{data: [rows[0], ...bad]}]), outputFile = join(dir, 'snapshot.json');
 await runCouponSnapshotJob({fixtureFile: fixture, outputFile});
 const result = collectMarketplaceCoupons({accessTrade: JSON.parse(await readFile(outputFile, 'utf8'))}, {job: 'coupon-tiktokshop', now});
 assert.equal(result.records.length, 1);
 assert.equal(result.held.length, 3);
 assert.equal(result.honestyGate.status, 'PASS');
 assert.equal(result.affiliateGate.status, 'PASS');
}));

test('no network without opt-in; dry-run needs fixture; CLI rejects secret args and hides transport errors', async () => workspace(async dir => {
 await assert.rejects(runCouponSnapshotJob(), /FETCH_OPT_IN_REQUIRED/);
 await assert.rejects(runCouponSnapshotJob({fetch: true, dryRun: true}), /ARGUMENT_INVALID/);
 const fixture = await fixtureFile(dir, [{data: rows}]), outputFile = join(dir, 'snapshot.json');
 const run = args => spawnSync(process.execPath, ['scripts/coupon-snapshot-job.mjs', ...args], {encoding: 'utf8'});
 const good = run(['--dry-run', '--fixture', fixture, '--output', outputFile]);
 assert.equal(good.status, 0, good.stderr);
 assert.equal(JSON.parse(good.stdout).fixtureOnly, true);
 const secret = randomUUID();
 for (const args of [['--token', secret], ['--execute'], ['--fetch', '--fixture', fixture], ['--dry-run']]) {
  const result = run(args);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'COUPON_SNAPSHOT_JOB_FAILED');
  assert.ok(!result.stderr.includes(secret));
 }
 const failed = spawnSync(process.execPath, ['scripts/coupon-snapshot-job.mjs', '--fetch'], {
  encoding: 'utf8', env: {...process.env, ACCESSTRADE_ENV_FILE: join(dir, secret, 'missing.env')}
 });
 assert.equal(failed.status, 1);
 assert.equal(failed.stdout, '');
 assert.equal(failed.stderr.trim(), 'COUPON_SNAPSHOT_JOB_FAILED');
 assert.ok(!failed.stderr.includes(secret));
 const ps = await readFile(new URL('../feed-jobs.ps1', import.meta.url), 'utf8');
 // The wrapper now uses the CLI entry point; acquisition must still precede feed processing.
 const executeAt = ps.indexOf('if ($Execute)'), snapshotAt = ps.indexOf('if ($CouponSnapshot)'),
  feedAt = ps.indexOf("'scripts/feed-jobs-cli.mjs'");
 for (const position of [executeAt, snapshotAt, feedAt]) assert.notEqual(position, -1);
 assert.ok(executeAt < snapshotAt);
 assert.ok(snapshotAt < feedAt);
 assert.ok(ps.includes('COUPON_SNAPSHOT_DRY_RUN_REQUIRES_FIXTURE'));
 assert.ok(ps.includes("$snapshotArguments += @('--output', $CouponSnapshotOutput)"));
}));

// 09/12: 12 runs in a row HELD COUPON_FETCH_INCOMPLETE with no numbers. Live read 09/12 18:44 (VN IP, wave 1, 1.1 s pace): 130 pages, count 6454,
// the FIRST pass was short of ids and needed 2 repair passes (1294 s). The provider pages by offset over a changing feed and provider_count is the
// MAX seen across every page and pass, so ids that expire mid-read keep a permanent deficit: the strict 100% gate held every run.
// The gate is now the same 98% coverage the coupon-shopee job (coupon-job.mjs) already enforces, only after the feed was read to its end.
test('a full read to the end within 98% of the provider count is written with its coverage; below 98% throws with numbers', async () => {
 const {couponSnapshot} = await import('../scripts/coupon-snapshot-job.mjs');
 const page = {page: 130, rows, evidence: {observed_at: sample.accessTrade.observed_at}};
 const ok = couponSnapshot({stop: 'SHORT_PAGE', pages: [page], pages_fetched: 133, unique_rows: 6440, provider_count: 6454, repair_passes: 3, first_pass_unique: 6010});
 assert.equal(ok.acquisition.coverage_pct, 99.78);
 assert.equal(ok.acquisition.deficit, 14);
 assert.equal(ok.acquisition.repair_passes, 3);
 assert.equal(ok.acquisition.first_pass_unique, 6010);
 let thrown;
 try { couponSnapshot({stop: 'SHORT_PAGE', pages: [page], pages_fetched: 130, unique_rows: 6300, provider_count: 6454, repair_passes: 3, first_pass_unique: 6000}); }
 catch (error) { thrown = error; }
 assert.equal(thrown?.message, 'COUPON_FETCH_INCOMPLETE');
 assert.deepEqual(thrown.detail, {stop: 'SHORT_PAGE', pages_fetched: 130, unique_rows: 6300, provider_count: 6454, coverage_pct: 97.61, repair_passes: 3, first_pass_unique: 6000});
 // Not read to the end of the feed: never written, even when the count looks covered.
 for (const stop of ['MAX_PAGES_REACHED', 'REPEATED_PAGE', 'PARTIAL_LAST_PAGE', 'RATE_LIMITED_PARTIAL'])
  assert.throws(() => couponSnapshot({stop, pages: [page], pages_fetched: 130, unique_rows: 6454, provider_count: 6454}), /COUPON_FETCH_INCOMPLETE/);
});

test('the complete fetch reports how many ids the first pass alone delivered', async () => {
 const {fetchCouponPagesComplete} = await import('../scripts/coupon-job.mjs');
 let calls = 0;
 const all = Array.from({length: 60}, (_, i) => ({...rows[0], id: 'R' + i}));
 const fetchImpl = async url => {
  const p = Number(new URL(url).searchParams.get('page')); calls++;
  // First pass skips 5 ids on page 2 (offset drift); later passes see the stable feed.
  const slice = p === 1 ? all.slice(0, 50) : calls <= 2 ? all.slice(55) : all.slice(50);
  return response({data: slice, count: 60});
 };
 const out = await fetchCouponPagesComplete('t', {fetchImpl, now: () => now, waitImpl: async () => {}, progress: {}});
 assert.equal(out.first_pass_unique, 55);
 assert.equal(out.unique_rows, 60);
 assert.equal(out.repair_passes, 1);
});

// 09/12 live read: the coupon feed held 6356 Shopee + 98 Tiki rows, 0 freeship, no Lazada/TikTok rows. Shopee codes are published by the
// coupon-shopee job, so only Shopee stays freeship-only here; Tiki has no other AccessTrade coupon job, its coded rows of the approved campaign are kept.
test('Tiki coded rows of the approved campaign are kept without freeship; Shopee stays freeship-only', async () => {
 const {couponSnapshot} = await import('../scripts/coupon-snapshot-job.mjs');
 const channels = {...permissions.channels};
 const tiki = {...rows[0], id: 'TIKI1', merchant: 'tikivn', name: 'Giảm 30K đơn từ 299K', campaign_id: channels.tiki.campaignId, campaign_id_str: channels.tiki.campaignId};
 const shopee = {...rows[0], id: 'SPE1', merchant: 'shopee', name: 'Giảm 30K đơn từ 299K', campaign_id: channels.shopee.campaignId, campaign_id_str: channels.shopee.campaignId};
 const page = {page: 1, rows: [tiki, shopee], evidence: {observed_at: sample.accessTrade.observed_at}};
 const out = couponSnapshot({stop: 'SHORT_PAGE', pages: [page], pages_fetched: 1, unique_rows: 2, provider_count: 2}, {channels});
 assert.deepEqual(out.data.map(row => row.id), ['TIKI1']);
 assert.equal(out.acquisition.drops.khong_freeship, 1);
});
