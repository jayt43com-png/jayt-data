import {createHash} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';

export const ENDPOINT = 'https://api.accesstrade.vn/v1/transactions';
const DAY = 86400000, OFFSET = 7 * 3600000;
const need = (ok, code) => { if (!ok) throw Error('AT_' + code); };
const member = (value, values) => values.includes(value) ? value : null;
const sid = value => typeof value === 'string' && /^jt-[a-f0-9]{32}$/.test(value) ? value : null;
const merchant = value => member(({tiki: 'tikivn', tiktok: 'tiktokshop'})[value] ?? value,
 ['shopee', 'tiktokshop', 'lazada', 'tikivn']);
const dimensions = ['merchant', 'industry', 'src', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
const funnelDimensions = dimensions.filter(key => key !== 'src');
const time = value => {
 need(typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)), 'TIME_INVALID');
 return Date.parse(value);
};
export const vnDay = value => new Date(value + OFFSET).toISOString().slice(0, 10);
export function dayWindow(day) {
 need(typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))
  && new Date(day).toISOString().slice(0, 10) === day, 'DAY_INVALID');
 const start = Date.parse(day + 'T00:00:00+07:00');
 return {since: new Date(start).toISOString(), until: new Date(start + DAY - 1).toISOString()};
}
const money = value => {
 need(['string', 'number'].includes(typeof value) && /^\d+(?:\.\d{1,2})?$/.test(String(value)), 'MONEY_INVALID');
 const [whole, fraction = ''] = String(value).split('.');
 const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
 need(Number.isSafeInteger(minor), 'MONEY_INVALID');
 return minor;
};
function normalize(raw, day) {
 need(raw && typeof raw === 'object' && typeof raw.order_id === 'string' && raw.order_id.length > 0
  && raw.order_id.length <= 200 && typeof raw.campaign_id === 'string'
  && /^[1-9]\d{0,24}$/.test(raw.campaign_id) && merchant(raw.merchant), 'ROW_INVALID');
 need(raw.currency === 'VND', 'CURRENCY_UNCONFIRMED');
 const status = new Map([['pending', 'pending'], ['approved', 'approved'], ['confirmed', 'approved'],
  ['cancelled', 'cancelled'], ['canceled', 'cancelled'], ['rejected', 'cancelled']]).get(raw.status);
 need(status, 'STATUS_UNKNOWN');
 const timestamp = time(raw.transaction_time);
 need(vnDay(timestamp) === day, 'OUTSIDE_DAY');
 return {order_hash: createHash('sha256').update(JSON.stringify([merchant(raw.merchant), raw.campaign_id, raw.order_id])).digest('hex'),
  merchant: merchant(raw.merchant), campaign_id: String(raw.campaign_id), status,
  order_value_minor: money(raw.transaction_value), commission_minor: money(raw.commission),
  aff_sid: sid(raw.aff_sid), transaction_time: new Date(timestamp).toISOString()};
}

// HOST supplies a transport; this module has no fetch, token reader or D1 client.
// Field meanings remain ASSUMED until a real order-level export is reconciled.
export async function collectTransactions({day, request, sleep = wait, maxPages = 200}) {
 const window = dayWindow(day);
 need(typeof request === 'function' && Number.isSafeInteger(maxPages) && maxPages >= 1 && maxPages <= 200, 'ARGUMENT_INVALID');
 const rows = new Map();
 let total = null, pages = null, duplicates = 0, calls = 0;
 for (let page = 1; page <= maxPages; page++) {
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
   calls++;
   try { response = await request({endpoint: ENDPOINT, ...window, page, limit: 50, timeout_ms: 10000}); }
   catch { response = {status: 503}; }
   if (response?.status === 200) break;
   need([429, 500, 502, 503, 504].includes(response?.status), 'HTTP_FAILED');
   need(attempt < 2, 'RETRY_EXHAUSTED');
   await sleep(Math.min(2000, 250 * 2 ** attempt));
  }
  need(/^application\/json(?:\s*;|$)/i.test(response.headers?.['content-type'] ?? ''), 'CONTENT_TYPE_INVALID');
  const text = typeof response.body === 'string' ? response.body : JSON.stringify(response.body);
  need(typeof text === 'string' && Buffer.byteLength(text) <= 4 * 1024 * 1024, 'BODY_INVALID');
  let body;
  try { body = JSON.parse(text); } catch { throw Error('AT_BODY_INVALID'); }
  need(body?.success === undefined || body.success === true, 'ENVELOPE_INVALID');
  const data = Array.isArray(body?.data) ? body : body?.data;
  need(Array.isArray(data?.data) && data.data.length <= 50 && (data.success === undefined || data.success === true), 'ENVELOPE_INVALID');
  const values = key => [body[key], data[key]].filter(value => value !== undefined);
  const metadata = key => {
   const valuesForKey = values(key);
   need(valuesForKey.every(value => Number.isSafeInteger(value) && value >= 0)
    && new Set(valuesForKey).size <= 1, 'METADATA_INVALID');
   return valuesForKey[0] ?? null;
  };
  const current = metadata('page'), pageCount = metadata('total_page');
  const counts = [...values('count'), ...values('total')];
  need(counts.every(value => Number.isSafeInteger(value) && value >= 0) && new Set(counts).size <= 1, 'METADATA_INVALID');
  const count = counts[0] ?? null;
  need(current === null || current === page, 'PAGE_INVALID');
  need(pageCount === null || pageCount <= maxPages && (pageCount > 0 || !data.data.length), 'PAGE_INVALID');
  need(total === null || count === null || total === count, 'COUNT_CHANGED');
  need(pages === null || pageCount === null || pages === pageCount, 'COUNT_CHANGED');
  total = count ?? total; pages = pageCount ?? pages;
  let added = 0;
  for (const raw of data.data) {
   const row = normalize(raw, day), prior = rows.get(row.order_hash);
   if (prior) {
    need(JSON.stringify(prior) === JSON.stringify(row), 'ORDER_CONFLICT');
    duplicates++;
   } else { rows.set(row.order_hash, row); added++; }
  }
  need(!data.data.length || added > 0, 'REPEATED_PAGE');
  need(total === null || rows.size <= total, 'INCOMPLETE');
  const done = pages !== null ? page >= Math.max(1, pages) || !data.data.length
   : data.data.length < 50 || total !== null && rows.size === total;
  if (done) {
   need((total === null || total === rows.size) && (pages === null || page === Math.max(1, pages)), 'INCOMPLETE');
   return {transactions: [...rows.values()], pages: page, calls, duplicates, window};
  }
 }
 throw Error('AT_PAGE_LIMIT');
}

function taxonomy(raw, articles) {
 const article = articles.find(item => item.utm_campaign === raw.utm_campaign && item.utm_content === raw.utm_content);
 return {merchant: merchant(raw.merchant),
  industry: member(raw.industry, ['dien-tu', 'gia-dung', 'lam-dep', 'thoi-trang', 'sach', 'an-uong', 'du-lich', 'khac']),
  src: member(raw.src, ['phim', 'sukien', 'caphe', 'sach', 'deal', 'voucher']),
  utm_source: member(raw.utm_source, ['facebook', 'tiktok', 'zalo', 'google', 'instagram', 'telegram', 'direct', 'jayt']),
  utm_medium: member(raw.utm_medium, ['social', 'organic', 'cpc', 'referral', 'email', 'none']),
  utm_campaign: article?.utm_campaign ?? null, utm_content: article?.utm_content ?? null};
}
const bucket = () => ({orders: 0, order_value_minor: 0, commission_minor: 0});
function add(target, row) {
 target.orders++;
 for (const key of ['order_value_minor', 'commission_minor']) {
  target[key] += row[key]; need(Number.isSafeInteger(target[key]), 'SUM_OVERFLOW');
 }
}
const latency = values => ({count: values.length, min_seconds: values.length ? Math.min(...values) : null,
 max_seconds: values.length ? Math.max(...values) : null,
 mean_seconds: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null});

export function reconcileTransactions(feed, {day, click_events, articles = []}) {
 need(Array.isArray(articles) && articles.every(item => /^campaign-[1-9]\d{0,3}$/.test(item?.utm_campaign)
  && /^post-[1-9]\d{0,3}$/.test(item?.utm_content)), 'ARTICLES_INVALID');
 need(click_events == null || Array.isArray(click_events), 'CLICKS_INVALID');
 const clicks = [], bySid = new Map(), ambiguous = new Set(), groups = new Map(), totals = {pending: bucket(), approved: bucket(), cancelled: bucket()};
 const groupFor = dims => {
  const key = JSON.stringify(dimensions.map(name => dims[name]));
  if (!groups.has(key)) groups.set(key, {...Object.fromEntries(dimensions.map(name => [name, dims[name]])), go_clicks: click_events == null ? null : 0,
   orders: 0, matched_orders: 0, pending: bucket(), approved: bucket(), cancelled: bucket(), delays: []});
  return groups.get(key);
 };
 for (const raw of click_events ?? []) {
  if (raw?.event !== 'go' || raw.redirected !== true) continue;
  const created_at = new Date(time(raw.created_at)).toISOString();
  const row = {event: 'go', redirected: true, created_at, ...taxonomy(raw, articles)};
  const key = sid(raw.aff_sid);
  if (key) {
   const prior = bySid.get(key);
   if (prior) {
    if (JSON.stringify(prior) !== JSON.stringify(row)) ambiguous.add(key);
    else continue;
   } else bySid.set(key, row);
  }
  clicks.push(row);
  if (vnDay(Date.parse(created_at)) === day) groupFor(row).go_clicks++;
 }
 const reasons = {}, delays = [];
 let matched = 0;
 for (const transaction of feed.transactions) {
  const click = bySid.get(transaction.aff_sid);
  const delay = click ? (Date.parse(transaction.transaction_time) - Date.parse(click.created_at)) / 1000 : null;
  const reason = click_events == null ? 'CLICK_DATA_MISSING' : !transaction.aff_sid ? 'AFF_SID_MISSING_OR_INVALID'
   : ambiguous.has(transaction.aff_sid) ? 'AFF_SID_AMBIGUOUS' : !click ? 'CLICK_NOT_FOUND'
   : click.merchant !== transaction.merchant ? 'MERCHANT_MISMATCH' : delay < 0 ? 'CLICK_AFTER_ORDER' : null;
  const dims = reason ? Object.fromEntries(dimensions.map(name => [name, name === 'merchant' ? transaction.merchant : null])) : click;
  const group = groupFor(dims);
  group.orders++; add(group[transaction.status], transaction); add(totals[transaction.status], transaction);
  if (reason) reasons[reason] = (reasons[reason] ?? 0) + 1;
  else { matched++; group.matched_orders++; group.delays.push(delay); delays.push(delay); }
 }
 const rows = [...groups.values()].map(({delays: values, ...row}) => ({...row,
  match_rate: row.orders && click_events != null ? row.matched_orders / row.orders : null, latency: latency(values)}));
 const aggregates = new Map();
 for (const row of rows.filter(row => row.orders > 0)) {
  const key = JSON.stringify(funnelDimensions.map(name => row[name]));
  const aggregate = aggregates.get(key) ?? {day, ...Object.fromEntries(funnelDimensions.map(name => [name, row[name]])),
   orders: 0, commission_minor: 0, confirmed_orders: 0, confirmed_minor: 0};
  aggregate.orders += row.orders;
  aggregate.commission_minor += row.pending.commission_minor + row.approved.commission_minor + row.cancelled.commission_minor;
  aggregate.confirmed_orders += row.approved.orders; aggregate.confirmed_minor += row.approved.commission_minor;
  need(Number.isSafeInteger(aggregate.commission_minor) && Number.isSafeInteger(aggregate.confirmed_minor), 'SUM_OVERFLOW');
  aggregates.set(key, aggregate);
 }
 return {totals, rows, reconciliation: {orders: feed.transactions.length, matched_orders: matched,
  match_rate: feed.transactions.length && click_events != null ? matched / feed.transactions.length : null,
  unmatched_reasons: reasons, latency: latency(delays)},
  funnel_input: {schema: 'jayt-funnel-input-v1', articles: articles.map(({utm_campaign, utm_content}) => ({utm_campaign, utm_content})),
   click_events: clicks.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'src'))),
   accesstrade: {schema: 'jayt-at-daily-v1', complete: true, currency: 'VND', from_day: day, to_day: day,
    rows: [...aggregates.values()].map(({commission_minor, confirmed_minor, ...row}) => ({...row,
     commission_vnd: commission_minor / 100, confirmed_commission_vnd: confirmed_minor / 100}))}}};
}
