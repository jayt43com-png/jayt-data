import {readFile, writeFile, appendFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {runCouponJob, fetchCouponPages, ENDPOINT} from './coupon-job.mjs';
import {runDealJob} from './deal-feed-job.mjs';
import {runFeedJob, d1Client} from './price-feed-job.mjs';
import {runCouponSnapshotJob} from './coupon-snapshot-job.mjs';
import {selectDeals, selectorInput} from './deal-selector.mjs';
import {readFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {priceObservationsFor} from '../lib/list-price-evidence.mjs';
import {fetchVenueSources} from './venue-source-job.mjs';
import {traceAffiliate} from './redirect-evidence.mjs';
import {createHash} from 'node:crypto';
import {buildSnapshot, snapshotInputs, runBuildSnapshot} from './build-snapshot.mjs';
import {normalizeDestination} from '../lib/deeplink-factory.mjs';
import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';
import {collectMultiCoupons, COUPON_JOBS} from './coupon-multi-job.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {geminiRewrite, prepareCopyVariants} from './copy-engine.mjs';
import {fetchSaleSources} from './sale-source-job.mjs';
import {readCouponVotes} from '../lib/coupon-votes.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {mergePeakCoupons, retainedSnapshotPlatforms, GOLDEN_FILE, readShield, validGolden, peakLightEnabled, peakTransport, runPeakLight, peakFailures, peakFailedSources} from '../lib/peak-sale-shield.mjs';
import {checkPeakPrice} from '../lib/peak-price-check.mjs';
import {get, envelope} from '../src/accesstrade.js';
import {collectShopeeProducts} from './shopee-product-job.mjs';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';

export const CLOUD_JOBS = ['coupon-shopee', 'deal-tiki', 'deal-cellphones', 'price-job', 'coupon-snapshot', 'deal-selector', 'venue-source', 'sale-source'];
const ROOT = 'state/cloud';
const skuKey = row => JSON.stringify([row.platform ?? row.merchant, String(row.id)]);
const need = (ok, code) => { if (!ok) throw Error(code); };
const save = (file, value) => writeFile(file, JSON.stringify(value, null, 1) + '\n');
async function optional(file) {
 try { return JSON.parse(await readFile(file, 'utf8')); }
 catch (error) { if (error.code === 'ENOENT') return null; throw Error('CLOUD_STATE_INVALID'); }
}

// Called inside each existing writer after normalization, before its first D1 write.
// A rejected redirect holds the entire feed; no sample-based affiliate approval.
export async function publicationGate({records, guard, total_rows, purpose}, {http, now = Date.now()} = {}) {
 need(guard?.status === 'AVAILABLE' && records?.length > 0 && total_rows >= records.length, 'CLOUD_TRUTH_GUARD_HELD');
 need(records.every(row => row.fixtureOnly !== true && Date.parse(row.observed_at) <= now &&
  now - Date.parse(row.observed_at) <= 72 * 3600000 &&
  (row.expires_at == null || Date.parse(row.expires_at) > now)), 'CLOUD_HONESTY_GATE_HELD');
 let checked = 0;
 const snapshotLinks = [];
 if (purpose !== 'price-observation') for (const row of records) {
  const aff_link = row.aff_link ?? row.affiliate_url;
  let product_url = row.product_url ?? row.source_url;
  if (!product_url) product_url = new URL(aff_link).searchParams.get('url');
  // deal_feed merchant is a shop display name, not a channel identifier.
  const result = await traceAffiliate({product_url, aff_link}, {http});
  if (result.status !== 'PASS') {
   // Say WHY (fixed reason codes such as HTTP_403 / REDIRECT_TRANSPORT_ERROR, public destination host, how many links passed first): the cloud log is the only diagnosis.
   const error = Error('CLOUD_AFFILIATE_REDIRECT_HELD');
   let host = null; try { host = new URL(product_url).hostname; } catch { /* keep null */ }
   error.detail = {reason: result.reason ?? null, host, http_status: result.http_status ?? null, passed_before: checked, of: records.length, last_step_host: (() => { try { return new URL(result.steps?.at(-1)?.url).hostname; } catch { return null; } })()};
   throw error;
  }
  const platform = normalizeDestination(product_url).channel;
  snapshotLinks.push({platform,
   destination_url: product_url, aff_link, status: 'verified', fixtureOnly: false, affiliateEvidence: row.affiliateEvidence,
   goPath: '/go/snapshot-' + createHash('sha256').update(aff_link).digest('hex').slice(0, 24),
   redirect_report: {schema: 'jayt-redirect-evidence-v1', mode: 'HOST', fixtureOnly: false,
    channel: platform,
    checked_at: new Date(now).toISOString(), results: [result]}});
  checked++;
 }
 return {truthGuard: 'PASS', honestyGate: 'PASS', redirectChecked: checked,
  scope: purpose === 'price-observation' ? 'PRIVATE_PRICE_OBSERVATIONS' : 'ALL_PUBLIC_LINKS', snapshotLinks};
}

// Copy the established bounded HTML check; redirects remain under traceAffiliate's allowlist.
export function redirectHttp(fetchImpl) {
 return {async get(url) {
  const response = await fetchImpl(url, {redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(10000)});
  const result = {status: response.status, headers: {location: response.headers.get('location')}};
  if (response.status >= 200 && response.status < 300) {
   result.page_check = 'UNCONFIRMED_CONTENT_TYPE';
   if (/text\/html/i.test(response.headers.get('content-type') ?? '') && response.body) {
    const reader = response.body.getReader(), chunks = []; let bytes = 0;
    try {
     while (bytes < 32768) {
      const {value, done} = await reader.read(); if (done) break;
      const chunk = value.subarray(0, 32768 - bytes); chunks.push(chunk); bytes += chunk.length;
     }
    } finally { await reader.cancel(); }
    const html = Buffer.concat(chunks).toString('utf8');
    result.page_check = /cf-chl-|captcha|access denied|verify you are human|sign in to continue|log in to continue|đăng nhập để tiếp tục|<title[^>]*>[^<]*(?:login|đăng nhập)/i.test(html) ? 'BLOCKED_OR_LOGIN' : 'URL_REACHED';
   }
  }
  await response.body?.cancel().catch(() => {});
  return result;
 }};
}

export async function runCloudJobs(handlers, {root = ROOT, now = Date.now(), peakLight = false} = {}) {
 await mkdir(join(root, 'results'), {recursive: true});
 await mkdir(join(root, 'outbox'), {recursive: true});
 const previous = await optional(join(root, 'status.json'));
 await writeFile(join(root, 'jobs.log'), '');
 const jobs = {};
 const order = peakLight ? ['coupon-snapshot', 'coupon-shopee', 'price-job', ...CLOUD_JOBS.filter(job => !['coupon-snapshot', 'coupon-shopee', 'price-job'].includes(job))] : CLOUD_JOBS;
 for (const job of order) {
  await rm(join(root, 'results', job + '-gates.json'), {force: true});
  let result;
  try { result = peakLight && ['coupon-shopee', 'deal-tiki', 'deal-cellphones', 'deal-selector', 'venue-source', 'sale-source'].includes(job)
   ? {status: 'DEFERRED', reason: 'PEAK_LIGHT_SCAN'} : await handlers[job](); }
  catch { result = {status: 'HELD', reason: 'CLOUD_JOB_FAILED'}; }
  const missingSource = result?.status === 'NEEDS_DATA' &&
   (job === 'venue-source' && result.reason === 'VENUE_SOURCE_MISSING' || job === 'sale-source' && result.reason === 'SALE_SOURCE_MISSING');
  const failed = !missingSource && !['PUBLISHED', 'SNAPSHOT_WRITTEN', 'READY_OFFLINE', 'DEFERRED'].includes(result?.status);
  const consecutiveFailures = failed ? (previous?.jobs?.[job]?.consecutiveFailures ?? 0) + 1 : 0;
  // Persist only fixed status/counters in logs; never raw exceptions, tokens or API bodies.
  jobs[job] = {status: failed ? 'HELD' : result.status, consecutiveFailures, failed};
  await save(join(root, 'results', job + '.json'), result);
  await appendFile(join(root, 'jobs.log'), JSON.stringify({at: new Date(now).toISOString(), job, ...jobs[job]}) + '\n');
  if (consecutiveFailures === 2) await save(join(root, 'outbox', job + '.json'), {
   item: 'V2-268', job, at: new Date(now).toISOString(), consecutiveFailures,
   message: 'Job lỗi hai lần liên tiếp. Xem artifact, kiểm nguồn và quyền API; không bỏ khóa HELD.'
  });
 }
 const result = {schema: 'jayt-cloud-feed-jobs-v1', checked_at: new Date(now).toISOString(), jobs,
  status: Object.values(jobs).some(job => job.failed) ? 'HELD' : 'READY'};
 const temporary = join(root, 'status.tmp');
 await save(temporary, result);
 const {rename} = await import('node:fs/promises');
 await rename(temporary, join(root, 'status.json'));
 return result;
}

// Replace only a feed that completed publication, never a beforePublish batch.
// Keep the original timestamps and affiliate evidence on every retained record.
export function mergeSnapshotFeeds(base, previous, staged, jobs, {now = Date.now(), resolverSources} = {}) {
 // Invalid Actions JSON must not stop unrelated feeds or discard the last source.
 try {
  if (resolverSources?.trim()) base = {...base, deeplinks: JSON.parse(resolverSources)};
 } catch { /* Keep the file-backed source or the previous validated envelope. */ }
 const failed = source => !source || typeof source !== 'object' ||
  [source.status, source.source_status, source.publication, source.truthGuard?.status, source.honestyGate?.status,
   source.status?.publication, source.status?.truthGuard?.status].some(status => typeof status === 'string' &&
   !['HELD_REDIRECT_NOT_CHECKED', 'HELD_FIXTURE'].includes(status) &&
   /^(?:HELD|FAIL|ERROR|NEEDS_DATA|NO_DATA|MISSING|SOURCE_.*(?:MISSING|NOT_STAGED))/.test(status));
 const list = value => Array.isArray(value) && value.every(row => row && typeof row === 'object' && !Array.isArray(row));
 const recordSource = value => list(value) || list(value?.records);
 const couponSource = value => {
  const capture = collectMultiCoupons(value, {jobs: COUPON_JOBS, now});
  return !capture.sourceErrors.length && !capture.held.length;
 };
 const take = (old, fresh, valid) => {
  try { return !failed(fresh) && valid(fresh) ? structuredClone(fresh) : old; }
  catch { return old; }
 };
 const input = structuredClone(previous ?? {});
 if (base.assistantLocations?.fixtureOnly !== true && Array.isArray(base.assistantLocations?.records)) input.assistantLocations = structuredClone(base.assistantLocations);
 const rechecks = new Map();
 for (const row of [...(previous?.couponRechecks?.recheckQueue ?? []), ...(base.couponRechecks?.recheckQueue ?? [])]) {
  const id = JSON.stringify([row.platform, row.id, row.code]), old = rechecks.get(id);
  if (!old || Date.parse(row.last_report_at) > Date.parse(old.last_report_at) ||
   Date.parse(row.last_report_at) === Date.parse(old.last_report_at) && !old.scope && ['toan_san', 'shop'].includes(row.scope)) rechecks.set(id, row);
 }
 if (rechecks.size) input.couponRechecks = {recheckQueue: [...rechecks.values()]};
 if (base.danang?.schema === 'jayt-danang-live-feed-v1' && base.danang.honestyGate === 'PASS' && !base.danang.fixtureOnly) input.danang = structuredClone(base.danang);
 if (base.fixtureOnly === true) input.fixtureOnly = true;
 // File-backed sources refresh independently of the cloud writer jobs. Missing,
 // malformed or held sources retain only their own last successful envelope.
 for (const [key, valid] of Object.entries({
  catalog: value => { try { selectorInput(value); return true; } catch { return false; } },
  books: value => recordSource(value) || list(value.candidates),
  bookCurated: value => typeof value === 'object', bookBlurbs: value => typeof value === 'object',
  venues: value => recordSource(value) || list(value.venues), quickPicks: recordSource,
  saleCalendar: value => list(value.records) && list(value.studio?.events),
  couponSnapshot: value => Array.isArray(value.data) && couponSource({snapshots: [value]}),
  deeplinks: value => value.fixtureOnly !== true && (Object.hasOwn(value, 'templates') || Object.hasOwn(value, 'issuedLinks')) &&
   (!Object.hasOwn(value, 'templates') || value.templates && typeof value.templates === 'object' && !Array.isArray(value.templates)) &&
   (!Object.hasOwn(value, 'issuedLinks') || list(value.issuedLinks)) && [...Object.values(value.templates ?? {}), ...(value.issuedLinks ?? [])].every(proof =>
    proof.verified === true && proof.fixtureOnly !== true && typeof proof.source === 'string' && proof.source.trim()),
  couponVotes: value => list(value.events)
 })) input[key] = take(input[key], base[key], value => {
  if (!valid(value)) return false;
  buildSnapshot({[key]: value}, {now, allowFixtures: true});
  return true;
 });
 // Refresh each captured source independently, retaining captures absent from
 // the inbox (including the last successful cloud job) or rejected this run.
 const sourceKey = capture => JSON.stringify([capture.endpoint, capture.merchant ?? null, capture.merchant_id ?? null]);
 if (!failed(base.couponInput)) {
  const fresh = base.couponInput, old = input.couponInput ?? {};
  const captures = [...(old.snapshots ?? (old.accessTrade ? [old.accessTrade] : []))];
  for (const capture of list(fresh.snapshots) ? fresh.snapshots : fresh.accessTrade ? [fresh.accessTrade] : []) {
   const accepted = take(undefined, capture, value => couponSource({snapshots: [value]}));
   if (!accepted) continue;
   const index = captures.findIndex(value => sourceKey(value) === sourceKey(accepted));
   if (index < 0) captures.push(accepted);
   // An equal-time inbox may predate publication; keep the stored capture on ties.
   else if (!(Date.parse(captures[index].observed_at) >= Date.parse(accepted.observed_at))) captures[index] = mergePeakCoupons(captures[index], accepted);
  }
  input.couponInput = {...old, ...structuredClone(fresh), snapshots: captures};
  input.couponInput.lazAffiliateCsv = take({lazAffiliateCsv: old.lazAffiliateCsv}, {lazAffiliateCsv: fresh.lazAffiliateCsv},
   value => typeof value.lazAffiliateCsv === 'string' && couponSource(value)).lazAffiliateCsv;
  delete input.couponInput.accessTrade;
 }
 for (const [key, fields] of Object.entries({feeds: ['records', 'partnerRecords', 'coupons', 'venueSources'],
  entertainment: ['films', 'events', 'cinemaBlock']})) {
  input[key] ??= {};
  if (failed(base[key])) continue;
  for (const field of fields) {
   const valid = field === 'cinemaBlock' ? value => ['cheapDays', 'hotMovies', 'shortcuts'].every(name => list(value[name])) :
    ['coupons', 'venueSources'].includes(field) ? recordSource : list;
   input[key][field] = take(input[key][field], base[key][field], valid);
  }
 }
 const records = value => Array.isArray(value) ? value : value?.records ?? [];
 input.catalog = input.catalog ? {...input.catalog, ...selectorInput(input.catalog)} : {records: []};
 delete input.catalog.batches;
 input.feeds = {...input.feeds, coupons: {records: records(input.feeds?.coupons)}};
 // Cloud-owned partitions are replaced only by a completed publication below.
 if (previous) for (const [target, old, platform] of [[input.catalog, previous.catalog, 'tiki'],
  [input.catalog, previous.catalog, 'cellphones'], [input.feeds.coupons, previous.feeds?.coupons, 'shopee']]) {
  const oldRows = old === previous.catalog && old ? selectorInput(old).records : records(old);
  target.records = target.records.filter(row => (row.platform ?? row.merchant) !== platform)
   .concat(oldRows.filter(row => (row.platform ?? row.merchant) === platform));
 }
 const affiliates = new Set();
 const referenced = value => {
  if (!value || typeof value !== 'object') return;
  if (value.aff_link || value.affiliate_url || value.affiliateUrl) affiliates.add(value.aff_link ?? value.affiliate_url ?? value.affiliateUrl);
  for (const child of Object.values(value)) referenced(child);
 };
 referenced({...input, links: undefined});
 const incomingLinks = Array.isArray(base.links) ? base.links.filter(link => link && typeof link === 'object') : [];
 const freshLinks = incomingLinks.filter(link =>
  entertainmentAction(link.destination_url, {links: incomingLinks, now, fixtureOnly: input.fixtureOnly === true}).href);
 let links = [...(previous?.links ?? []), ...freshLinks.filter(link =>
  !(previous?.links ?? []).some(old => old.goPath === link.goPath && old.aff_link !== link.aff_link && affiliates.has(old.aff_link)))];
 for (const [job, platform] of [['deal-tiki', 'tiki'], ['deal-cellphones', 'cellphones'], ['coupon-shopee', 'shopee']]) {
  if (jobs[job]?.status !== 'PUBLISHED') continue;
  need(staged[job], 'CLOUD_SNAPSHOT_BATCH_MISSING');
  const target = job === 'coupon-shopee' ? input.feeds.coupons : input.catalog;
  const old = target.records.filter(row => (row.platform ?? row.merchant) === platform);
  target.records = target.records.filter(row => !old.includes(row)).concat(staged[job].records);
  if (job !== 'coupon-shopee' && input.peakPriceRejections) input.peakPriceRejections = input.peakPriceRejections.filter(row =>
   row.platform !== platform || !staged[job].records.some(fresh => String(fresh.id) === String(row.id)));
  links = links.concat(staged[job].links);
 }
 if (jobs['coupon-snapshot']?.status === 'SNAPSHOT_WRITTEN' && staged['coupon-snapshot']) {
  // Replace only this captured source; other merchant captures and CSV survive.
  const fresh = structuredClone(staged['coupon-snapshot']);
  const multi = input.couponInput ?? {};
  const captures = [...(multi.snapshots ?? (multi.accessTrade ? [multi.accessTrade] : [])),
   ...(input.couponSnapshot ? [input.couponSnapshot] : [])];
  const retained = captures.find(capture => sourceKey(capture) === sourceKey(fresh));
  input.couponInput = {...multi, snapshots: captures.filter(capture => sourceKey(capture) !== sourceKey(fresh)).concat(mergePeakCoupons(retained, fresh))};
  delete input.couponInput.accessTrade;
  delete input.couponSnapshot;
 }
 if (jobs['venue-source']?.status === 'READY_OFFLINE' && staged['venue-source']) input.feeds.venueSources = staged['venue-source'];
 if (jobs['sale-source']?.status === 'READY_OFFLINE' && staged['sale-source']) input.saleCalendar = staged['sale-source'];
 input.links = [...new Map(links.map(link => [link.destination_url, link])).values()];
 return input;
}

export async function runLive({env = process.env, fetchImpl = globalThis.fetch, root = ROOT, rewrite = geminiRewrite(fetchImpl), peakLight = false} = {}) {
 for (const key of ['ACCESSTRADE_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) need(env[key]?.trim(), 'CLOUD_SECRET_MISSING');
 need(!/[\r\n]/.test(env.ACCESSTRADE_API_TOKEN), 'CLOUD_SECRET_INVALID');
 const config = await readFile('wrangler.toml', 'utf8');
 const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const cloudEnv = {...env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: env.CLOUDFLARE_API_TOKEN};
 const query = d1Client(cloudEnv, fetchImpl);
 await mkdir(root, {recursive: true});
 const storedGolden = await readShield(GOLDEN_FILE);
 const golden = validGolden(storedGolden) ? storedGolden : null;
 let cachedInput = await optional(join(root, 'snapshot-input.json')) ?? golden?.input;
 const calendar = cachedInput?.saleCalendar ?? await optional('state/sale-calendar.verification.json');
 const lightMode = peakLightEnabled(calendar, {explicit: peakLight});
 const previousShield = await optional(join(root, 'status.json'));
 const transport = peakTransport(fetchImpl, {budgetMs: lightMode ? 44000 : 90 * 60000,
  timeoutMs: lightMode ? 4000 : 30000, cooldowns: await optional(join(root, 'partner-cooldowns.json')) ?? {}});
 fetchImpl = transport.fetch;
 const privateDir = await mkdtemp(resolve('.tmp-cloud-private-'));
 try {
  const envFile = join(privateDir, 'collector.env');
  const tokenKey = ['ACCESSTRADE', 'API', 'TOKEN'].join('_');
  await writeFile(envFile, tokenKey + '=' + env.ACCESSTRADE_API_TOKEN + '\n', {mode: 0o600});
  cloudEnv.ACCESSTRADE_ENV_FILE = envFile;
  const batches = [], coupons = [], staged = {};
  let light, lightRecords = [], lightSkus = [];
  const recoveredFeeds = new Set();
  if (lightMode) {
   const scopedFetch = signal => (url, options = {}) => fetchImpl(url, {...options,
    signal: options.signal ? AbortSignal.any([options.signal, signal]) : signal});
   const tables = await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'site_snapshot_current'");
   const currentRow = tables.results.length ? (await query(SNAPSHOT_READ)).results[0] : null;
   if (currentRow) cachedInput = JSON.parse(currentRow.payload).input ?? cachedInput;
   const records = selectorInput(cachedInput?.catalog).records;
   const rejected = new Set((cachedInput?.peakPriceRejections ?? []).map(skuKey));
   const goldenRecords = golden?.input?.catalog ? selectorInput(golden.input.catalog).records : [];
   for (const rejection of cachedInput?.peakPriceRejections ?? []) {
    // Recover earlier holds from golden when they predate retained SKU sources.
    const record = rejection.record ?? goldenRecords.find(row => skuKey(row) === skuKey(rejection));
    if (record && !records.some(row => skuKey(row) === skuKey(record))) records.push(record);
   }
   lightRecords = records;
   const current = await optional(join(root, 'site-snapshot.json'));
   const order = (current ?? golden?.snapshot)?.shelves.find(shelf => shelf.id === 'deals')?.items.map(item => item.id) ?? [];
   const head = lightRecords.filter(row => !rejected.has(skuKey(row))).sort((a, b) => {
    const rank = row => { const index = order.indexOf((row.platform ?? row.merchant) + ':' + row.id); return index < 0 ? Infinity : index; };
    return rank(a) - rank(b);
   });
   const retry = (cachedInput?.peakPriceRejections ?? []).map(row => lightRecords.find(record => skuKey(record) === skuKey(row))).filter(Boolean);
   // Reserve at most 20 retries while the shelf has enough SKUs; use spare slots otherwise.
   const retryCount = Math.min(retry.length, Math.max(20, 100 - head.length));
   // The head window favours the least recently checked SKUs among the first 100 on the shelf, so SKUs 81-100 are checked too when 20 slots go to retries.
   const headCount = 100 - retryCount, checkedAt = cachedInput?.peakChecked ?? {};
   const headWindow = head.slice(0, 100).map((row, rank) => ({row, rank, at: Date.parse(checkedAt[skuKey(row)]) || 0}))
    .sort((a, b) => a.at - b.at || a.rank - b.rank).slice(0, headCount).sort((a, b) => a.rank - b.rank).map(item => item.row);
   lightSkus = [...headWindow, ...retry.slice(0, retryCount)];
   light = await runPeakLight({skus: lightSkus, budgetMs: Math.max(1, transport.deadline - Date.now()),
    scanCoupons: async ({signal}) => {
     const lightFetch = scopedFetch(signal);
     const fetched = await fetchCouponPages(env.ACCESSTRADE_API_TOKEN, {fetchImpl: lightFetch, now: Date.now, maxPages: 1});
     // This is an additive page of discoveries, never a complete replacement feed.
     const captures = fetched.pages.map(page => ({endpoint: ENDPOINT, observed_at: page.evidence.observed_at,
      success: true, data: page.rows}));
     const normalized = collectMultiCoupons({snapshots: captures}, {jobs: COUPON_JOBS});
     const accepted = [], links = [];
     await Promise.all(normalized.records.map(async row => {
      try {
       const gates = await publicationGate({records: [row], guard: {status: 'AVAILABLE'}, total_rows: 1}, {http: redirectHttp(lightFetch)});
       accepted.push(row); links.push(...gates.snapshotLinks);
      } catch { /* A new coupon without redirect evidence remains private. */ }
     }));
     staged['peak-coupons'] = {records: accepted, links};
     return {status: 'READY_OFFLINE', discovered: normalized.records.length, accepted: accepted.length};
    },
    checkPrice: (record, {signal}) => checkPeakPrice(record, {fetchImpl: scopedFetch(signal), signal})});
   // Probe the product feed itself, even when Shopee is outside the first 100.
   // A bounded page is additive; it cannot replace the complete accepted feed.
   const held = previousShield?.failedPlatforms ?? cachedInput?.peakShield?.failedPlatforms ?? [];
   if (held.includes('shopee') && Date.now() < transport.deadline) {
    try {
     const signal = AbortSignal.timeout(Math.max(1, transport.deadline - Date.now()));
     const lightFetch = scopedFetch(signal), endpoint = 'https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn';
     const capture = await get(endpoint + '&limit=50&page=1', env.ACCESSTRADE_API_TOKEN, lightFetch);
     const feed = {success: true, observed_at: capture.observed_at, data: envelope(JSON.parse(capture.text)).rows};
     need(feed.data.length > 0 && feed.data.length <= 50, 'CLOUD_SHOPEE_RECOVERY_HELD');
     const normalized = collectShopeeProducts(feed);
     need(normalized.records.length > 0 && !normalized.held.length, 'CLOUD_SHOPEE_RECOVERY_HELD');
     const records = normalized.records.map(row => ({...row, observed_at: row.observed_at ?? row.observedAt}));
     const gates = await publicationGate({records, guard: guardFeed(records), total_rows: feed.data.length},
      {http: redirectHttp(lightFetch)});
     staged['peak-shopee'] = {records, links: gates.snapshotLinks};
     recoveredFeeds.add('https://api.accesstrade.vn?domain=shopee.vn');
     recoveredFeeds.add('https://shopee.vn'); // Upgrade legacy platform-only holds only after feed acceptance.
    } catch { /* Keep the last accepted feed and its hold until a valid page is accepted. */
    }
   }
   await save(join(root, 'partner-cooldowns.json'), transport.cooldowns);
  }
  const deferred = () => ({status: 'READY_OFFLINE', reason: 'PEAK_LIGHT_DEFERRED'});
  const deps = job => ({env: cloudEnv, fetchImpl, stateDir: join(root, 'hash-cache'),
   d1Options: {logFile: join(root, 'd1.log')},
   async beforePublish(feed) {
    const gates = await publicationGate(feed, {http: redirectHttp(fetchImpl)});
    staged[job] = {records: [], links: gates.snapshotLinks};
    await save(join(root, 'results', job + '-gates.json'), gates);
    if (job === 'coupon-shopee') { coupons.push(...feed.records); staged[job].records = feed.records; }
    else if (job !== 'price-job') {
     const batch = {records: feed.records.map(row => ({...row,
     id: row.domain + ':' + row.product_id, merchant: undefined,
     platform: row.domain === 'tiki.vn' ? 'tiki' : 'cellphones',
     discountEvidence: {source_kind: 'ACCESSTRADE_DATAFEED', source_url: row.affiliate_url,
      observed_at: row.observed_at, source_updated_at: row.source_updated_at,
      price_vnd: row.price_vnd, listing_price_vnd: row.listing_price_vnd}}))};
     batches.push(batch); staged[job].records = batch.records;
    }
   }});
  const cloudResult = await runCloudJobs({
   'coupon-shopee': () => lightMode ? deferred() : runCouponJob({execute: true, publisherId: '7056405346456083290', envFile}, deps('coupon-shopee')),
   'deal-tiki': () => lightMode ? deferred() : runDealJob({execute: true, domain: 'tiki.vn', envFile}, deps('deal-tiki')),
   'deal-cellphones': () => lightMode ? deferred() : runDealJob({execute: true, domain: 'cellphones.com.vn', envFile}, deps('deal-cellphones')),
   'price-job': async () => {
    if (lightMode) return deferred();
    const spids = await query('SELECT DISTINCT spid FROM tiki_products WHERE enabled = ? LIMIT 5000', [1]);
    const spidsFile = join(privateDir, 'spids.json');
    await save(spidsFile, spids.results.map(row => row.spid));
    return runFeedJob({execute: true, spidsFile}, deps('price-job'));
   },
   'coupon-snapshot': async () => {
    if (lightMode) return light.coupons;
    const result = await runCouponSnapshotJob({fetch: true, outputFile: join(root, 'coupons-accesstrade.json')}, {env: cloudEnv, fetchImpl});
    if (result.status === 'SNAPSHOT_WRITTEN') {
     const capture = await optional(join(root, 'coupons-accesstrade.json'));
     const normalized = collectMultiCoupons({snapshots: [capture]}, {jobs: COUPON_JOBS});
     if (!normalized.records.length || normalized.held.length || normalized.sourceErrors.length || normalized.fixtureOnly) {
      return {status: 'HELD', reason: 'CLOUD_COUPON_SNAPSHOT_HELD'};
     }
     staged['coupon-snapshot'] = capture;
    }
    return result;
   },
   'deal-selector': async () => {
    // Include only jobs that actually published, not a batch held by a baseline/D1 error.
    const published = (await optional(join(root, 'results', 'deal-tiki.json')))?.status === 'PUBLISHED';
    const cellphones = (await optional(join(root, 'results', 'deal-cellphones.json')))?.status === 'PUBLISHED';
    const selected = batches.flatMap(batch => batch.records).filter(row => row.platform === 'tiki' ? published : cellphones);
    const couponPublished = (await optional(join(root, 'results', 'coupon-shopee.json')))?.status === 'PUBLISHED';
    const priceObservations = await readFeedPriceHistory({minimumDays: 0, records: selected});
    const result = selectDeals({records: selected, coupons: couponPublished ? coupons : [], priceObservations},
     {traffic: await optional('state/out/traffic-snapshot.json')});
    await save(join(root, 'deal-ranking.json'), result);
    return {status: result.ranking.length > 0 && result.honestyGate.status === 'PASS' ? 'READY_OFFLINE' : 'NEEDS_DATA',
     publication: 'HELD_REDIRECT_AND_WEB_INTEGRATION_REQUIRED', honestyGate: result.honestyGate, metrics: result.metrics};
   },
   'sale-source': async () => {
    if (lightMode) return deferred();
    const previous = (await optional(join(root, 'snapshot-input.json')))?.saleCalendar ?? await optional('state/sale-calendar.verification.json');
    const configured = env.SALE_CALENDAR_SOURCES ? JSON.parse(env.SALE_CALENDAR_SOURCES) :
     await optional('config/sale-calendar-sources.json') ?? [];
    need(Array.isArray(configured), 'SALE_SOURCE_CONFIG_INVALID');
    const sources = [...configured];
    // Re-read existing official listing pages to discover the next campaign.
    for (const row of previous?.records ?? []) if (row.evidence?.source_type === 'campaign_page' && row.datePrecision !== 'day' &&
     !sources.some(source => source.url === row.evidence.source_url)) sources.push({platform: row.platform, url: row.evidence.source_url});
    const result = await fetchSaleSources({sources, previous}, {fetchImpl});
    if (result.status === 'READY_OFFLINE') staged['sale-source'] = result.calendar;
    return result;
   },
   'venue-source': async () => {
    if (lightMode) return deferred();
    const input = await optional('state/inbox/venue-source.json');
    if (!input || input.fixtureOnly === true) return {status: 'NEEDS_DATA', reason: 'VENUE_SOURCE_MISSING', publication: 'HELD', writes: 0, waiting_for: 'V2-308', needs: 'state/inbox venue source (cafe and weekly events, at least 8 verified cards per block) produced by V2-308'};
    const result = await fetchVenueSources(input, {http: fetchImpl});
    staged['venue-source'] = result;
    return {...result, status: result.truthGuard.status === 'PASS' && result.honestyGate.status === 'PASS' ? 'READY_OFFLINE' : 'NEEDS_DATA'};
   }
  }, {root});
  // Headers alone do not prove recovery: a 200 response body may still time out.
  const recovered = new Set(lightMode ? [] : transport.successes);
  if (light?.coupons?.status === 'READY_OFFLINE') recovered.add('https://api.accesstrade.vn');
  for (const source of recoveredFeeds) recovered.add(source);
  for (const row of light?.prices ?? []) if (row.platform !== 'shopee' && row?.source_url && row.observed_at &&
   [null, 'OUT_OF_STOCK', 'SELLER_PRICE_MISMATCH'].includes(row.reason)) recovered.add(new URL(row.source_url).origin);
  const recovery = {...transport, successes: recovered};
  const previousFailures = previousShield?.failedPlatforms ?? cachedInput?.peakShield?.failedPlatforms ?? [];
  cloudResult.failedSources = peakFailedSources(recovery, previousFailures, previousShield?.failedSources);
  cloudResult.failedPlatforms = peakFailures(recovery, previousFailures, previousShield?.failedSources);
  await save(join(root, 'partner-cooldowns.json'), transport.cooldowns);
  await save(join(root, 'status.json'), cloudResult);
  const usable = ['coupon-shopee', 'deal-tiki', 'deal-cellphones', 'coupon-snapshot', 'venue-source', 'sale-source'].some(job =>
   ['PUBLISHED', 'SNAPSHOT_WRITTEN', 'READY_OFFLINE'].includes(cloudResult.jobs[job].status));
  // Price observations and selector status alone never publish a public snapshot.
  const danang = await optional('state/out/danang-live-feed.json');
  const liveDanang = danang?.honestyGate === 'PASS' && !danang.fixtureOnly &&
   (danang.ledger?.records?.length || danang.entertainment?.films?.length);
  const tables = await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'site_snapshot_current'");
  const row = tables.results.length ? (await query(SNAPSHOT_READ)).results[0] : null;
  const previous = row ? JSON.parse(row.payload) : null;
  // A retained accepted input can refresh the journey even while feeds are held.
  if (!usable && !liveDanang && !previous?.input && !golden?.input) return cloudResult;
  let previousInput = previous?.input ?? golden?.input;
  if (previous && !previousInput) {
   // Upgrade older publications only with a cache proven to produce that pair.
   const cached = await optional(join(root, 'snapshot-input.json'));
   const {buildSnapshot} = await import('./build-snapshot.mjs');
   need(cached && JSON.stringify(buildSnapshot(cached, {now: Date.parse(previous.snapshot.generatedAt)})) === JSON.stringify(previous.snapshot), 'CLOUD_SNAPSHOT_PREVIOUS_INPUT_REQUIRED');
   previousInput = cached;
  }
  const base = await snapshotInputs({tolerateSourceErrors: true});
  // Provider-issued templates/receipts can be provisioned in Actions without a local machine.
  // No default template: an example short link does not authorize arbitrary destinations.
  const merged = mergeSnapshotFeeds(base, previousInput, staged, cloudResult.jobs, {resolverSources: env.JAYT_RESOLVER_SOURCES});
  if (staged['peak-coupons']) {
   const fresh = staged['peak-coupons'];
   const old = merged.feeds.coupons.records;
   merged.feeds.coupons.records = old.filter(row => !fresh.records.some(value =>
    (value.platform ?? value.merchant) === (row.platform ?? row.merchant) && value.id === row.id)).concat(fresh.records);
   merged.links.push(...fresh.links.filter(link => !merged.links.some(old => old.goPath === link.goPath)));
  }
  if (staged['peak-shopee']) {
   const fresh = staged['peak-shopee'];
   merged.catalog.records = merged.catalog.records.filter(row => !fresh.records.some(value =>
    (row.platform ?? row.merchant) === 'shopee' && String(value.id) === String(row.id))).concat(fresh.records);
   merged.links.push(...fresh.links.filter(link => !merged.links.some(old => old.goPath === link.goPath)));
  }
  if (light) {
   // Reinsert retained sources only for evaluation; unresolved holds are removed below.
   for (const record of lightRecords) if ((merged.peakPriceRejections ?? []).some(row => skuKey(row) === skuKey(record)) &&
    !merged.catalog.records.some(row => skuKey(row) === skuKey(record))) merged.catalog.records.push(record);
   const rejections = light.prices.filter(row => row && (['OUT_OF_STOCK', 'PRICE_MISSING_OR_INVALID', 'SELLER_PRICE_MISMATCH'].includes(row.reason) ||
    !row.reason && merged.catalog.records.some(record => skuKey(record) === skuKey(row) && (record.price_vnd ?? record.salePrice) !== row.price_vnd)))
    .map(row => ({...row, record: merged.catalog.records.find(record => skuKey(record) === skuKey(row))}));
   const confirmed = light.prices.filter(row => row && !row.reason && row.observed_at && row.price_vnd > 0);
   const previousRejections = (merged.peakPriceRejections ?? []).filter(row => !confirmed.some(value =>
    skuKey(value) === skuKey(row)));
   merged.peakChecked = Object.fromEntries(Object.entries({...(cachedInput?.peakChecked ?? {}), ...Object.fromEntries(light.prices.flatMap((row, index) => row ? [[skuKey(lightSkus[index]), new Date().toISOString()]] : []))})
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1])).slice(0, 400));
   // Persist a round-robin queue, including failed probes, so 503s cannot starve later holds.
   const attempted = new Set(light.prices.flatMap((row, index) => row ? [skuKey(lightSkus[index])] : []));
   merged.peakPriceRejections = [...new Map([...previousRejections, ...rejections].map(row =>
    [skuKey(row), row])).values()].sort((a, b) => Number(attempted.has(skuKey(a))) - Number(attempted.has(skuKey(b))));
   merged.catalog.records = merged.catalog.records.filter(row => !merged.peakPriceRejections.some(value =>
    skuKey(value) === skuKey(row)));
  }
  // D1 is authoritative. A read failure must retain the accepted publication.
  merged.couponVotes = await readCouponVotes(query);
  merged.traffic = await optional('state/out/traffic-snapshot.json');
  const catalog = selectorInput(merged.catalog);
  const now = Date.now();
  const history = [...catalog.priceObservations, ...await readFeedPriceHistory({now, minimumDays: 0, records: catalog.records})];
  merged.catalog = {...catalog, priceObservations: catalog.records.flatMap(record =>
   priceObservationsFor(record, {now, priceObservations: history}).filter(point => sourceTime(point.observed_at) >= now - 30 * 86400000))};
  const input = lightMode ? merged : await prepareCopyVariants(merged, buildSnapshot(merged, {now}).copy, {rewrite, apiKey: env.GEMINI_API_KEY ?? ''});
  await runBuildSnapshot({input, now, outputFile: join(root, 'site-snapshot.json'), routesFile: join(root, 'snapshot-routes.json'), publish: query, retainInput: true, optimizedOutputFile: 'state/out/coupons-optimized.json', failedPlatforms: cloudResult.failedPlatforms,
   retainedPlatforms: retainedSnapshotPlatforms(buildSnapshot(previousInput ?? {}, {now}), buildSnapshot(merged, {now}), cloudResult.failedPlatforms),
   inputOutputFile: join(root, 'snapshot-input.json'), light: light ? {selected: light.selected, checked: light.checked, elapsedMs: light.elapsedMs,
    missingAdapters: light.prices.filter(row => row?.reason === 'PRICE_ADAPTER_MISSING').length,
    unconfirmedPrices: light.selected - light.checked,
    priceSourceContract: {status: 'NEEDS_DATA', assumption: 'GIẢ ĐỊNH: Product/Offer JSON-LD theo source-audit; cần xác minh trang sản phẩm thật của Shopee, Lazada, TikTok Shop và CellphoneS.'}} : undefined});
  const shield = await readShield('state/V2-300.status.json');
  if (shield?.SHIELD_FALLBACK_ACTIVE) {
   cloudResult.SHIELD_FALLBACK_ACTIVE = true;
   cloudResult.jobs['peak-sale-shield'] = {status: 'SHIELD_FALLBACK_ACTIVE', failed: false, consecutiveFailures: 0};
  }
  await save(join(root, 'status.json'), cloudResult);
  return cloudResult;
 } finally { await rm(privateDir, {recursive: true, force: true}); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  need(['--live', '--fixtures'].includes(process.argv[2]) && (process.argv.length === 3 || process.argv.length === 4 && process.argv[3] === '--peak-light'), 'CLOUD_MODE_REQUIRED');
  if (process.argv[2] === '--fixtures') {
   const root = 'state/cloud-fixtures'; await mkdir(root, {recursive: true});
   const result = spawnSync(process.execPath, ['--test', 'tests/cloud-feed-jobs.test.mjs', 'tests/coupon-snapshot.test.mjs',
    'tests/deal-selector.test.mjs', 'tests/venue-source-job.test.mjs', 'tests/peak-sale-shield.test.mjs'], {encoding: 'utf8'});
   await writeFile(join(root, 'jobs.log'), (result.stdout ?? '') + (result.stderr ?? ''));
   await save(join(root, 'status.json'), {fixtureOnly: true, network: 'FORBIDDEN', exitCode: result.status, writes: 0});
   console.log('Fixture exit:', result.status); process.exitCode = result.status === 0 ? 0 : 1;
  } else {
   const result = await runLive({peakLight: process.argv.includes('--peak-light')}); console.log('Cloud feed status:', result.status);
   if (result.status === 'HELD') process.exitCode = 1;
  }
 } catch {
  if (process.argv[2] === '--live') {
   try { await runCloudJobs(Object.fromEntries(CLOUD_JOBS.map(job => [job, async () => ({status: 'HELD', reason: 'CLOUD_SETUP_FAILED'})]))); }
   catch { await mkdir(ROOT, {recursive: true}); await appendFile(join(ROOT, 'jobs.log'), 'CLOUD_STATE_OR_SETUP_HELD\n'); }
  }
  console.error('CLOUD_FEED_JOBS_HELD'); process.exitCode = 1;
 }
}
