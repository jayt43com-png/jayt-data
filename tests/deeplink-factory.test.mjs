import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {createDeeplinkFactory, normalizeDestination} from '../lib/deeplink-factory.mjs';
import {collectDeeplinkBackfill, runDeeplinkBackfill} from '../scripts/deeplink-backfill-job.mjs';
import {traceAffiliate, collectRedirectEvidence, runRedirectEvidence} from '../scripts/redirect-evidence.mjs';
import {guardRecord, redirectEvidenceWarnings} from '../lib/truth-and-affiliate-guard.mjs';
import {collectFeedJobs, runFeedJobs} from '../scripts/feed-jobs.mjs';
import {now, templates, channels, source, aff, catalogSample, redirectSample} from './fixtures/deeplink-factory.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const factory = options => createDeeplinkFactory({templates, fixtureOnly: true, intervalMs: 0, ...options});
const httpFor = input => ({get: async url => {
 assert.ok(Object.hasOwn(input.responses, url), 'Unexpected request: ' + url);
 return structuredClone(input.responses[url]);
}});

test('all missing samples receive exact templates or explicit HELD; portal IDs are never API IDs', async () => {
 const machine = factory();
 for (const channel of channels) {
  const result = await machine.create(source(channel), channel);
  if (channel === 'lazada') { assert.equal(result.reason, 'CAMPAIGN_NOT_APPROVED'); continue; }
  assert.equal(result.status, 'READY'); assert.equal(result.aff_link, aff(channel));
  assert.equal(result.publication, 'HELD_FIXTURE');
  assert.equal(guardRecord({platform: channel, product_url: result.url, aff_link: result.aff_link}, {now}).status, 'AVAILABLE');
 }
 for (const channel of channels.slice(0, 4)) {
  assert.equal((await createDeeplinkFactory().create(source(channel))).reason, 'MISSING_LINK_TEMPLATE');
  assert.equal((await createDeeplinkFactory({templates}).create(source(channel))).reason, 'MISSING_LINK_TEMPLATE');
 }
 const issued = {verified: true, source: 'Captured issued link', url: source('shopee'), aff_link: aff('shopee')};
 const issuedFactory = createDeeplinkFactory({issuedLinks: [issued]});
 assert.equal((await issuedFactory.create(issued.url)).aff_link, issued.aff_link);
 assert.equal((await issuedFactory.create(source('shopee', 2))).reason, 'MISSING_LINK_TEMPLATE');
});

test('rejects unknown URLs, credentials, ports, API URLs and channel mismatch', async () => {
 const machine = factory();
 for (const url of ['https://evil.invalid/item', 'https://shopee.vn.evil.invalid/item', 'http://shopee.vn/item',
  'https://user:password@shopee.vn/item', 'https://shopee.vn:444/item', 'https://shopee.vn/api/item', 'not-a-url']) {
  assert.equal((await machine.create(url)).status, 'HELD');
 }
 assert.equal((await machine.create(source('tiki'), 'shopee')).reason, 'UNKNOWN_OR_MISMATCHED_CHANNEL');
 const badTemplates = structuredClone(templates); badTemplates.shopee.url = 'https://evil.invalid/?url={url}';
 assert.equal((await factory({templates: badTemplates}).create(source('shopee'))).reason, 'INVALID_ISSUED_LINK_OR_TEMPLATE');
});

test('normalized URL cache removes only junk and retains seller/product selectors', async () => {
 let calls = 0;
 const machine = factory({transport: async ({candidate}) => { calls++; return {status: 200, aff_link: candidate}; }});
 const first = await machine.create(source('tiki') + '?spid=12&utm_source=garbage&fbclid=x#fragment');
 const second = await machine.create(source('tiki') + '?gclid=y&spid=12');
 assert.equal(first.url, source('tiki') + '?spid=12');
 assert.equal(second.cacheHit, true); assert.equal(calls, 1);
 await machine.create(source('tiki') + '?spid=13'); assert.equal(calls, 2);
 assert.equal(normalizeDestination(source('tiki') + '?sku=1&variation=2').url, source('tiki') + '?sku=1&variation=2');
});

test('401/403 stop the entire concurrent batch immediately, including cached calls', async () => {
 for (const code of [401, 403]) {
  let calls = 0;
  const machine = factory({transport: async ({candidate}) => ({status: ++calls === 1 ? 200 : code, aff_link: candidate})});
  await machine.create(source('shopee'));
  const results = await Promise.all([machine.create(source('tiki')), machine.create(source('shopee')), machine.create(source('cellphones'))]);
  assert.equal(calls, 2); assert.equal(results[0].reason, 'HTTP_' + code);
  assert.ok(results.slice(1).every(row => row.reason === 'BATCH_STOPPED_HTTP_' + code));
 }
});

test('rate limiting serializes concurrent calls, retries transient errors only within budget', async () => {
 let tick = 0, calls = 0; const times = [];
 const machine = factory({intervalMs: 200, clock: () => tick, sleep: async ms => { tick += ms; },
  transport: async ({candidate}) => { times.push(tick); return {status: ++calls <= 2 ? 429 : 200, aff_link: candidate}; }});
 const result = await Promise.all([machine.create(source('shopee')), machine.create(source('tiki'))]);
 assert.ok(result.every(row => row.status === 'READY')); assert.equal(calls, 4);
 assert.ok(times.slice(1).every((at, i) => at - times[i] >= 200));
 calls = 0;
 const failed = factory({sleep: async () => {}, transport: async () => { calls++; throw Error('private error body'); }});
 assert.equal((await failed.create(source('shopee'))).reason, 'ISSUER_RETRY_LIMIT'); assert.equal(calls, 3);
});

test('1000 catalog rows: SQL UPSERT only for 500 missing links; SQLite validates and reruns safely', async () => {
 const input = catalogSample(); input.coupons = [];
 const result = await collectDeeplinkBackfill(input, {factory: factory(), now});
 assert.equal(result.scanned, 1000); assert.equal(result.skipped, 500); assert.equal(result.records.length, 500);
 assert.equal(result.held.length, 0); assert.equal(result.writes, 0);
 assert.equal(result.affiliateGate.status, 'PASS'); assert.equal(result.truthGuard.status, 'PASS');
 assert.equal(result.sql.split('INSERT INTO').length - 1, 500);
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(result.sql); db.exec(result.sql);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM deeplink_backfill').get().n, 500);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM deeplink_backfill WHERE CAST(id AS INTEGER) % 2 = 1").get().n, 0);
 } finally { db.close(); }
 const coupons = catalogSample(0);
 const both = await collectDeeplinkBackfill(coupons, {factory: factory(), now});
 assert.equal(both.records.length, 1); assert.equal(both.held[0].reason, 'CAMPAIGN_NOT_APPROVED');
});

test('backfill retains existing aliases, rejects conflicting identity, and escapes SQL identifiers as values', async () => {
 const input = {fixtureOnly: true, catalog: [{id: "a'b", product_url: source('shopee')},
  {id: 'kept', product_url: source('shopee'), affiliateUrl: 'existing'},
  {id: 'wrong', platform: 'shopee', domain: 'tiki.vn', product_url: source('shopee')}]};
 const result = await collectDeeplinkBackfill(input, {factory: factory(), now});
 assert.equal(result.records.length, 1); assert.equal(result.skipped, 1);
 assert.equal(result.held[0].reason, 'CHANNEL_DECLARATION_MISMATCH');
 const db = new DatabaseSync(':memory:');
 try { db.exec(result.sql); assert.equal(db.prepare('SELECT id FROM deeplink_backfill').get().id, "a'b"); } finally { db.close(); }
});

test('redirect evidence follows at most 3 distinct links per channel and fixtures cannot satisfy host evidence', async () => {
 const input = redirectSample(), reports = await collectRedirectEvidence(input, {http: httpFor(input), now});
 assert.ok(reports.slice(0, 4).every(report => report.status === 'PASS' && report.results.length === 3));
 assert.equal(reports[4].status, 'NO_LINKS');
 assert.ok(redirectEvidenceWarnings(reports, {now}).channels.every(row => row.warning));
 await assert.rejects(collectRedirectEvidence(input, {http: httpFor(input), now, host: true}), /FIXTURE_CANNOT/);
});

test('evidence detects missing/fake tracking, wrong item, wrong seller, login, errors and unsafe redirects', async () => {
 const input = redirectSample(), row = input.records[0];
 const trace = final => traceAffiliate(row, {http: {get: async url => url === row.aff_link ? {status: 302, headers: {location: final}} : {status: 200}}});
 for (const final of [row.product_url, row.product_url + '?utm_source=ad&utm_medium=affiliate',
  row.product_url + '?af_siteid=another-publisher', source('shopee', 99) + '?uls_trackid=fixture',
  row.product_url + '?af_siteid=7056405346456083290&af_siteid=another-publisher',
  'https://shopee.vn/login?uls_trackid=fixture', 'https://evil.invalid/?uls_trackid=fixture', 'https://127.0.0.1/']) {
  assert.equal((await trace(final)).status, 'HELD');
 }
 const tracked = await trace(row.product_url + '?uls_trackid=fixture');
 assert.equal(tracked.status, 'PASS'); assert.equal(tracked.affiliate_parameters.uls_trackid, 'fixture');
 assert.equal((await trace(row.product_url + '?utm_source=an_fixture&utm_medium=affiliate')).status, 'PASS');
 const sellerRow = {platform: 'tiki', product_url: source('tiki') + '?spid=1'}; sellerRow.aff_link = aff('tiki', sellerRow.product_url);
 const mismatch = await traceAffiliate(sellerRow, {http: {get: async url => url === sellerRow.aff_link ?
  {status: 302, headers: {location: source('tiki') + '?spid=2&uls_trackid=fixture'}} : {status: 200}}});
 assert.equal(mismatch.status, 'HELD');
 let calls = 0;
 const unsafe = await traceAffiliate(row, {http: {get: async () => { calls++; return {status: 302, headers: {location: 'https://evil.invalid/steal'}}; }}});
 assert.equal(unsafe.reason, 'UNSAFE_REDIRECT'); assert.equal(calls, 1);
 for (const status of [401, 403, 404, 500]) assert.equal((await traceAffiliate(row, {http: {get: async () => ({status})}})).status, 'HELD');
 const loop = await traceAffiliate(row, {http: {get: async () => ({status: 302, headers: {location: row.aff_link}})}});
 assert.equal(loop.reason, 'REDIRECT_LOOP');
 const capped = await traceAffiliate(row, {maxSteps: 1, http: httpFor(input)}); assert.equal(capped.reason, 'REDIRECT_LIMIT');
 const blocked = await traceAffiliate(row, {http: {get: async url => url === row.aff_link ?
  {status: 302, headers: {location: row.product_url + '?uls_trackid=fixture'}} : {status: 200, page_check: 'BLOCKED_OR_LOGIN'}}});
 assert.equal(blocked.reason, 'BLOCKED_OR_LOGIN');
});

test('LazAffiliate issued links remain testable while pending AccessTrade Lazada stays HELD', async () => {
 const row = {platform: 'lazada', product_url: source('lazada'), aff_link: 'https://s.lazada.vn/s.Fixture',
  affiliateEvidence: {provider: 'LAZAFFILIATE', memberId: '262501305', issuedLink: 'https://s.lazada.vn/s.Fixture'}};
 const final = row.product_url + '?uls_trackid=fixture';
 const input = {fixtureOnly: true, records: [row], responses: {
  [row.aff_link]: {status: 302, headers: {location: final}}, [final]: {status: 200}}};
 const reports = await collectRedirectEvidence(input, {http: httpFor(input), now});
 assert.equal(reports.find(report => report.channel === 'lazada').status, 'PASS');
 assert.equal((await factory().create(row.product_url)).reason, 'CAMPAIGN_NOT_APPROVED');
});

test('evidence stops all channels on authentication failure; truth guard accepts only fresh complete host chains', async () => {
 const input = redirectSample();
 let calls = 0;
 const blocked = await collectRedirectEvidence(input, {now, http: {get: async () => { calls++; return {status: 401}; }}});
 assert.equal(calls, 1); assert.equal(blocked[1].results[0].reason, 'BATCH_STOPPED_HTTP_401');
 const reports = await collectRedirectEvidence(input, {http: httpFor(input), now});
 // Simulated HOST metadata only for testing the advisory parser, never written as evidence.
 const host = reports.map(report => ({...report, mode: 'HOST', fixtureOnly: false}));
 assert.ok(redirectEvidenceWarnings(host, {now}).channels.slice(0, 4).every(row => !row.warning));
 assert.ok(redirectEvidenceWarnings(host, {now: now + 7 * 86400000 + 1}).channels.every(row => row.warning));
 assert.ok(redirectEvidenceWarnings(host, {now: now - 1}).channels.every(row => row.warning));
 host[0].results[0].steps[0].location = 'https://evil.invalid/';
 assert.equal(redirectEvidenceWarnings(host, {now}).channels[0].warning, true);
 assert.equal(redirectEvidenceWarnings(host, {now}).blocksPublication, false);
});

test('malformed redirect steps warn without interrupting feed collection', async () => {
 const input = redirectSample();
 const reports = await collectRedirectEvidence(input, {http: httpFor(input), now});
 const host = reports.map(report => ({...report, mode: 'HOST', fixtureOnly: false}));
 const baseline = await collectFeedJobs({}, {now, evidence: host});
 assert.equal(baseline.truthGuard.redirectEvidence.channels[0].warning, false);
 for (const bad of [null, false, 1, 'invalid', [], {}]) {
  for (const position of ['first', 'middle', 'last']) {
   const evidence = structuredClone(host), steps = evidence[0].results[0].steps;
   if (position === 'middle') steps.splice(1, 0, bad);
   else steps[position === 'first' ? 0 : steps.length - 1] = bad;
   const result = await collectFeedJobs({}, {now, evidence});
   const warnings = result.truthGuard.redirectEvidence;
   assert.equal(warnings.status, 'WARNING');
   assert.equal(warnings.channels[0].warning, true);
   assert.equal(warnings.channels[0].reason, 'NO_PASSING_REDIRECT_EVIDENCE_WITHIN_7_DAYS');
   assert.equal(warnings.channels[1].warning, false);
   assert.equal(warnings.blocksPublication, false);
   assert.equal(result.publication, baseline.publication);
  }
 }
});

test('offline CLIs, evidence files, feed status and opt-in PowerShell backfill', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-deeplink-'));
 try {
  const inputFile = join(dir, 'input.json'), sqlFile = join(dir, 'patch.sql'), statusFile = join(dir, 'status.json');
  await writeFile(inputFile, JSON.stringify(catalogSample(10)));
  const result = await runDeeplinkBackfill({inputFile, sqlFile, statusFile, now, evidenceDir: join(dir, 'missing')});
  assert.equal(result.records.length, 6); assert.equal(JSON.parse(await readFile(statusFile, 'utf8')).mode, 'DRY_RUN');
  const fixtureFile = join(dir, 'redirect.json'), outputDir = join(dir, 'evidence');
  await writeFile(fixtureFile, JSON.stringify(redirectSample()));
  await runRedirectEvidence({fixtureFile, outputDir, now});
  const saved = JSON.parse(await readFile(join(outputDir, 'shopee-2026-11-08.json'), 'utf8'));
  assert.equal(saved.mode, 'FIXTURE'); assert.equal(saved.results.length, 3);
  const feed = await runFeedJobs({statusFile: join(dir, 'feed.json'), logFile: join(dir, 'feed.log'), evidenceDir: outputDir, now});
  assert.equal(feed.truthGuard.redirectEvidence.status, 'WARNING');
  assert.equal(feed.truthGuard.redirectEvidence.blocksPublication, false);
  const fail = spawnSync(process.execPath, ['scripts/deeplink-backfill-job.mjs', '--execute'], {encoding: 'utf8'});
  assert.equal(fail.status, 1); assert.equal(fail.stderr.trim(), 'DEEPLINK_BACKFILL_FAILED');
  const hostRequired = spawnSync(process.execPath, ['scripts/redirect-evidence.mjs', '--input', inputFile], {encoding: 'utf8'});
  assert.equal(hostRequired.status, 1);
  if (process.platform === 'win32') {
   const args = ['-NoProfile', '-File', 'feed-jobs.ps1', '-StatusFile', join(dir, 'ps-feed.json'), '-LogFile', join(dir, 'ps.log'),
    '-DeeplinkInputFile', inputFile, '-DeeplinkSqlFile', sqlFile, '-DeeplinkStatusFile', join(dir, 'ps-status.json'), '-Now', new Date(now).toISOString()];
   const off = spawnSync('powershell.exe', args, {encoding: 'utf8'});
   assert.equal(off.status, 0, off.stderr);
   await assert.rejects(readFile(join(dir, 'ps-status.json')), /ENOENT/);
   const on = spawnSync('powershell.exe', [...args, '-DeeplinkBackfill'], {encoding: 'utf8'});
   assert.equal(on.status, 0, on.stderr);
   assert.equal(JSON.parse(await readFile(join(dir, 'ps-status.json'), 'utf8')).mode, 'DRY_RUN');
   const forbidden = spawnSync('powershell.exe', [...args, '-Execute'], {encoding: 'utf8'});
   assert.notEqual(forbidden.status, 0);
  }
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('host transport uses anonymous manual GETs and holds an HTTP 200 login page (mock only)', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-deeplink-host-mock-'));
 const previousFetch = globalThis.fetch;
 try {
  const row = redirectSample().records[0], inputFile = join(dir, 'host-input.json');
  await writeFile(inputFile, JSON.stringify({records: [row]}));
  const calls = [];
  globalThis.fetch = async (url, options) => {
   calls.push({url, options});
   return url === row.aff_link ? new Response(null, {status: 302, headers: {location: row.product_url + '?uls_trackid=fixture'}}) :
    new Response('<html><title>Login</title>Sign in to continue</html>', {status: 200, headers: {'content-type': 'text/html'}});
  };
  const reports = await runRedirectEvidence({inputFile, host: true, outputDir: join(dir, 'mock-only'), now});
  assert.equal(reports[0].results[0].reason, 'BLOCKED_OR_LOGIN');
  assert.equal(calls.length, 2);
  for (const {options} of calls) {
   assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual');
   assert.equal(options.credentials, 'omit'); assert.equal(options.headers, undefined);
  }
 } finally { globalThis.fetch = previousFetch; await rm(dir, {recursive: true, force: true}); }
});
