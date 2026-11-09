import {readFile, writeFile, appendFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {runCouponJob} from './coupon-job.mjs';
import {runDealJob} from './deal-feed-job.mjs';
import {runFeedJob, d1Client} from './price-feed-job.mjs';
import {runCouponSnapshotJob} from './coupon-snapshot-job.mjs';
import {selectDeals} from './deal-selector.mjs';
import {fetchVenueSources} from './venue-source-job.mjs';
import {traceAffiliate} from './redirect-evidence.mjs';
import {createHash} from 'node:crypto';
import {snapshotInputs, runBuildSnapshot} from './build-snapshot.mjs';
import {normalizeDestination} from '../lib/deeplink-factory.mjs';

export const CLOUD_JOBS = ['coupon-shopee', 'deal-tiki', 'deal-cellphones', 'price-job', 'coupon-snapshot', 'deal-selector', 'venue-source'];
const ROOT = 'state/cloud';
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
  need(result.status === 'PASS', 'CLOUD_AFFILIATE_REDIRECT_HELD');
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

export async function runCloudJobs(handlers, {root = ROOT, now = Date.now()} = {}) {
 await mkdir(join(root, 'results'), {recursive: true});
 await mkdir(join(root, 'outbox'), {recursive: true});
 const previous = await optional(join(root, 'status.json'));
 await writeFile(join(root, 'jobs.log'), '');
 const jobs = {};
 for (const job of CLOUD_JOBS) {
  await rm(join(root, 'results', job + '-gates.json'), {force: true});
  let result;
  try { result = await handlers[job](); }
  catch { result = {status: 'HELD', reason: 'CLOUD_JOB_FAILED'}; }
  const missingVenueSource = job === 'venue-source' && result?.status === 'NEEDS_DATA' && result.reason === 'VENUE_SOURCE_MISSING';
  const failed = !missingVenueSource && !['PUBLISHED', 'SNAPSHOT_WRITTEN', 'READY_OFFLINE'].includes(result?.status);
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

export async function runLive({env = process.env, fetchImpl = globalThis.fetch, root = ROOT} = {}) {
 for (const key of ['ACCESSTRADE_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) need(env[key]?.trim(), 'CLOUD_SECRET_MISSING');
 need(!/[\r\n]/.test(env.ACCESSTRADE_API_TOKEN), 'CLOUD_SECRET_INVALID');
 const config = await readFile('wrangler.toml', 'utf8');
 const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const cloudEnv = {...env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: env.CLOUDFLARE_API_TOKEN};
 const query = d1Client(cloudEnv, fetchImpl);
 const privateDir = await mkdtemp(resolve('.tmp-cloud-private-'));
 try {
  const envFile = join(privateDir, 'collector.env');
  const tokenKey = ['ACCESSTRADE', 'API', 'TOKEN'].join('_');
  await writeFile(envFile, tokenKey + '=' + env.ACCESSTRADE_API_TOKEN + '\n', {mode: 0o600});
  cloudEnv.ACCESSTRADE_ENV_FILE = envFile;
  const batches = [], coupons = [], snapshotLinks = [];
  const deps = job => ({env: cloudEnv, fetchImpl, stateDir: join(root, 'hash-cache'),
   d1Options: {logFile: join(root, 'd1.log')},
   async beforePublish(feed) {
    const gates = await publicationGate(feed, {http: redirectHttp(fetchImpl)});
    snapshotLinks.push(...gates.snapshotLinks);
    await save(join(root, 'results', job + '-gates.json'), gates);
    if (job === 'coupon-shopee') coupons.push(...feed.records);
    else if (job !== 'price-job') batches.push({records: feed.records.map(row => ({...row,
     id: row.domain + ':' + row.product_id, merchant: undefined,
     platform: row.domain === 'tiki.vn' ? 'tiki' : 'cellphones',
     discountEvidence: {source_kind: 'ACCESSTRADE_DATAFEED', source_url: row.affiliate_url,
      observed_at: row.observed_at, source_updated_at: row.source_updated_at,
      price_vnd: row.price_vnd, listing_price_vnd: row.listing_price_vnd}}))});
   }});
  const cloudResult = await runCloudJobs({
   'coupon-shopee': () => runCouponJob({execute: true, publisherId: '7056405346456083290', envFile}, deps('coupon-shopee')),
   'deal-tiki': () => runDealJob({execute: true, domain: 'tiki.vn', envFile}, deps('deal-tiki')),
   'deal-cellphones': () => runDealJob({execute: true, domain: 'cellphones.com.vn', envFile}, deps('deal-cellphones')),
   'price-job': async () => {
    const spids = await query('SELECT DISTINCT spid FROM tiki_products WHERE enabled = ? LIMIT 5000', [1]);
    const spidsFile = join(privateDir, 'spids.json');
    await save(spidsFile, spids.results.map(row => row.spid));
    return runFeedJob({execute: true, spidsFile}, deps('price-job'));
   },
   'coupon-snapshot': () => runCouponSnapshotJob({fetch: true, outputFile: join(root, 'coupons-accesstrade.json')}, {env: cloudEnv, fetchImpl}),
   'deal-selector': async () => {
    // Include only jobs that actually published, not a batch held by a baseline/D1 error.
    const published = (await optional(join(root, 'results', 'deal-tiki.json')))?.status === 'PUBLISHED';
    const cellphones = (await optional(join(root, 'results', 'deal-cellphones.json')))?.status === 'PUBLISHED';
    const selected = batches.flatMap(batch => batch.records).filter(row => row.platform === 'tiki' ? published : cellphones);
    const couponPublished = (await optional(join(root, 'results', 'coupon-shopee.json')))?.status === 'PUBLISHED';
    const result = selectDeals({records: selected, coupons: couponPublished ? coupons : []});
    await save(join(root, 'deal-ranking.json'), result);
    return {status: result.ranking.length > 0 && result.honestyGate.status === 'PASS' ? 'READY_OFFLINE' : 'NEEDS_DATA',
     publication: 'HELD_REDIRECT_AND_WEB_INTEGRATION_REQUIRED', honestyGate: result.honestyGate, metrics: result.metrics};
   },
   'venue-source': async () => {
    const input = await optional('state/inbox/venue-source.json');
    if (!input || input.fixtureOnly === true) return {status: 'NEEDS_DATA', reason: 'VENUE_SOURCE_MISSING', publication: 'HELD', writes: 0};
    const result = await fetchVenueSources(input, {http: fetchImpl});
    return {...result, status: result.truthGuard.status === 'PASS' && result.honestyGate.status === 'PASS' ? 'READY_OFFLINE' : 'NEEDS_DATA'};
   }
  }, {root});
  const publishedPlatforms = [];
  for (const [job, platform] of [['deal-tiki', 'tiki'], ['deal-cellphones', 'cellphones']]) {
   if ((await optional(join(root, 'results', job + '.json')))?.status === 'PUBLISHED') publishedPlatforms.push(platform);
  }
  const couponPublished = (await optional(join(root, 'results', 'coupon-shopee.json')))?.status === 'PUBLISHED';
  const input = {...await snapshotInputs(), catalog: {records: batches.flatMap(batch => batch.records).filter(row => publishedPlatforms.includes(row.platform))},
   couponSnapshot: await optional(join(root, 'coupons-accesstrade.json')),
   feeds: {coupons: {records: couponPublished ? coupons : []}}, links: [...new Map(snapshotLinks.map(link => [link.goPath, link])).values()]};
  await save(join(root, 'snapshot-input.json'), input);
  // A run with no usable feed must not replace the last publication with emptiness.
  const usable = Object.values(cloudResult.jobs).some(job => ['PUBLISHED', 'READY_OFFLINE'].includes(job.status));
  await runBuildSnapshot({input, outputFile: join(root, 'site-snapshot.json'), routesFile: join(root, 'snapshot-routes.json'), publish: usable ? query : undefined});
  return cloudResult;
 } finally { await rm(privateDir, {recursive: true, force: true}); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  need(process.argv.length === 3 && ['--live', '--fixtures'].includes(process.argv[2]), 'CLOUD_MODE_REQUIRED');
  if (process.argv[2] === '--fixtures') {
   const root = 'state/cloud-fixtures'; await mkdir(root, {recursive: true});
   const result = spawnSync(process.execPath, ['--test', 'tests/cloud-feed-jobs.test.mjs', 'tests/coupon-snapshot.test.mjs',
    'tests/deal-selector.test.mjs', 'tests/venue-source-job.test.mjs'], {encoding: 'utf8'});
   await writeFile(join(root, 'jobs.log'), (result.stdout ?? '') + (result.stderr ?? ''));
   await save(join(root, 'status.json'), {fixtureOnly: true, network: 'FORBIDDEN', exitCode: result.status, writes: 0});
   console.log('Fixture exit:', result.status); process.exitCode = result.status === 0 ? 0 : 1;
  } else {
   const result = await runLive(); console.log('Cloud feed status:', result.status);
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
