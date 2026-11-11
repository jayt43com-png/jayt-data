import {readFile, writeFile, appendFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Readable} from 'node:stream';
import {collectDiscovery} from './book-deals-sync.mjs';
import {csvRows, isBook} from './price-feed-job.mjs';
import {PARTNERS, PARTNER_OFFERS_ENDPOINT, runPartnerOffersJob} from './partner-offers-job.mjs';
import {fixtureHttp} from '../lib/fixture-http.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {discoveryReason} from '../src/discovery.js';
import {windowFor} from '../src/normalize.js';
import {guardRecord, redirectEvidenceWarnings} from '../lib/truth-and-affiliate-guard.mjs';
import {readRedirectEvidence} from './redirect-evidence.mjs';
import {collectMultiCoupons, COUPON_JOBS} from './coupon-multi-job.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {collectVenueSources} from './venue-source-job.mjs';
import {TRANSACTIONS_JOB, runTransactionsJob, transactionDay} from './at-transactions-job.mjs';
import {snapshotInputs, runBuildSnapshot} from './build-snapshot.mjs';

// Keep the offline runner's default jobs stable as the partner registry grows.
export const JOBS = ['highlands', 'thecoffeehouse', 'phela', 'kimdong', 'samsungstudent', 'vexere'].map(key => 'partner-offers-' + key).concat('books-tiki');
const PARTNER_JOBS = PARTNERS.map(p => 'partner-offers-' + p.key);
const BUCKETS = {coffee_offers: 'Ưu đãi cà phê', cinema_dn: 'Phim', books: 'Sách', events_dn: 'Sự kiện'};
const HOUR = 3600000;
const need = (ok, reason) => { if (!ok) throw Error(reason); };
const jobFor = row => row.job ?? (row.partner ? 'partner-offers-' + row.partner : row.bucket === 'books' ? 'books-tiki' : null);
const fixture = input => input.fixtureOnly === true || input.venueSources?.fixtureOnly === true || input.partnerOffers?.fixtureOnly === true || input.tiki?.fixtureOnly === true || input.manual?.fixtureOnly === true || input.coupons?.fixtureOnly === true || Array.isArray(input.coupons?.snapshots) && input.coupons.snapshots.some(snapshot => snapshot?.fixtureOnly === true);

function partnerValid(row, now) {
 const window = row.conservative_time_window;
 const observed = sourceTime(row.observed_at);
 const channel = {domain: new URL(row.provenance.source_url).hostname.replace(/^www\./, ''), campaignId: row.provenance.campaign_id,
  campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'};
 return observed <= now && now - observed < 48 * HOUR && sourceTime(window?.not_before) <= now && sourceTime(window?.stop_display_at) > now &&
  guardRecord({merchant: row.partner, source_url: row.provenance.source_url, aff_link: row.aff_link, publicLinks: {source: row.aff_link}},
   {now, config: {...permissions, channels: {[row.partner]: channel}}}).status === 'AVAILABLE';
}
function valid(row, now) {
 try { return row.partner ? partnerValid(row, now) : !discoveryReason(row, now); } catch { return false; }
}
const recordKey = row => (jobFor(row) ?? row.bucket) + ':' + row.id;
const superseded = (row, expired) => expired.has(recordKey(row)) && expired.get(recordKey(row)) >= sourceTime(row.observed_at);
function merge(previous, incoming, now, expired) {
 const byId = new Map();
 for (const row of [...previous, ...incoming]) {
  if (!valid(row, now) || superseded(row, expired)) continue;
  const key = recordKey(row);
  const old = byId.get(key);
  if (!old || sourceTime(row.observed_at) >= sourceTime(old.observed_at)) byId.set(key, row);
 }
 return [...byId.values()];
}

// API snapshots are replayed locally; no HTTP transport, D1 client or publisher.
export async function collectFeedJobs(input = {}, {jobs = [], previous = {}, now = Date.now(), evidence = []} = {}) {
 need(Number.isFinite(now) && Array.isArray(jobs) && jobs.every(job => [...JOBS, ...PARTNER_JOBS, ...COUPON_JOBS, 'venue-source'].includes(job)), 'FEED_JOBS_ARGUMENT_INVALID');
 const enabled = new Set(jobs);
 const couponJobs = jobs.filter(job => COUPON_JOBS.includes(job));
 let coupons = null;
 if (couponJobs.length) {
  try { coupons = collectMultiCoupons({...input.coupons, fixtureOnly: fixture(input) || input.coupons?.fixtureOnly === true}, {jobs: couponJobs, now}); }
  catch (error) {
   if (error.message !== 'COUPON_FEED_INVALID') throw error;
   coupons = collectMultiCoupons({fixtureOnly: fixture(input)}, {jobs: couponJobs, now});
   coupons.sourceErrors.push({reason: 'COUPON_FEED_INVALID'});
   for (const platform of coupons.platforms) if (platform.enabled) platform.status = 'SOURCE_ERROR';
  }
 }
 const fixtureOnly = fixture(input) || coupons?.fixtureOnly === true;
 const venueSources = enabled.has('venue-source') ? collectVenueSources({...input.venueSources, fixtureOnly}, {now}) : null;
 const prior = (previous.records ?? []).filter(row => row.fixtureOnly !== true || fixtureOnly);
 const priorPartners = (previous.partnerRecords ?? []).filter(row => row.fixtureOnly !== true || fixtureOnly);
 const incoming = [], partnerIncoming = [], held = [], sources = [];
 const expired = new Map();
 let offers, offerError;
 if (PARTNERS.some(p => enabled.has('partner-offers-' + p.key)) && input.partnerOffers) {
  try {
   offers = await runPartnerOffersJob({...input.partnerOffers, now, http: fixtureHttp(input.partnerOffers.responses)});
   held.push(...offers.held);
  } catch { offerError = 'PARTNER_SOURCE_INVALID'; }
 }
 const tracked = Object.fromEntries(Object.keys(BUCKETS).map(bucket => [bucket, new Set(prior.filter(row => row.bucket === bucket).map(row => row.id))]));
 const known = new Set(prior.map(row => row.bucket));
 for (const partner of PARTNERS) {
  const job = 'partner-offers-' + partner.key;
  if (!JOBS.includes(job) && !enabled.has(job)) continue;
  const on = enabled.has(job), bundle = input.partnerOffers;
  const campaignTime = sourceTime(bundle?.campaigns?.observed_at);
  const campaigns = campaignTime <= now && now - campaignTime <= 72 * HOUR && Array.isArray(bundle?.campaigns?.data) ? bundle.campaigns.data.filter(c =>
   partner.match.test(c.name) && c.approval === 'successful' && String(c.status) === '1') ?? [] : [];
  const raw = bundle?.responses?.[PARTNER_OFFERS_ENDPOINT]?.body;
  let body;
  try { body = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { /* Invalid source is held below. */ }
  const rows = Array.isArray(body?.data) ? body.data.filter(row => row && campaigns.some(c => c.id === row.campaign_id && c.merchant === row.merchant)) : [];
  if (on && offers) {
   const observed = sourceTime(bundle.responses[PARTNER_OFFERS_ENDPOINT].observed_at);
   for (const entry of offers.held) {
    const row = body.data[entry.row - 1];
    if (!rows.includes(row) || entry.reason !== 'OFFER_WINDOW_INVALID_OR_EXPIRED') continue;
    const end = sourceTime(windowFor(row)?.stop_display_at);
    if (!Number.isFinite(end) || end > now) continue;
    // A fresh, valid source can withdraw both representations of the same offer.
    for (const id of [row.id, 'partner-' + row.id]) expired.set(job + ':' + id, observed);
   }
  }
  const accepted = on ? (offers?.records ?? []).filter(row => row.partner === partner.key) : [];
  partnerIncoming.push(...accepted.map(row => ({...row, job, fixtureOnly})));
  let error = on ? offerError : null;
  if (on && offers && ['highlands', 'thecoffeehouse', 'phela', 'kimdong'].includes(partner.key)) {
   try {
    // Reuse V2-247's homepage records and gates, including the 72h book limit.
    const selected = structuredClone(bundle);
    selected.responses[PARTNER_OFFERS_ENDPOINT].body = {...body, count: rows.length, data: rows};
    const result = await collectDiscovery({fixtureOnly, partnerOffers: selected}, {now});
    incoming.push(...result.records.map(row => ({...row, job, fixtureOnly})));
   } catch { error = 'PARTNER_SOURCE_INVALID'; }
  }
  if (on && campaigns.length && body?.data) {
   const bucket = partner.category === 'Quán/Địa điểm' ? 'coffee_offers' : null;
   if (bucket) {
    known.add(bucket);
    for (const row of rows) tracked[bucket].add('partner-' + row.id);
   }
  }
  sources.push({job, enabled: on, status: !on ? 'DISABLED' : error ? 'SOURCE_ERROR' : !campaigns.length || !bundle ? 'MISSING_SOURCE' : accepted.length ? 'READY_OFFLINE' : 'NO_VALID_RECORDS',
   source_status: error || !campaigns.length || !bundle ? 'chưa có nguồn' : 'bản chụp API', reason: error ?? null,
   input_count: on && campaigns.length && body?.data ? rows.length : null});
 }
 if (enabled.has('books-tiki') && input.tiki) {
  try {
   const result = await collectDiscovery({fixtureOnly, tiki: input.tiki, booksCurated: input.booksCurated}, {now});
   let header = true;
   for await (const cells of csvRows(Readable.from([Buffer.from(input.tiki.csv ?? '', 'utf8')]))) {
    if (header) { header = false; continue; }
    if (cells.length === 8 && isBook(cells[7])) tracked.books.add('book-tiki-' + cells[0]);
   }
   known.add('books');
   const total = tracked.books.size;
   incoming.push(...result.records.map(row => ({...row, job: 'books-tiki', fixtureOnly})));
   held.push(...result.held);
   sources.push({job: 'books-tiki', enabled: true, status: result.records.length ? 'READY_OFFLINE' : 'NO_VALID_RECORDS', source_status: 'bản chụp API', input_count: total});
  } catch { sources.push({job: 'books-tiki', enabled: true, status: 'SOURCE_ERROR', source_status: 'chưa có nguồn', reason: 'TIKI_SOURCE_INVALID', input_count: null}); }
 } else sources.push({job: 'books-tiki', enabled: enabled.has('books-tiki'), status: enabled.has('books-tiki') ? 'MISSING_SOURCE' : 'DISABLED', source_status: 'chưa có nguồn', input_count: null});
 // Editorial cinema/event snapshots remain distinct from offers and books.
 if (input.manual) {
  const result = await collectDiscovery({fixtureOnly, manual: input.manual}, {now});
  incoming.push(...result.records.map(row => ({...row, fixtureOnly})));
  held.push(...result.held);
  for (const bucket of ['cinema_dn', 'events_dn']) {
   for (const row of input.manual.records ?? []) if (row.bucket === bucket) {
    known.add(bucket); tracked[bucket].add(row.id);
   }
  }
 }
 const records = merge(prior, incoming, now, expired), partnerRecords = merge(priorPartners, partnerIncoming, now, expired);
 const buckets = Object.entries(BUCKETS).map(([bucket_key, label]) => {
  const current = records.filter(row => row.bucket === bucket_key);
  return {bucket_key, label, fresh_count: known.has(bucket_key) ? current.length : null, candidate_count: current.length,
   total_tracked: known.has(bucket_key) ? tracked[bucket_key].size : null,
   active_count: null, source_status: known.has(bucket_key) ? 'bản chụp cục bộ' : 'chưa có nguồn',
   last_observed_at: current.map(row => row.observed_at).sort().at(-1) ?? null};
 });
 for (const source of sources) {
  const rows = source.job === 'books-tiki' ? records : partnerRecords;
  source.fresh_count = source.input_count === null && !rows.some(row => jobFor(row) === source.job) ? null : rows.filter(row => jobFor(row) === source.job).length;
 }
 if (coupons) {
  held.push(...coupons.held);
  for (const platform of coupons.platforms.filter(platform => platform.enabled)) sources.push({job: enabled.has('coupon-' + platform.platform) ? 'coupon-' + platform.platform : 'coupon-tiki-cellphones',
   ...platform, source_status: platform.fresh_count === null ? 'chưa có nguồn' : 'bản chụp cục bộ', input_count: null});
 }
 if (venueSources) sources.push({job: 'venue-source', enabled: true, status: venueSources.records.length ? 'READY_OFFLINE' : 'NO_VALID_RECORDS',
  source_status: venueSources.venues.length ? 'bản chụp cục bộ' : 'chưa có nguồn', fresh_count: venueSources.records.length});
 return {schema: 'jayt-feed-jobs-v1', item: 'V2-246', prepared_at: new Date(now).toISOString(), mode: 'DRY_RUN', writes: 0,
  ...(venueSources ? {venueSources} : {}),
  schedule: {interval_hours: 4, timezone: 'Asia/Ho_Chi_Minh', hours: [0, 4, 8, 12, 16, 20]}, fixtureOnly,
  publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED', sources, buckets, records, partnerRecords, held, coupons,
  cleanup: {removed: [...prior, ...priorPartners].filter(row => !valid(row, now) || superseded(row, expired)).map(row => ({id: row.id, reason: 'STALE_EXPIRED_OR_INVALID'}))},
  honestyGate: {status: records.length || partnerRecords.length || coupons?.records.length || venueSources?.records.length ? 'PASS' : 'NO_DATA', scope: 'LOCAL_RECORD_VALIDATION'},
  affiliateGate: {status: records.length || partnerRecords.length || coupons?.records.length ? 'PASS' : 'NO_DATA', scope: 'STRUCTURE_ONLY', redirectVerification: 'NOT_CHECKED_OFFLINE'},
  truthGuard: {redirectEvidence: redirectEvidenceWarnings(evidence, {now})}};
}

async function optional(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw Error('FEED_JOBS_INPUT_INVALID'); }
}
export async function runFeedJobs({inputFile, statusFile = 'state/feed-jobs.status.json', logFile = 'FEED_JOBS.log', jobs = [], now = Date.now(), evidenceDir = 'state/redirect-evidence'} = {}) {
 const input = await optional(inputFile ?? new URL('../state/inbox/discovery.json', import.meta.url)) ?? {};
 need(!inputFile || Object.keys(input).length, 'FEED_JOBS_INPUT_MISSING');
 if (!inputFile) input.manual = await optional(new URL('../state/editorial/discovery-manual.json', import.meta.url));
 if (!inputFile && jobs.some(job => COUPON_JOBS.includes(job))) input.coupons = await optional(new URL('../state/inbox/coupon-multi.json', import.meta.url));
 const result = await collectFeedJobs(input, {jobs: jobs.filter(job => job !== TRANSACTIONS_JOB), now, previous: await optional(statusFile), evidence: await readRedirectEvidence(evidenceDir)});
 if (jobs.includes(TRANSACTIONS_JOB)) {
  const transactions = await runTransactionsJob({input: input.atTransactions ?? (inputFile ? {} : undefined),
   day: transactionDay(now), now, outputDir: dirname(statusFile) + '/at-transactions', statusFile: dirname(statusFile) + '/V2-258.status.json'});
  result.internal_jobs = {at_transactions: transactions};
  // Only state is logged; money and correlation keys stay in the internal report.
  result.sources.push({job: TRANSACTIONS_JOB, enabled: true, status: transactions.status,
   skipped: transactions.skipped ?? null, interval_hours: 24, internal_only: true});
 }
 await mkdir(dirname(statusFile), {recursive: true});
 const temporary = statusFile + '.tmp';
 await writeFile(temporary, JSON.stringify(result, null, 1) + '\n');
 await rename(temporary, statusFile);
 await mkdir(dirname(logFile), {recursive: true});
 const at = result.prepared_at;
 const events = [...result.sources.map(source => ({at, event: 'FEED_SOURCE_STATUS', mode: result.mode, fixtureOnly: result.fixtureOnly, ...source})),
  ...result.buckets.map(bucket => ({at, event: 'FEED_BUCKET_STATUS', mode: result.mode, fixtureOnly: result.fixtureOnly, ...bucket})),
  {at, event: 'FEED_CLEANUP', removed_count: result.cleanup.removed.length, writes: 0}];
 await appendFile(logFile, events.map(event => JSON.stringify(event)).join('\n') + '\n');
 // Fixture/custom runs stay beside their status, never overwrite the server bundle.
 await runBuildSnapshot({input: {...await snapshotInputs(), feeds: result}, now, allowFixtures: result.fixtureOnly,
  outputFile: dirname(statusFile) + '/site-snapshot.json', routesFile: dirname(statusFile) + '/snapshot-routes.json'});
 return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {jobs: []}, keys = {'--input': 'inputFile', '--status-file': 'statusFile', '--log-file': 'logFile', '--now': 'now', '--evidence-dir': 'evidenceDir'};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--dry-run') continue;
   if (args[i] === '--job') { options.jobs.push(args[++i]); continue; }
   const key = keys[args[i]], value = args[++i];
   need(key && !Object.hasOwn(options, key) && value && !value.startsWith('--'), 'FEED_JOBS_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  const result = await runFeedJobs(options);
  process.stdout.write(JSON.stringify({mode: result.mode, publication: result.publication, sources: result.sources, buckets: result.buckets, cleanup: result.cleanup}) + '\n');
 } catch { process.stderr.write('FEED_JOBS_FAILED\n'); process.exitCode = 1; }
}
