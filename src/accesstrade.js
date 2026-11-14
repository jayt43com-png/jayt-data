import {sha} from './normalize.js';

const ORIGIN = 'https://api.accesstrade.vn';
const LIMIT = 50;
const MAX_BYTES = 4 * 1024 * 1024;
// The campaigns listing grew to ~14 MB on 09/11 (27 campaigns with long terms) and made every cron run fail with MAX_BYTES. Only that listing may be large;
// coupon pages stay at 4 MB.
const MAX_CAMPAIGN_BYTES = 32 * 1024 * 1024;

// 14/11: AccessTrade answers 429 + Retry-After when pages come back to back (feeds died at page 2 from 13/11 23:45).
// Only 429 is retried, and only briefly: <= 5 tries per call, a Retry-After above 5 s (or a non-numeric one, e.g. an HTTP-date) fails FAST with API_RATE_LIMITED instead of firing again into the window,
// the total waiting of one call is capped, and a run-wide ledger caps retries across ALL calls (a Worker run shares ~50 subrequests): beyond it, the first 429 is final.
export const RETRY_AFTER_MAX_MS = 5000, CALL_WAIT_BUDGET_MS = 8000, LEDGER_WINDOW_MS = 60000, LEDGER_MAX_RETRIES = 12;
const ledger = {start: 0, retries: 0};
export function resetRetryLedger() { ledger.start = 0; ledger.retries = 0; }
function ledgerAllows(nowMs) {
 if (nowMs - ledger.start >= LEDGER_WINDOW_MS) { ledger.start = nowMs; ledger.retries = 0; }
 return ledger.retries < LEDGER_MAX_RETRIES;
}
export async function get(url, token, fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now, maxBytes = MAX_BYTES, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
 let waited = 0;
 for (let attempt = 1; ; attempt++) {
  try { return await getOnce(url, token, fetchImpl, now, maxBytes); }
  catch (error) {
   if (error?.message !== 'API_RATE_LIMITED') throw error;
   const delay = Math.min(RETRY_AFTER_MAX_MS, (error.retryAfterMs ?? 1000) + 250);
   // Fail fast (keep the real reason: rate limited): server asked for more than we may wait, out of tries, per-call budget spent, or the run-wide retry ledger is empty.
   if (error.retryAfterMs === null || error.retryAfterMs > RETRY_AFTER_MAX_MS || attempt >= 5 || waited + delay > CALL_WAIT_BUDGET_MS || !ledgerAllows(now())) throw error;
   ledger.retries++; waited += delay;
   await sleep(delay);
  }
 }
}async function getOnce(url, token, fetchImpl, now, maxBytes) {
 const u = new URL(url);
 if (u.origin !== ORIGIN || u.username || u.password) throw Error('API_ORIGIN_REJECTED');
 const controller = new AbortController();
 const timer = setTimeout(() => controller.abort(), 10000);
 try {
  // Workers reject redirect:'error' and credentials; manual keeps the token off any redirect because only status 200 passes.
  const response = await fetchImpl(u.href, {method:'GET', headers:{Authorization:'token ' + token, Accept:'application/json'}, redirect:'manual', signal:controller.signal});
  if (response.status === 429) {
   // retryAfterMs: null = a Retry-After we cannot honour (HTTP-date, NaN, negative): fail fast. Absent header = default 1 s.
   const header = response.headers.get('retry-after'), wait = header === null ? undefined : Number(header);
   try { await response.body?.cancel(); } catch {}
   throw Object.assign(Error('API_RATE_LIMITED'), {retryAfterMs: header === null ? 1000 : Number.isFinite(wait) && wait > 0 ? wait * 1000 : null});
  }
  if (response.status !== 200 || !/^application\/json/i.test(response.headers.get('content-type') || '')) throw Error('API_HTTP_OR_CONTENT_TYPE');
  if (Number(response.headers.get('content-length')) > maxBytes) throw Error('MAX_BYTES');
  const text = await response.text();
  if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) throw Error('MAX_BYTES');
  return {text, observed_at:new Date(now()).toISOString()};
 } finally {
  clearTimeout(timer);
 }
}

export function envelope(d) {
 const e = Array.isArray(d?.data) ? d : d?.data;
 if (d?.success === false || !e || !Array.isArray(e.data)) throw Error('ENVELOPE_REJECTED');
 return {rows:e.data, count:e.count ?? d.count ?? d.total ?? null};
}

function space(text, i) {
 while (/\s/.test(text[i] || '') && i < text.length) i++;
 return i;
}

// Skip large descriptions with indexOf, respecting escaped quotes and nested JSON.
function stringEnd(text, start) {
 let end = start;
 while ((end = text.indexOf('"', end + 1)) !== -1) {
  let slashes = 0;
  for (let i = end - 1; text[i] === '\\'; i--) slashes++;
  if (slashes % 2 === 0) return end + 1;
 }
 throw Error('CAMPAIGN_JSON_REJECTED');
}

function valueEnd(text, start) {
 if (text[start] === '"') return stringEnd(text, start);
 if (text[start] !== '{' && text[start] !== '[') {
  let end = start;
  while (end < text.length && !/[\s,}\]]/.test(text[end])) end++;
  if (end === start) throw Error('CAMPAIGN_JSON_REJECTED');
  return end;
 }
 const stack = [text[start]];
 const tokens = /[{}\[\]"]/g;
 tokens.lastIndex = start + 1;
 let match;
 while ((match = tokens.exec(text))) {
  const c = match[0];
  if (c === '"') tokens.lastIndex = stringEnd(text, match.index);
  else if (c === '{' || c === '[') stack.push(c);
  else {
   if (stack.pop() !== (c === '}' ? '{' : '[')) throw Error('CAMPAIGN_JSON_REJECTED');
   if (!stack.length) return tokens.lastIndex;
  }
 }
 throw Error('CAMPAIGN_JSON_REJECTED');
}

function fields(text, start) {
 if (text[start] !== '{') throw Error('CAMPAIGN_ENVELOPE_REJECTED');
 const result = new Map();
 let i = space(text, start + 1);
 while (text[i] !== '}') {
  if (text[i] !== '"') throw Error('CAMPAIGN_JSON_REJECTED');
  const end = stringEnd(text, i);
  const key = JSON.parse(text.slice(i, end));
  if (result.has(key)) throw Error('CAMPAIGN_DUPLICATE_KEY');
  i = space(text, end);
  if (text[i] !== ':') throw Error('CAMPAIGN_JSON_REJECTED');
  const begin = space(text, i + 1);
  i = valueEnd(text, begin);
  result.set(key, {start:begin, end:i});
  i = space(text, i);
  if (text[i] === '}') break;
  if (text[i] !== ',') throw Error('CAMPAIGN_JSON_REJECTED');
  i = space(text, i + 1);
  if (text[i] === '}') throw Error('CAMPAIGN_JSON_REJECTED');
 }
 return result;
}

// Never JSON.parse the campaign response (up to 3 MB). Only the selected Tiki
// object and small envelope scalars are parsed; its exact slice is the witness.
export function campaignPage(text) {
 const rootStart = space(text, 0);
 const rootEnd = valueEnd(text, rootStart);
 if (space(text, rootEnd) !== text.length) throw Error('CAMPAIGN_JSON_REJECTED');
 const root = fields(text, rootStart);
 const read = (map, key) => {
  const span = map.get(key);
  return span ? text.slice(span.start, span.end) : null;
 };
 if (read(root, 'success') === 'false') throw Error('ENVELOPE_REJECTED');
 let data = root.get('data');
 if (!data) throw Error('ENVELOPE_REJECTED');
 let inner = root;
 if (text[data.start] === '{') {
  inner = fields(text, data.start);
  if (read(inner, 'success') === 'false') throw Error('ENVELOPE_REJECTED');
  data = inner.get('data');
 }
 if (!data || text[data.start] !== '[') throw Error('ENVELOPE_REJECTED');
 const selected = [], ids = [];
 let count = 0, i = space(text, data.start + 1);
 while (text[i] !== ']') {
  const end = valueEnd(text, i);
  if (text[i] !== '{' || end >= data.end || ++count > LIMIT) throw Error('PROVIDER_PAGE_LIMIT_VIOLATION');
  const rowFields = fields(text, i);
  const id = read(rowFields, 'id');
  if (!id || id.length > 200) throw Error('CAMPAIGN_ID_REJECTED');
  ids.push(JSON.parse(id));
  const hit = text.indexOf('"tikivn"', i);
  const merchant = read(rowFields, 'merchant');
  if (hit !== -1 && hit < end && merchant && JSON.parse(merchant) === 'tikivn') {
   const raw = text.slice(i, end);
   const row = JSON.parse(raw);
   if (row.merchant === 'tikivn') selected.push({row, raw});
  }
  i = space(text, end);
  if (text[i] === ']') break;
  if (text[i] !== ',') throw Error('CAMPAIGN_JSON_REJECTED');
  i = space(text, i + 1);
  if (text[i] === ']') throw Error('CAMPAIGN_JSON_REJECTED');
 }
 const number = key => {
  const raw = read(inner, key) ?? read(root, key);
  return raw && /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
 };
 return {selected, ids, rows:count, count:number('count') ?? number('total'), total_page:number('total_page')};
}

// Workers throw "Illegal invocation" when fetch is called detached from globalThis.
export async function collect(env, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now} = {}) {
 if (!env.ACCESSTRADE_API_TOKEN || !/^\d+$/.test(env.PUBLISHER_ID || '')) throw Error('CONFIG_REQUIRED');
 const captures = [], campaigns = [], pages = [];
 async function capture(file, endpoint, campaign = false) {
  const x = await get(endpoint, env.ACCESSTRADE_API_TOKEN, fetchImpl, now, campaign ? MAX_CAMPAIGN_BYTES : MAX_BYTES);
  const evidence = {file, endpoint, observed_at:x.observed_at};
  if (campaign) return {...x, evidence};
  evidence.response_sha256 = await sha(x.text);
  captures.push(evidence);
  return {data:JSON.parse(x.text), evidence};
 }
 let campaignsComplete = false;
 const campaignSignatures = new Set();
 for (let page = 1; page <= 4; page++) {
  const x = await capture('campaigns-' + page + '.json', ORIGIN + '/v1/campaigns?approval=successful&limit=50&page=' + page, true);
  const e = campaignPage(x.text);
  const signature = JSON.stringify(e.ids);
  if (campaignSignatures.has(signature)) break;
  campaignSignatures.add(signature);
  for (const {row, raw} of e.selected) {
   const evidence = {...x.evidence, response_sha256:await sha(raw)};
   captures.push(evidence);
   campaigns.push({row, evidence});
  }
  if (e.rows < LIMIT || e.total_page !== null && page >= e.total_page || e.count !== null && page * LIMIT >= e.count) {
   campaignsComplete = true;
   break;
  }
 }
 const merchants = await capture('merchants.json', ORIGIN + '/v1/offers_informations/merchant_list');
 const listed = (Array.isArray(merchants.data?.data) ? merchants.data.data : []).find(m => m?.login_name === 'tikivn');
 const merchantId = String(listed?.id ?? '');
 if (merchants.data?.success === false || !/^\d+$/.test(merchantId)) throw Error('SCOPED_MERCHANT_NOT_LISTED');
 const seen = new Set();
 let stop = 'MAX_PAGES_REACHED';
 for (let page = 1; page <= 12; page++) {
  const x = await capture('coupons-' + page + '.json', ORIGIN + '/v1/offers_informations/coupon?limit=50&page=' + page + '&is_next_day_coupon=false&merchant=' + merchantId);
  const e = envelope(x.data);
  if (e.rows.length > LIMIT) throw Error('PROVIDER_PAGE_LIMIT_VIOLATION');
  const signature = JSON.stringify(e.rows.map(r => r?.id));
  if (seen.has(signature)) { stop = 'REPEATED_PAGE'; break; }
  seen.add(signature);
  pages.push({page, rows:e.rows, evidence:x.evidence, provider_count:e.count});
  if (e.rows.some(r => r?.merchant !== 'tikivn')) { stop = 'MERCHANT_FILTER_NOT_HONORED'; break; }
  if (e.rows.length < LIMIT) { stop = 'SHORT_PAGE'; break; }
  if (Number.isSafeInteger(e.count) && page * LIMIT >= e.count) { stop = 'PROVIDER_COUNT_REACHED'; break; }
 }
 if (stop === 'SHORT_PAGE' && !pages.some(p => p.rows.length) && Number(listed.total_offer) > 0) stop = 'SCOPED_FEED_EMPTY_WHILE_MERCHANT_LISTS_OFFERS';
 return {schema:'jayt-r24-authenticated-source-batch-v1', created_at:new Date(now()).toISOString(), publisher_id:env.PUBLISHER_ID, captures, campaigns, merchant_response:merchants.data, pages, pagination:{limit:LIMIT, max_pages:12, campaigns_complete:campaignsComplete, merchant_filter:{login_name:'tikivn', id:merchantId, listed_total_offer:listed.total_offer ?? null}, pages_collected:pages.length, stop_reason:stop, provider_total:pages[0]?.provider_count ?? null, complete:campaignsComplete && (stop === 'SHORT_PAGE' || stop === 'PROVIDER_COUNT_REACHED')}, public_writes:0, issued_links:0, tracking_clicks:0};
}
