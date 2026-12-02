import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {parseCoupon} from './marketplace-coupon-job.mjs';
import {parseLazAffiliateCsv} from './lazada-feed-job.mjs';
import {classifyCoupon} from '../lib/coupon-benefits.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {runCouponOptimizer} from './coupon-basket-optimizer.mjs';
export {bestCouponForBasket} from '../lib/coupon-benefits.mjs';

export const PLATFORMS = ['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones'];
export const COUPON_JOBS = ['coupon-shopee', 'coupon-lazada', 'coupon-tiktokshop', 'coupon-tiki-cellphones', 'coupon-tiki', 'coupon-cellphones'];
const aliases = {tikivn: 'tiki', tiktok_cps: 'tiktokshop', tiktok: 'tiktokshop', 'tiktok-shop': 'tiktokshop'};
const merchantFor = value => {
 if (typeof value !== 'string') return value;
 const key = value.trim().toLowerCase();
 return aliases[key] ?? key;
};
const allowed = (job, merchant) => job === 'coupon-tiki-cellphones' ? ['tiki', 'cellphones'].includes(merchant) : job === 'coupon-' + merchant;
const approvedConfig = (merchant, provider, config) => merchant === 'lazada' && provider === 'ACCESSTRADE' && config.lazada_at_approved === true ?
 {...config, channels: {...config.channels, lazada: {...config.channels.lazada, campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD'}}} : config;

// Captured Coupon/Offers API responses only. No transport, tokens or D1 client.
// snapshots[] binds each response to its captured endpoint and selected merchant.
export function collectMultiCoupons(input = {}, {jobs = COUPON_JOBS, now = Date.now(), config = permissions} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(jobs) || jobs.some(job => !COUPON_JOBS.includes(job))) throw Error('COUPON_ARGUMENT_INVALID');
 if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('COUPON_FEED_INVALID');
 const snapshots = input.snapshots ?? (input.accessTrade ? [input.accessTrade] : []);
 if (!Array.isArray(snapshots)) throw Error('COUPON_FEED_INVALID');
 const records = [], held = [], sourceErrors = [], seen = new Set(), known = new Set();
 let fixtureOnly = input.fixtureOnly === true;
 function collect(row, coupon, context) {
  const merchant = merchantFor(row?.merchant);
  if (!PLATFORMS.includes(merchant)) { held.push({platform: merchantFor(context.requestedMerchant) ?? null, provider: context.provider, id: row?.id ?? null, reason: row ? 'MERCHANT_INVALID' : 'ROW_INVALID'}); return; }
  if (!jobs.some(job => allowed(job, merchant))) return;
  const reject = reason => held.push({platform: merchant, provider: context.provider, id: row?.id ?? null, coupon: coupon?.coupon_code ?? null, reason});
  if (context.requestedMerchant && merchantFor(context.requestedMerchant) !== merchant) return reject('MERCHANT_MISMATCH');
  if (context.filterReason) return reject(context.filterReason);
  if (!row || typeof row !== 'object' || !coupon || typeof coupon !== 'object') return reject('CODE_INVALID');
  if (typeof row.aff_link !== 'string' || !row.aff_link.trim()) return reject('MISSING_AFF_LINK');
  if (/(?:thực phẩm chức năng|\btpcn\b|cá cược|crypto|cho vay)/iu.test([row.name, row.content, coupon.coupon_desc].join(' '))) return reject('EXCLUDED_OFFER');
  const c = classifyCoupon({...row, merchant}, coupon);
  const nums = [c.discount_value, c.discount_percentage, c.max_value, c.minimum_spend, c.coin_value, c.coin_percentage, c.coin_cap];
  if (nums.some(value => value !== null && (!Number.isSafeInteger(value) || value < 0 || value > 1000000000)) || c.discount_percentage > 100 || c.coin_percentage > 100) return reject('BENEFIT_INVALID');
  if (c.kind === 'AMBIGUOUS') return reject('BENEFIT_AMBIGUOUS');
  if (!c.kind) return reject('BENEFIT_MISSING');
  if (c.kind === 'AMOUNT' && c.minimum_spend > 0 && c.discount_value > c.minimum_spend) return reject('DISCOUNT_EXCEEDS_MINIMUM');
  // Pass only the source-proven values through the existing per-code validator.
  const normalized = {...row, merchant, discount_value: c.discount_value, discount_percentage: c.discount_percentage,
   minimum_spend: c.minimum_spend, max_value: c.max_value};
  const normalizedCoupon = {...coupon, discount_value: c.discount_value, discount_percentage: c.discount_percentage,
   minimum_spend: c.minimum_spend, max_value: c.max_value};
  const result = parseCoupon(normalized, normalizedCoupon, {...context, merchant, now, config, classification: c, allowOffers: true, allowCoins: c.kind === 'COINS'});
  if (result.reason) return reject(result.reason);
  const paymentMethod = coupon.payment_method ?? row.payment_method;
  const record = {...result.record, classification: c, kind: c.kind,
   ...(typeof paymentMethod === 'string' && paymentMethod.trim() ? {payment_method: paymentMethod.trim(),
    stackable_with_platform_coupon: (coupon.stackable_with_platform_coupon ?? row.stackable_with_platform_coupon) === true,
    stackability_source_url: coupon.stackability_source_url ?? row.stackability_source_url ?? null} : {}),
   discount_value: c.discount_value, discount_percentage: c.discount_percentage, minimum_spend: c.minimum_spend, max_value: c.max_value,
   start_time: result.record.not_before, end_time: result.record.expires_at,
   scope: row.scope === 'toan_san' || row.shop_id === 0 || row.shop_id === '0' ? 'toan_san' : result.record.shop_id ? 'shop' : null,
   validation: 'PUBLISHED', fixtureOnly: context.fixtureOnly === true || fixtureOnly,
   publication: 'HELD_REDIRECT_NOT_CHECKED'};
  const gate = guardRecord(record, {now, config: approvedConfig(merchant, context.provider, config)});
  if (gate.status !== 'AVAILABLE') return reject(gate.reasons.join(','));
  const key = JSON.stringify([merchant, record.code, record.shop_id]);
  if (seen.has(key)) return reject('DUPLICATE_CODE');
  seen.add(key); records.push(record);
 }
 for (const [index, snapshot] of snapshots.entries()) {
  fixtureOnly ||= snapshot?.fixtureOnly === true;
  const rows = Array.isArray(snapshot?.data) ? snapshot.data : snapshot?.data?.data;
  if (snapshot?.success === false || !Array.isArray(rows)) { sourceErrors.push({snapshot: index, reason: 'COUPON_FEED_INVALID'}); continue; }
  let filterReason = null;
  if (snapshot.merchant) {
   try {
    const url = new URL(snapshot.endpoint), filters = url.searchParams.getAll('merchant');
    if (filters.length !== 1 || (snapshot.merchant_id ? filters[0] !== String(snapshot.merchant_id) : merchantFor(filters[0]) !== merchantFor(snapshot.merchant))) filterReason = 'MERCHANT_FILTER_MISMATCH';
   } catch { filterReason = 'COUPON_ENDPOINT_REQUIRED'; }
  }
  // A merchant-filtered capture may be empty; its explicit merchant is still known.
  if (PLATFORMS.includes(merchantFor(snapshot.merchant))) known.add(merchantFor(snapshot.merchant));
  for (const row of rows) {
   if (PLATFORMS.includes(merchantFor(row?.merchant))) known.add(merchantFor(row.merchant));
   for (const coupon of Array.isArray(row?.coupons) && row.coupons.length ? row.coupons : [null]) collect(row, coupon,
    {provider: 'ACCESSTRADE', endpoint: snapshot.endpoint, observedAt: snapshot.observed_at, requestedMerchant: snapshot.merchant, fixtureOnly: snapshot.fixtureOnly, filterReason});
  }
 }
 if (input.lazAffiliateCsv !== undefined) {
  try {
   const rows = parseLazAffiliateCsv(input.lazAffiliateCsv, {requiredHeaders: ['id', 'code', 'title', 'source_url', 'member_id', 'aff_link', 'observed_at', 'start_time', 'end_time']});
   known.add('lazada');
   for (const row of rows) {
    fixtureOnly ||= row?.fixture_only === 'true';
    collect(row && {...row, merchant: 'lazada', name: row.title, content: row.description, link: row.source_url},
     {coupon_code: row?.code, coupon_desc: row?.description}, {provider: 'LAZAFFILIATE', requestedMerchant: 'lazada', observedAt: row?.observed_at, fixtureOnly: row?.fixture_only === 'true'});
   }
  } catch { sourceErrors.push({provider: 'LAZAFFILIATE', reason: 'COUPON_CSV_INVALID'}); }
 }
 for (const record of records) {
  record.fixtureOnly = fixtureOnly;
  record.publication = fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED';
 }
 const platforms = PLATFORMS.map(platform => {
  const enabled = jobs.some(job => allowed(job, platform)), current = records.filter(record => record.platform === platform);
  return {platform, enabled, status: !enabled ? 'DISABLED' : current.length ? 'READY_OFFLINE' : known.has(platform) ? 'NO_VALID_COUPONS' : 'MISSING_SOURCE',
   publication: !enabled ? 'DISABLED' : current.length ? fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED' : 'HELD',
   reasons: !enabled || current.length ? [] : [...new Set([
    ...held.filter(row => row.platform === platform).map(row => row.reason),
    ...sourceErrors.map(row => row.reason), known.has(platform) ? 'NO_VALID_COUPONS' : 'SOURCE_INPUT_MISSING'])],
   fresh_count: !enabled || !known.has(platform) ? null : current.length, candidate_count: current.length, active_count: null,
   freeship_count: current.filter(record => record.classification.freeship === true).length,
   books_count: current.filter(record => record.classification.books === true).length,
   last_observed_at: current.map(record => record.observed_at).sort().at(-1) ?? null};
 });
 const checked = records.length;
 return {schema: 'jayt-coupon-multi-v1', item: 'V2-253', prepared_at: new Date(now).toISOString(), mode: 'DRY_RUN', writes: 0, fixtureOnly,
  status: checked ? 'READY_OFFLINE' : 'MISSING_DATA', publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED',
  platforms, records, held, sourceErrors,
  truthGuard: {status: checked ? 'PASS' : 'NO_DATA', checked, scope: 'LOCAL_SOURCE_AND_TIME_VALIDATION'},
  honestyGate: {status: checked ? 'PASS' : 'NO_DATA', checked, fixtureOnly},
  affiliateGate: {status: checked ? 'PASS' : 'NO_DATA', checked, scope: 'STRUCTURE_ONLY', redirectVerification: 'NOT_CHECKED_OFFLINE'}};
}

// Reuse the acquisition job's captured response when no multi-source bundle exists.
// An explicit or malformed bundle must never silently fall back to another source.
export async function readCouponInbox({inputFile, inbox = new URL('../state/inbox/', import.meta.url)} = {}) {
 async function read(file) {
  try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw Error('COUPON_INPUT_INVALID'); }
 }
 if (inputFile) {
  const input = await read(inputFile);
  if (input === undefined) throw Error('COUPON_INPUT_INVALID');
  return input;
 }
 const bundle = await read(new URL('coupon-multi.json', inbox));
 if (bundle !== undefined) return bundle;
 const capture = await read(new URL('coupons-accesstrade.json', inbox));
 return capture === undefined ? {} : {snapshots: [capture]};
}

export async function runCouponMultiJob({inputFile, statusFile = 'state/coupon-multi.status.json', jobs = COUPON_JOBS, now = Date.now()} = {}) {
 const input = await readCouponInbox({inputFile});
 const result = collectMultiCoupons(input, {jobs, now});
 await mkdir(dirname(statusFile), {recursive: true});
 await writeFile(statusFile, JSON.stringify(result, null, 1) + '\n');
 await runCouponOptimizer({input: result, now, outputFile: statusFile === 'state/coupon-multi.status.json' ? undefined : dirname(statusFile) + '/coupons-optimized.json'});
 return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, jobs = [], keys = {'--input': 'inputFile', '--status-file': 'statusFile', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   const flag = args[i];
   if (flag === '--dry-run') continue;
   if (flag === '--job') { jobs.push(args[++i]); continue; }
   if (PLATFORMS.some(platform => flag === '--' + platform)) { jobs.push('coupon-' + flag.slice(2)); continue; }
   const key = keys[flag], value = args[++i];
   if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('COUPON_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  const result = await runCouponMultiJob({...options, ...(jobs.length ? {jobs: [...new Set(jobs)]} : {})});
  process.stdout.write(JSON.stringify({mode: result.mode, publication: result.publication, platforms: result.platforms, gates: [result.truthGuard, result.honestyGate, result.affiliateGate]}) + '\n');
 } catch { process.stderr.write('COUPON_MULTI_JOB_FAILED\n'); process.exitCode = 1; }
}
