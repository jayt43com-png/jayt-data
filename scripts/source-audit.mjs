import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {envelope} from '../src/accesstrade.js';
import {ORIGIN, CAMPAIGN_IDS, rawGet, readToken, parseSourceUpdatedAt} from './deal-feed-job.mjs';
import {parsePage as tikTokPage} from './tiktok-feed-job.mjs';

// These are probe candidates, never evidence of a feed or campaign/domain mapping.
export const CAMPAIGNS = Object.freeze([
 ['shopee', 'shopee.vn'], ['lazada_kol', 'lazada.vn'], ['tiktok_cps', 'tiktok.com'],
 ['tikivn', 'tiki.vn'], ['cellphones_cps', 'cellphones.com.vn'], ['vexere', 'vexere.com'],
 ['highland_antsomi_zalo', 'highlandscoffee.com.vn'], ['thecoffeehouse_cpv', 'thecoffeehouse.com'],
 ['samsung_optimise_student', 'samsung.com'], ['nxbkimdong', 'nxbkimdong.com.vn'],
 ['oneat_referral_firebase', null], ['hoanghamobile', 'hoanghamobile.com'],
 ['shopdunk_web', 'shopdunk.com'], ['mediamart', 'mediamart.vn'], ['concung', 'concung.com'],
 ['kidsplaza_2026', 'kidsplaza.vn'], ['elmich_sapo', 'elmich.vn'],
 ['mykingdom_website', 'mykingdom.com.vn'], ['adidas_vietnam', 'adidas.com.vn'],
 ['bitis', 'bitis.com.vn'], ['vascara', 'vascara.com'], ['kcoffee_cps', 'kcoffee.vn'],
 ['dingtea', 'dingtea.vn'], ['kingfoodmart', 'kingfoodmart.com'], ['klookvn', 'klook.com'],
 ['traveloka_partnerize', 'traveloka.com'], ['vinwonders', 'vinwonders.com']
]);
export const MAX_CALLS = 120;
const JAYT_PUBLISHER = '7056405346456083290'; // same publisher as wrangler.toml
const LIMIT = 50;
const need = (ok, code) => { if (!ok) throw Error(code); };
const safeReason = error => /^(?:DEAL_SOURCE_[A-Z0-9_]+|AUDIT_[A-Z_]+|ENVELOPE_REJECTED|TIKTOK_[A-Z_]+)$/.test(error?.message ?? '') ? error.message : 'AUDIT_SOURCE_FAILED';

function updated(value) {
 const local = parseSourceUpdatedAt(value);
 if (local !== null) return local;
 if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
 const ms = Date.parse(value);
 return Number.isFinite(ms) ? ms : null;
}

export function discountPercent(row) {
 const number = value => (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) ? Number(value) : NaN;
 const original = number(row.price), sale = number(row.discount), rate = number(row.discount_rate);
 if (Number(row.status_discount) === 0 || !(original > sale && sale > 0) || !(rate > 0 && rate <= 1)) return null;
 const percent = (original - sale) / original * 100;
 return Math.abs(percent - rate * 100) <= 1 ? percent : null;
}

export function summarize(rows, now) {
 let latest = null, valid = 0, off20 = 0, off30 = 0, recent = 0, missingTime = 0;
 for (const row of rows) {
  const time = updated(row.update_time);
  if (time === null || time > now) missingTime++;
  else {
   latest = Math.max(latest ?? time, time);
   if (time >= now - 30 * 86400000) recent++;
  }
  const percent = discountPercent(row);
  if (percent !== null) { valid++; if (percent >= 20) off20++; if (percent >= 30) off30++; }
 }
 return {sample_rows: rows.length, latest_update: latest === null ? null : new Date(latest).toISOString(),
  updated_within_30_days: recent, invalid_or_future_update: missingTime,
  positive_discount_rows: valid, discount_20_rows: off20, discount_30_rows: off30,
  positive_discount_ratio: rows.length ? valid / rows.length : null};
}

// All transports, including every redirect and failed request, share this budget.
export function budgetFetch(fetchImpl, maxCalls = MAX_CALLS) {
 need(Number.isSafeInteger(maxCalls) && maxCalls >= 1 && maxCalls <= MAX_CALLS, 'AUDIT_BUDGET_INVALID');
 let calls = 0;
 return {get calls() { return calls; }, async fetch(...args) {
  need(calls < maxCalls, 'AUDIT_CALL_CAP'); calls++;
  return fetchImpl(...args);
 }};
}

async function pages(path, params, maxPages, context) {
 const rows = [], seen = new Set(), ids = new Set();
 let total = null, fetched = 0, complete = false, reason = 'AUDIT_PAGE_CAP';
 try {
  for (let page = 1; page <= maxPages; page++) {
   const url = new URL(path, ORIGIN);
   for (const [key, value] of Object.entries({...params, limit: LIMIT, page})) url.searchParams.set(key, value);
   const response = await rawGet(url.href, context.token, context.budget.fetch, context.now);
   const result = envelope(JSON.parse(response.text.replace(/:\s*NaN\b/g, ': null')));
   need(result.rows.length <= LIMIT, 'AUDIT_PAGE_SIZE');
   const count = result.count;
   need(count === null || (Number.isSafeInteger(count) && count >= 0), 'AUDIT_TOTAL_INVALID');
   if (fetched) need(total === count, 'AUDIT_TOTAL_CHANGED');
   total = count; fetched++;
   const signature = JSON.stringify(result.rows);
   need(!seen.has(signature), 'AUDIT_REPEATED_PAGE'); seen.add(signature);
   let duplicate = false;
   for (const row of result.rows) {
    need(row && typeof row === 'object' && !Array.isArray(row), 'AUDIT_ROW_INVALID');
    const id = row.product_id ?? row.id;
    const key = id === undefined ? JSON.stringify(row) : String(row.domain ?? row.merchant ?? '') + '|' + id;
    if (ids.has(key)) { duplicate = true; continue; }
    ids.add(key); rows.push(row);
   }
   need(!duplicate, 'AUDIT_DUPLICATE_ROWS');
   if (total !== null) need(rows.length <= total, 'AUDIT_TOTAL_INVALID');
   if (result.rows.length < LIMIT || (total !== null && rows.length === total)) {
    complete = total === null || rows.length === total;
    reason = complete ? null : 'AUDIT_TRUNCATED'; break;
   }
  }
 } catch (error) { reason = safeReason(error); }
 return {rows, provider_total: total, pages: fetched, complete, reason};
}

function publicPage(result) {
 const {rows, ...summary} = result;
 return {...summary, sample_rows: rows.length};
}

// Read public structured price only after an issued affiliate link reaches Shopee.
// No authentication token is attached to these requests, and redirects are manual.
export async function compareShopee(row, budget) {
 let url;
 const id = String(row.product_id ?? '').slice(0, 100);
 const base = {product_id: id, feed_price: Number(row.discount) > 0 ? Number(row.discount) : null};
 try {
  url = new URL(row.aff_link);
  need(url.protocol === 'https:' && !url.username && !url.password && !url.port && url.hostname === 'go.isclix.com'
   && /^\/deep_link\/[0-9a-z]+(?:\/\d+)?$/i.test(url.pathname)
   && (!url.pathname.split('/')[3] || url.pathname.split('/')[3] === CAMPAIGN_IDS['shopee.vn'])
   && url.searchParams.getAll('url').length === 1 && [...url.searchParams.keys()].every(key => key === 'url'), 'AUDIT_AFFILIATE_INVALID');
  const target = new URL(url.searchParams.get('url'));
  need(target.protocol === 'https:' && !target.username && !target.password && !target.port && /^(?:www\.)?shopee\.vn$/.test(target.hostname), 'AUDIT_AFFILIATE_INVALID');
  // Feed links can carry a source publisher; issue the probe under JayT instead.
  // Only pathname changes, preserving the encoded destination verbatim.
  url.pathname = '/deep_link/' + JAYT_PUBLISHER + '/' + CAMPAIGN_IDS['shopee.vn'];
  const product = target.pathname.match(/-i\.(\d+)\.(\d+)$/);
  need(product, 'AUDIT_PRODUCT_URL_UNSUPPORTED');
  for (let hop = 0; hop < 4; hop++) {
   need(url.protocol === 'https:' && !url.username && !url.password && (url.hostname === 'go.isclix.com' || /^(?:www\.)?shopee\.vn$/.test(url.hostname)), 'AUDIT_REDIRECT_REJECTED');
   const response = await budget.fetch(url.href, {method: 'GET', redirect: 'manual', headers: {Accept: 'text/html'}, signal: AbortSignal.timeout(10000)});
   if ([301, 302, 303, 307, 308].includes(response.status)) {
    need(response.headers.get('location'), 'AUDIT_REDIRECT_REJECTED');
    url = new URL(response.headers.get('location'), url); continue;
   }
   need(response.status === 200 && /^(?:www\.)?shopee\.vn$/.test(url.hostname), 'AUDIT_PUBLIC_PAGE_UNAVAILABLE');
   need(url.pathname.endsWith('-i.' + product[1] + '.' + product[2]), 'AUDIT_PRODUCT_MISMATCH');
   const tracking = Boolean(url.searchParams.get('uls_trackid')) || url.searchParams.get('af_siteid') === JAYT_PUBLISHER
    || (/^an_\S+/.test(url.searchParams.get('utm_source') ?? '') && /^affiliates?$/i.test(url.searchParams.get('utm_medium') ?? ''));
   need(tracking, 'AUDIT_TRACKING_UNCONFIRMED');
   need(/text\/html/i.test(response.headers.get('content-type') ?? ''), 'AUDIT_PUBLIC_PAGE_UNAVAILABLE');
   need(!(Number(response.headers.get('content-length')) > 2 * 1024 * 1024), 'AUDIT_PAGE_TOO_LARGE');
   const html = await response.text();
   need(Buffer.byteLength(html) <= 2 * 1024 * 1024, 'AUDIT_PAGE_TOO_LARGE');
   const prices = [];
   for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data; try { data = JSON.parse(match[1]); } catch { continue; }
    for (const item of Array.isArray(data) ? data : [data]) {
     if (item?.['@type'] !== 'Product' || typeof item.url !== 'string') continue;
     const itemUrl = new URL(item.url, url);
     if (itemUrl.hostname !== url.hostname || itemUrl.pathname !== url.pathname) continue;
     if (item.offers?.priceCurrency === 'VND' && Number(item.offers.price) > 0) prices.push(Number(item.offers.price));
    }
   }
   need(prices.length === 1, 'AUDIT_PUBLIC_PRICE_UNAVAILABLE');
   return {...base, status: 'COMPARED', tracking_confirmed: true, public_price: prices[0], matches: base.feed_price === prices[0]};
  }
  throw Error('AUDIT_REDIRECT_CAP');
 } catch (error) { return {...base, status: 'UNAVAILABLE', reason: safeReason(error)}; }
}

export async function sourceAudit(options = {}, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now} = {}) {
 const generated_at = new Date(now()).toISOString();
 const budget = budgetFetch(fetchImpl, options.maxCalls ?? MAX_CALLS);
 const report = {schema: 'jayt-source-audit-v1', generated_at, status: 'PARTIAL', calls: 0, max_calls: options.maxCalls ?? MAX_CALLS, writes: 0,
  campaigns: [], endpoints: {}, shopee_comparison: [], notes: [
   'Domain thử dò là giả thuyết; observed_domains chỉ ghi domain thực nhận khớp yêu cầu. Không có domain xác minh cho oneat.',
   'Mỗi chiến dịch tối đa 2 trang datafeed, mỗi trang 50 dòng. Chỉ số giảm và ngày là của mẫu, không ngoại suy tổng feed.',
   'Giảm là chênh lệch giá niêm yết và giá bán nguồn, không chứng minh giảm so với lịch sử. Không dùng discount=0.',
   'update_time không múi giờ dạng DD-MM-YYYY được giả định giờ Việt Nam như job hiện có.',
   'Nguồn mã true khi thấy coupon_code; false chỉ khi đã quét hết cả hai nguồn mã theo merchant ID; còn lại null. Không chứng nhận mã còn hạn.',
   'Merchant ID lấy theo login_name từ merchant_list; mỗi chiến dịch một trang mỗi API mã, thiếu ID thì null. Mã ghép đúng merchant với tên chiến dịch, không suy alias. coupon_rows khử trùng id giữa hai API.',
   'Không đọc được giá công khai hoặc hết ngân sách thì ghi thiếu; không đăng nhập. Không gọi D1 hay thay đổi job.'
  ]};
 let token;
 try { token = await readToken(options.envFile); } catch { report.error = 'AUDIT_CREDENTIALS_UNAVAILABLE'; }
 const context = {token, budget, now};
 const unavailable = {rows: [], provider_total: null, pages: 0, complete: false, reason: 'AUDIT_CREDENTIALS_UNAVAILABLE'};
 const feedResults = new Map(), couponIds = new Map(CAMPAIGNS.map(([name]) => [name, new Set()]));
 for (const [campaign, domain] of CAMPAIGNS) {
  const result = !domain ? {...unavailable, reason: 'AUDIT_DOMAIN_UNKNOWN'} : !token ? unavailable : await pages('/v1/datafeeds', {domain}, 2, context);
  const matched = result.rows.filter(row => row.domain === domain);
  const mismatch = result.rows.length - matched.length;
  feedResults.set(campaign, matched);
  report.campaigns.push({campaign, probe_domain: domain, observed_domains: matched.length ? [domain] : [],
   feed: {...publicPage(result), complete: result.complete && mismatch === 0, mismatched_domain_rows: mismatch,
    reason: mismatch ? 'AUDIT_DOMAIN_MISMATCH' : result.reason, ...summarize(matched, now())},
   coupon_source: null, coupon_rows: 0, coupon_sources: {}});
 }
 // Resolve names using the documented merchant list, never campaign/domain IDs.
 const merchantIds = new Map();
 let merchantReason = 'AUDIT_CREDENTIALS_UNAVAILABLE';
 try {
  need(token, 'AUDIT_CREDENTIALS_UNAVAILABLE');
  const response = await rawGet(ORIGIN + '/v1/offers_informations/merchant_list', token, budget.fetch, now);
  const payload = JSON.parse(response.text);
  const rows = Array.isArray(payload?.data) ? payload.data : payload?.data?.data;
  need(payload?.success !== false && Array.isArray(rows), 'ENVELOPE_REJECTED');
  for (const [name] of CAMPAIGNS) {
   const matches = rows.filter(row => row?.login_name === name);
   if (matches.length === 1 && typeof matches[0].id === 'string' && /^\d+$/.test(matches[0].id)) merchantIds.set(name, matches[0].id);
  }
  merchantReason = 'AUDIT_MERCHANT_UNRESOLVED';
  report.endpoints.merchant_list = {sample_rows: rows.length, complete: true, reason: null};
 } catch (error) {
  merchantReason = safeReason(error);
  report.endpoints.merchant_list = {sample_rows: null, complete: false, reason: merchantReason};
 }
 // One scoped page per campaign and endpoint detects code presence without
 // spending the budget on thousands of another merchant's rows.
 for (const path of ['/v1/offers_informations', '/v1/offers_informations/coupon']) {
  for (const entry of report.campaigns) {
   const merchant = merchantIds.get(entry.campaign);
   const result = merchant ? await pages(path, {is_next_day_coupon: 'false', merchant}, 1, context) : {...unavailable, reason: merchantReason};
   const own = result.rows.filter(row => row.merchant === entry.campaign);
   const mismatch = result.rows.length !== own.length;
   const withCode = own.filter(row => Array.isArray(row.coupons) && row.coupons.some(c => typeof c?.coupon_code === 'string' && c.coupon_code.trim()));
   entry.coupon_sources[path] = {...publicPage(result), sample_rows: own.length, code_rows: withCode.length,
    complete: result.complete && !mismatch, reason: mismatch ? 'AUDIT_MERCHANT_MISMATCH' : result.reason};
   for (const row of withCode) couponIds.get(entry.campaign).add(String(row.id ?? JSON.stringify(row.coupons)));
   entry.coupon_rows = couponIds.get(entry.campaign).size;
  }
  const sources = report.campaigns.map(entry => entry.coupon_sources[path]);
  report.endpoints[path] = {sample_rows: sources.reduce((sum, source) => sum + source.sample_rows, 0),
   complete: sources.every(source => source.complete), reason: sources.every(source => source.complete) ? null : 'AUDIT_SCOPED_SOURCES_PARTIAL'};
 }
 for (const entry of report.campaigns) entry.coupon_source = entry.coupon_rows > 0 ? true : Object.values(entry.coupon_sources).every(x => x.complete) ? false : null;
 try {
  need(token, 'AUDIT_CREDENTIALS_UNAVAILABLE');
  const response = await rawGet(ORIGIN + '/v1/tiktokshop_product_feeds?limit=50', token, budget.fetch, now);
  const result = tikTokPage(JSON.parse(response.text));
  need(result.rows.length <= LIMIT, 'AUDIT_PAGE_SIZE');
  report.endpoints.tiktokshop_product_feeds = {sample_rows: result.rows.length, provider_total: result.total, complete: result.next === null,
   reason: result.next === null ? null : 'AUDIT_PAGE_CAP'};
 } catch (error) { report.endpoints.tiktokshop_product_feeds = {sample_rows: null, complete: false, reason: safeReason(error)}; }
 const shopee = feedResults.get('shopee');
 for (const row of shopee.slice(0, 10)) report.shopee_comparison.push(await compareShopee(row, budget));
 report.shopee_coverage = {reference_rows_02_11: 12664, sampled: shopee.length,
  full_feed_discount_ratio: report.campaigns[0].feed.complete ? report.campaigns[0].feed.positive_discount_ratio : null,
  comparison_requested: 10, comparison_attempted: report.shopee_comparison.length,
  comparison_completed: report.shopee_comparison.filter(x => x.status === 'COMPARED').length};
 report.calls = budget.calls;
 report.status = report.campaigns.every(x => x.feed.complete) && Object.values(report.endpoints).every(x => x.complete) ? 'COMPLETE' : 'PARTIAL';
 return report;
}

export async function writeAudit(report, directory = new URL('../reports/', import.meta.url)) {
 const date = new Date(Date.parse(report.generated_at) + 7 * 3600000).toISOString().slice(0, 10);
 await mkdir(directory, {recursive: true});
 const file = new URL('source-audit-' + date + '.json', directory);
 await writeFile(file, JSON.stringify(report, null, 2) + '\n', 'utf8');
 return file;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  need(process.argv.length === 2, 'AUDIT_ARGUMENTS_INVALID');
  const report = await sourceAudit({envFile: process.env.ACCESSTRADE_ENV_FILE});
  await writeAudit(report);
  console.log(JSON.stringify(report));
  process.exitCode = report.error ? 1 : report.status === 'PARTIAL' ? 2 : 0;
 } catch { console.log(JSON.stringify({status: 'FAILED', reason: 'AUDIT_ARGUMENTS_OR_OUTPUT_FAILED'})); process.exitCode = 1; }
}
