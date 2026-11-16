import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const CAMPAIGN_ID = '5087153089503673507';
const ORIGIN = 'https://api.accesstrade.vn';
const LIMIT = 200, MAX_BYTES = 4 * 1024 * 1024;
const fail = code => { throw Error(code); };
const timestamp = value => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)
 && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const target = row => row && (String(row.campaign_id ?? row.id) === CAMPAIGN_ID
 || row.merchant === 'lazada_kol' || row.campaign === 'lazada_kol');
const inUse = value => typeof value === 'string' && value.trim().toUpperCase().replace(/[_-]/g, ' ') === 'IN USE';
const key = value => value.trim().toLowerCase().replace(/^g:/, '').replace(/[ -]/g, '_');
const fields = {
 list: ['original_price', 'list_price', 'regular_price', 'price'],
 sale: ['sale_price', 'sales_price', 'discount_price', 'special_price'],
 time: ['updated_at', 'last_updated', 'update_time', 'modified_at'],
 unit: ['currency', 'currency_code', 'price_currency']
};

function entries(body) {
 if (body?.success === false || body?.data?.success === false) fail('API_ENVELOPE_REJECTED');
 const data = body?.data ?? body;
 const rows = Array.isArray(data) ? data : data?.data ?? data?.campaigns ?? data?.product_feeds ?? data?.feeds;
 if (!Array.isArray(rows)) fail('API_SCHEMA_UNKNOWN');
 return rows;
}

function publicURL(value) {
 let url;
 try { url = new URL(value); } catch { fail('FEED_URL_REJECTED'); }
 const host = url.hostname.toLowerCase();
 if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443'
  || !host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost')
  || host.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(host)
  || /(?:^|\/)(?:login|signin|sign-in|auth)(?:\/|$)/i.test(url.pathname)) fail('FEED_URL_REJECTED');
 return url;
}

async function boundedText(response, maxBytes) {
 const reader = response.body?.getReader();
 if (!reader) fail('BODY_STREAM_REQUIRED');
 let text = '', bytes = 0;
 const decoder = new TextDecoder();
 try {
  while (true) {
   const part = await reader.read();
   if (part.done) break;
   bytes += part.value.byteLength;
   if (bytes > maxBytes) fail('MAX_BYTES');
   text += decoder.decode(part.value, {stream: true});
  }
  return text + decoder.decode();
 } finally { await reader.cancel().catch(() => {}); }
}

// Incremental CSV handles escaped quotes and embedded newlines without reading the whole feed.
function csvParser(onRow) {
 let cells = [], cell = '', quoted = false, pendingQuote = false, cr = false;
 const emit = () => { cells.push(cell); const row = cells; cells = []; cell = ''; return row.some(Boolean) && onRow(row); };
 return (text, end = false) => {
  for (const c of text) {
   if (cr) { cr = false; if (c === '\n') continue; }
   if (quoted) {
    if (pendingQuote) {
     if (c === '"') { cell += '"'; pendingQuote = false; continue; }
     quoted = false; pendingQuote = false;
    } else { if (c === '"') pendingQuote = true; else cell += c; continue; }
   }
   if (c === '"' && !cell) quoted = true;
   else if (c === ',') { cells.push(cell); cell = ''; }
   else if (c === '\n' || c === '\r') { cr = c === '\r'; if (emit()) return true; }
   else cell += c;
  }
  if (end) {
   if (quoted && !pendingQuote) fail('CSV_UNCLOSED_QUOTE');
   if (cell || cells.length) return emit();
  }
  return false;
 };
}

function xmlParser(onRow) {
 let buffer = '';
 return (text, end = false) => {
  buffer += text;
  if (/<!DOCTYPE|<!ENTITY/i.test(buffer)) fail('XML_ENTITIES_REJECTED');
  const pattern = /<(item|product|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/i;
  let match;
  while ((match = pattern.exec(buffer))) {
   const row = {};
   const tags = /<([\w:-]+)\b[^>]*>([\s\S]*?)<\/\1\s*>/g;
   for (const tag of match[2].matchAll(tags)) {
    row[key(tag[1])] = tag[2].replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
     .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
   }
   buffer = buffer.slice(match.index + match[0].length);
   if (onRow(row)) return true;
  }
  if (end && /<(item|product|entry)\b/i.test(buffer)) fail('XML_INCOMPLETE_ROW');
  return false;
 };
}

async function sampleFeed(response, format, limit) {
 const rows = [], columns = new Set();
 let header;
 const add = row => { rows.push(row); Object.keys(row).forEach(name => columns.add(name)); return rows.length >= limit; };
 const parse = format === 'xml' ? xmlParser(add) : csvParser(cells => {
  if (!header) {
   header = cells.map((name, i) => key(i === 0 ? name.replace(/^\uFEFF/, '') : name));
   if (new Set(header).size !== header.length || header.some(name => !name)) fail('CSV_HEADER_REJECTED');
   return false;
  }
  if (cells.length !== header.length) fail('CSV_COLUMN_MISMATCH');
  return add(Object.fromEntries(header.map((name, i) => [name, cells[i].trim()])));
 });
 const reader = response.body?.getReader();
 if (!reader) fail('BODY_STREAM_REQUIRED');
 const decoder = new TextDecoder();
 let bytes = 0, capped = false;
 try {
  while (true) {
   const part = await reader.read();
   if (part.done) { parse(decoder.decode(), true); break; }
   bytes += part.value.byteLength;
   if (bytes > MAX_BYTES) fail('MAX_BYTES');
   if (parse(decoder.decode(part.value, {stream: true}))) { capped = true; break; }
  }
 } finally { await reader.cancel().catch(() => {}); }
 return {rows, columns: [...columns], bytes, capped};
}

function measure(sample, metadata, now, maxAgeHours) {
 const selected = Object.fromEntries(Object.entries(fields).map(([kind, aliases]) => [kind, aliases.find(name => sample.columns.includes(name)) ?? null]));
 const metadataTime = timestamp(metadata.updated_at ?? metadata.last_updated);
 let pairs = 0, fresh = 0, outdated = 0, future = 0, knownTimes = 0, unitsKnown = 0;
 const times = [], units = new Set();
 const amount = value => {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?(?:\s+[A-Z]{3})?$/.test(value)) return null;
  const number = Number(value.split(/\s/)[0]);
  return Number.isFinite(number) && number > 0 ? number : null;
 };
 for (const row of sample.rows) {
  const list = amount(row[selected.list]), sale = amount(row[selected.sale]);
  if (list !== null && sale !== null && sale <= list) pairs++;
  const declaredUnits = [row[selected.unit], row[selected.list]?.match(/\s([A-Z]{3})$/)?.[1],
   row[selected.sale]?.match(/\s([A-Z]{3})$/)?.[1], metadata.currency].filter(Boolean);
  const rowUnits = new Set(declaredUnits);
  for (const unit of rowUnits) if (typeof unit === 'string' && /^[A-Z]{3}$/.test(unit)) units.add(unit);
  if (rowUnits.size === 1 && /^[A-Z]{3}$/.test(declaredUnits[0])) unitsKnown++;
  // An invalid per-row timestamp never falls back to a fresher feed timestamp.
  const time = selected.time ? timestamp(row[selected.time]) : metadataTime;
  if (time !== null) {
   times.push(time); knownTimes++;
   if (time > now) future++;
   else if (now - time > maxAgeHours * 3600000) outdated++;
   else fresh++;
  }
 }
 const count = sample.rows.length;
 const metrics = {sample_rows: count, paired_prices: pairs, paired_price_percent: count ? pairs / count * 100 : 0,
  rows_with_update_time: knownTimes, fresh_rows: fresh, stale_rows: outdated, future_rows: future,
  rows_with_currency: unitsKnown, currencies: [...units].sort(), fields: selected,
  oldest_updated_at: times.length ? new Date(Math.min(...times)).toISOString() : null,
  newest_updated_at: times.length ? new Date(Math.max(...times)).toISOString() : null,
  update_time_source: selected.time ?? (metadataTime !== null ? 'feed_metadata' : null),
  sampled_bytes: sample.bytes, sample_capped: sample.capped};
 if (!count) return {status: 'NOT_AVAILABLE', reason: 'FEED_EMPTY', metrics};
 if (outdated) return {status: 'STALE', reason: 'SOURCE_UPDATE_TOO_OLD', metrics};
 if (pairs !== count) return {status: 'NOT_AVAILABLE', reason: 'PRICE_PAIR_INCOMPLETE', metrics};
 if (unitsKnown !== count || units.size !== 1 || !units.has('VND')) return {status: 'NOT_AVAILABLE', reason: 'CURRENCY_UNCONFIRMED', metrics};
 if (fresh !== count) return {status: 'NOT_AVAILABLE', reason: future ? 'SOURCE_UPDATE_IN_FUTURE' : 'SOURCE_UPDATE_UNKNOWN', metrics};
 return {status: 'FEED_USABLE', reason: 'PUBLIC_IN_USE_FEED_WITH_FRESH_PRICE_PAIRS', metrics};
}

// Read-only diagnostic. URLs and tokens stay in memory; output contains aggregate evidence only.
export async function probeLazadaProductFeed({env = process.env, readFileImpl = readFile,
 fetchImpl = globalThis.fetch, now = Date.now(), maxAgeHours = 72} = {}) {
 const report = {status: 'NOT_AVAILABLE', source: 'ACCESSTRADE_PRODUCT_FEED', observed_at: new Date(now).toISOString(),
  campaign_id: CAMPAIGN_ID, policy: {max_rows: LIMIT, max_age_hours: maxAgeHours, required_pair_percent: 100}, evidence: [], feeds: []};
 const safeCodes = /^(?:ACCESSTRADE_[A-Z_]+|API_[A-Z_]+|FEED_[A-Z_]+|CSV_[A-Z_]+|XML_[A-Z_]+|MAX_BYTES|BODY_STREAM_REQUIRED)$/;
 const reason = error => safeCodes.test(error?.message) ? error.message : 'TRANSPORT_FAILED';
 try {
  if (!Number.isFinite(now) || !Number.isFinite(maxAgeHours) || maxAgeHours <= 0) fail('API_POLICY_INVALID');
  if (!env.ACCESSTRADE_ENV_FILE) fail('ACCESSTRADE_ENV_FILE_REQUIRED');
  let secretText;
  try { secretText = await readFileImpl(env.ACCESSTRADE_ENV_FILE, 'utf8'); } catch { fail('ACCESSTRADE_ENV_FILE_UNREADABLE'); }
  const line = secretText.split(/\r?\n/).find(value => value.startsWith('ACCESSTRADE_API_TOKEN='));
  const token = line?.slice('ACCESSTRADE_API_TOKEN='.length).trim();
  if (!token || /[\r\n]/.test(token)) fail('ACCESSTRADE_API_TOKEN_MISSING');
  const api = async path => {
   const evidence = {endpoint: path, pages: 0, rows: 0}; report.evidence.push(evidence);
   const result = [];
   for (let page = 1; page <= 5; page++) {
    const url = new URL(path, ORIGIN); url.searchParams.set('limit', '50'); url.searchParams.set('page', String(page));
    if (path === '/v1/product_feeds') url.searchParams.set('campaign_id', CAMPAIGN_ID);
    const response = await fetchImpl(url.href, {headers: {Authorization: 'token ' + token, Accept: 'application/json'},
     redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(15000)});
    evidence.http_status = response.status;
    if (response.status !== 200) { await response.body?.cancel(); fail('API_HTTP_FAILED'); }
    if (!/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) { await response.body?.cancel(); fail('API_CONTENT_TYPE_REJECTED'); }
    let body;
    try { body = JSON.parse(await boundedText(response, path === '/v1/campaigns' ? 32 * 1024 * 1024 : MAX_BYTES)); }
    catch (error) { if (error.message === 'MAX_BYTES') throw error; fail('API_JSON_REJECTED'); }
    const rows = entries(body); evidence.pages++; evidence.rows += rows.length;
    result.push(...rows);
    if (rows.length < 50) return result;
   }
   fail('API_PAGE_LIMIT');
  };
  let campaigns = [], feeds = [];
  // Discover both surfaces even if one endpoint is unavailable.
  try { campaigns = await api('/v1/campaigns'); } catch (error) { report.evidence.at(-1).reason = reason(error); }
  try { feeds = await api('/v1/product_feeds'); } catch (error) { report.evidence.at(-1).reason = reason(error); }
  const candidates = feeds.filter(target);
  for (const campaign of campaigns.filter(target)) {
   const nested = campaign.product_feeds ?? campaign.feeds ?? campaign.product_feed;
   for (const feed of Array.isArray(nested) ? nested : nested ? [nested] : []) candidates.push({...feed, status: feed.status ?? campaign.status});
  }
  const seen = new Set();
  let remaining = LIMIT;
  for (const candidate of candidates) {
   if (!inUse(candidate.status)) continue;
   const raw = candidate.feed_url ?? candidate.url ?? candidate.download_url;
   if (seen.has(raw)) continue;
   seen.add(raw);
   if (report.feeds.length >= 5 || !remaining) break;
   const evidence = {status: 'NOT_AVAILABLE', reason: 'FEED_URL_REJECTED', in_use: true}; report.feeds.push(evidence);
   try {
    const url = publicURL(raw); evidence.feed_origin = url.origin;
    const signal = AbortSignal.timeout(20000);
    // Never pass API authorization, cookies or a referrer to feed hosts, including redirects.
    const response = await fetchImpl(url.href, {headers: {Accept: 'text/csv, application/xml, text/xml'},
     credentials: 'omit', redirect: 'manual', signal});
    evidence.http_status = response.status;
    if (response.status !== 200) { await response.body?.cancel(); fail('FEED_HTTP_OR_LOGIN_REQUIRED'); }
    const contentType = response.headers.get('content-type') ?? '';
    evidence.content_type = contentType.split(';')[0].slice(0, 80);
    const format = /(?:application|text)\/(?:[\w.+-]*\+)?xml\b/i.test(contentType) ? 'xml'
     : /(?:text\/csv|application\/csv)\b/i.test(contentType) ? 'csv' : null;
    if (!format) { await response.body?.cancel(); fail('FEED_CONTENT_TYPE_REJECTED'); }
    evidence.format = format;
    const sample = await sampleFeed(response, format, remaining);
    remaining -= sample.rows.length;
    Object.assign(evidence, measure(sample, candidate, now, maxAgeHours));
   } catch (error) { evidence.reason = reason(error); }
  }
  const best = report.feeds.find(feed => feed.status === 'FEED_USABLE') ?? report.feeds.find(feed => feed.status === 'STALE');
  report.status = best?.status ?? 'NOT_AVAILABLE';
  report.reason = best?.reason ?? report.feeds[0]?.reason ?? (candidates.length ? 'NO_IN_USE_FEED' : 'NO_CAMPAIGN_FEED_FOUND');
 } catch (error) { report.reason = reason(error); }
 return report;
}

// Local diagnostic entry point; the data chat owns source-health-report integration.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 console.log(JSON.stringify(await probeLazadaProductFeed(), null, 2));
}
