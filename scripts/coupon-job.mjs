import {legalAndBrandSafetyGate, gateSafetyInput, writeSafetyAudit} from '../lib/legal-and-brand-safety-gate.mjs';
import {diagnose} from '../lib/safe-diagnostic.mjs';
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {get, envelope} from '../src/accesstrade.js';
import {currentFeedWindow, minimum, route, windowFor} from '../src/normalize.js';
import {d1Client} from './price-feed-job.mjs';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import {contentHash, openLocalDelta, publishFeedDelta, priceObservationStatements} from '../lib/local-delta-sync.mjs';
import {normalizeVoucherConditions, voucherConditionCoverage} from '../lib/voucher-conditions.mjs';

export const ORIGIN = 'https://api.accesstrade.vn';
export const ENDPOINT = ORIGIN + '/v1/offers_informations/coupon';
export const DEFAULT_MERCHANT_ID = '4742147753565840242'; // Shopee, per V2-47 brief
// Only Shopee is approved for the existing coupon D1 publication path.
// Audit discovers all merchants; discovery never grants publication approval.
export const APPROVED_COUPON_MERCHANTS = Object.freeze(['shopee']);
export const BASELINE_ROWS = 3716; // API count on 30-31/10
export const SOURCE_MEDIAN_RECORDS = 3770; // Median observed in FEED_JOBS.log before 01/12 15:30 incident
export const MIN_FIRST_RUN_SELECTED_ROWS = 1000;
export const MAX_SELECTED = 5000;
export function couponSourceOutput(count, {failed = false, median = SOURCE_MEDIAN_RECORDS} = {}) {
 const valid = Number.isSafeInteger(count) && count >= 0;
 const validMedian = Number.isSafeInteger(median) && median > 0;
 return {
  layer: 'nguon-ma',
  status: !failed && valid && count > 0 && validMedian && count * 2 >= median ? 'PASS' : 'HELD',
  median_records: validMedian ? median : null,
  minimum_records: validMedian ? Math.ceil(median / 2) : null,
  observed_records: valid ? count : null
 };
}
function safeCount(value) {
 if (Number.isSafeInteger(value) && value >= 0) return value;
 if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
  const n = Number(value.trim());
  if (Number.isSafeInteger(n) && n >= 0) return n;
 }
 return null;
}
function countHeldReasons(held = []) {
 const counts = {};
 for (const item of held) {
  const reasons = Array.isArray(item?.reasons) && item.reasons.length ? item.reasons : [item?.reason ?? 'UNKNOWN'];
  for (const reason of reasons) counts[reason] = (counts[reason] ?? 0) + 1;
 }
 return counts;
}
export function parseCouponEnvelope(parsed) {
 if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.success === false || parsed.data?.success === false) {
  throw Error('ENVELOPE_REJECTED');
 }
 const container = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data) ? parsed.data : parsed;
 const count = container.count ?? container.total ?? container.total_count ?? parsed.count ?? parsed.total ?? parsed.total_count ?? null;
 try {
  const base = envelope(parsed);
  // Legacy data.data rows also arrive with the newer total/total_count keys.
  return {rows: base.rows, count: safeCount(count)};
 } catch (error) {
  if (error?.message !== 'ENVELOPE_REJECTED') throw error;
 }
 const rows = [container.items, container.list, container.rows, container.coupons, container.records, container.results].find(Array.isArray);
 if (!rows) throw Error('ENVELOPE_REJECTED');
 return {rows, count: safeCount(count)};
}
const LIMIT = 50, MAX_PAGES = 200; // the feed reached 5,274 rows on 01/11 and 7,290 on 20/11 (146 pages): 140 pages cut it, every run was HELD COUPON_FETCH_INCOMPLETE and the voucher shelf went empty
function need(condition, code) { if (!condition) throw Error(code); }
const iso = value => new Date(value).toISOString();
// An unclosed "<tag" (no closing >) would otherwise survive the first pass.
function plain(v) { return String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 12000); }

function titleDiscount(title) {
 const empty = {value: null, percentage: null};
 const matches = [...title.matchAll(/giảm\s+([\d.,]+)\s*(vnđ|vnd|đ|₫|k|nghìn|triệu|%)(?![\p{L}\d])/giu)];
 if (matches.length !== 1) return empty;
 const [, amount, unit] = matches[0];
 // Only whole amounts and consistently grouped thousands are unambiguous.
 if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\.\d{3})+)$/.test(amount)) return empty;
 const n = Number(amount.replace(/[.,]/g, '')), u = unit.toLowerCase();
 if (u === '%') return /^\d+$/.test(amount) && n > 0 && n <= 100 ? {...empty, percentage: n} : empty;
 const value = n * (u === 'k' || u === 'nghìn' ? 1000 : u === 'triệu' ? 1000000 : 1);
 return Number.isSafeInteger(value) && value > 0 ? {...empty, value} : empty;
}

// Token never touches argv, logs or the repo: it lives in a file named by the
// ACCESSTRADE_ENV_FILE variable, one line "ACCESSTRADE_API_TOKEN=...".
export async function readToken(envFile) {
 need(typeof envFile === 'string' && envFile.length > 0, 'ACCESSTRADE_ENV_FILE_REQUIRED');
 const text = await readFile(envFile, 'utf8');
 const name = ['ACCESSTRADE', 'API', 'TOKEN'].join('_'), prefix = name + '=';
 const line = text.split(/\r?\n/).find(l => l.startsWith(prefix));
 const token = line ? line.slice(prefix.length).trim() : '';
 need(token.length > 0, 'ACCESSTRADE_API_TOKEN_MISSING');
 return token;
}

// Same pagination contract as src/accesstrade.js's Tiki collector. Publication
// scopes by merchant id; the read-only audit omits that filter.
// Resume support for long, flaky pagination: pages already fetched in the last PAGE_CACHE_HOURS are reused without a request,
// so a run that dies at page N leaves pages 1..N-1 for the next run (no D1 involved, one JSON file).
const PAGE_CACHE_HOURS = 6;
export async function openPageCache(file, {now = Date.now} = {}) {
 let stored = {};
 try { stored = JSON.parse(await readFile(file, 'utf8')); } catch { /* A missing or corrupt cache just means a fresh start. */ }
 const pages = new Map(), limit = now() - PAGE_CACHE_HOURS * 3600000;
 for (const [page, entry] of Object.entries(stored.pages ?? {})) {
  const at = Date.parse(entry?.observed_at);
  if (/^[1-9]\d*$/.test(page) && typeof entry?.text === 'string' && Number.isFinite(at) && at >= limit && at <= now()) pages.set(Number(page), entry);
 }
 return {get: page => pages.get(page), set: (page, entry) => { pages.set(page, {text: entry.text, observed_at: entry.observed_at}); },
  size: () => pages.size, clear: () => pages.clear(),
  async flush() {
   await mkdir(dirname(file), {recursive: true});
   await writeFile(file + '.tmp', JSON.stringify({schema: 'jayt-coupon-page-cache-v1', pages: Object.fromEntries(pages)}));
   await rename(file + '.tmp', file);
  }};
}
// Root cause 12/11 (Shopee 137 pages, unique 6260-6369 of 6831-6854): the provider pages by OFFSET over a feed that changes while we read it (replicas answer with counts 6874 vs 6882,
// 146 ms cached vs 3 s fresh), so concurrent waves overlap/skip rows: the pass ends on a legitimate short last page but ~7% of ids never arrived. Remedy: after a deficient pass, repair passes
// one page at a time (WAVE 1, no cache, growing pause) merge only the NEW ids by union; publication still needs the unchanged completeness gate (98% of the provider count).
export const REPAIR_PASSES = 3;
export async function fetchCouponPagesComplete(token, opts) {
 const progress = opts.progress ?? {}, waitImpl = opts.waitImpl ?? wait, clock = typeof opts.clock === 'function' ? opts.clock : Date.now; // đồng hồ đo riêng, không tiêu nhịp now() của nguồn
 const t0 = clock();
 const first = await fetchCouponPages(token, {...opts, progress});
 const firstPassMs = Math.max(1, clock() - t0);
 const pages = [], ids = new Set();
 for (const p of first.pages) { const rows = p.rows.filter(r => { const id = String(r?.id ?? ''); if (!id || ids.has(id)) return false; ids.add(id); return true; }); pages.push({...p, rows}); }
 let stop = first.stop, repairs = 0;
 const firstPassUnique = ids.size;
 const deficient = () => progress.provider_count !== null && ids.size < progress.provider_count;
 // 11/12 M2: một lượt vá đọc lại TOÀN BỘ trang (~10 phút trên runner). Đã >= 98% (ngưỡng đăng) thì chỉ vá khi còn giờ tới repairUntil;
 // < 98% vẫn vá vì không vá thì cổng 98% chặn cả bảng mã. Trước đây vá cả khi thiếu 1 id -> coupon-shopee HELD JOB_TIME_BUDGET 10 lượt liền.
 const publishable = () => progress.provider_count !== null && ids.size * 100 >= progress.provider_count * 98;
 const outOfTime = () => Number.isFinite(opts.repairUntil) && clock() + firstPassMs > opts.repairUntil;
 while (opts.repair !== false && deficient() && ['SHORT_PAGE', 'PROVIDER_COUNT_REACHED', 'REPEATED_PAGE', 'MAX_PAGES_REACHED'].includes(stop) && repairs < REPAIR_PASSES) {
  if (publishable() && outOfTime()) { progress.repair_skipped = 'BUDGET'; break; }
  repairs++; await waitImpl(Math.round(5000 * repairs * repairs * Number(process.env.JAYT_REPAIR_WAIT_SCALE ?? 1)));
  const sub = {}, got = await fetchCouponPages(token, {...opts, progress: sub, pageCache: null, wave: 1});
  let added = 0;
  for (const p of got.pages) { const rows = p.rows.filter(r => { const id = String(r?.id ?? ''); return id && !ids.has(id); }); if (!rows.length) continue; for (const r of rows) ids.add(String(r.id)); added += rows.length; pages.push({...p, rows}); }
  if (sub.provider_count !== null) progress.provider_count = Math.max(progress.provider_count ?? 0, sub.provider_count);
  if (!['SHORT_PAGE', 'PROVIDER_COUNT_REACHED'].includes(got.stop)) break;
  if (!added && repairs >= 2) break;
 }
 Object.assign(progress, {pages_fetched: pages.length, unique_rows: ids.size, repair_passes: repairs, first_pass_unique: firstPassUnique, first_pass_ms: firstPassMs, fetch_ms: Math.max(1, clock() - t0), stop});
 return {pages, ...progress, stop};
}
export async function fetchCouponPages(token, {merchantId, fetchImpl, now, waitImpl = wait, progress = {}, maxPages = MAX_PAGES, pageCache = null, wave = 3, paceMs = 0, rateLimitWaits = []}) {
 need(Number.isSafeInteger(maxPages) && maxPages > 0 && maxPages <= MAX_PAGES, 'ARGUMENTS_INVALID');
 const pages = [], seen = new Set(), ids = new Set();
 Object.assign(progress, {stop: 'FETCH_FAILED', page: 0, pages_fetched: 0, unique_rows: 0, provider_count: null, partial_last_pages: 0});
 // Pages are independent offsets, so each wave of WAVE pages is requested at once (a cloud runner needs ~5 s per page: 125 sequential pages took 11 minutes).
 // Results are consumed strictly in page order with the unchanged end/duplicate/count rules; a repeated page falls back to the sequential retry below.
 const pageUrl = page => ENDPOINT + '?limit=' + LIMIT + '&page=' + page + '&is_next_day_coupon=false' + (merchantId === undefined ? '' : '&merchant=' + encodeURIComponent(merchantId));
 // A runner request can time out or reset (AbortError / network TypeError): retry the same page with a growing pause before giving the job up (run 42686900573 died at page 38).
 const transient = error => ['AbortError', 'TimeoutError', 'TypeError'].includes(error?.name);
 // 20/11: a rate limit (HTTP 429) that src/accesstrade.js get() gives up on (Retry-After > 5 s, or its run-wide retry ledger spent) used to abort the whole pass at page 140.
 // A local run may wait: bounded extra backoff (rateLimitWaits, e.g. 15 s, 30 s, 60 s) on the SAME page; pages already fetched stay in the page cache and the next run resumes.
 // When the limit still holds the pass stops with stop = RATE_LIMITED_PARTIAL and the page numbers still missing - an explicit 'pages missing' state, never a complete-looking feed.
 const getRetry = async url => {
  let limited = 0;
  for (let attempt = 1; ; attempt++) {
   let lastHttpStatus = null;
   const observedFetch = async (...args) => {
    const res = await fetchImpl(...args);
    lastHttpStatus = res?.status ?? null;
    return res;
   };
   try { return await get(url, token, observedFetch, now); }
   catch (error) {
    if (error?.message === 'API_HTTP_OR_CONTENT_TYPE' && lastHttpStatus === 403) {
     throw Object.assign(Error('COUPON_SOURCE_FORBIDDEN_403'), {http_status: 403});
    }
    if (error?.message === 'API_HTTP_OR_CONTENT_TYPE' && Number.isInteger(lastHttpStatus) && lastHttpStatus !== 200) {
     error.http_status = lastHttpStatus;
    }
    // 12/12 M1 (TĐH P0): một HTTP 502 ở trang 30/138 làm cả lượt coupon-shopee HELD (0 mã) -> shopee-code-deals NO_SHOP_CODES -> kệ deal Shopee 100 -> 0.
    // Lỗi 5xx của cổng AccessTrade là tạm thời: thử lại cùng trang có giãn cách (2 s, 4 s, 8 s). 403/429 giữ nguyên cách cũ (dừng / chờ có hạn).
    if (error?.message === 'API_HTTP_OR_CONTENT_TYPE' && [500, 502, 503, 504].includes(lastHttpStatus) && attempt < 4) {
     await waitImpl(2000 * 2 ** (attempt - 1)); continue;
    }
    if (error?.message === 'API_RATE_LIMITED') {
     if (limited >= rateLimitWaits.length) { progress.stop = 'RATE_LIMITED_PARTIAL'; progress.rate_limited_at_page = progress.page; progress.pages_cached = pageCache?.size?.() ?? null; throw error; }
     await waitImpl(rateLimitWaits[limited++]); attempt--; continue;
    }
    if (!transient(error) || attempt >= 4) throw error; await waitImpl(1000 * attempt);
   }
  }
 };
 const WAVE = Math.max(1, Math.min(3, wave)), ahead = new Map();
 // Never beyond the pages the provider's own count announces (before the count is known only the current page is requested): no speculative extra requests.
 const prefetch = from => {
  const last = progress.provider_count === null ? from : Math.max(from, Math.ceil(progress.provider_count / LIMIT));
  for (let p = from; p < from + WAVE && p <= maxPages && p <= last; p++) if (!ahead.has(p) && !pageCache?.get(p)) ahead.set(p, getRetry(pageUrl(p)).then(value => ({value}), error => ({error})));
 };
 for (let page = 1; page <= maxPages; page++) {
  progress.page = page;
  // 15/11: from a local (VN IP) run, one page at a time with a pause: the parallel wave of 3 tripped AccessTrade's 429 (API_RATE_LIMITED at page 22 and 32 of ~140).
  if (paceMs > 0 && page > 1 && !pageCache?.get(page)) await waitImpl(paceMs);
  const cached = pageCache?.get(page);
  if (!ahead.has(page) && !cached) prefetch(page);
  const url = pageUrl(page);
  let x, e, signature;
  for (let retry = 0; retry <= 2; retry++) {
   progress.stop = 'FETCH_FAILED';
   try {
    if (retry === 0) {
     const got = cached ? {value: cached} : await ahead.get(page); ahead.delete(page);
     if (got.error) throw got.error;
     x = got.value;
    } else x = await getRetry(url);
   } catch (error) {
    const fetchErr = transient(error) || error?.message === 'API_HTTP_OR_CONTENT_TYPE';
    const isLastPage = progress.provider_count !== null && progress.provider_count > 0 && page * LIMIT >= progress.provider_count;
    if (fetchErr && isLastPage && ids.size * 100 >= progress.provider_count * 98) {
     progress.stop = 'PARTIAL_LAST_PAGE';
     progress.partial_last_pages = (progress.partial_last_pages ?? 0) + 1;
     progress.failed_last_page = page;
     return {pages, ...progress, stop: 'PARTIAL_LAST_PAGE'};
    }
    throw error;
   }
   let parsed;
   try { parsed = JSON.parse(x.text); } catch { throw Error('COUPON_SOURCE_JSON_INVALID'); }
   e = parseCouponEnvelope(parsed);
   need(e.rows.length <= LIMIT, 'PROVIDER_PAGE_LIMIT_VIOLATION');
   if (Number.isSafeInteger(e.count) && e.count >= 0) {
    // Keep the largest count seen: a later smaller count must not hide a gap.
    progress.provider_count = Math.max(progress.provider_count ?? 0, e.count);
   }
   signature = JSON.stringify(e.rows.map(r => String(r?.id ?? '')).sort());
   if (!seen.has(signature)) break;
   if (retry === 2) return {pages, ...progress, stop: 'REPEATED_PAGE'};
   await waitImpl(250);
  }
  seen.add(signature);
  pageCache?.set(page, x);
  pages.push({page, rows: e.rows, evidence: {endpoint: url, observed_at: x.observed_at}, provider_count: e.count});
  for (const r of e.rows) { const id = String(r?.id ?? ''); if (id) ids.add(id); }
  progress.pages_fetched = pages.length;
  progress.unique_rows = ids.size;
  if (e.rows.length < LIMIT) return {pages, ...progress, stop: 'SHORT_PAGE'};
  if (progress.provider_count !== null && ids.size >= progress.provider_count) return {pages, ...progress, stop: 'PROVIDER_COUNT_REACHED'};
 }
 return {pages, ...progress, stop: 'MAX_PAGES_REACHED'};
}

// A code-bearing current offer only: no code is a link, not a coupon; an
// unresolved or elapsed window is excluded, never shown with a guessed date.
export function parseCouponRow(x, evidence, publisherId, now) {
 if (!x || typeof x !== 'object' || Array.isArray(x)) return {held: 'MERCHANT_MISMATCH'};
 const rawMerchant = typeof x.merchant === 'string'
  ? x.merchant
  : typeof x.merchant?.login_name === 'string'
   ? x.merchant.login_name
   : typeof x.merchant?.name === 'string'
    ? x.merchant.name
    : '';
 const merchant = rawMerchant.trim().toLowerCase();
 if (!APPROVED_COUPON_MERCHANTS.includes(merchant)) return {held: 'MERCHANT_MISMATCH'};
 const normalizedInput = {...x, merchant, link: x.link ?? x.source_url, aff_link: x.aff_link ?? x.affiliate_url};
 const safety = legalAndBrandSafetyGate(normalizedInput, {now});
 if (!safety.eligible) return {held: safety.reason};
 x = safety.record;
 const flatCode = typeof x.coupon_code === 'string'
  ? x.coupon_code
  : typeof x.voucher_code === 'string'
   ? x.voucher_code
   : (x.coupons == null && typeof x.code === 'string' ? x.code : null);
 const rawCoupons = Array.isArray(x.coupons) && x.coupons.length
  ? x.coupons
  : (flatCode !== null
   ? [{coupon_code: flatCode, coupon_desc: x.coupon_desc ?? x.description}]
   : []);
 const codes = [...new Set(rawCoupons
  .map(c => {
   const rawCode = c?.coupon_code ?? c?.voucher_code ?? c?.code;
   return typeof rawCode === 'string' ? rawCode.trim() : '';
  })
  .filter(v => /^[A-Za-z0-9_-]{2,100}$/.test(v)))];
 if (codes.length !== 1) return {held: 'MISSING_OR_AMBIGUOUS_CODE'};
 const firstCoupon = rawCoupons.find(c => c && typeof c === 'object') ?? null;
 const title = plain(x.name ?? x.title), terms = plain(x.content ?? x.description);
 if (!title) return {held: 'TITLE_REQUIRED'};
 if (!route(x, publisherId)) return {held: 'LINK_STRUCTURE_INVALID'};
 // 17/11: a freeship code whose own text limits it ('một số shop nhất định', 'một số người bán', 'gian hàng', targeted customers) is NOT platform-wide: never published as toan_san.
 if (/^FSV-/.test(codes[0]) && /một số (?:shop|người bán)|gian hàng|khách hàng nhận được thông báo/iu.test(terms)) return {held: 'RESTRICTED_SCOPE'};
 // Real rows (31/10) carry start_time/end_time only, never start_date/end_date:
 // currentFeedWindow()'s civil() branch is the one that actually fires here.
 const windowSource = {
  ...x,
  start_time: x.start_time ?? firstCoupon?.start_time,
  end_time: x.end_time ?? firstCoupon?.end_time
 };
 const window = currentFeedWindow(windowSource, evidence);
 if (!window) return {held: 'TIME_WINDOW_UNRESOLVED'};
 // currentFeedWindow() overwrites not_before with evidence.observed_at (its own
 // "active at capture" basis), which would hide a coupon that has not started
 // yet; the real not_before only lives in windowFor(x)'s own, un-overwritten result.
 const original = windowFor(windowSource);
 if (!original || now < Date.parse(original.not_before)) return {held: 'NOT_STARTED_YET'};
 // end_time holding a placeholder far-future year (2038 seen on 31/10) is not a
 // real expiry: publish with expiry_known=false. Missing or implausibly old
 // (<=2000) years are never "unknown-so-skip" — they are held outright.
 const endYear = Number(String(windowSource.end_time ?? windowSource.end_date ?? '').slice(0, 4));
 if (!Number.isInteger(endYear) || endYear <= 2000) return {held: 'TIME_WINDOW_UNRESOLVED'};
 const expiry_known = endYear < 2030;
 if (expiry_known && now >= Date.parse(window.stop_display_at)) return {held: 'EXPIRED'};
 const minimum_spend = minimum(title + ' ' + terms, x.merchant);
 const num = v => {
  if (Number.isSafeInteger(v)) return v;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) {
   const n = Number(v.trim());
   if (Number.isSafeInteger(n)) return n;
  }
  return null;
 };
 const discount = titleDiscount(title);
 const rawDiscountValue = num(x.discount_value) > 0 ? num(x.discount_value) : num(firstCoupon?.discount_value);
 const rawDiscountPct = num(x.discount_percentage) > 0 ? num(x.discount_percentage) : num(firstCoupon?.discount_percentage);
 // 45/50 real rows (31/10) carry a nonzero shop_id: the code only works for
 // that one shop, never the whole platform (Quy chuẩn mục 2.5).
 const shopId = Number(x.shop_id);
 const scope = Number.isInteger(shopId) && shopId > 0 ? 'shop' : 'toan_san';
 const record = {
   id: String(x.id), code: codes[0], merchant: 'shopee', title,
   description: plain(firstCoupon?.coupon_desc ?? firstCoupon?.description ?? firstCoupon?.desc) || title,
   minimum_spend, discount_value: rawDiscountValue > 0 ? rawDiscountValue : discount.value,
   discount_percentage: rawDiscountPct > 0 ? rawDiscountPct : discount.percentage,
   max_value: num(x.max_value) ?? num(firstCoupon?.max_value), source_url: x.link, affiliate_url: x.aff_link,
   scope, shop_id: scope === 'shop' ? String(shopId) : null,
   observed_at: evidence.observed_at, expires_at: expiry_known ? window.stop_display_at : null, expiry_known
 };
 const normalized = normalizeVoucherConditions({...x, ...(firstCoupon ?? {}), ...record,
  platform: 'shopee', discount_type: record.discount_percentage > 0 ? 'percent' : record.discount_value > 0 ? 'amount' : undefined,
  max_discount: record.max_value, start_at: firstCoupon?.start_time ?? x.start_time,
  end_at: firstCoupon?.end_time ?? x.end_time,
  scope: record.scope === 'shop' ? 'shop' : (x.is_platform_wide === true || firstCoupon?.is_platform_wide === true ? 'platform_wide' : null)});
 record.conditions = normalized.conditions;
 record.unknown_condition_reasons = normalized.unknown_reasons;
 return {record};
}

export function collectCoupons(pages, {publisherId, previousRows, now}) {
 need(Array.isArray(pages) && pages.length > 0, 'COUPON_EMPTY');
 need(Number.isSafeInteger(previousRows) && previousRows > 0, 'PREVIOUS_ROWS_INVALID');
 const seen = new Set(), records = [], held = [], duplicates = [];
 let total = 0;
 for (const p of pages) {
  for (const x of p.rows) {
   total++;
   const id = String(x?.id ?? '');
   if (!id) { held.push({id: null, reason: 'MISSING_ID'}); continue; }
   if (seen.has(id)) { duplicates.push({id, reason: 'DUPLICATE_ID'}); continue; }
   seen.add(id);
   const q = parseCouponRow(x, p.evidence, publisherId, now);
   if (q.held) held.push({id, reason: q.held});
   else records.push(q.record);
  }
 }
 // coupon_feed_runs caps selected_rows at MAX_SELECTED: keep platform-wide codes, then the first rows.
 if (records.length > MAX_SELECTED) {
  records.sort((a, b) => Number(a.scope !== 'toan_san') - Number(b.scope !== 'toan_san'));
  records.length = MAX_SELECTED;
 }
 const selection = {total_rows: total, held: held.length, held_reasons: countHeldReasons(held), duplicates: duplicates.length};
 if (total === 0) throw Error('COUPON_EMPTY');
 if (total * 2 < previousRows) throw Object.assign(Error('COUPON_ROWS_BELOW_HALF'), {selection});
 if (records.length === 0) throw Object.assign(Error('COUPON_NO_SELECTION'), {selection});
 return {records, held, duplicates, total_rows: total, observed_at: pages[0].evidence.observed_at,
  condition_coverage: voucherConditionCoverage(records.map(record => record.conditions))};
}

function* batches(items) {
 let batch = [], bytes = 2;
 for (const item of items) {
  const size = Buffer.byteLength(JSON.stringify(item)) + 1;
  need(size <= 48000, 'COUPON_ITEM_TOO_LARGE');
  if (batch.length && (batch.length >= 100 || bytes + size > 48000)) { yield batch; batch = []; bytes = 2; }
  batch.push(item); bytes += size;
 }
 if (batch.length) yield batch;
}

// Inventory only: raw source counts, not eligibility, campaign approval or expiry claims.
export async function auditCouponMerchants(options, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now, waitImpl = wait} = {}) {
 const progress = {stop: 'NOT_STARTED', page: 0, pages_fetched: 0, unique_rows: 0, provider_count: null};
 try {
  need(!options.execute && options.merchantId === undefined && options.previousRows === undefined, 'ARGUMENTS_INVALID');
  const token = await readToken(options.envFile);
  const fetched = await fetchCouponPages(token, {fetchImpl, now, waitImpl, progress, maxPages: options.maxPages});
  progress.stop = fetched.stop;
  const seen = new Set(), merchants = new Map();
  let unknown_merchant_rows = 0;
  for (const p of fetched.pages) for (const row of p.rows) {
   const id = String(row?.id ?? '');
   if (!id || seen.has(id)) continue;
   seen.add(id);
   const merchant = typeof row.merchant === 'string' ? row.merchant.trim() : '';
   if (!merchant) { unknown_merchant_rows++; continue; }
   if (!merchants.has(merchant)) merchants.set(merchant, {rows: 0, codes: new Set()});
   const group = merchants.get(merchant); group.rows++;
   for (const coupon of Array.isArray(row.coupons) ? row.coupons : []) {
    if (typeof coupon?.coupon_code === 'string' && /^[A-Za-z0-9_-]{2,100}$/.test(coupon.coupon_code)) group.codes.add(coupon.coupon_code);
   }
  }
  const complete = ['SHORT_PAGE', 'PROVIDER_COUNT_REACHED'].includes(fetched.stop)
   && (progress.provider_count === null || progress.unique_rows >= progress.provider_count);
  return {status: complete ? 'DRY_RUN' : 'HELD', ...(complete ? {} : {reason: 'COUPON_FETCH_INCOMPLETE'}),
   ...progress, complete, approved_merchants: APPROVED_COUPON_MERCHANTS,
   merchants: Object.fromEntries([...merchants].sort(([a], [b]) => a.localeCompare(b)).map(([name, group]) => [name, {rows: group.rows, codes: group.codes.size}])),
   unknown_merchant_rows, writes: 0};
 } catch (error) {
  const safe = /^(?:ARGUMENTS_INVALID|ACCESSTRADE_ENV_FILE_REQUIRED|ACCESSTRADE_API_TOKEN_MISSING|API_ORIGIN_REJECTED|API_HTTP_OR_CONTENT_TYPE|API_RATE_LIMITED|MAX_BYTES|ENVELOPE_REJECTED|PROVIDER_PAGE_LIMIT_VIOLATION|COUPON_SOURCE_FORBIDDEN_403|COUPON_SOURCE_JSON_INVALID)$/;
  return {status: 'HELD', reason: safe.test(error?.message || '') ? error.message : 'COUPON_JOB_FAILED', ...progress, complete: false, writes: 0};
 }
}

export async function runCouponJob(options, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now, env = process.env, query: injectedQuery, stateDir, waitImpl = wait, beforePublish, sourceMedian} = {}) {
 if (options.auditMerchants) return auditCouponMerchants(options, {fetchImpl, now, waitImpl});
 let delta, feed;
 const requested_at = iso(now());
 const progress = {stop: 'NOT_STARTED', page: 0, pages_fetched: 0, unique_rows: 0, provider_count: null};
 const explicitMedian = options.sourceMedian ?? sourceMedian;
 const previousRows = options.previousRows ?? BASELINE_ROWS;
 const isLiveScale = !options.pagesOverride && !options.feedFile && options.previousRows === undefined;
 const contractMedian = explicitMedian ?? (isLiveScale ? SOURCE_MEDIAN_RECORDS : Math.min(SOURCE_MEDIAN_RECORDS, previousRows));
 const enforceContract = explicitMedian !== undefined || isLiveScale;
 try {
  need(typeof options.publisherId === 'string' && /^\d+$/.test(options.publisherId), 'PUBLISHER_ID_REQUIRED');
  const merchantId = options.merchantId || DEFAULT_MERCHANT_ID;
  let pages, stop;
  if (options.feedFile) {
   need(!options.execute, 'COUPON_FIXTURE_EXECUTE_FORBIDDEN');
   let fixture;
   try { fixture = JSON.parse(await readFile(options.feedFile, 'utf8')); } catch { throw Error('COUPON_SOURCE_JSON_INVALID'); }
   const parsed = parseCouponEnvelope(fixture);
   const observed = Number.isFinite(Date.parse(fixture?.observed_at)) ? new Date(Date.parse(fixture.observed_at)).toISOString() : iso(now());
   pages = [{page: 1, rows: parsed.rows, evidence: {endpoint: ENDPOINT + '?is_next_day_coupon=false', observed_at: observed}, provider_count: parsed.count}];
   stop = 'SHORT_PAGE';
   progress.stop = stop;
   progress.page = 1;
   progress.pages_fetched = 1;
   progress.provider_count = parsed.count;
   progress.unique_rows = new Set(parsed.rows.map(r => String(r?.id ?? '')).filter(Boolean)).size;
  } else if (options.pagesOverride) {
   // offline test injection, like --feed-file in price-feed-job; a plain
   // array stands in for a clean SHORT_PAGE finish.
   const override = options.pagesOverride;
   pages = Array.isArray(override) ? override : override.pages;
   stop = Array.isArray(override) ? 'SHORT_PAGE' : override.stop;
   progress.stop = ['SHORT_PAGE', 'PROVIDER_COUNT_REACHED', 'REPEATED_PAGE', 'MAX_PAGES_REACHED'].includes(stop) ? stop : 'UNKNOWN_STOP';
   progress.pages_fetched = pages.length;
   progress.page = Number.isSafeInteger(override.page) && override.page > 0 ? override.page : pages.length;
   const ids = new Set();
   for (const p of pages) {
    for (const r of p.rows) { const id = String(r?.id ?? ''); if (id) ids.add(id); }
    if (Number.isSafeInteger(p.provider_count) && p.provider_count >= 0) progress.provider_count = Math.max(progress.provider_count ?? 0, p.provider_count);
   }
   progress.unique_rows = ids.size;
  } else {
   const token = await readToken(options.envFile);
   const pageCache = options.pageCacheFile ? await openPageCache(options.pageCacheFile, {now}) : null;
   let fetched;
   try { fetched = await fetchCouponPagesComplete(token, {merchantId, fetchImpl, now, waitImpl, progress, pageCache, ...(options.execute ? {repairUntil: Date.now() + Number(env.JAYT_COUPON_REPAIR_MS || 480000), wave: 1, paceMs: 1100, rateLimitWaits: [15000, 30000, 60000]} : {})}); }
   finally { await pageCache?.flush().catch(() => {}); }
   // A complete pass starts the next run from fresh pages; only an interrupted pass leaves pages for resuming.
   if (pageCache && ['SHORT_PAGE', 'PROVIDER_COUNT_REACHED'].includes(fetched.stop)) { pageCache.clear(); await pageCache.flush().catch(() => {}); }
   pages = fetched.pages; stop = fetched.stop;
   progress.stop = stop;
   if (options.execute) console.log('COUPON_FETCH ' + JSON.stringify({pages: fetched.pages_fetched, unique: fetched.unique_rows, provider: fetched.provider_count, first_pass_unique: fetched.first_pass_unique, repairs: fetched.repair_passes, repair_skipped: fetched.repair_skipped || null, first_pass_s: Math.round((fetched.first_pass_ms || 0) / 1000), fetch_s: Math.round((fetched.fetch_ms || 0) / 1000), stop}));
  }
  // Overlapping pages must not inflate completeness. Without a count, only a
  // clean end is safe; with one, at most 2% of unique ids may be missing.
  const countComplete = progress.provider_count !== null && progress.unique_rows * 100 >= progress.provider_count * 98;
  need(stop === 'SHORT_PAGE' || stop === 'PROVIDER_COUNT_REACHED' || (countComplete && (stop === 'REPEATED_PAGE' || stop === 'MAX_PAGES_REACHED' || stop === 'PARTIAL_LAST_PAGE')), 'COUPON_FETCH_INCOMPLETE');
  need(progress.provider_count === null || countComplete, 'COUPON_FETCH_INCOMPLETE');
  const received_at = iso(now());
  const safety = gateSafetyInput(pages.map(page => ({records: page.rows})), {now: now()});
  await writeSafetyAudit(safety.audit);
  feed = collectCoupons(pages, {publisherId: options.publisherId, previousRows, now: now()});
  const raw = new Map(), sources = new Map();
  for (const page of pages) for (const row of page.rows) if (!raw.has(String(row.id))) {
   raw.set(String(row.id), row); sources.set(String(row.id), page.evidence.endpoint);
  }
  const providerEndTime = row => row?.end_time ?? (Array.isArray(row?.coupons) ? row.coupons[0]?.end_time : undefined);
  const checkGuard = () => guardFeed(feed.records.map(r => ({...r, end_time: providerEndTime(raw.get(r.id)),
   source_endpoint: sources.get(r.id), current_feed: true, is_next_day_coupon: false, provider_status: raw.get(r.id)?.status,
  prior_type: raw.get(r.id)?.prior_type, raw_shop_id: raw.get(r.id)?.shop_id})), {now: now()});
  let guard = checkGuard();
  if (guard.status === 'HELD') {
   const held = new Set(guard.held.map(row => row.index));
   feed.records = feed.records.filter((_row, index) => !held.has(index));
   feed.held.push(...guard.held);
   if (!feed.records.length) {
    const output_contract = couponSourceOutput(0, {failed: true, median: contractMedian});
    return {status: 'HELD', reason: 'AFFILIATE_AND_TRUTH_GUARD', guard, total_rows: feed.total_rows, held: feed.held.length, held_reasons: countHeldReasons(feed.held), duplicates: feed.duplicates.length, records: 0, writes: 0, output_contract, escalation: 'LEO_THANG', exit_code: 1};
   }
   // Recheck survivors, retaining the original rejection reasons for diagnostics.
   guard = {...checkGuard(), held: guard.held, removed: held.size};
  }
  if (options.execute) {
   const gates = await beforePublish?.({records: feed.records, guard, total_rows: feed.total_rows});
   if (gates?.acceptedRecords) feed.records = gates.acceptedRecords;
  }
  const output_contract = couponSourceOutput(feed.records.length, {median: contractMedian});
  if (feed.records.length === 0 || (enforceContract && output_contract.status === 'HELD')) {
   throw Object.assign(Error('COUPON_OUTPUT_CONTRACT_BELOW_HALF'), {output_contract});
  }
  // The 48h display cutoff moves with collection time. Hash the provider's
  // own expiry instead; refresh the stored cutoff only after it has elapsed.
  delta = await openLocalDelta({jobName: 'coupon-shopee', scope: env.CLOUDFLARE_DATABASE_ID || '', records: feed.records, stateDir, dryRun: !options.execute, retainMissing: progress.stop === 'PARTIAL_LAST_PAGE',
   hashFor: record => contentHash({...record, expires_at: undefined, provider_end_time: providerEndTime(raw.get(record.id)), provider_end_date: raw.get(record.id)?.end_date})});
  if (!options.execute) return {status: 'DRY_RUN', total_rows: feed.total_rows, records: feed.records.length, held: feed.held.length, held_reasons: countHeldReasons(feed.held), guard, duplicates: feed.duplicates.length, observed_at: feed.observed_at, condition_coverage: feed.condition_coverage, writes: 0, changed_records: delta.changed.length, output_contract, exit_code: 0, ...(progress.stop === 'PARTIAL_LAST_PAGE' ? {stop: progress.stop, partial_last_pages: progress.partial_last_pages} : {})};
  const query = injectedQuery || d1Client(env, fetchImpl);
  // Comparing only to the single last run lets a creeping decline (each step
  // just under half of the one before it) pass every time; MAX of the last 7
  // catches that. baseline_rows is an absolute floor no run may go below.
  const recent = delta.recent ? {results: delta.recent} : await query('SELECT total_rows, selected_rows FROM coupon_feed_runs ORDER BY rowid DESC LIMIT 7');
  need(feed.total_rows >= previousRows, 'COUPON_BELOW_BASELINE');
  if (recent.results.length === 0) {
   need(feed.records.length >= (options.minFirstRun ?? MIN_FIRST_RUN_SELECTED_ROWS), 'COUPON_FIRST_RUN_TOO_SMALL');
  } else {
   const maxTotal = Math.max(...recent.results.map(r => r.total_rows)), maxSelected = Math.max(...recent.results.map(r => r.selected_rows));
   need(feed.total_rows * 2 >= maxTotal, 'COUPON_ROWS_BELOW_HALF');
   need(feed.records.length * 2 >= maxSelected, 'COUPON_SELECTED_ROWS_BELOW_HALF');
  }
  const runId = delta.runId || randomUUID();
  let batchCount = 0;
  if (delta.initial) {
   for (const batch of batches(feed.records)) {
    await query('INSERT INTO coupon_feed_stage (run_id, batch_no, payload) VALUES (?, ?, ?) ON CONFLICT (run_id, batch_no) DO NOTHING', [runId, batchCount++, JSON.stringify(batch)]);
   }
   await query(`INSERT INTO coupon_feed_runs (run_id, requested_at, received_at, observed_at, published_at, total_rows, selected_rows, batches, baseline_rows, min_first_run)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING`, [runId, requested_at, received_at, feed.observed_at, iso(now()), feed.total_rows, feed.records.length, batchCount, previousRows, options.minFirstRun ?? MIN_FIRST_RUN_SELECTED_ROWS]);
  } else await publishFeedDelta(delta, query, {kind: 'coupon', runId});
  for (const statement of priceObservationStatements(delta)) await query(statement.sql, statement.params);
  await delta.commit([{total_rows: feed.total_rows, selected_rows: feed.records.length}, ...recent.results], runId);
  return {status: 'PUBLISHED', changed_records: delta.changed.length, removed_records: delta.removed.length, total_rows: feed.total_rows, records: feed.records.length, held: feed.held.length, held_reasons: countHeldReasons(feed.held), guard, duplicates: feed.duplicates.length, observed_at: feed.observed_at, condition_coverage: feed.condition_coverage, output_contract, exit_code: 0, ...(progress.stop === 'PARTIAL_LAST_PAGE' ? {stop: progress.stop, partial_last_pages: progress.partial_last_pages} : {})};
 } catch (error) {
  // Only locally defined codes survive; transport errors can echo the token.
  const codes = /^(?:DELTA_[A-Z_]+|COUPON_(?:EMPTY|ROWS_BELOW_HALF|SELECTED_ROWS_BELOW_HALF|BELOW_BASELINE|FIRST_RUN_TOO_SMALL|STAGE_INCOMPLETE|NO_SELECTION|SELECTION_OVERFLOW|ITEM_TOO_LARGE|FETCH_INCOMPLETE|SOURCE_FORBIDDEN_403|SOURCE_JSON_INVALID|OUTPUT_CONTRACT_BELOW_HALF|FIXTURE_EXECUTE_FORBIDDEN)|PREVIOUS_ROWS_INVALID|PUBLISHER_ID_REQUIRED|ACCESSTRADE_ENV_FILE_REQUIRED|ACCESSTRADE_API_TOKEN_MISSING|D1_CONFIG_REQUIRED|D1_REQUEST_FAILED|API_ORIGIN_REJECTED|API_HTTP_OR_CONTENT_TYPE|API_RATE_LIMITED|MAX_BYTES|ENVELOPE_REJECTED|PROVIDER_PAGE_LIMIT_VIOLATION)$/;
  const known = codes.test(error?.message || '');
  const selection = feed ? {total_rows: feed.total_rows, held: feed.held.length, held_reasons: countHeldReasons(feed.held), duplicates: feed.duplicates.length} : error?.selection ?? {};
  const output_contract = error?.output_contract ?? couponSourceOutput(0, {failed: true, median: contractMedian});
  return {status: 'HELD', reason: known ? error.message : 'COUPON_JOB_FAILED', records: 0, writes: 0, ...progress, ...selection, output_contract, escalation: 'LEO_THANG', exit_code: 1, ...(error?.http_status ? {http_status: error.http_status} : {}), ...(known ? {} : diagnose(error))};
 }
 finally { await delta?.close(); }
}

export function argumentsFor(args) {
 const options = {};
 const flags = {'--publisher-id': 'publisherId', '--merchant-id': 'merchantId', '--previous-rows': 'previousRows', '--max-pages': 'maxPages', '--feed-file': 'feedFile'};
 let mode;
 for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--audit-merchants') {
   need(!options.auditMerchants, 'ARGUMENTS_INVALID'); options.auditMerchants = true;
  } else if (arg === '--execute' || arg === '--dry-run') {
   need(!mode, 'ARGUMENTS_INVALID'); mode = arg; options.execute = arg === '--execute';
  } else {
   const key = flags[arg];
   need(key && options[key] === undefined && args[i + 1] && !args[i + 1].startsWith('--'), 'ARGUMENTS_INVALID');
   options[key] = args[++i];
  }
 }
 need(options.auditMerchants || options.publisherId, 'ARGUMENTS_INVALID');
 if (options.auditMerchants) need(!options.execute && options.merchantId === undefined && options.previousRows === undefined, 'ARGUMENTS_INVALID');
 if (options.maxPages !== undefined) {
  need(options.auditMerchants && /^[1-9]\d*$/.test(options.maxPages) && Number(options.maxPages) <= MAX_PAGES, 'ARGUMENTS_INVALID');
  options.maxPages = Number(options.maxPages);
 }
 if (options.merchantId !== undefined) need(/^\d+$/.test(options.merchantId), 'ARGUMENTS_INVALID');
 if (options.previousRows !== undefined) {
  need(/^[1-9]\d*$/.test(options.previousRows) && Number.isSafeInteger(Number(options.previousRows)), 'ARGUMENTS_INVALID');
  options.previousRows = Number(options.previousRows);
 }
 return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let result;
 try {
  const options = argumentsFor(process.argv.slice(2));
  options.envFile = process.env.ACCESSTRADE_ENV_FILE; // never a CLI flag, never printed
  result = await runCouponJob(options);
 } catch { result = {status: 'HELD', reason: 'ARGUMENTS_INVALID', records: 0, writes: 0, output_contract: couponSourceOutput(0, {failed: true}), escalation: 'LEO_THANG', exit_code: 1}; }
 console.log(JSON.stringify(result));
 if (result.status === 'HELD') { console.error('LEO_THANG ' + result.reason); process.exitCode = 1; }
}
