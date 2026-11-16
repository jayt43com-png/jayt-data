import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {get} from '../src/accesstrade.js';
import {readToken} from './coupon-job.mjs';
import {revenueWindow, transactionEnvelope} from './revenue-job.mjs';

const ENDPOINT = 'https://api.accesstrade.vn/v1/transactions';
const MERCHANTS = ['shopee', 'tiktokshop', 'lazada', 'tikivn'];
const safeErrors = new Set(['ACCESSTRADE_ENV_FILE_REQUIRED', 'ACCESSTRADE_API_TOKEN_MISSING',
 'API_HTTP_OR_CONTENT_TYPE', 'API_RATE_LIMITED', 'MAX_BYTES', 'REPORT_PAGE_LIMIT', 'REPORT_REPEATED_PAGE',
 'REPORT_COUNT_CHANGED', 'REPORT_INCOMPLETE', 'REVENUE_SOURCE_SHAPE_UNKNOWN',
 'REVENUE_PAGE_TOO_LARGE', 'REVENUE_COUNT_INVALID', 'REVENUE_PAGE_INVALID',
 'REPORT_ROW_INVALID', 'REPORT_TIME_INVALID', 'REPORT_SUM_OVERFLOW']);

const BASE_MISSING = ['CLICK_API_CONTRACT_MISSING', 'QUALITY_CLICK_DEFINITION_MISSING', 'JAYT_D1_CLICK_SCHEMA_MISSING'];
const cancelled = new Set(['cancelled', 'canceled', 'rejected']);
const active = new Set(['pending', 'approved', 'confirmed', 'success']);
// No free text from a customer transaction is published, including rejection text.
const reasonLabels = new Map([
 ['customer cancelled', 'Khách hủy đơn'], ['khách hủy đơn', 'Khách hủy đơn'],
 ['order cancelled', 'Đơn hàng bị hủy'], ['đơn hàng bị hủy', 'Đơn hàng bị hủy'],
 ['returned', 'Trả hàng'], ['trả hàng', 'Trả hàng'],
 ['invalid order', 'Đơn không hợp lệ'], ['đơn không hợp lệ', 'Đơn không hợp lệ']
]);
function amount(value) {
 if (!(typeof value === 'number' || typeof value === 'string') || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) return null;
 const [whole, fraction = ''] = String(value).split('.');
 const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
 return Number.isSafeInteger(minor) ? minor : null;
}
function newGroup() {
 return {orders: 0, cancelled_orders: 0, cancellation_reasons: {}, commission: 0,
  confirmed_orders: 0, confirmed_commission: 0, transaction_value: 0, missing: new Set(BASE_MISSING)};
}
function add(group, raw) {
 group.orders++;
 const status = typeof raw.status === 'string' ? raw.status.toLowerCase().trim() : null;
 const hasReason = typeof raw.reason_rejected === 'string' && raw.reason_rejected.trim().length > 0;
 const rejected = cancelled.has(status) || hasReason;
 if (rejected) {
  if (group.cancelled_orders !== null) group.cancelled_orders++;
  const label = hasReason ? reasonLabels.get(raw.reason_rejected.toLowerCase().trim())
   || 'Lý do khác; xem chi tiết tại cổng AccessTrade riêng' : 'Nguồn chưa có lý do';
  group.cancellation_reasons[label] = (group.cancellation_reasons[label] || 0) + 1;
 } else if (!active.has(status)) {
  group.cancelled_orders = null;
  group.missing.add('CANCELLATION_STATUS_UNKNOWN');
 }
 for (const field of ['commission', 'transaction_value']) {
  const value = amount(raw[field]);
  if (value === null) { group[field] = null; group.missing.add(field.toUpperCase() + '_MISSING_OR_INVALID'); }
  else if (group[field] !== null) {
   group[field] += value;
   if (!Number.isSafeInteger(group[field])) throw Error('REPORT_SUM_OVERFLOW');
  }
 }
 if (raw.is_confirmed === true) {
  if (group.confirmed_orders !== null) group.confirmed_orders++;
  const value = amount(raw.commission);
  if (value === null) group.confirmed_commission = null;
  else if (group.confirmed_commission !== null) {
   group.confirmed_commission += value;
   if (!Number.isSafeInteger(group.confirmed_commission)) throw Error('REPORT_SUM_OVERFLOW');
  }
 } else if (raw.is_confirmed !== false) {
  group.confirmed_orders = null; group.confirmed_commission = null;
  group.missing.add('IS_CONFIRMED_MISSING_OR_INVALID');
 }
}
function publicGroup(group) {
 if (!group) return {clicks: null, quality_clicks: null, orders: null, cancelled_orders: null,
  cancellation_reasons: null, commission: null, transaction_value: null, confirmed_orders: null,
  confirmed_commission: null, jayt_clicks: null, click_comparison: null,
  missing: [...BASE_MISSING, 'NO_TRANSACTIONS_FOR_MERCHANT_OR_DAY']};
 const result = {...group, clicks: null, quality_clicks: null, jayt_clicks: null, click_comparison: null,
  missing: [...group.missing]};
 if (group.cancelled_orders === null) result.cancellation_reasons = null;
 for (const field of ['commission', 'confirmed_commission', 'transaction_value']) if (result[field] !== null) result[field] /= 100;
 return result;
}

// Compare only verified, equally scoped counters. Missing never means zero.
export function compareClicks(accessTrade, jayt) {
 if (![accessTrade, jayt].every(v => Number.isSafeInteger(v) && v >= 0)) return null;
 const ratio = jayt === 0 ? (accessTrade === 0 ? 0 : null) : Math.abs(accessTrade - jayt) / jayt;
 return {relative_difference: ratio, warning: jayt === 0 ? accessTrade > 0 : ratio > 0.3};
}

export async function collectReportPages(token, {window, fetchImpl, now = Date.now, progress = {calls: 0}}) {
 const seen = new Set(), merchants = new Set(MERCHANTS), groups = new Map(), daily = new Map();
 let count = null, totalPages = null, rows = 0;
 for (let page = 1; page <= 20; page++) {
  const url = new URL(ENDPOINT);
  for (const [key, value] of Object.entries({since: window.since, until: window.until, limit: 50, page})) url.searchParams.set(key, value);
  progress.calls++;
  const response = await get(url.href, token, fetchImpl, now);
  const source = transactionEnvelope(JSON.parse(response.text));
  if (source.page !== null && source.page !== page) throw Error('REVENUE_PAGE_INVALID');
  if (source.count !== null) {
   if (count !== null && count !== source.count) throw Error('REPORT_COUNT_CHANGED');
   count = source.count;
  }
  if (source.total_page !== null) {
   if (totalPages !== null && totalPages !== source.total_page) throw Error('REPORT_COUNT_CHANGED');
   totalPages = source.total_page;
  }
  const signature = JSON.stringify(source.rows);
  if (source.rows.length && seen.has(signature)) throw Error('REPORT_REPEATED_PAGE');
  seen.add(signature);
  rows += source.rows.length;
  for (const raw of source.rows) {
   if (typeof raw?.merchant !== 'string' || !/^[a-z][a-z0-9_.-]{0,79}$/i.test(raw.merchant)) throw Error('REPORT_ROW_INVALID');
   const merchant = ({tiki: 'tikivn', tiktok: 'tiktokshop'})[raw.merchant.toLowerCase()] || raw.merchant.toLowerCase();
   const time = typeof raw.transaction_time === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(raw.transaction_time)
    ? Date.parse(raw.transaction_time) : NaN;
   if (!Number.isFinite(time) || time < Date.parse(window.since) || time > Date.parse(window.until)) throw Error('REPORT_TIME_INVALID');
   const day = new Date(time + 7 * 3600000).toISOString().slice(0, 10);
   merchants.add(merchant);
   if (!groups.has(merchant)) groups.set(merchant, newGroup());
   if (!daily.has(merchant)) daily.set(merchant, new Map());
   if (!daily.get(merchant).has(day)) daily.get(merchant).set(day, newGroup());
   add(groups.get(merchant), raw); add(daily.get(merchant).get(day), raw);
  }
  if (count !== null && rows > count) throw Error('REPORT_INCOMPLETE');
  const finished = totalPages !== null ? page >= Math.max(1, totalPages) || !source.rows.length
   : source.rows.length < 50 || count !== null && rows === count;
  if (finished) {
   if (count !== null && rows !== count || totalPages !== null && page !== Math.max(1, totalPages)) throw Error('REPORT_INCOMPLETE');
   return {merchants: [...merchants].sort(), groups, daily, rows, pages: page};
  }
 }
 throw Error('REPORT_PAGE_LIMIT');
}

export async function affiliateReport({env = process.env, fetchImpl = (...args) => globalThis.fetch(...args),
 now = Date.now, tokenReader = readToken} = {}) {
 const generated_at = new Date(now()).toISOString(), window = revenueWindow(Date.parse(generated_at));
 const progress = {calls: 0};
 let source = null, error = null;
 try {
  const token = await tokenReader(env.ACCESSTRADE_ENV_FILE);
  source = await collectReportPages(token, {window, fetchImpl, now, progress});
 } catch (failure) {
  error = safeErrors.has(failure?.message) ? failure.message : 'REPORT_SOURCE_FAILED';
 }
 const days = Array.from({length: 7}, (_, i) => new Date(Date.parse(window.from_day + 'T00:00:00Z') + i * 86400000).toISOString().slice(0, 10));
 return {schema: 'jayt-affiliate-report-v1', status: error ? 'SOURCE_FAILED' : 'MISSING_DATA', generated_at,
  window, currency: null, source: {endpoint: ENDPOINT, calls: progress.calls, max_calls: 20,
   complete: source !== null, rows_received: source?.rows ?? null, pages: source?.pages ?? null,
   error, contract_verified: true},
  merchants: (source?.merchants ?? MERCHANTS).map(merchant => {
   const summary = publicGroup(source?.groups.get(merchant));
   return {merchant, ...summary, missing: [...summary.missing, ...(error ? [error] : [])],
    daily: days.map(day => ({day, ...publicGroup(source?.daily.get(merchant)?.get(day))}))};
  }),
  reconciliation: [
   {host: 's.shopee.vn', portal: 'Shopee Affiliate', reason: 'Cần đối soát ở cổng riêng của sàn; chưa có số được xác minh ở AccessTrade.'},
   {host: 's.lazada.vn', portal: 'Lazada Affiliate', reason: 'Cần đối soát ở cổng riêng của sàn; chưa có số được xác minh ở AccessTrade.'}
  ],
  notes: ['Nguồn: các trường giao dịch do Cố vấn xác nhận ngày 02/11; mỗi dòng được đếm là một giao dịch/đơn nguồn, không khử trùng đơn vì nguồn không có mã đơn.',
   'Tiền cộng theo đơn vị nguồn; currency null vì chưa có trường xác nhận loại tiền. Commission gồm mọi trạng thái; confirmed_commission chỉ lấy is_confirmed=true.',
   'Trạng thái hủy chỉ nhận cancelled/canceled/rejected hoặc reason_rejected có nội dung; trạng thái khác chưa rõ nghĩa giữ null. Lý do tự do được gom nhãn để bảo vệ thông tin khách.',
   'Ngày theo Việt Nam; hôm nay chỉ tính đến giờ chạy. Null là thiếu dữ liệu, không phải 0; click_time không phải số lượt bấm.',
   'Repo không có bảng đếm bấm theo sàn đã xác minh; không truy vấn hay ghi D1.',
   'Hoa hồng không đồng nghĩa với tiền đã nhận.'], d1_writes: 0};
}

export async function writeReport(report, directory = new URL('../reports/', import.meta.url)) {
 const date = report.window.to_day;
 if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('REPORT_DATE_INVALID');
 await mkdir(directory, {recursive: true});
 const file = new URL('affiliate-' + date + '.json', directory);
 await writeFile(file, JSON.stringify(report, null, 2) + '\n', 'utf8');
 return file;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  if (process.argv.length !== 2) throw Error('REPORT_ARGUMENTS_INVALID');
  const report = await affiliateReport();
  await writeReport(report);
  console.log(JSON.stringify(report));
  process.exitCode = report.status === 'SOURCE_FAILED' ? 1 : 2;
 } catch {
  console.log(JSON.stringify({status: 'FAILED', reason: 'REPORT_ARGUMENTS_OR_OUTPUT_FAILED'}));
  process.exitCode = 1;
 }
}
