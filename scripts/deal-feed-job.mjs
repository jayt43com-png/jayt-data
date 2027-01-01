import {readIdentity} from '../lib/offer-identity40.mjs';
import {legalAndBrandSafetyGate, gateSafetyInput, writeSafetyAudit} from '../lib/legal-and-brand-safety-gate.mjs';
import {diagnose} from '../lib/safe-diagnostic.mjs';
import {partnerOfferFields} from '../lib/partner-offer-fields.mjs';
import {ratingFields} from '../lib/product-ratings.mjs';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {envelope} from '../src/accesstrade.js';
import {d1Client, d1Diagnostics} from './price-feed-job.mjs';
import {collectTikiDealPrice, tikiDealProductApi, tikiSourceOutput} from '../src/tiki.js';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import {openLocalDelta, publishFeedDelta, priceObservationStatements, dealRowHash, DEAL_SOURCE_REFRESH_MS} from '../lib/local-delta-sync.mjs';
import {parseSpecs} from '../lib/spec-parser.mjs';
import {cellphonesD1, cellphonesD1Diagnostics} from '../lib/cellphones-d1.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {feedPriceEvidence} from '../lib/feed-price-evidence.mjs';
import {suaDau} from '../lib/sua-dau.mjs';
import {appendFeedPriceHistory} from '../lib/feed-price-history.mjs';

export const ORIGIN = 'https://api.accesstrade.vn';
export const ALLOWED_DOMAINS = ['shopee.vn', 'cellphones.com.vn', 'lazada.vn', 'tiki.vn', 'concung.com', 'klook.com'];
export const CAMPAIGN_IDS = {
 'cellphones.com.vn': '6259155740535091857', 'tiki.vn': '4348614231480407268',
 'concung.com': '5204532880919025215', 'klook.com': '4704521809526929067',
 'shopee.vn': '4751584435713464237', 'lazada.vn': '5087153089503673507'
};
export const MIN_DISCOUNT_RATE = 20;
export const MAX_SELECTED = 5000;
export const TIKI_PRICE_CHECK_LIMIT = 30;
export const DEFAULT_MAX_PAGES = 20; // deliberate per-run cap; Lazada alone has 1,055,719 rows
export const MIN_FIRST_RUN_SELECTED_ROWS = 10; // per domain
export const DOMAIN_POLICIES = {
 'shopee.vn': {minDiscountRate: MIN_DISCOUNT_RATE, maxSelected: MAX_SELECTED, minFirstRun: MIN_FIRST_RUN_SELECTED_ROWS},
 'cellphones.com.vn': {minDiscountRate: MIN_DISCOUNT_RATE, maxSelected: MAX_SELECTED, minFirstRun: MIN_FIRST_RUN_SELECTED_ROWS},
 'lazada.vn': {minDiscountRate: MIN_DISCOUNT_RATE, maxSelected: MAX_SELECTED, minFirstRun: MIN_FIRST_RUN_SELECTED_ROWS},
 // 14/11: Tiki feed has 45,184 rows; broaden to 20% and 3,000 selected, and the daily runner rotates the start page so the whole feed is covered over days.
 'tiki.vn': {minDiscountRate: 20, maxSelected: 3000, minFirstRun: 100},
 'concung.com': {minDiscountRate: 30, maxSelected: 200, minFirstRun: MIN_FIRST_RUN_SELECTED_ROWS},
 'klook.com': {minDiscountRate: 30, maxSelected: 200, minFirstRun: MIN_FIRST_RUN_SELECTED_ROWS}
};
const LIMIT = 50, MAX_BYTES = 4 * 1024 * 1024;
function need(condition, code) { if (!condition) throw Error(code); }
const iso = value => new Date(value).toISOString();
// An unclosed "<tag" (no closing >) would otherwise survive the first pass.
function plain(v) { return String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 12000); }
function decodeFeedText(value) {
 const entities = {amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'"};
 // A single replace never decodes the output again (e.g. &amp;amp; -> &amp;).
 return suaDau(String(value ?? '').replace(/&(amp|lt|gt|quot|#\d+|#x[0-9a-f]+);/gi, (entity, code) => {
  const key = code.toLowerCase();
  if (Object.hasOwn(entities, key)) return entities[key];
  const point = key.startsWith('#x') ? parseInt(key.slice(2), 16) : Number(key.slice(1));
  return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
 })); // 12/12 M1: ten roi dau thanh sua ngay luc nhan nguon, truoc cong ten cam (lib/sua-dau.mjs)
}
const ALL_CATEGORY_DOMAINS = ['tiki.vn', 'concung.com', 'klook.com'];
const EXCLUDED_NAME_TERMS = ['thuốc', 'thực phẩm chức năng', 'thuốc lá', 'rượu', '18+', 'vay', 'bảo hiểm'];
// 21/11 Lazada AccessTrade feed is one category (health_and_beauty, campaign lazada_kol): approved with these extra name exclusions (no medicine, supplements, adult goods).
const LAZADA_EXTRA_EXCLUDED_TERMS = ['viên uống', 'dược', 'tpcn', 'sinh lý', 'kích dục', 'bao cao su', 'người lớn', 'collagen uống', 'thực phẩm bổ sung'];
const USED_NAME_TERMS = ['cũ', 'like new', 'trưng bày'];
function hasNameTerm(name, terms) {
 const words = ' ' + name.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, ' ') + ' ';
 return terms.some(term => words.includes(' ' + term + ' '));
}
function excludedName(name) {
 if (hasNameTerm(name, EXCLUDED_NAME_TERMS)) return true;
 const text = name.normalize('NFC').toLowerCase();
 if (!hasNameTerm(text, ['sữa'])) return false;
 if (hasNameTerm(text, ['sữa tắm', 'sữa rửa', 'sữa dưỡng'])) return false;
 // Explicit infant ages only; never infer an age from a brand or stage number.
 if (hasNameTerm(text, ['sơ sinh', 'từ khi sinh']) || /(?:dưới|chưa đủ)\s*(?:12\s*tháng|1\s*tuổi)/u.test(text)) return true;
 const range = text.match(/(?:^|[^\d])(\d{1,2})\s*(?:[-–—]|đến|tới)\s*\d{1,2}\s*tháng/u);
 if (range && Number(range[1]) < 12) return true;
 const yearRange = text.match(/(?:^|[^\d])(\d{1,2})\s*(?:[-–—]|đến|tới)\s*\d{1,2}\s*tuổi/u);
 if (yearRange && Number(yearRange[1]) < 1) return true;
 return [...text.matchAll(/(?:^|[^\d])(\d{1,2})\s*tháng/gu)].some(m => Number(m[1]) < 12);
}

// Real `cate` on 31/10: empty on Shopee and CellphoneS, an English slug on
// Lazada (e.g. health_and_beauty) — Vietnamese keyword matching held 300/300
// real rows and is gone. CellphoneS sells electronics exclusively, so its own
// domain stands in for the vertical; Shopee and Lazada need an explicit
// approved list (slug or whatever the source actually sends), never a guess.
export function isJaytVertical(domain, category, approved = []) {
 // Approved all-category sources: name exclusions are applied separately, never used
 // to infer or assign a category when the source's cate is empty.
 if (domain === 'cellphones.com.vn' || ALL_CATEGORY_DOMAINS.includes(domain)) return true;
 const c = String(category ?? '').trim();
 return c.length > 0 && approved.includes(c);
}

// AccessTrade's own redirect host for every domain's deep link.
const HOSTS = {'shopee.vn': ['shopee.vn'], 'cellphones.com.vn': ['cellphones.com.vn'], 'lazada.vn': ['lazada.vn', 'www.lazada.vn'], 'tiki.vn': ['tiki.vn', 'www.tiki.vn'], 'concung.com': ['concung.com', 'www.concung.com'], 'klook.com': ['klook.com', 'www.klook.com']};

// update_time on 31/10 is "DD-MM-YYYY" or "DD-MM-YYYYTHH:mm:ss"; assumed VN
// wall-clock local time since AccessTrade is a VN platform and gives no
// offset (ghi rõ giả định — chưa xác nhận UTC hay giờ VN).
export function parseSourceUpdatedAt(value) {
 const m = String(value ?? '').match(/^(\d{2})-(\d{2})-(\d{4})(?:T(\d{2}):(\d{2}):(\d{2}))?$/);
 if (!m) return null;
 const [d, mo, y, h = '00', mi = '00', s = '00'] = m.slice(1);
 const VN_OFFSET_MS = 7 * 3600000;
 const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)) - VN_OFFSET_MS;
 const check = new Date(ms + VN_OFFSET_MS);
 if (check.getUTCFullYear() !== Number(y) || check.getUTCMonth() !== Number(mo) - 1 || check.getUTCDate() !== Number(d)) return null;
 return ms;
}
export const MAX_SOURCE_AGE_MS = 3 * 24 * 3600000;

export async function readToken(envFile) {
 need(typeof envFile === 'string' && envFile.length > 0, 'ACCESSTRADE_ENV_FILE_REQUIRED');
 const text = await readFile(envFile, 'utf8');
 const name = ['ACCESSTRADE', 'API', 'TOKEN'].join('_'), prefix = name + '=';
 const line = text.split(/\r?\n/).find(l => l.startsWith(prefix));
 const token = line ? line.slice(prefix.length).trim() : '';
 need(token.length > 0, 'ACCESSTRADE_API_TOKEN_MISSING');
 return token;
}

// A thin local GET, not src/accesstrade.js's get(): that one collapses every
// non-200 into one generic code. /v1/datafeeds is known to answer 403 with an
// empty body (00_COMMAND_CENTER\QUY_CHUAN_NGUON_VA_AFFILIATE_JAYT43.md mục 00);
// that must surface as its own held reason, never read as "no deals".
// 14/11: AccessTrade answers 429 (Retry-After: 1) when pages arrive back to back; every rotating crawl since 13/11 23:45 died at page 2. Honour Retry-After, up to 5 tries.
export async function rawGet(url, token, fetchImpl, now, {sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), tries = 5, extraWaits = []} = {}) {
 let extra = 0;
 for (let attempt = 1; ; attempt++) {
  try { return await rawGetOnce(url, token, fetchImpl, now); }
  catch (error) {
   // 17/11 + 28/11: retry dropped DNS/reset connections, per-page timeouts, and transient 502/503/504 gateway hiccups.
   if ((error instanceof TypeError && /fetch failed/i.test(error.message) || error?.message === 'DEAL_SOURCE_TIMEOUT' || [502, 503, 504].includes(error?.http_status)) && attempt < tries) { await sleep(2000 * attempt); continue; }
   // 20/11: after the 5 quick tries a local crawl may wait longer (extraWaits, e.g. 15 s, 30 s, 60 s) on the SAME page; the real HTTP status is kept on the error so a held run says 429 or 5xx instead of one generic code.
   if (error?.message === 'DEAL_SOURCE_RATE_LIMITED' && attempt >= tries && extra < extraWaits.length) { await sleep(extraWaits[extra++]); attempt--; continue; }
   if (error?.message !== 'DEAL_SOURCE_RATE_LIMITED' || attempt >= tries) throw Object.assign(Error(error?.message === 'DEAL_SOURCE_RATE_LIMITED' ? 'DEAL_SOURCE_HTTP_FAILED' : error?.message), error?.message === 'DEAL_SOURCE_RATE_LIMITED' ? {http_status: 429, retryAfterMs: error.retryAfterMs} : error?.http_status ? {http_status: error.http_status} : {});
   await sleep(Math.min(5000, (error.retryAfterMs ?? 1000) + 250));
  }
 }
}
async function rawGetOnce(url, token, fetchImpl, now) {
 const u = new URL(url);
 need(u.origin === ORIGIN && !u.username && !u.password, 'DEAL_SOURCE_ORIGIN_REJECTED');
 const controller = new AbortController();
 const timer = setTimeout(() => controller.abort(), 25000);
 try {
  let response;
  try {
   response = await fetchImpl(u.href, {method: 'GET', headers: {Authorization: 'token ' + token, Accept: 'application/json'}, redirect: 'manual', signal: controller.signal});
  } catch (err) {
   if (controller.signal.aborted || err?.name === 'AbortError') throw Error('DEAL_SOURCE_TIMEOUT');
   throw err;
  }
  if (response.status === 403) throw Error('DEAL_SOURCE_FORBIDDEN_403');
  if (response.status === 429) { const wait = Number(response.headers.get('retry-after')); throw Object.assign(Error('DEAL_SOURCE_RATE_LIMITED'), {retryAfterMs: Number.isFinite(wait) && wait > 0 ? wait * 1000 : 1000}); }
  if (response.status !== 200) throw Object.assign(Error('DEAL_SOURCE_HTTP_FAILED'), {http_status: response.status});
  need(/^application\/json/i.test(response.headers.get('content-type') || ''), 'DEAL_SOURCE_CONTENT_TYPE_INVALID');
  need(!(Number(response.headers.get('content-length')) > MAX_BYTES), 'DEAL_SOURCE_MAX_BYTES');
  const text = await response.text();
  need(new TextEncoder().encode(text).length <= MAX_BYTES, 'DEAL_SOURCE_MAX_BYTES');
  return {text, observed_at: new Date(now()).toISOString()};
 } finally { clearTimeout(timer); }
}

export const MIN_PARTIAL_PAGES = 10;
// 14/11: AccessTrade rate-limits back-to-back paging (429, Retry-After 1). A real crawl (execute) spaces its pages by paceMs; tests with fake fetches pass 0.
export async function fetchDealPages(token, {domain, fetchImpl, now, maxPages = DEFAULT_MAX_PAGES, startPage = 1, paceMs = 0, extraWaits = [], sleep = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
 const pages = [], seen = new Set();
 let missing = null;
 let stop = 'PAGE_CAP_REACHED';
 for (let page = startPage; page < startPage + maxPages; page++) {
  if (paceMs > 0 && page > startPage) await sleep(paceMs);
  const url = ORIGIN + '/v1/datafeeds?domain=' + domain + '&limit=' + LIMIT + '&page=' + page;
  let x;
  try { x = await rawGet(url, token, fetchImpl, now, {extraWaits, sleep}); }
  catch (error) {
   // A rate limit or timeout that outlasts every wait ends the pass, but the pages already read are kept (a rotating crawl is partial by design) and the stop is explicit; with fewer than MIN_PARTIAL_PAGES nothing is kept.
   if ((error?.http_status === 429 || error?.message === 'DEAL_SOURCE_TIMEOUT') && pages.length >= MIN_PARTIAL_PAGES) { stop = 'RATE_LIMITED_PARTIAL'; missing = {from_page: page, pages_kept: pages.length}; break; }
   throw error;
  }
  // Other sources keep their partial crawl; Tiki must fail closed on API drift.
  let body;
  try { body = JSON.parse(x.text.replace(/"(?:\\.|[^"\\])*"|:\s*NaN\b/g, token => token.startsWith('"') ? token : ': null')); } catch {
   if (domain === 'tiki.vn') throw Error('DEAL_SOURCE_JSON_INVALID');
   continue;
  }
  if (domain === 'tiki.vn') need(body?.data?.success !== false, 'ENVELOPE_REJECTED');
  const e = envelope(body);
  need(e.rows.length <= LIMIT, 'PROVIDER_PAGE_LIMIT_VIOLATION');
  const signature = JSON.stringify(e.rows.map(r => r?.product_id));
  if (seen.has(signature)) { stop = 'REPEATED_PAGE'; break; }
  seen.add(signature);
  pages.push({page, rows: e.rows, evidence: {endpoint: url, observed_at: x.observed_at}, provider_count: e.count});
  if (e.rows.length < LIMIT) { stop = 'SHORT_PAGE'; break; }
  if (Number.isSafeInteger(e.count) && page * LIMIT >= e.count) { stop = 'PROVIDER_COUNT_REACHED'; break; }
 }
 return {pages, stop, ...(missing ? {missing} : {})};
}

function money(value) {
 const number = Number(value);
 return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// Real fields, confirmed 31/10: `price` is the ORIGINAL listing price, `discount`
// is the price actually paid, `discount_rate` is a 0–1 fraction (not 0–100).
// A deal only when price, an AccessTrade-issued affiliate link pointed at the
// right storefront, and a real discount (not an equal, zero or guessed price)
// all hold at once.
export function parseDealRow(x, domain, approvedCategories, now, referenceOnly = false) {
 if (!x || typeof x !== 'object' || x.domain !== domain) return {held: 'DOMAIN_MISMATCH'};
 // Nullable Tiki metadata is supported; objects/arrays are schema drift, not
 // numeric prices or display text. Number([350000]) would otherwise pass.
 if (domain === 'tiki.vn' && (typeof x.name !== 'string' ||
  ['price', 'discount', 'discount_rate', 'status_discount'].some(key =>
   x[key] != null && !['number', 'string'].includes(typeof x[key]) &&
   !(key === 'status_discount' && typeof x[key] === 'boolean')))) return {held: 'TIKI_PAYLOAD_INVALID'};
 const safety = legalAndBrandSafetyGate({...x, name: decodeFeedText(x.name), observedPrice: money(x.discount)}, {now});
 if (!safety.eligible) return {held: safety.reason};
 x = safety.record;
 const product_id = String(x.product_id ?? '');
 if (!product_id) return {held: 'PRODUCT_ID_REQUIRED'};
 const decodedName = decodeFeedText(x.name);
 if (/[<>]/.test(decodedName)) return {held: 'NAME_HAS_MARKUP'};
 const name = plain(decodedName);
 if (!name) return {held: 'TITLE_REQUIRED'};
 // No used-condition column exists in deal_feed; reject instead of silently
 // presenting these products as new, on every storefront.
 if (hasNameTerm(name, USED_NAME_TERMS)) return {held: 'USED_PRODUCT'};
 if ((ALL_CATEGORY_DOMAINS.includes(domain) || domain === 'lazada.vn') && excludedName(name)) return {held: 'EXCLUDED_PRODUCT'};
 if (domain === 'lazada.vn' && hasNameTerm(name, LAZADA_EXTRA_EXCLUDED_TERMS)) return {held: 'EXCLUDED_PRODUCT'};
 if (!isJaytVertical(domain, x.cate, approvedCategories)) return {held: 'NOT_A_JAYT_VERTICAL'};
 // Tiki's nullable metadata is not an explicit inactive flag. Eligibility still
 // requires both observed prices below; never reconstruct a missing price.
 const missingTikiField = value => domain === 'tiki.vn' && (value == null || typeof value === 'string' && value.trim() === '');
 if (!referenceOnly && !missingTikiField(x.status_discount) && Number(x.status_discount) === 0) return {held: 'DEAL_STATUS_INACTIVE'};
 const listing_price_vnd = money(x.price), price_vnd = referenceOnly && (x.discount === 0 || x.discount === '0') ? listing_price_vnd : money(x.discount);
 if (listing_price_vnd === null) return {held: 'PRICE_INVALID'};
 // Shopee rows with discount=0 (seen 50/50 on 31/10) carry rate=1 from the
 // source; that is "no sale price published", never a literal 100% off.
 if (price_vnd === null) return {held: 'NO_SALE_PRICE'};
 if (!referenceOnly && price_vnd >= listing_price_vnd) return {held: 'DISCOUNT_RATE_MISSING'}; // equal price is not a discount
 if (price_vnd > listing_price_vnd) return {held: 'DISCOUNT_RATE_INVALID'};
 const discountPercent = (listing_price_vnd - price_vnd) / listing_price_vnd * 100;
 const computed = Math.round(discountPercent);
 if (!referenceOnly) {
  if (computed <= 0 || computed > 100) return {held: 'DISCOUNT_RATE_INVALID'};
  // A missing redundant rate can be derived from this row's two real prices.
  // A supplied contradictory/invalid rate remains held, on every source.
  const providedFraction = missingTikiField(x.discount_rate) ? discountPercent / 100 : Number(x.discount_rate);
  if (!Number.isFinite(providedFraction) || providedFraction <= 0) return {held: 'DISCOUNT_RATE_MISSING'};
  const provided = Math.round(providedFraction * 100);
  if (provided <= 0 || provided > 100) return {held: 'DISCOUNT_RATE_INVALID'};
  if (Math.abs(provided - computed) > 1) return {held: 'DISCOUNT_RATE_MISMATCH'};
  // All-category sources must reach 30%, without rounding 29.x up to the threshold.
  if ((ALL_CATEGORY_DOMAINS.includes(domain) ? discountPercent : computed) < DOMAIN_POLICIES[domain].minDiscountRate) return {held: 'DISCOUNT_BELOW_THRESHOLD'};
 }
 const updatedMs = parseSourceUpdatedAt(x.update_time);
 if (updatedMs === null) return {held: 'SOURCE_UPDATED_AT_INVALID'};
 if (updatedMs > now) return {held: 'SOURCE_UPDATED_AT_FUTURE'};
 if (now - updatedMs > MAX_SOURCE_AGE_MS) return {held: 'SOURCE_STALE'};
 if (typeof x.aff_link !== 'string') return {held: 'AFFILIATE_LINK_INVALID'};
 let aff;
 try { aff = new URL(x.aff_link); } catch { return {held: 'AFFILIATE_LINK_INVALID'}; }
 // Same shape as src/normalize.js route(): https, no user/pass/port, the
 // deep_link/<id> or deep_link/<id>/<id> path (real datafeed rows use the
 // single-id form, 31/10), exactly one url= param, and its destination
 // itself https with no user/pass/port and the row's own storefront host.
 if (aff.protocol !== 'https:' || aff.username || aff.password || aff.port || aff.hostname !== 'go.isclix.com') return {held: 'AFFILIATE_LINK_INVALID'};
 if (!/^\/deep_link\/[0-9a-z]+(?:\/\d+)?$/i.test(aff.pathname)) return {held: 'AFFILIATE_LINK_INVALID'};
 if (aff.searchParams.getAll('url').length !== 1 || [...aff.searchParams.keys()].some(k => k !== 'url')) return {held: 'AFFILIATE_LINK_INVALID'};
 let dest;
 try { dest = new URL(aff.searchParams.get('url')); } catch { return {held: 'AFFILIATE_LINK_INVALID'}; }
 if (dest.protocol !== 'https:' || dest.username || dest.password || dest.port) return {held: 'AFFILIATE_LINK_INVALID'};
 if (!HOSTS[domain]?.includes(dest.hostname)) return {held: 'AFFILIATE_LINK_INVALID'};
 const campaign = aff.pathname.split('/')[3];
 if (campaign && campaign !== CAMPAIGN_IDS[domain]) return {held: 'AFFILIATE_CAMPAIGN_MISMATCH'};
 // Add the campaign only to JayT-issued links; foreign ownership stays held by the guard.
 if (aff.pathname.split('/')[2] === permissions.publisherId) aff.pathname = '/deep_link/' + permissions.publisherId + '/' + CAMPAIGN_IDS[domain];
 let image = null;
 if (typeof x.image === 'string') {
  try { const i = new URL(x.image); if (i.protocol === 'https:' && !i.username && !i.password && !i.port) image = i.href; } catch {}
 }
 if ((ALL_CATEGORY_DOMAINS.includes(domain) || domain === 'lazada.vn') && !image) return {held: 'IMAGE_REQUIRED'};
 return {
  record: {
   ...readIdentity(x,dest.href,price_vnd,new Date(now).toISOString()),
   ...partnerOfferFields(x, dest.href),
   // Keep source evidence for the selector's repeated brand-safety check.
   ...Object.fromEntries(['is_mall', 'isMall', 'is_official', 'isOfficial', 'is_official_shop',
    'brand', 'model', 'model_id', 'officialPriceEvidence'].filter(key => x[key] !== undefined).map(key => [key, x[key]])),
   ...(x.shop && typeof x.shop === 'object' ? {shop: Object.fromEntries(['is_mall', 'is_official']
    .filter(key => x.shop[key] !== undefined).map(key => [key, x.shop[key]]))} : {}),
   domain, product_id, merchant: typeof x.merchant === 'string' ? plain(decodeFeedText(x.merchant)) || null : null, name,
   category: plain(x.cate) || null, price_vnd, listing_price_vnd: referenceOnly ? price_vnd : listing_price_vnd, discount_rate: referenceOnly ? null : computed,
   campaign: typeof x.campaign === 'string' ? plain(x.campaign) || null : null, promotion: plain(x.promotion) || null,
   ...ratingFields(x, domain === 'cellphones.com.vn' ? 'cellphones' : domain === 'tiki.vn' ? 'tiki' : domain === 'shopee.vn' ? 'shopee' : 'lazada',
    {sourceUrl: dest.href, productUrl: dest.href, observedAt: new Date(updatedMs).toISOString(), provider: 'ACCESSTRADE_DATAFEED'}),
   image, affiliate_url: aff.href, source_updated_at: new Date(updatedMs).toISOString(),
   observed_at: new Date(now).toISOString(),
   ...feedPriceEvidence({listing: referenceOnly ? null : listing_price_vnd, sale: price_vnd,
    observedAt: new Date(now).toISOString(), sourceUpdatedAt: new Date(updatedMs).toISOString(),
    sourceUrl: aff.href, sourceKind: 'ACCESSTRADE_DATAFEED'})
  }
 };
}

// 14/11: a crawl that rotates its start page sees a different density of deals each window (35 vs 150 selected), so "half of the best of the last 7 runs" held a healthy run.
// With >= 3 earlier windows of the SAME job the check compares to their MEDIAN and enforces the absolute floor; with fewer it keeps the old rule (half of the best earlier run) unless the selection reaches the floor. 0 rows always fails.
export const SELECTED_FLOOR = 10;
// rotating: the run reads a window other than the first pages (startPage > 1); its density cannot be compared with earlier windows, so only the absolute floor applies.
export function selectedRowsOk(selected, recentSelected, {rotating = false} = {}) {
 if (!Number.isSafeInteger(selected) || selected < 1) return false;
 if (rotating) return selected >= SELECTED_FLOOR;
 const history = (recentSelected ?? []).filter(Number.isSafeInteger).sort((a, b) => a - b);
 // Fewer than 3 earlier windows: a real-size selection (>= floor) passes, small feeds keep the old half-of-best rule.
 if (history.length < 3) return history.length === 0 || selected >= SELECTED_FLOOR || selected * 2 >= history[history.length - 1];
 const median = history.length % 2 ? history[(history.length - 1) / 2] : (history[history.length / 2 - 1] + history[history.length / 2]) / 2;
 // The absolute floor guards real crawls (median >= 2 x floor); tiny feeds are covered by the half-of-median rule alone.
 return selected * 2 >= median && !(selected < SELECTED_FLOOR && median >= 2 * SELECTED_FLOOR);
}
// 01/12: dem ly do bi giu theo luot ({ly do: so dong}), khong lo du lieu san pham.
export function countHeldReasons(held = []) {
 const counts = {};
 for (const row of held) { const reason = row?.reason || 'UNKNOWN'; counts[reason] = (counts[reason] ?? 0) + 1; }
 return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]));
}
export function collectDeals(pages, {domain, approvedCategories = [], previousRows, now}) {
 need(Array.isArray(pages) && pages.length > 0, 'DEAL_EMPTY');
 need(Number.isSafeInteger(previousRows) && previousRows > 0, 'PREVIOUS_ROWS_INVALID');
 const seen = new Set(), records = [], references = [], held = [], duplicates = [], referenceHeld = [];
 const cellphones = domain === 'cellphones.com.vn';
 let total = 0, structured = 0;
 for (const p of pages) {
  for (const x of p.rows) {
   total++;
   if (x && x.domain === domain && String(x.product_id ?? '').trim() && typeof x.name === 'string' && x.name.trim()
    && money(x.price) !== null && ['number', 'string'].includes(typeof x.discount) && String(x.discount).trim() !== '' && Number.isSafeInteger(Number(x.discount)) && Number(x.discount) >= 0
    && typeof x.aff_link === 'string' && parseSourceUpdatedAt(x.update_time) !== null) structured++;
   const id = String(x?.product_id ?? '');
   if (!id) { held.push({id: null, reason: 'MISSING_ID'}); continue; }
   const key = domain + '|' + id;
   if (seen.has(key)) { duplicates.push({id, reason: 'DUPLICATE_ID'}); continue; }
   seen.add(key);
   const q = parseDealRow(x, domain, approvedCategories, now);
   if (q.held) {
    held.push({id, reason: q.held});
    if (cellphones && ['DEAL_STATUS_INACTIVE', 'NO_SALE_PRICE', 'DISCOUNT_RATE_MISSING', 'DISCOUNT_BELOW_THRESHOLD'].includes(q.held)) {
     const reference = parseDealRow(x, domain, approvedCategories, now, true);
     if (reference.record) references.push({...reference.record, specs: parseSpecs(x.name, x.desc)});
     else referenceHeld.push({reason: reference.held});
    }
   }
   else records.push(cellphones ? {...q.record, specs: parseSpecs(x.name, x.desc)} : q.record);
   need(records.length + references.length <= Math.min(MAX_SELECTED, DOMAIN_POLICIES[domain].maxSelected), 'DEAL_SELECTION_OVERFLOW');
  }
 }
 need(total > 0, 'DEAL_EMPTY');
 if (cellphones) need(structured * 10 >= total, 'DEAL_SOURCE_STRUCTURE_BELOW_TENTH');
 need(total * 2 >= previousRows, 'DEAL_ROWS_BELOW_HALF');
 // Preserve rejection counts when no usable deal or reference survives; the generic error alone
 // cannot distinguish missing prices, inactive deals or invalid affiliate links.
 if ((domain === 'tiki.vn' || cellphones) && !records.length && !references.length) throw Object.assign(Error('DEAL_NO_SELECTION'), {
  selection: {total_rows: total, structured_rows: structured, held: held.length,
   held_reasons: countHeldReasons(held), duplicates: duplicates.length,
   ...(cellphones ? {selection_stage: 'SOURCE_FILTER', reference_held_reasons: countHeldReasons(referenceHeld)} : {})}});
 need(records.length > 0 || references.length > 0, 'DEAL_NO_SELECTION');
 return {records, references, held, duplicates, total_rows: total, structured_rows: structured, observed_at: pages[0].evidence.observed_at};
}

// CellphoneS catalog prices are independent of deal eligibility. Use the existing
// delta upserts instead of the legacy staging trigger's selected-count fuse.
async function publishCellphones(feed, options, {query, env, stateDir, now}) {
 const rows = [...feed.records.map(r => ({...r, is_deal: true})), ...feed.references.map(r => ({...r, is_deal: false}))]
  .map(r => ({...r, source_kind: 'ACCESSTRADE_DATAFEED', source_url: r.affiliate_url}));
 let delta;
 // Keep failure context local to CellphoneS; never log SQL, params or API bodies.
 let phase = 'BASELINE_READ', statements = 0, requestBytes = 0, parameterCount = 0;
 const executeQuery = query;
 query = async (sql, params = []) => {
  statements++;
  requestBytes = Buffer.byteLength(JSON.stringify({sql, params}));
  parameterCount = params.length;
  return executeQuery(sql, params, phase);
 };
 try {
  // Production can still use the legacy deal schema. Never create or migrate
  // tables from a feed job, and do not swallow errors in an existing catalog.
  phase = 'SCHEMA_READ';
  const tables = options.execute ? (await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('catalog_items', 'price_observations') LIMIT 2")).results.map(r => r.name) : ['catalog_items', 'price_observations'];
  const hasCatalog = tables.includes('catalog_items');
  const hasObservations = hasCatalog && tables.includes('price_observations');
  // Schema changes must replay rows even when the source content is unchanged.
  const scope = (env.CLOUDFLARE_DATABASE_ID || '') + (hasObservations ? '' : hasCatalog ? ':catalog-only' : ':legacy-deals');
  delta = await openLocalDelta({jobName: 'catalog-cellphones.com.vn', scope, records: rows, stateDir, dryRun: !options.execute, retainMissing: true,
   // The catalog payload carries more than the deal_feed columns, so only the legacy schema uses the narrow hash.
   ...(hasCatalog ? {} : {hashFor: dealRowHash, sourceRefreshMs: DEAL_SOURCE_REFRESH_MS})});
  phase = 'BASELINE_READ';
  const summary = {total_rows: feed.total_rows, structured_rows: feed.structured_rows, records: feed.records.length, reference_records: feed.references.length, held: feed.held.length, duplicates: feed.duplicates.length, observed_at: feed.observed_at, changed_records: delta.changed.length};
  if (!options.execute) return {status: 'DRY_RUN', ...summary, writes: 0};
  if (!hasCatalog) {
   summary.reference_records = 0;
   summary.held += feed.references.length;
   summary.storage = 'LEGACY_DEAL_FEED';
  }
  const recent = delta.recent ?? (await query('SELECT total_rows, selected_rows FROM deal_feed_runs WHERE domain = ? ORDER BY rowid DESC LIMIT 7', [options.domain])).results;
  need(feed.total_rows >= (options.previousRows ?? 1), 'DEAL_BELOW_BASELINE');
  if (recent.length) need(feed.total_rows * 2 >= Math.max(...recent.map(r => r.total_rows)), 'DEAL_ROWS_BELOW_HALF');
  else need(rows.length >= (options.minFirstRun ?? MIN_FIRST_RUN_SELECTED_ROWS), 'DEAL_FIRST_RUN_TOO_SMALL');
  const runId = randomUUID();
  const rejected = new Set();
  for (const row of delta.changed) {
   if (hasCatalog) {
   phase = 'CATALOG_UPSERT';
   const id = 'cellphones:' + row.product_id, specs = row.specs ?? parseSpecs(row.name);
   const payload = {...(row.rating_avg === undefined ? {} : {rating_avg: row.rating_avg, rating: row.rating_avg}),
    ...(row.review_count === undefined ? {} : {review_count: row.review_count, reviewCount: row.review_count}), id, name: row.name, priceVnd: row.price_vnd, observedAt: row.observed_at, sourceUpdatedAt: row.source_updated_at,
    salePrice: row.salePrice, listingPrice: row.listingPrice, discountEvidence: row.discountEvidence,
    discountEvidenceState: row.discountEvidenceState,
    priceSource: {provider: 'ACCESSTRADE_DATAFEED', source_url: row.affiliate_url, source_updated_at: row.source_updated_at},
    affiliateUrl: row.affiliate_url, sourceUrl: row.affiliate_url, affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED', referenceOnly: !row.is_deal,
    priceScope: row.is_deal ? 'PARTNER_FEED_DEAL' : 'PARTNER_FEED_REFERENCE', specs};
   try {
   await query(`INSERT INTO catalog_items (id, platform, category, name, status, price_vnd, listing_price_vnd, image, affiliate_url, source_url, observed_at, updated_at, pdp_payload_json, specs_json)
    VALUES (?, 'cellphones', ?, ?, 'PUBLISHED', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET category = excluded.category, name = excluded.name, status = excluded.status,
    price_vnd = excluded.price_vnd, listing_price_vnd = excluded.listing_price_vnd, image = excluded.image,
    affiliate_url = excluded.affiliate_url, source_url = excluded.source_url, observed_at = excluded.observed_at,
    updated_at = excluded.updated_at, pdp_payload_json = excluded.pdp_payload_json, specs_json = excluded.specs_json`,
   [id, row.category, row.name, row.price_vnd, row.is_deal ? row.listing_price_vnd : null, row.image, row.affiliate_url, row.affiliate_url, row.observed_at, iso(now()), JSON.stringify(payload), JSON.stringify(specs)]);
   await executeQuery.flush?.();
   } catch (error) {
    if (cellphonesD1Diagnostics(error).d1_message !== 'D1_RECORD_INVALID') throw error;
    rejected.add(row); delta.reject(row); summary.held++; continue;
   }
   }
   if (!row.is_deal) {
    phase = 'DEAL_REMOVE';
    await query('DELETE FROM deal_feed WHERE domain = ? AND product_id = ?', [row.domain, row.product_id]);
    await executeQuery.flush?.();
   }
  }
  delta.changed = delta.changed.filter(row => !rejected.has(row));
  delta.prices = delta.prices.filter(row => !rejected.has(row));
  summary.changed_records = delta.changed.length;
  summary.records -= [...rejected].filter(row => row.is_deal).length;
  summary.reference_records -= [...rejected].filter(row => !row.is_deal).length;
  need((hasCatalog ? summary.records + summary.reference_records : rows.length) > 0, 'DEAL_NO_SELECTION');
  phase = 'DEAL_DELTA';
  await publishFeedDelta({...delta, changed: delta.changed.filter(r => r.is_deal)}, query, {kind: 'deal', runId});
  phase = 'PRICE_OBSERVATION';
  if (hasObservations) for (const statement of priceObservationStatements(delta, r => 'cellphones:' + r.product_id)) await query(statement.sql, statement.params);
  await executeQuery.flush?.();
  await delta.commit([{total_rows: feed.total_rows, selected_rows: summary.records + summary.reference_records}, ...recent], runId);
  return {status: 'PUBLISHED', ...summary};
 } catch (error) {
  if (error?.message !== 'D1_REQUEST_FAILED') throw error;
  return {status: 'HELD', reason: 'D1_REQUEST_FAILED', records: 0, ...d1Diagnostics(error),
   d1_phase: phase, d1_statements: statements, d1_request_bytes: requestBytes, d1_parameter_count: parameterCount, ...cellphonesD1Diagnostics(error)};
 } finally { await delta?.close(); }
}

export async function verifyTikiDeals(feed, {fetchImpl, now} = {}) {
 const ranked = [...feed.records].sort((a, b) =>
  (1 - b.price_vnd / b.listing_price_vnd) - (1 - a.price_vnd / a.listing_price_vnd));
 const stats = {limit: TIKI_PRICE_CHECK_LIMIT, calls: 0, checked: 0, matched: 0, held: 0,
  unchecked: Math.max(0, ranked.length - TIKI_PRICE_CHECK_LIMIT), reasons: {}, results: []};
 const rejected = new Set(), cache = new Map();
 const selected = ranked.slice(0, TIKI_PRICE_CHECK_LIMIT), prices = [];
 let cursor = 0;
 await Promise.all(Array.from({length: Math.min(6, selected.length)}, async () => {
 while (cursor < selected.length) {
  const index = cursor++, record = selected[index];
  let key;
  try { key = tikiDealProductApi(record).url; } catch { key = record.affiliate_url; }
  if (!cache.has(key)) cache.set(key, collectTikiDealPrice(record, {now, fetchImpl: (...args) => {
   stats.calls++;
   return (fetchImpl || globalThis.fetch)(...args);
  }}));
  prices[index] = await cache.get(key);
 }
 }));
 for (const [index, record] of selected.entries()) {
  const price = prices[index];
  const reason = price.reason || (Math.abs(record.price_vnd - price.price_vnd) / price.price_vnd > 0.05 ? 'TIKI_PRICE_MISMATCH' : null);
  stats.checked++;
  const {meta, ...priceResult} = price;
  stats.results.push({id: record.product_id, ...priceResult, reason});
  if (reason) {
   rejected.add(record.product_id);
   feed.held.push({id: record.product_id, reason});
   stats.held++;
   stats.reasons[reason] = (stats.reasons[reason] || 0) + 1;
  } else {
   stats.matched++;
   for (const key of ['rating_avg', 'rating', 'review_count', 'reviewCount', 'rating_count', 'sold']) {
    delete record[key];
    if (record.marketplaceEvidence) delete record.marketplaceEvidence[key];
    if (record.fieldEvidence) for (const prefix of ['', 'marketplaceEvidence.']) delete record.fieldEvidence[prefix + key];
   }
   if (meta && Object.keys(meta).length) Object.assign(record, {...meta,
    marketplaceEvidence: {...record.marketplaceEvidence, ...meta.marketplaceEvidence},
    fieldEvidence: {...record.fieldEvidence, ...meta.fieldEvidence}});
  }
 }
 feed.records = feed.records.filter(record => !rejected.has(record.product_id));
 return stats;
}

function* batches(items) {
 let batch = [], bytes = 2;
 for (const item of items) {
  const size = Buffer.byteLength(JSON.stringify(item)) + 1;
  need(size <= 48000, 'DEAL_ITEM_TOO_LARGE');
  if (batch.length && (batch.length >= 100 || bytes + size > 48000)) { yield batch; batch = []; bytes = 2; }
  batch.push(item); bytes += size;
 }
 if (batch.length) yield batch;
}

// Match only a single publisher id; already repaired or mismatched two-id links
// are untouched. The suffix (including the encoded destination) is never rebuilt.
const REPAIR_WHERE = `domain = 'cellphones.com.vn'
 AND affiliate_url GLOB 'https://go.isclix.com/deep_link/*?url=*'
 AND instr(affiliate_url, '?') > length('https://go.isclix.com/deep_link/') + 1
 AND substr(affiliate_url, length('https://go.isclix.com/deep_link/') + 1,
  instr(affiliate_url, '?') - length('https://go.isclix.com/deep_link/') - 1) NOT GLOB '*[^0-9a-zA-Z]*'
 AND substr(affiliate_url, instr(affiliate_url, '?'), 5) = '?url='`;
export const REPAIR_LINKS_SQL = `UPDATE deal_feed SET affiliate_url =
 substr(affiliate_url, 1, instr(affiliate_url, '?') - 1) || '/6259155740535091857' || substr(affiliate_url, instr(affiliate_url, '?'))
 WHERE ${REPAIR_WHERE}`;

export async function repairLinks(options, query) {
 need(options.domain === 'cellphones.com.vn', 'DOMAIN_NOT_ALLOWED');
 if (options.execute) {
  const result = await query(REPAIR_LINKS_SQL, []);
  return {status: 'REPAIRED', domain: options.domain, changed_rows: result.meta.changes};
 }
 const result = await query(`SELECT COUNT(*) AS count, MIN(affiliate_url) AS sample FROM deal_feed WHERE ${REPAIR_WHERE} LIMIT 1`, []);
 const {count, sample} = result.results[0];
 const sample_link = sample ? sample.replace('?url=', '/6259155740535091857?url=') : null;
 return {status: 'DRY_RUN', domain: options.domain, would_change: count, sample_link, writes: 0};
}

// A candidate must inspect the same 20-page window the feed job just observed.
// Only the seven starts emitted by vong-du-lieu-cloud are legal here.
export function cellphonesWindow(value) {
 if (value === undefined || value === '') return 1;
 need(typeof value === 'string' && /^(?:1|21|41|61|81|101|121)$/.test(value), 'CELLPHONES_WINDOW_INVALID');
 return Number(value);
}

export async function runDealJob(options, dependencies = {}) {
 const result = await runDealSourceJob(options, dependencies);
 if (options.domain !== 'tiki.vn') return result;
 const failed = result.status === 'HELD';
 const output_contract = result.output_contract ?? tikiSourceOutput(result.records, {failed, median: dependencies.sourceMedian ?? 282});
 if (!failed) return {...result, output_contract, exit_code: 0};
 // The existing writer and snapshot merge retain the last accepted partition on
 // HELD. Count only still-fresh persisted records; never renew their timestamps.
 let retained_records = 0;
 try {
  const now = (dependencies.now ?? Date.now)();
  const query = dependencies.query ?? (options.execute && !options.feedFile ? d1Client(dependencies.env ?? process.env, dependencies.fetchImpl) : null);
  if (query) {
    const retained = await query('SELECT COUNT(*) AS retained_records FROM deal_feed WHERE domain = ? AND source_updated_at > ? AND source_updated_at <= ? AND observed_at >= ? AND observed_at <= ?',
     ['tiki.vn', iso(now - MAX_SOURCE_AGE_MS), iso(now), iso(now - 6 * 3600000), iso(now)]);
   const count = retained.results?.[0]?.retained_records;
   if (Number.isSafeInteger(count) && count >= 0) retained_records = count;
  }
 } catch { /* Keep HELD even when the retained partition cannot be measured. */ }
 return {...result, records: retained_records, retained_records, output_contract,
  escalation: 'LEO_THANG', exit_code: 1};
}

async function runDealSourceJob(options, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now, env = process.env, query: injectedQuery, stateDir, d1Options, beforePublish, sourceMedian = 282} = {}) {
 let delta, feed;
 const requested_at = iso(now());
 let price_check;
 try {
  need(ALLOWED_DOMAINS.includes(options.domain), 'DOMAIN_NOT_ALLOWED');
  if (options.repairLinks) return await repairLinks(options, injectedQuery || d1Client(env, fetchImpl));
  const minFirstRun = options.minFirstRun ?? DOMAIN_POLICIES[options.domain].minFirstRun;
  const previousRows = options.previousRows ?? 1;
  const approvedCategories = options.categoriesFile ? JSON.parse(await readFile(options.categoriesFile, 'utf8')) : [];
  let pages, stop, partial = null;
  if (options.feedFile) {
   need(!options.execute, 'DEAL_FIXTURE_EXECUTE_FORBIDDEN');
   const fixture = JSON.parse(await readFile(options.feedFile, 'utf8'));
   const fetched = await fetchDealPages('fixture', {domain: options.domain, now, maxPages: 1,
    fetchImpl: async () => new Response(JSON.stringify(fixture), {headers: {'content-type': 'application/json'}})});
   pages = fetched.pages; stop = fetched.stop;
  } else if (options.pagesOverride) {
   const override = options.pagesOverride; // offline test injection, like --feed-file elsewhere
   pages = Array.isArray(override) ? override : override.pages;
   stop = Array.isArray(override) ? 'SHORT_PAGE' : override.stop;
  } else {
   const token = await readToken(options.envFile);
   const fetched = await fetchDealPages(token, {domain: options.domain, fetchImpl, now, maxPages: options.maxPages, startPage: options.startPage, paceMs: options.paceMs ?? (options.execute && !options.pagesOverride && !options.noPace ? 500 : 0), extraWaits: options.extraWaits ?? (options.execute && !options.pagesOverride ? [5000, 15000, 30000] : [])});
   pages = fetched.pages; stop = fetched.stop; partial = fetched.missing ?? null;
  }
  // REPEATED_PAGE means the loop gave up before the provider's own end or the
  // deliberate per-run cap; a deal missed that way must never look complete.
  // PAGE_CAP_REACHED is the intended Lazada-sized partial crawl, not a fault.
  need(['SHORT_PAGE', 'PROVIDER_COUNT_REACHED', 'PAGE_CAP_REACHED', 'RATE_LIMITED_PARTIAL'].includes(stop), 'DEAL_FETCH_INCOMPLETE');
  const received_at = iso(now());
  const safety = gateSafetyInput(pages.map(page => ({records: page.rows.map(row => ({...row,
   name: decodeFeedText(row?.name), observedPrice: money(row?.discount)}))})), {now: now()});
  await writeSafetyAudit(safety.audit);
  feed = collectDeals(pages, {domain: options.domain, approvedCategories, previousRows, now: now()});
  // In deal_feed, merchant is a display/shop name. The validated domain identifies
  // the channel; keep the original merchant in the records written below.
  const checkGuard = () => guardFeed([...feed.records, ...feed.references].map(r => ({...r, merchant: undefined})), {now: now()});
  let guard = checkGuard();
  if (guard.status === 'HELD') {
   const rejected = new Set(guard.held.map(row => row.index));
   const referenceOffset = feed.records.length;
   feed.records = feed.records.filter((_row, index) => !rejected.has(index));
   feed.references = feed.references.filter((_row, index) => !rejected.has(referenceOffset + index));
   feed.held.push(...guard.held);
   if (!feed.records.length && !feed.references.length) return {status: 'HELD', reason: 'AFFILIATE_AND_TRUTH_GUARD', guard, records: 0, writes: 0};
   guard = {...checkGuard(), removed: rejected.size};
  }
  if (options.domain === 'cellphones.com.vn') {
   if (options.execute) await appendFeedPriceHistory([...feed.records, ...feed.references].map(row => ({...row,
    id: 'cellphones:' + row.product_id, platform: 'cellphones', source_url: row.affiliate_url, source_kind: 'ACCESSTRADE_DATAFEED'})),
    {directory: options.historyDir, fixtureOnly: !!options.pagesOverride});
   if (options.execute) {
    const gates = await beforePublish?.({records: [...feed.records, ...feed.references], guard, total_rows: feed.total_rows});
    if (gates?.acceptedRecords) {
     const accepted = new Set(gates.acceptedRecords);
     feed.records = feed.records.filter(row => accepted.has(row));
     feed.references = feed.references.filter(row => accepted.has(row));
    }
   }
   return await publishCellphones(feed, options, {query: injectedQuery || (options.execute ? cellphonesD1(env, fetchImpl, {...d1Options, now}) : undefined), env, stateDir, now});
  }
  if (options.domain === 'tiki.vn') {
   // A feed-file run is wholly offline, including optional product verification.
   const priceFetch = options.feedFile ? async () => { throw Error('PRODUCT_FIXTURE_REQUIRED'); } : fetchImpl;
   price_check = await verifyTikiDeals(feed, {fetchImpl: priceFetch, now});
   guard = {...checkGuard(), removed: (guard.removed ?? 0) + price_check.held};
  }
  const checkOutput = () => {
   if (options.domain !== 'tiki.vn') return;
   const output_contract = tikiSourceOutput(feed.records.length, {median: sourceMedian});
   if (output_contract.status === 'HELD') throw Object.assign(Error('DEAL_OUTPUT_CONTRACT_BELOW_HALF'), {output_contract});
  };
  checkOutput();
  if (options.execute) await appendFeedPriceHistory(feed.records.map(row => ({...row,
   id: row.domain.replace(/\..*$/, '') + ':' + row.product_id, platform: row.domain.replace(/\..*$/, ''),
   source_url: row.affiliate_url, source_kind: 'ACCESSTRADE_DATAFEED'})), {directory: options.historyDir, fixtureOnly: !!options.pagesOverride});
  const verification = price_check ? {price_check} : {};
  need(feed.records.length > 0, 'DEAL_NO_SELECTION');
  const removedIds = price_check?.results.filter(row => row.reason === 'TIKI_PRICE_MISMATCH').map(row => String(row.id)) ?? [];
  if (options.execute) {
   const gates = await beforePublish?.({records: feed.records, guard, total_rows: feed.total_rows});
   if (gates?.acceptedRecords) {
    const accepted = new Set(gates.acceptedRecords);
    removedIds.push(...feed.records.filter(row => !accepted.has(row)).map(row => String(row.product_id)));
    feed.records = gates.acceptedRecords;
   }
  }
  checkOutput();
  delta = await openLocalDelta({jobName: 'deal-' + options.domain, scope: env.CLOUDFLARE_DATABASE_ID || '', records: feed.records, stateDir, dryRun: !options.execute, retainMissing: true, removedIds, hashFor: dealRowHash, sourceRefreshMs: DEAL_SOURCE_REFRESH_MS});
  if (!options.execute) return {status: 'DRY_RUN', total_rows: feed.total_rows, records: feed.records.length, held: feed.held.length, held_reasons: countHeldReasons(feed.held), duplicates: feed.duplicates.length, observed_at: feed.observed_at, writes: 0, changed_records: delta.changed.length, ...verification};
  const query = injectedQuery || d1Client(env, fetchImpl);
  // Comparing only to the single last run per domain lets a creeping decline
  // pass every time; MAX of the last 7 runs for this domain catches that.
  // previousRows is an absolute floor no run may go below.
  const recent = delta.recent ? {results: delta.recent} : await query('SELECT total_rows, selected_rows FROM deal_feed_runs WHERE domain = ? ORDER BY rowid DESC LIMIT 7', [options.domain]);
  need(feed.total_rows >= previousRows, 'DEAL_BELOW_BASELINE');
  if (recent.results.length === 0) {
   need(feed.records.length >= minFirstRun, 'DEAL_FIRST_RUN_TOO_SMALL');
  } else {
   const maxTotal = Math.max(...recent.results.map(r => r.total_rows));
   need(feed.total_rows * 2 >= maxTotal, 'DEAL_ROWS_BELOW_HALF');
   need(selectedRowsOk(feed.records.length, recent.results.map(r => r.selected_rows), {rotating: Number(options.startPage) > 1}), 'DEAL_SELECTED_ROWS_BELOW_HALF');
  }
  const runId = delta.runId || randomUUID();
  if (removedIds.length) await delta.invalidateRemoved();
  for (const id of removedIds) await query('DELETE FROM deal_feed WHERE domain = ? AND product_id = ?', [options.domain, id]);
  let batchCount = 0;
  if (delta.initial) {
   for (const batch of batches(feed.records)) {
    await query('INSERT INTO deal_feed_stage (run_id, batch_no, payload) VALUES (?, ?, ?) ON CONFLICT (run_id, batch_no) DO NOTHING', [runId, batchCount++, JSON.stringify(batch)]);
   }
   await query(`INSERT INTO deal_feed_runs (run_id, domain, requested_at, received_at, observed_at, published_at, total_rows, selected_rows, batches, baseline_rows, min_first_run)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING`, [runId, options.domain, requested_at, received_at, feed.observed_at, iso(now()), feed.total_rows, feed.records.length, batchCount, previousRows, minFirstRun]);
  } else await publishFeedDelta(delta, query, {kind: 'deal', runId});
  for (const statement of priceObservationStatements(delta)) await query(statement.sql, statement.params);
  await delta.commit([{total_rows: feed.total_rows, selected_rows: feed.records.length}, ...recent.results], runId);
  return {status: 'PUBLISHED', ...(stop === 'RATE_LIMITED_PARTIAL' ? {stop, pages_missing: partial} : {}), changed_records: delta.changed.length, removed_records: delta.removed.length, total_rows: feed.total_rows, records: feed.records.length, held: feed.held.length, held_reasons: countHeldReasons(feed.held), duplicates: feed.duplicates.length, observed_at: feed.observed_at, ...verification};
 } catch (error) {
  // Keep only aggregate selection diagnostics, including price-check removals.
  // Raw source rows and provider error text must never enter the job result.
  const selection = options.domain === 'cellphones.com.vn' && error.message === 'DEAL_NO_SELECTION' ?
   (feed ? {selection_stage: 'AFTER_FILTERS', total_rows: feed.total_rows, structured_rows: feed.structured_rows,
    held: feed.held.length, held_reasons: countHeldReasons(feed.held), duplicates: feed.duplicates.length} : error.selection ?? {}) :
   options.domain === 'tiki.vn' ? (feed ? {total_rows: feed.total_rows,
   structured_rows: feed.structured_rows, held: feed.held.length,
   held_reasons: countHeldReasons(feed.held), duplicates: feed.duplicates.length} : error.selection ?? {}) : {};
  if (/^CLOUD_(?:AFFILIATE_REDIRECT_HELD|AFFILIATE_CHECK_BUDGET_HELD|TRUTH_GUARD_HELD|HONESTY_GATE_HELD)$/.test(error.message ?? '')) return {
   status: options.domain === 'cellphones.com.vn' && error.message === 'CLOUD_AFFILIATE_REDIRECT_HELD' ? 'LOCAL_ONLY' : 'HELD',
   reason: error.message, records: 0, writes: 0, ...selection, ...diagnose(error), ...(price_check ? {price_check} : {}), ...(error.detail ? {detail: error.detail} : {})};
  // Only locally defined codes survive; transport errors can echo the token.
  const codes = /^(?:DELTA_[A-Z_]+|DEAL_(?:EMPTY|ROWS_BELOW_HALF|SELECTED_ROWS_BELOW_HALF|BELOW_BASELINE|FIRST_RUN_TOO_SMALL|STAGE_INCOMPLETE|NO_SELECTION|SELECTION_OVERFLOW|ITEM_TOO_LARGE|FETCH_INCOMPLETE|STATUS_INACTIVE|SOURCE_STRUCTURE_BELOW_TENTH|SOURCE_FORBIDDEN_403|SOURCE_HTTP_FAILED|SOURCE_TIMEOUT|SOURCE_CONTENT_TYPE_INVALID|SOURCE_MAX_BYTES|SOURCE_ORIGIN_REJECTED)|DOMAIN_NOT_ALLOWED|PREVIOUS_ROWS_INVALID|ACCESSTRADE_ENV_FILE_REQUIRED|ACCESSTRADE_API_TOKEN_MISSING|D1_CONFIG_REQUIRED|D1_REQUEST_FAILED|ENVELOPE_REJECTED|PROVIDER_PAGE_LIMIT_VIOLATION)$/;
  const known = codes.test(error?.message || '') || ['DEAL_OUTPUT_CONTRACT_BELOW_HALF', 'DEAL_SOURCE_JSON_INVALID', 'DEAL_FIXTURE_EXECUTE_FORBIDDEN'].includes(error?.message);
 return {status: 'HELD', reason: known ? error.message : 'DEAL_JOB_FAILED', records: 0, ...selection, ...(error.output_contract ? {output_contract: error.output_contract} : {}), ...(error?.http_status ? {http_status: error.http_status} : {}), ...(price_check ? {price_check} : {}), ...(known ? {} : diagnose(error))};
 }
 finally { await delta?.close(); }
}

export function argumentsFor(args) {
 const options = {};
 const flags = {'--domain': 'domain', '--previous-rows': 'previousRows', '--max-pages': 'maxPages', '--start-page': 'startPage', '--categories': 'categoriesFile', '--feed-file': 'feedFile'};
 let mode;
 for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--execute' || arg === '--dry-run') {
   need(!mode, 'ARGUMENTS_INVALID'); mode = arg; options.execute = arg === '--execute';
  } else if (arg === '--repair-links') {
   need(!options.repairLinks, 'ARGUMENTS_INVALID'); options.repairLinks = true;
  } else {
   const key = flags[arg];
   need(key && options[key] === undefined && args[i + 1] && !args[i + 1].startsWith('--'), 'ARGUMENTS_INVALID');
   options[key] = args[++i];
  }
 }
 need(options.domain, 'ARGUMENTS_INVALID');
 if (options.repairLinks) need(options.domain === 'cellphones.com.vn' &&
  Object.keys(options).every(k => ['domain', 'execute', 'repairLinks'].includes(k)), 'ARGUMENTS_INVALID');
 for (const numeric of ['previousRows', 'maxPages', 'startPage']) {
  if (options[numeric] !== undefined) {
   need(/^[1-9]\d*$/.test(options[numeric]) && Number.isSafeInteger(Number(options[numeric])), 'ARGUMENTS_INVALID');
   options[numeric] = Number(options[numeric]);
  }
 }
 return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let result;
 try {
  const options = argumentsFor(process.argv.slice(2));
  options.envFile = process.env.ACCESSTRADE_ENV_FILE; // never a CLI flag, never printed
  if (options.execute) {
   options.paceMs ??= 500;
   options.extraWaits ??= [5000, 15000, 30000];
  }
  result = await runDealJob(options);
 } catch { result = {status: 'HELD', reason: 'ARGUMENTS_INVALID', records: 0}; }
 console.log(JSON.stringify(result));
 if (result.status === 'HELD') { console.error('LEO_THANG ' + result.reason); process.exitCode = 1; }
}
