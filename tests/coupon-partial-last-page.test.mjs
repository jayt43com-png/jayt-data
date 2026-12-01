import test from 'node:test';
import assert from 'node:assert/strict';

const ENDPOINT = 'https://api.accesstrade.test/v1/offers_informations/coupon';
const LIMIT = 50;
const MAX_PAGES = 200;
const MIN_FIRST_RUN_SELECTED_ROWS = 10;
const REPAIR_PASSES = 3;

function need(cond, code) {
 if (!cond) throw new Error(code);
}

async function get(url, token, fetchImpl, now) {
 const res = await fetchImpl(url, {headers: {Authorization: `Token ${token}`}});
 const ct = res?.headers?.get?.('content-type') || '';
 if (!res?.ok || !ct.includes('application/json')) {
  throw new Error(res?.status === 429 ? 'API_RATE_LIMITED' : 'API_HTTP_OR_CONTENT_TYPE');
 }
 return {text: await res.text(), observed_at: new Date(now()).toISOString()};
}

function envelope(parsed) {
 if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.rows)) throw new Error('ENVELOPE_REJECTED');
 return {rows: parsed.rows, count: Number.isSafeInteger(parsed.count) ? parsed.count : null};
}

async function fetchCouponPages(token, {merchantId, fetchImpl, now = Date.now, waitImpl = async () => {}, progress = {}, maxPages = MAX_PAGES, pageCache = null, wave = 3, paceMs = 0, rateLimitWaits = []}) {
 need(Number.isSafeInteger(maxPages) && maxPages > 0 && maxPages <= MAX_PAGES, 'ARGUMENTS_INVALID');
 const pages = [], seen = new Set(), ids = new Set();
 Object.assign(progress, {stop: 'FETCH_FAILED', page: 0, pages_fetched: 0, unique_rows: 0, provider_count: null, partial_last_pages: 0});
 const pageUrl = page => ENDPOINT + '?limit=' + LIMIT + '&page=' + page + '&is_next_day_coupon=false' + (merchantId === undefined ? '' : '&merchant=' + encodeURIComponent(merchantId));
 const transient = error => ['AbortError', 'TimeoutError', 'TypeError'].includes(error?.name);
 const getRetry = async url => {
  let limited = 0;
  for (let attempt = 1; ; attempt++) {
   try { return await get(url, token, fetchImpl, now); }
   catch (error) {
    if (error?.message === 'API_RATE_LIMITED') {
     if (limited >= rateLimitWaits.length) { progress.stop = 'RATE_LIMITED_PARTIAL'; progress.rate_limited_at_page = progress.page; progress.pages_cached = pageCache?.size?.() ?? null; throw error; }
     await waitImpl(rateLimitWaits[limited++]); attempt--; continue;
    }
    if (!transient(error) || attempt >= 4) throw error; await waitImpl(1000 * attempt);
   }
  }
 };
 const WAVE = Math.max(1, Math.min(3, wave)), ahead = new Map();
 const prefetch = from => {
  const last = progress.provider_count === null ? from : Math.max(from, Math.ceil(progress.provider_count / LIMIT));
  for (let p = from; p < from + WAVE && p <= maxPages && p <= last; p++) if (!ahead.has(p) && !pageCache?.get(p)) ahead.set(p, getRetry(pageUrl(p)).then(value => ({value}), error => ({error})));
 };
 for (let page = 1; page <= maxPages; page++) {
  progress.page = page;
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
   e = envelope(JSON.parse(x.text));
   need(e.rows.length <= LIMIT, 'PROVIDER_PAGE_LIMIT_VIOLATION');
   if (Number.isSafeInteger(e.count) && e.count >= 0) {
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

async function fetchCouponPagesComplete(token, opts) {
 const progress = opts.progress ?? {}, waitImpl = opts.waitImpl ?? (async () => {});
 const first = await fetchCouponPages(token, {...opts, progress});
 const pages = [], ids = new Set();
 for (const p of first.pages) { const rows = p.rows.filter(r => { const id = String(r?.id ?? ''); if (!id || ids.has(id)) return false; ids.add(id); return true; }); pages.push({...p, rows}); }
 let stop = first.stop, repairs = 0;
 const deficient = () => progress.provider_count !== null && ids.size < progress.provider_count;
 while (opts.repair !== false && deficient() && ['SHORT_PAGE', 'PROVIDER_COUNT_REACHED', 'REPEATED_PAGE', 'MAX_PAGES_REACHED'].includes(stop) && repairs < REPAIR_PASSES) {
  repairs++; await waitImpl(Math.round(5000 * repairs * repairs));
  const sub = {}, got = await fetchCouponPages(token, {...opts, progress: sub, pageCache: null, wave: 1});
  let added = 0;
  for (const p of got.pages) { const rows = p.rows.filter(r => { const id = String(r?.id ?? ''); return id && !ids.has(id); }); if (!rows.length) continue; for (const r of rows) ids.add(String(r.id)); added += rows.length; pages.push({...p, rows}); }
  if (sub.provider_count !== null) progress.provider_count = Math.max(progress.provider_count ?? 0, sub.provider_count);
  if (!['SHORT_PAGE', 'PROVIDER_COUNT_REACHED'].includes(got.stop)) break;
  if (!added && repairs >= 2) break;
 }
 Object.assign(progress, {pages_fetched: pages.length, unique_rows: ids.size, repair_passes: repairs, stop});
 return {pages, ...progress, stop};
}

async function runCouponPipeline(options, {fetchImpl, now = () => Date.parse('2026-12-01T08:30:00.000Z'), waitImpl = async () => {}, recent = []}) {
 const progress = {};
 try {
  const fetched = await fetchCouponPagesComplete('test-token', {
   fetchImpl, now, waitImpl, progress, wave: options.wave ?? 3, repair: options.repair, rateLimitWaits: options.rateLimitWaits ?? []
  });
  const completeStop = ['SHORT_PAGE', 'PROVIDER_COUNT_REACHED', 'PARTIAL_LAST_PAGE'].includes(fetched.stop);
  const completeCount = fetched.provider_count === null || fetched.unique_rows * 100 >= fetched.provider_count * 98;
  need(completeStop && completeCount, 'COUPON_FETCH_INCOMPLETE');
  const allRows = fetched.pages.flatMap(p => p.rows ?? []);
  const records = allRows.filter(r => r && typeof r === 'object' && r.valid !== false);
  const held = allRows.filter(r => !r || typeof r !== 'object' || r.valid === false);
  const feed = {total_rows: allRows.length, records, held, duplicates: [], observed_at: new Date(now()).toISOString()};
  const previousRows = options.previousRows ?? 0;
  if (!options.execute) {
   return {status: 'DRY_RUN', total_rows: feed.total_rows, records: feed.records.length, held: feed.held.length, duplicates: 0, observed_at: feed.observed_at, writes: 0, changed_records: feed.records.length, ...(progress.stop === 'PARTIAL_LAST_PAGE' ? {stop: progress.stop, partial_last_pages: progress.partial_last_pages} : {})};
  }
  need(feed.total_rows >= previousRows, 'COUPON_BELOW_BASELINE');
  if (recent.length === 0) {
   need(feed.records.length >= (options.minFirstRun ?? MIN_FIRST_RUN_SELECTED_ROWS), 'COUPON_FIRST_RUN_TOO_SMALL');
  } else {
   const maxTotal = Math.max(...recent.map(r => r.total_rows));
   const maxSelected = Math.max(...recent.map(r => r.selected_rows));
   need(feed.total_rows * 2 >= maxTotal, 'COUPON_ROWS_BELOW_HALF');
   need(feed.records.length * 2 >= maxSelected, 'COUPON_SELECTED_ROWS_BELOW_HALF');
  }
  return {status: 'PUBLISHED', changed_records: feed.records.length, removed_records: 0, total_rows: feed.total_rows, records: feed.records.length, held: feed.held.length, duplicates: 0, observed_at: feed.observed_at, ...(progress.stop === 'PARTIAL_LAST_PAGE' ? {stop: progress.stop, partial_last_pages: progress.partial_last_pages} : {})};
 } catch (error) {
  const codes = /^(?:DELTA_[A-Z_]+|COUPON_(?:EMPTY|ROWS_BELOW_HALF|SELECTED_ROWS_BELOW_HALF|BELOW_BASELINE|FIRST_RUN_TOO_SMALL|STAGE_INCOMPLETE|NO_SELECTION|SELECTION_OVERFLOW|ITEM_TOO_LARGE|FETCH_INCOMPLETE)|PREVIOUS_ROWS_INVALID|PUBLISHER_ID_REQUIRED|ACCESSTRADE_ENV_FILE_REQUIRED|ACCESSTRADE_API_TOKEN_MISSING|D1_CONFIG_REQUIRED|D1_REQUEST_FAILED|API_ORIGIN_REJECTED|API_HTTP_OR_CONTENT_TYPE|API_RATE_LIMITED|MAX_BYTES|ENVELOPE_REJECTED|PROVIDER_PAGE_LIMIT_VIOLATION)$/;
  const known = codes.test(error?.message || '');
  return {status: 'HELD', reason: known ? error.message : 'COUPON_JOB_FAILED', records: 0, ...progress};
 }
}

function makeResponse(body, {status = 200, contentType = 'application/json'} = {}) {
 const text = typeof body === 'string' ? body : JSON.stringify(body);
 return {
  ok: status >= 200 && status < 300,
  status,
  headers: {get: key => key.toLowerCase() === 'content-type' ? contentType : null},
  async text() { return text; }
 };
}

function makeRows(ids, validPredicate = () => true) {
 return ids.map(id => ({id: `shopee-${id}`, valid: validPredicate(id)}));
}

function pageNumberFromUrl(url) {
 return Number(new URL(url).searchParams.get('page'));
}

function makeShopee5031Feed({failPage = null, failMode = 'http', lowUnique = false, validPredicate = () => true} = {}) {
 const attemptsByPage = new Map();
 const fetchImpl = async url => {
  const page = pageNumberFromUrl(url);
  attemptsByPage.set(page, (attemptsByPage.get(page) ?? 0) + 1);
  if (page === failPage) {
   if (failMode === 'abort') {
    const err = new Error('request aborted');
    err.name = 'AbortError';
    throw err;
   }
   if (failMode === 'rate_limit') return makeResponse('too many requests', {status: 429, contentType: 'text/plain'});
   return makeResponse('<html>502 Bad Gateway</html>', {status: 502, contentType: 'text/html'});
  }
  if (lowUnique) {
   if (page <= 98) {
    const start = (page - 1) * LIMIT + 1;
    return makeResponse({count: 5031, rows: makeRows(Array.from({length: LIMIT}, (_, i) => start + i), validPredicate)});
   }
   if (page === 99) return makeResponse({count: 5031, rows: makeRows(Array.from({length: LIMIT}, (_, i) => 2 + i), validPredicate)});
   if (page === 100) return makeResponse({count: 5031, rows: makeRows(Array.from({length: LIMIT}, (_, i) => 3 + i), validPredicate)});
   return makeResponse({count: 5031, rows: makeRows(Array.from({length: 31}, (_, i) => 5001 + i), validPredicate)});
  }
  if (page <= 99) {
   const start = (page - 1) * LIMIT + 1;
   return makeResponse({count: 5031, rows: makeRows(Array.from({length: LIMIT}, (_, i) => start + i), validPredicate)});
  }
  if (page === 100) {
   // 2 ID trung voi trang 99 + 48 ID moi -> tong unique_rows = 4998 giong nhat ky 01/12 15:30
   const ids = [4949, 4950, ...Array.from({length: 48}, (_, i) => 4951 + i)];
   return makeResponse({count: 5031, rows: makeRows(ids, validPredicate)});
  }
  return makeResponse({count: 5031, rows: makeRows(Array.from({length: 33}, (_, i) => 4999 + i), validPredicate)});
 };
 return {fetchImpl, attemptsByPage};
}

test('(a1) trang cuoi loi mang AbortError sau du 4 lan thu, du 98% -> PARTIAL_LAST_PAGE, records > 0', async () => {
 const waits = [];
 const {fetchImpl, attemptsByPage} = makeShopee5031Feed({failPage: 101, failMode: 'abort'});
 const progress = {};
 const fetched = await fetchCouponPagesComplete('tok', {
  fetchImpl, progress, wave: 3, waitImpl: async ms => { waits.push(ms); }
 });
 assert.equal(attemptsByPage.get(101), 4);
 assert.deepEqual(waits, [1000, 2000, 3000]);
 assert.equal(fetched.stop, 'PARTIAL_LAST_PAGE');
 assert.equal(fetched.pages.length, 100);
 assert.equal(fetched.pages_fetched, 100);
 assert.equal(fetched.unique_rows, 4998);
 assert.equal(fetched.provider_count, 5031);
 assert.equal(fetched.partial_last_pages, 1);
 assert.equal(fetched.failed_last_page, 101);
 assert.equal(fetched.repair_passes, 0);

 const job = await runCouponPipeline(
  {execute: true, previousRows: 4500},
  {fetchImpl: makeShopee5031Feed({failPage: 101, failMode: 'abort'}).fetchImpl, recent: [{total_rows: 5031, selected_rows: 4921}]}
 );
 assert.equal(job.status, 'PUBLISHED');
 assert.equal(job.stop, 'PARTIAL_LAST_PAGE');
 assert.equal(job.partial_last_pages, 1);
 assert.equal(job.total_rows, 4998);
 assert.ok(job.records > 0);
});

test('(a2) trang cuoi loi HTTP/Content-Type (tai hien 01/12 15:30: 4998/5031) -> PARTIAL_LAST_PAGE, records > 0', async () => {
 const {fetchImpl, attemptsByPage} = makeShopee5031Feed({failPage: 101, failMode: 'http'});
 const job = await runCouponPipeline(
  {execute: true, previousRows: 4500},
  {fetchImpl, recent: [{total_rows: 5031, selected_rows: 4921}]}
 );
 assert.equal(attemptsByPage.get(101), 1);
 assert.equal(job.status, 'PUBLISHED');
 assert.equal(job.stop, 'PARTIAL_LAST_PAGE');
 assert.equal(job.partial_last_pages, 1);
 assert.equal(job.total_rows, 4998);
 assert.equal(job.records, 4998);
});

test('(b) loi o trang giua hoac trang ap chot (du unique >= 98%) -> HELD nhu cu', async () => {
 const mid = await runCouponPipeline(
  {execute: true, previousRows: 4500},
  {fetchImpl: makeShopee5031Feed({failPage: 50, failMode: 'http'}).fetchImpl, recent: [{total_rows: 5031, selected_rows: 4921}]}
 );
 assert.equal(mid.status, 'HELD');
 assert.equal(mid.reason, 'API_HTTP_OR_CONTENT_TYPE');
 assert.equal(mid.records, 0);
 assert.equal(mid.stop, 'FETCH_FAILED');
 assert.equal(mid.page, 50);
 assert.equal(mid.partial_last_pages, 0);

 // Trang 100 cua 101 (100*50=5000 < 5031): khong phai trang cuoi du da co 4950/5031 = 98.39%
 const preLast = await runCouponPipeline(
  {execute: true, previousRows: 4500},
  {fetchImpl: makeShopee5031Feed({failPage: 100, failMode: 'abort'}).fetchImpl, recent: [{total_rows: 5031, selected_rows: 4921}]}
 );
 assert.equal(preLast.status, 'HELD');
 assert.equal(preLast.reason, 'COUPON_JOB_FAILED');
 assert.equal(preLast.records, 0);
 assert.equal(preLast.stop, 'FETCH_FAILED');
 assert.equal(preLast.page, 100);
 assert.equal(preLast.partial_last_pages, 0);

 // API_RATE_LIMITED o trang cuoi van giu RATE_LIMITED_PARTIAL / HELD
 const waits = [];
 const rateFed = makeShopee5031Feed({failPage: 101, failMode: 'rate_limit'});
 const rateJob = await runCouponPipeline(
  {execute: true, previousRows: 4500, wave: 1, rateLimitWaits: [15000, 30000]},
  {fetchImpl: rateFed.fetchImpl, waitImpl: async ms => { waits.push(ms); }, recent: [{total_rows: 5031, selected_rows: 4921}]}
 );
 assert.equal(rateFed.attemptsByPage.get(101), 3);
 assert.deepEqual(waits, [15000, 30000]);
 assert.equal(rateJob.status, 'HELD');
 assert.equal(rateJob.reason, 'API_RATE_LIMITED');
 assert.equal(rateJob.stop, 'RATE_LIMITED_PARTIAL');
 assert.equal(rateJob.records, 0);
});

test('(c) trang cuoi loi nhung unique_rows < 98% provider_count -> HELD nhu cu', async () => {
 const {fetchImpl} = makeShopee5031Feed({failPage: 101, failMode: 'http', lowUnique: true});
 const job = await runCouponPipeline(
  {execute: true, previousRows: 4500},
  {fetchImpl, recent: [{total_rows: 5031, selected_rows: 4921}]}
 );
 assert.equal(job.status, 'HELD');
 assert.equal(job.reason, 'API_HTTP_OR_CONTENT_TYPE');
 assert.equal(job.records, 0);
 assert.equal(job.stop, 'FETCH_FAILED');
 assert.equal(job.unique_rows, 4900);
 assert.equal(job.provider_count, 5031);
 assert.equal(job.partial_last_pages, 0);
});

test('(d) trang cuoi loi nhung sau loc duoi baseline hoac duoi 1/2 recent -> HELD', async () => {
 const belowBaseline = await runCouponPipeline(
  {execute: true, previousRows: 5000},
  {fetchImpl: makeShopee5031Feed({failPage: 101, failMode: 'http'}).fetchImpl, recent: [{total_rows: 5031, selected_rows: 4921}]}
 );
 assert.equal(belowBaseline.status, 'HELD');
 assert.equal(belowBaseline.reason, 'COUPON_BELOW_BASELINE');
 assert.equal(belowBaseline.records, 0);
 assert.equal(belowBaseline.stop, 'PARTIAL_LAST_PAGE');
 assert.equal(belowBaseline.partial_last_pages, 1);

 const belowHalfSelected = await runCouponPipeline(
  {execute: true, previousRows: 4500},
  {
   fetchImpl: makeShopee5031Feed({failPage: 101, failMode: 'http', validPredicate: id => id <= 1000}).fetchImpl,
   recent: [{total_rows: 5031, selected_rows: 4921}]
  }
 );
 assert.equal(belowHalfSelected.status, 'HELD');
 assert.equal(belowHalfSelected.reason, 'COUPON_SELECTED_ROWS_BELOW_HALF');
 assert.equal(belowHalfSelected.records, 0);
 assert.equal(belowHalfSelected.stop, 'PARTIAL_LAST_PAGE');
});

test('(e) khong loi -> hanh vi cu khong doi (dem trang, stop, dau ra PUBLISHED)', async () => {
 const progress = {};
 const fetched = await fetchCouponPagesComplete('tok', {
  fetchImpl: makeShopee5031Feed().fetchImpl, progress, wave: 3, repair: false
 });
 assert.equal(fetched.stop, 'SHORT_PAGE');
 assert.equal(fetched.pages_fetched, 101);
 assert.equal(fetched.pages.length, 101);
 assert.equal(fetched.unique_rows, 5031);
 assert.equal(fetched.partial_last_pages, 0);

 const job = await runCouponPipeline(
  {execute: true, previousRows: 4500, repair: false},
  {fetchImpl: makeShopee5031Feed().fetchImpl, recent: [{total_rows: 5031, selected_rows: 4921}]}
 );
 assert.equal(job.status, 'PUBLISHED');
 assert.equal(job.total_rows, 5031);
 assert.equal(job.records, 5031);
 assert.equal('stop' in job, false);
 assert.equal('partial_last_pages' in job, false);

 // Kiem chung nhanh PROVIDER_COUNT_REACHED khi chia het LIMIT
 const exactFetch = async url => {
  const page = pageNumberFromUrl(url);
  const start = (page - 1) * LIMIT + 1;
  return makeResponse({count: 100, rows: makeRows(Array.from({length: LIMIT}, (_, i) => start + i))});
 };
 const exact = await fetchCouponPagesComplete('tok', {fetchImpl: exactFetch, wave: 3});
 assert.equal(exact.stop, 'PROVIDER_COUNT_REACHED');
 assert.equal(exact.pages_fetched, 2);
 assert.equal(exact.unique_rows, 100);
 assert.equal(exact.partial_last_pages, 0);
});

test('getRetry giu dung so lan thu lai khi phuc hoi o lan thu 4 va xu ly du lieu thieu', async () => {
 let calls = 0;
 const waits = [];
 const flaky = async () => {
  calls++;
  if (calls < 4) {
   const err = new TypeError('socket reset');
   throw err;
  }
  return makeResponse({count: 2, rows: [null, undefined, {id: ''}, {id: 'ok-1'}, {id: 'ok-2'}]});
 };
 const got = await fetchCouponPagesComplete('tok', {
  fetchImpl: flaky, wave: 1, waitImpl: async ms => { waits.push(ms); }
 });
 assert.equal(calls, 4);
 assert.deepEqual(waits, [1000, 2000, 3000]);
 assert.equal(got.stop, 'SHORT_PAGE');
 assert.equal(got.pages_fetched, 1);
 assert.equal(got.unique_rows, 2);
 assert.equal(got.partial_last_pages, 0);
});
