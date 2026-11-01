import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {readToken} from './coupon-job.mjs';
import {d1Client} from './price-feed-job.mjs';

const ENDPOINT = 'https://api.accesstrade.vn/v1/transactions';
const LIMIT = 50, MAX_PAGES = 200, MAX_BYTES = 4 * 1024 * 1024;
const DAY = 86400000, VN_OFFSET = 7 * 3600000;
function need(condition, code) { if (!condition) throw Error(code); }
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const iso = value => new Date(value).toISOString();
const vnDay = value => iso(value + VN_OFFSET).slice(0, 10);

// Seven VN calendar days including today; today is only measured up to start.
export function revenueWindow(start) {
 need(Number.isSafeInteger(start), 'REVENUE_CLOCK_INVALID');
 const midnight = Date.parse(vnDay(start) + 'T00:00:00+07:00');
 return {since: iso(midnight - 6 * DAY), until: iso(start),
  from_day: vnDay(midnight - 6 * DAY), to_day: vnDay(start)};
}

function key(value) {
 if (Number.isSafeInteger(value) && value >= 0) return String(value);
 return typeof value === 'string' && /^[\p{L}\p{N}_.:-]{1,120}$/u.test(value) ? value : null;
}

// Only explicit decimal VND, at most two fractional digits. No separators,
// coercion of null/booleans, floating point summation or guessed zero values.
function money(value) {
 need(typeof value === 'string' || typeof value === 'number', 'REVENUE_MONEY_INVALID');
 const text = String(value);
 need(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text), 'REVENUE_MONEY_INVALID');
 const [whole, fraction = ''] = text.split('.');
 const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
 need(Number.isSafeInteger(cents), 'REVENUE_MONEY_INVALID');
 return cents;
}

// Candidate contract only, NOT a verified live AccessTrade response. Fail
// closed rather than guessing field meanings, currency, timezone or status.
export function parseTransaction(row, window) {
 need(object(row), 'REVENUE_ROW_INVALID');
 need(['transaction_id', 'id'].some(name => Object.hasOwn(row, name))
  && ['order_id', 'merchant', 'campaign_id', 'status', 'currency', 'transaction_time', 'order_value', 'commission']
   .every(name => Object.hasOwn(row, name)), 'REVENUE_ROW_SHAPE_UNKNOWN');
 const id = key(row.transaction_id ?? row.id), order = key(row.order_id);
 need(id && order, 'REVENUE_ID_REQUIRED');
 if (row.transaction_id !== undefined && row.id !== undefined) {
  need(key(row.transaction_id) === key(row.id), 'REVENUE_ID_AMBIGUOUS');
 }
 const merchant = key(row.merchant), campaign = key(row.campaign_id), status = key(row.status);
 need(merchant && campaign && status, 'REVENUE_DIMENSION_INVALID');
 need(row.currency === 'VND', 'REVENUE_CURRENCY_UNCONFIRMED');
 const time = row.transaction_time;
 need(typeof time === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(time), 'REVENUE_TIME_INVALID');
 const ms = Date.parse(time);
 // Date.parse normalizes impossible civil dates such as February 30.
 const civil = time.slice(0, 10), roundtrip = new Date(civil + 'T00:00:00Z');
 need(Number.isFinite(ms) && Number.isFinite(roundtrip.getTime()) && iso(roundtrip.getTime()).slice(0, 10) === civil
  && Number(time.slice(11, 13)) < 24 && Number(time.slice(14, 16)) < 60 && Number(time.slice(17, 19)) < 60, 'REVENUE_TIME_INVALID');
 need(ms >= Date.parse(window.since) && ms <= Date.parse(window.until), 'REVENUE_OUTSIDE_WINDOW');
 return {id, order, day: vnDay(ms), merchant, campaign_id: campaign, status,
  order_value_minor: money(row.order_value), commission_minor: money(row.commission)};
}

export function transactionEnvelope(body) {
 const knownEnvelope = value => object(value) && (value.success === undefined || value.success === true)
  && Object.keys(value).every(name => ['data', 'success', 'count', 'total', 'page', 'total_page'].includes(name));
 need(knownEnvelope(body), 'REVENUE_SOURCE_SHAPE_UNKNOWN');
 const data = Array.isArray(body.data) ? body : body.data;
 need(knownEnvelope(data) && Array.isArray(data.data), 'REVENUE_SOURCE_SHAPE_UNKNOWN');
 need(data.data.length <= LIMIT, 'REVENUE_PAGE_TOO_LARGE');
 const counts = [data.count, data.total, body.count, body.total].filter(v => v !== undefined);
 need(counts.every(v => Number.isSafeInteger(v) && v >= 0) && new Set(counts).size <= 1, 'REVENUE_COUNT_INVALID');
 const pages = [data.total_page, body.total_page].filter(v => v !== undefined);
 need(pages.every(v => Number.isSafeInteger(v) && v >= 0) && new Set(pages).size <= 1, 'REVENUE_COUNT_INVALID');
 need(pages[0] !== 0 || data.data.length === 0, 'REVENUE_COUNT_INVALID');
 const current = [data.page, body.page].filter(v => v !== undefined);
 need(current.every(v => Number.isSafeInteger(v) && v >= 1) && new Set(current).size <= 1, 'REVENUE_PAGE_INVALID');
 need(current[0] === undefined || pages[0] === undefined || current[0] <= Math.max(1, pages[0]), 'REVENUE_PAGE_INVALID');
 return {rows: data.data, count: counts[0] ?? null, page: current[0] ?? null, total_page: pages[0] ?? null};
}

async function sourcePage(url, token, fetchImpl, now, sleep) {
 for (let retry = 0; ; retry++) {
  let retryMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
   const response = await fetchImpl(url, {method: 'GET', redirect: 'manual', signal: controller.signal,
    headers: {Authorization: 'token ' + token, Accept: 'application/json'}});
   need(response.status !== 403, 'REVENUE_SOURCE_FORBIDDEN_403');
   need(response.status === 200 || response.status === 429, 'REVENUE_SOURCE_HTTP_FAILED');
   need(response.status !== 429 || retry < 2, 'REVENUE_SOURCE_RATE_LIMITED_429');
   need(/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || ''), 'REVENUE_SOURCE_CONTENT_TYPE_INVALID');
   need(!(Number(response.headers.get('content-length')) > MAX_BYTES), 'REVENUE_SOURCE_MAX_BYTES');
   const text = await response.text();
   need(Buffer.byteLength(text) <= MAX_BYTES, 'REVENUE_SOURCE_MAX_BYTES');
   let body;
   try { body = JSON.parse(text); } catch { throw Error('REVENUE_SOURCE_JSON_INVALID'); }
   if (response.status !== 429) return {...transactionEnvelope(body), observed_at: iso(now())};
   const delay = body?.retry_after ?? response.headers.get('retry-after');
   need((typeof delay === 'number' || typeof delay === 'string' && /^\d+(?:\.\d+)?$/.test(delay))
    && Number.isFinite(Number(delay)) && Number(delay) >= 0 && Number(delay) * 1000 <= 2147483647, 'REVENUE_RETRY_AFTER_INVALID');
   retryMs = Number(delay) * 1000;
  } finally { clearTimeout(timer); }
  await sleep(retryMs);
 }
}

export async function collectRevenue(token, {window, fetchImpl, now, sleep = wait, maxPages = MAX_PAGES}) {
 need(Number.isSafeInteger(maxPages) && maxPages > 0 && maxPages <= MAX_PAGES, 'REVENUE_PAGE_CAP_INVALID');
 const transactions = new Map(), orders = new Set(), groups = new Map();
 let count = null, totalPages = null, duplicates = 0, observed_at;
 for (let page = 1; page <= maxPages; page++) {
  const url = new URL(ENDPOINT);
  for (const [name, value] of Object.entries({since: window.since, until: window.until, limit: LIMIT, page})) url.searchParams.set(name, value);
  const source = await sourcePage(url.href, token, fetchImpl, now, sleep);
  need(source.page === null || source.page === page, 'REVENUE_PAGE_INVALID');
  observed_at = source.observed_at;
  if (source.count !== null) {
   need(count === null || count === source.count, 'REVENUE_COUNT_CHANGED');
   count = source.count;
  }
  if (source.total_page !== null) {
   need(totalPages === null || totalPages === source.total_page, 'REVENUE_COUNT_CHANGED');
   totalPages = source.total_page;
  }
  let added = 0;
  for (const raw of source.rows) {
   const row = parseTransaction(raw, window), previous = transactions.get(row.id);
   if (previous) {
    need(JSON.stringify(previous) === JSON.stringify(row), 'REVENUE_DUPLICATE_CONFLICT');
    duplicates++;
    continue;
   }
   // Without a confirmed line-item contract, two transactions for one order
   // could double the order value. Hold rather than summing ambiguous totals.
   const orderKey = JSON.stringify([row.merchant, row.order]);
   need(!orders.has(orderKey), 'REVENUE_ORDER_AMBIGUOUS');
   orders.add(orderKey); transactions.set(row.id, row); added++;
   const groupKey = JSON.stringify([row.day, row.merchant, row.campaign_id, row.status]);
   const group = groups.get(groupKey) || {day: row.day, merchant: row.merchant, campaign_id: row.campaign_id,
    status: row.status, orders: 0, order_value_minor: 0, commission_minor: 0};
   group.orders++;
   group.order_value_minor += row.order_value_minor; group.commission_minor += row.commission_minor;
   need(Number.isSafeInteger(group.order_value_minor) && Number.isSafeInteger(group.commission_minor), 'REVENUE_SUM_OVERFLOW');
   groups.set(groupKey, group);
  }
  need(count === null || transactions.size <= count, 'REVENUE_COUNT_INVALID');
  need(!source.rows.length || added > 0, 'REVENUE_REPEATED_PAGE');
  const finished = totalPages !== null ? !source.rows.length || page >= Math.max(1, totalPages)
   : source.rows.length < LIMIT || count !== null && transactions.size === count;
  if (finished) {
   need(count === null || count === transactions.size, 'REVENUE_FETCH_INCOMPLETE');
   need(totalPages === null || page === Math.max(1, totalPages), 'REVENUE_FETCH_INCOMPLETE');
   return {rows: [...groups.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    total_rows: transactions.size, duplicates, pages: page, observed_at};
  }
 }
 throw Error('REVENUE_FETCH_INCOMPLETE');
}

function* batches(rows) {
 let batch = [], bytes = 2;
 for (const row of rows) {
  const size = Buffer.byteLength(JSON.stringify(row)) + 1;
  if (batch.length && (batch.length >= 100 || bytes + size > 48000)) { yield batch; batch = []; bytes = 2; }
  batch.push(row); bytes += size;
 }
 if (batch.length) yield batch;
}

export async function runRevenueJob(options = {}, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now,
 env = process.env, query: injectedQuery, sleep = wait} = {}) {
 try {
  const requested_at = iso(now()), window = revenueWindow(Date.parse(requested_at));
  const token = await readToken(options.envFile ?? env.ACCESSTRADE_ENV_FILE);
  const feed = await collectRevenue(token, {window, fetchImpl, now, sleep});
  const received_at = iso(now());
  const report = {total_rows: feed.total_rows, duplicates: feed.duplicates, pages: feed.pages,
   window, observed_at: feed.observed_at, currency: 'VND', rows: feed.rows.map(row => ({
    day: row.day, merchant: row.merchant, campaign_id: row.campaign_id, status: row.status, orders: row.orders,
    order_value_vnd: row.order_value_minor / 100, commission_vnd: row.commission_minor / 100}))};
  if (!options.execute) return {status: 'DRY_RUN', ...report, writes: 0};
  const query = injectedQuery || d1Client(env, fetchImpl);
  const previous = await query('SELECT run_id FROM revenue_runs ORDER BY rowid DESC LIMIT 1');
  const parent = previous.results[0]?.run_id ?? null, runId = randomUUID();
  let batchCount = 0;
  // Staging contains aggregates only: no transaction/order/customer identifiers.
  for (const batch of batches(feed.rows)) {
   await query('INSERT INTO revenue_stage (run_id, batch_no, payload) VALUES (?, ?, ?)', [runId, batchCount++, JSON.stringify(batch)]);
  }
  await query(`INSERT INTO revenue_runs (run_id, parent_run_id, requested_at, received_at, observed_at, published_at,
   from_day, to_day, total_orders, aggregate_rows, batches, source_url)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [runId, parent, requested_at, received_at,
   feed.observed_at, iso(now()), window.from_day, window.to_day, feed.total_rows, feed.rows.length, batchCount, ENDPOINT]);
  return {status: 'PUBLISHED', ...report};
 } catch (error) {
  // Never echo a response, file path or arbitrary exception (possibly a token).
  const codes = /^(?:REVENUE_(?:CLOCK_INVALID|MONEY_INVALID|ROW_INVALID|ROW_SHAPE_UNKNOWN|ID_REQUIRED|ID_AMBIGUOUS|DIMENSION_INVALID|CURRENCY_UNCONFIRMED|TIME_INVALID|OUTSIDE_WINDOW|SOURCE_SHAPE_UNKNOWN|PAGE_TOO_LARGE|PAGE_INVALID|COUNT_INVALID|COUNT_CHANGED|PAGE_CAP_INVALID|SOURCE_FORBIDDEN_403|SOURCE_HTTP_FAILED|SOURCE_RATE_LIMITED_429|RETRY_AFTER_INVALID|SOURCE_CONTENT_TYPE_INVALID|SOURCE_MAX_BYTES|SOURCE_JSON_INVALID|DUPLICATE_CONFLICT|ORDER_AMBIGUOUS|SUM_OVERFLOW|REPEATED_PAGE|FETCH_INCOMPLETE)|ACCESSTRADE_ENV_FILE_REQUIRED|ACCESSTRADE_API_TOKEN_MISSING|D1_CONFIG_REQUIRED|D1_REQUEST_FAILED)$/;
  return {status: 'HELD', reason: codes.test(error?.message || '') ? error.message : 'REVENUE_JOB_FAILED', rows: []};
 }
}

export function argumentsFor(args) {
 need(args.length <= 1 && args.every(arg => arg === '--dry-run' || arg === '--execute'), 'ARGUMENTS_INVALID');
 return {execute: args[0] === '--execute'};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let result;
 try { result = await runRevenueJob(argumentsFor(process.argv.slice(2))); }
 catch { result = {status: 'HELD', reason: 'ARGUMENTS_INVALID', rows: []}; }
 console.log(JSON.stringify(result));
 if (result.status === 'HELD') process.exitCode = 1;
}
