import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {minimum} from '../src/normalize.js';
import {voucherMinimumFromContent} from '../lib/vouchers/voucher-normalizer.mjs';
import {parseLazAffiliateCsv} from './lazada-feed-job.mjs';
import {normalizeVoucherConditions, voucherConditionCoverage} from '../lib/voucher-conditions.mjs';

const PLATFORMS = ['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones'];
const JOBS = ['coupon-shopee', 'coupon-lazada', 'coupon-tiktokshop', 'coupon-tiki', 'coupon-cellphones', 'coupon-freeship'];
const ENDPOINT = 'https://api.accesstrade.vn/v1/offers_informations/coupon';
const TTL = 48 * 3600000;
const text = value => typeof value === 'string' ? value.normalize('NFC').replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 12000) : '';
const number = value => value === undefined || value === null || value === '' ? null :
 (typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
const merchantFor = value => {
 if (typeof value !== 'string') return value;
 const key = value.trim().toLowerCase();
 return ({tiktok_cps: 'tiktokshop', tiktok: 'tiktokshop', 'tiktok-shop': 'tiktokshop', tikivn: 'tiki'})[key] ?? key;
};
function sourceUrl(value) {
 try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash ? url : null; } catch { return null; }
}
function inferredBenefit(title) {
 const matches = [...title.matchAll(/giảm\s+(\d+(?:[.,]\d{3})*)\s*(%|k|nghìn|đ|₫|vnd)(?![\p{L}\d])/giu)];
 if (matches.length !== 1) return {};
 const [, raw, unit] = matches[0], value = Number(raw.replace(/[.,]/g, ''));
 return unit === '%' ? {discount_percentage: value} : {discount_value: value * (/^(k|nghìn)$/i.test(unit) ? 1000 : 1)};
}
export function parseCoupon(row, coupon, context) {
 const {provider, observedAt, endpoint, now, config} = context ?? {};
 const merchant = merchantFor(context?.merchant);
 const reject = reason => ({reason});
 const id = text(typeof row?.id === 'number' && Number.isSafeInteger(row.id) ? String(row.id) : row?.id), code = coupon?.coupon_code;
 if (!id) return reject('MISSING_ID');
 if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{2,100}$/.test(code)) return reject('CODE_INVALID');
 const title = text(row.name), description = text(coupon.coupon_desc) || title;
 if (!title) return reject('TITLE_REQUIRED');
 if (/(?:thực phẩm chức năng|tpcn|cá cược|crypto|cho vay)/iu.test(title + ' ' + description)) return reject('EXCLUDED_OFFER');
 if (provider === 'ACCESSTRADE') {
  const url = sourceUrl(endpoint);
  const offers = context.allowOffers === true && url?.pathname === '/v1/offers_informations';
  if (url?.origin !== 'https://api.accesstrade.vn' || !offers && (url.pathname !== '/v1/offers_informations/coupon' || url.searchParams.get('is_next_day_coupon') !== 'false')) return reject('COUPON_ENDPOINT_REQUIRED');
  if (row.status !== 1 || /hết hạn|expired|kết thúc/iu.test(text(row.time_left))) return reject('PROVIDER_STATUS_NOT_ACTIVE');
  const expectedCampaignId = typeof config?.channels?.[merchant]?.campaignId === 'string' ? config.channels[merchant].campaignId.trim() : '';
  const rowCampaignId = typeof row.campaign_id_str === 'string' && row.campaign_id_str.trim() ? row.campaign_id_str.trim()
   : typeof row.campaign_id === 'string' ? row.campaign_id.trim()
   : typeof row.campaign_id === 'bigint' ? row.campaign_id.toString()
   : typeof row.campaign_id === 'number' && Number.isSafeInteger(row.campaign_id) ? String(row.campaign_id) : '';
  if (!expectedCampaignId || rowCampaignId !== expectedCampaignId) return reject('CAMPAIGN_MISMATCH');
 }
 const captured = sourceTime(observedAt), ownCapture = row.observed_at === undefined ? captured : sourceTime(row.observed_at);
 if (!Number.isFinite(captured) || captured > now || now - captured >= TTL || !Number.isFinite(ownCapture) || ownCapture > captured || now - ownCapture >= TTL) return reject('SOURCE_STALE_OR_FUTURE');
 const start = sourceTime(coupon.start_time ?? row.start_time), end = sourceTime(coupon.end_time ?? row.end_time);
 if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return reject('TIME_WINDOW_INVALID');
 if (end <= now) return reject('EXPIRED');
 if (start > now) return reject('NOT_STARTED');
 // Never convert placeholder dates into a claim of a known expiry.
 if (new Date(end).getUTCFullYear() >= new Date(now).getUTCFullYear() + 5) return reject('SUSPICIOUS_EXPIRY');
 const inferred = inferredBenefit(description === title ? title : description);
 const rawValue = number(coupon.discount_value ?? row.discount_value), rawPercentage = number(coupon.discount_percentage ?? row.discount_percentage);
 const value = rawValue === null || rawValue === 0 ? inferred.discount_value ?? rawValue : rawValue;
 const percentage = rawPercentage === null || rawPercentage === 0 ? inferred.discount_percentage ?? rawPercentage : rawPercentage;
 const cap = number(coupon.max_value ?? row.max_value);
 const tikiSpend = () => {
  const value = number(coupon.minimum_spend ?? coupon.min_spend ?? row.minimum_spend ?? row.min_spend);
  return value === null || value === 0 ? voucherMinimumFromContent(row.content) : value;
 };
 const spend = merchant === 'tiki' ? context.classification ? context.classification.minimum_spend : tikiSpend() :
  number(coupon.minimum_spend ?? coupon.min_spend ?? row.minimum_spend ?? row.min_spend ?? minimum(text(row.content) + ' ' + title, 'shopee'));
 if ([value, percentage, cap, spend].some(v => v !== null && (!Number.isFinite(v) || v < 0)) || percentage > 100 || value > 1000000000 || cap > 1000000000 || spend > 1000000000 || value > 0 && cap > 0 && value > cap) return reject('BENEFIT_INVALID');
 const freeship = context.classification?.freeship ?? /(?:\bfreeship\b|miễn phí (?:vận chuyển|giao hàng))/iu.test(title + ' ' + description);
 if (!freeship && !(value > 0 || percentage > 0) && context.allowCoins !== true) return reject('BENEFIT_MISSING');
 const source = sourceUrl(row.link);
 const domain = config?.channels?.[merchant]?.domain;
 if (!source || !domain || ![domain, 'www.' + domain].includes(source.hostname)) return reject('SOURCE_URL_INVALID');
 const shop = text(String(row.shop_id ?? ''));
 const record = {id: `${merchant}:${provider}:${id}:${code}`, code, merchant, platform: merchant, title, description,
  kind: freeship ? 'FREESHIP' : 'DISCOUNT', minimum_spend: spend, discount_value: value, discount_percentage: percentage, max_value: cap,
  scope: shop && shop !== '0' ? 'shop' : 'toan_san', shop_id: shop && shop !== '0' ? shop : null,
  source_url: source.href, affiliate_url: row.aff_link, publicLinks: {source: row.aff_link},
  source_endpoint: provider === 'ACCESSTRADE' ? endpoint : null, provider,
  observed_at: new Date(ownCapture).toISOString(), not_before: new Date(start).toISOString(), expires_at: new Date(end).toISOString(),
  stop_display_at: new Date(Math.min(end, ownCapture + TTL)).toISOString(), expiry_known: true,
  affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED'};
 const normalizedConditions = normalizeVoucherConditions({...row, ...coupon, ...record,
  start_at: new Date(start).toISOString(), end_at: new Date(end).toISOString(),
  discount_type: percentage > 0 ? 'percent' : value > 0 ? 'amount' : undefined,
  discount_percentage: percentage, discount_value: value, max_discount: cap,
  scope: shop && shop !== '0' ? 'shop' : (row.is_platform_wide === true || coupon.is_platform_wide === true ? 'platform_wide' : undefined)});
 record.conditions = normalizedConditions.conditions;
 record.unknown_condition_reasons = normalizedConditions.unknown_reasons;
 if (provider === 'LAZAFFILIATE') record.affiliateEvidence = {provider, memberId: row.member_id, issuedLink: row.aff_link};
 const approved = merchant === 'lazada' && provider === 'ACCESSTRADE' && config.lazada_at_approved === true ?
  {...config, channels: {...config.channels, lazada: {...config.channels.lazada, campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD'}}} : config;
 const gate = guardRecord(record, {now, config: approved});
 return gate.status === 'AVAILABLE' ? {record, config: approved} : reject(gate.reasons.join(','));
}

// Offline snapshots only. Product feeds (including V2-222) do not prove coupons.
// CSV is a normalized coupon interchange, not the existing product export layout.
export function collectMarketplaceCoupons({accessTrade, lazAffiliateCsv} = {}, {job, now = Date.now(), config = permissions} = {}) {
 if (!JOBS.includes(job) || !Number.isFinite(now)) throw Error('COUPON_ARGUMENT_INVALID');
 const batches = [], records = [], held = [], seen = new Set();
 if (accessTrade !== undefined) {
  const rows = Array.isArray(accessTrade?.data) ? accessTrade.data : accessTrade?.data?.data;
  if (accessTrade?.success === false || !Array.isArray(rows)) throw Error('COUPON_FEED_INVALID');
  batches.push({provider: 'ACCESSTRADE', rows, observedAt: accessTrade.observed_at, endpoint: accessTrade.endpoint, fixtureOnly: accessTrade.fixtureOnly === true});
 }
 if (lazAffiliateCsv !== undefined) {
  const rows = parseLazAffiliateCsv(lazAffiliateCsv, {requiredHeaders: ['id', 'code', 'title', 'source_url', 'member_id', 'aff_link', 'observed_at', 'start_time', 'end_time']});
  batches.push({provider: 'LAZAFFILIATE', rows: rows.map(row => row && ({...row, merchant: 'lazada', name: row.title, link: row.source_url, coupons: [{coupon_code: row.code, coupon_desc: row.description}]}))});
 }
 let fixtureOnly = false;
 for (const batch of batches) for (const [index, row] of batch.rows.entries()) {
  fixtureOnly ||= batch.fixtureOnly || row?.fixture_only === 'true';
  const merchant = merchantFor(row?.merchant);
  if (job !== 'coupon-freeship' && merchant !== job.slice(7)) continue;
  if (!PLATFORMS.includes(merchant)) { held.push({provider: batch.provider, row: index + 1, reason: 'MERCHANT_INVALID'}); continue; }
  const coupons = Array.isArray(row?.coupons) && row.coupons.length ? row.coupons : [null];
  for (const [couponIndex, coupon] of coupons.entries()) {
   const result = parseCoupon(row, coupon, {...batch, merchant, observedAt: batch.observedAt ?? row?.observed_at, now, config});
   const key = result.record && `${merchant}:${result.record.code}:${result.record.shop_id ?? '*'}`;
   const reason = result.reason || (seen.has(key) ? 'DUPLICATE_CODE' : null);
   if (reason) { held.push({provider: batch.provider, row: index + 1, coupon: couponIndex + 1, id: text(row?.id) || null, reason}); continue; }
   if (job === 'coupon-freeship' && result.record.kind !== 'FREESHIP') continue;
   seen.add(key); records.push(result.record);
  }
 }
 const gates = records.map(record => guardRecord(record, {now, config: record.provider === 'ACCESSTRADE' && record.merchant === 'lazada' && config.lazada_at_approved === true ?
  {...config, channels: {...config.channels, lazada: {...config.channels.lazada, campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD'}}} : config}));
 return {job, status: records.length ? 'READY_OFFLINE' : 'MISSING', label: records.length ? 'Có dữ liệu hợp lệ' : 'chưa có', writes: 0,
  publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED', fixtureOnly, records, held,
  condition_coverage: voucherConditionCoverage(records.map(record => record.conditions)),
  honestyGate: {status: records.length ? records.every(record => sourceTime(record.expires_at) > now) ? 'PASS' : 'FAIL' : 'NO_DATA', checked: records.length},
  affiliateGate: {status: gates.length ? gates.every(gate => gate.status === 'AVAILABLE') ? 'PASS' : 'FAIL' : 'NO_DATA', checked: gates.length},
  reason: records.length ? null : batches.length ? 'NO_VALID_COUPONS' : 'SOURCE_INPUT_MISSING'};
}

export async function runMarketplaceCouponJob({job, feedFile, csvFile, now = Date.now()} = {}) {
 return collectMarketplaceCoupons({accessTrade: feedFile ? JSON.parse((await readFile(feedFile, 'utf8')).replace(/^\uFEFF/, '')) : undefined,
  lazAffiliateCsv: csvFile ? await readFile(csvFile, 'utf8') : undefined}, {job, now});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, keys = {'--job': 'job', '--feed': 'feedFile', '--csv': 'csvFile', '--now': 'now'};
  for (let i = 0; i < process.argv.slice(2).length; i++) {
   const args = process.argv.slice(2), flag = args[i];
   if (flag === '--dry-run') continue;
   const key = keys[flag], value = args[++i];
   if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('COUPON_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  const result = await runMarketplaceCouponJob(options);
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exitCode = result.status === 'MISSING' ? 2 : 0;
 } catch { process.stderr.write('MARKETPLACE_COUPON_JOB_FAILED\n'); process.exitCode = 1; }
}
