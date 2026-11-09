import {createHash} from 'node:crypto';
import {readFile, realpath} from 'node:fs/promises';
import {relative, isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildSaleCalendar, refreshSaleCalendar, SALE_PLATFORMS} from '../lib/sale-calendar.mjs';
import {sourceTime} from '../lib/data-window.mjs';

const hosts = {shopee: ['shopee.vn'], tiktokshop: ['tiktok.com', 'tiktokshop.com'], lazada: ['lazada.vn'], tiki: ['tiki.vn']};
const need = (ok, code) => { if (!ok) throw Error(code); };
const root = fileURLToPath(new URL('../', import.meta.url));
async function readLocal(file) {
 need(typeof file === 'string' && !isAbsolute(file) && !file.includes('\\') && !file.split('/').includes('..'), 'SALE_LOCAL_PATH_INVALID');
 const path = await realpath(new URL('../' + file, import.meta.url)), rel = relative(root, path);
 need(rel && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel), 'SALE_LOCAL_PATH_INVALID');
 return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

export function importLazadaCampaigns(input, {now = Date.now()} = {}) {
 need(input?.fixtureOnly !== true && Array.isArray(input?.chien_dich) && input.nguon?.startsWith('LazAffiliate adsense.lazada.vn > Offer > Campaign Offer'), 'LAZADA_CAMPAIGN_SOURCE_INVALID');
 const checked = input.doc_luc?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
 const verified_at = checked + 'T00:00:00+07:00';
 need(sourceTime(verified_at) <= now, 'LAZADA_CAMPAIGN_CHECK_INVALID');
 const events = [], notices = [];
 for (const row of input.chien_dich) {
  need(row.fixtureOnly !== true && row.verified !== false, 'LAZADA_CAMPAIGN_SOURCE_INVALID');
  // These are civil date ranges, never evidence of a midnight release or a voucher.
  const start = row.tu + 'T00:00:00+07:00', last = sourceTime(row.den + 'T00:00:00+07:00');
  need(/^\d{4}-\d{2}-\d{2}$/.test(row.tu) && /^\d{4}-\d{2}-\d{2}$/.test(row.den) &&
   Number.isFinite(sourceTime(start)) && last >= sourceTime(start) && typeof row.ten === 'string', 'LAZADA_CAMPAIGN_DATES_INVALID');
  const end = new Date(last + 86400000).toISOString();
  if (Date.parse(end) <= now || /Recommend Bonus/iu.test(row.ten)) continue;
  const event = row.ten, id = 'lazada-' + createHash('sha256').update(JSON.stringify([event, row.tu, row.den])).digest('hex').slice(0, 24);
  events.push({id, platform: 'lazada', event, title: event});
  notices.push({platform: 'lazada', event, start, end, verified_at, datePrecision: 'day',
   source_type: 'campaign_page', source_url: 'https://adsense.lazada.vn/'});
 }
 const calendar = buildSaleCalendar({events, notices}, {now});
 need(!calendar.held.length, 'LAZADA_CAMPAIGN_GATE_HELD');
 return calendar;
}
function official(source) {
 const url = new URL(source.url);
 need(SALE_PLATFORMS.includes(source.platform) && url.protocol === 'https:' && !url.username && !url.password &&
  !url.port && !url.hash && hosts[source.platform].some(host => url.hostname === host || url.hostname.endsWith('.' + host)), 'SALE_SOURCE_NOT_OFFICIAL');
 return url.href;
}

// Read explicit Event dates from official pages. Never infer sale dates from
// a title, a recurring occasion, coupon expiry, or an undocumented API shape.
export async function fetchSaleSources({sources = [], previous} = {}, {fetchImpl = globalThis.fetch, now = Date.now(), readLocalImpl = readLocal} = {}) {
 need(Array.isArray(sources) && sources.length <= 20, 'SALE_SOURCE_CONFIG_INVALID');
 const retained = previous ? refreshSaleCalendar(previous, {now}) : null;
 const events = [], notices = [], held = [], refreshed = new Set();
 for (const source of sources) {
  try {
   need(source.fixtureOnly !== true, 'SALE_FIXTURE_FORBIDDEN');
   if (source.file) {
    need(['lazada_campaigns', 'sale_calendar'].includes(source.format), 'SALE_LOCAL_FORMAT_INVALID');
    const input = await readLocalImpl(source.file);
    const calendar = source.format === 'lazada_campaigns' ? importLazadaCampaigns(input, {now}) : refreshSaleCalendar(input, {now});
    need(calendar.studio.publication === 'READY_OFFLINE' && !calendar.records.some(row => row.fixtureOnly), 'SALE_FIXTURE_FORBIDDEN');
    const records = calendar.records.filter(row => row.status === 'verified');
    events.push(...records); notices.push(...records.map(row => row.evidence));
    refreshed.add('file:' + source.file);
    if (source.format === 'lazada_campaigns') refreshed.add('https://adsense.lazada.vn/');
    records.forEach(row => refreshed.add(row.evidence.source_url));
    continue;
   }
   const url = official(source);
   const response = await fetchImpl(url, {redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(10000)});
   need(response.status === 200 && /text\/html/i.test(response.headers.get('content-type') ?? ''), 'SALE_SOURCE_RESPONSE_INVALID');
   need(response.body, 'SALE_SOURCE_EMPTY');
   const reader = response.body.getReader(), chunks = []; let bytes = 0;
   try {
    while (true) {
     const {value, done} = await reader.read(); if (done) break;
     bytes += value.length; need(bytes <= 1048576, 'SALE_SOURCE_TOO_LARGE'); chunks.push(value);
    }
   } finally { await reader.cancel(); }
   const html = Buffer.concat(chunks).toString('utf8');
   need(!/cf-chl-|captcha|access denied|verify you are human/i.test(html), 'SALE_SOURCE_BLOCKED');
   const rows = [];
   const visit = value => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    if ([value['@type']].flat().includes('Event')) rows.push(value);
    for (const key of ['@graph', 'itemListElement', 'item', 'subEvent']) if (value[key]) visit(value[key]);
   };
   for (const script of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) visit(JSON.parse(script[1]));
   const pageEvents = [], pageNotices = []; let cancelled = false;
   for (const row of rows) {
    if (row.fixtureOnly === true || typeof row.name !== 'string' || !/(?:sale|ưu đãi|ngày lương|\b(1[0-2]|[1-9])[./]\1\b)/iu.test(row.name)) continue;
    if (['https://schema.org/EventCancelled', 'http://schema.org/EventCancelled', 'EventCancelled'].includes(row.eventStatus)) { cancelled = true; continue; }
    if (row.eventStatus && !['https://schema.org/EventScheduled', 'http://schema.org/EventScheduled', 'EventScheduled'].includes(row.eventStatus)) continue;
    const event = row.name.trim(), id = source.platform + '-' + createHash('sha256').update(JSON.stringify([url, event, row.startDate])).digest('hex').slice(0, 24);
    pageEvents.push({id, platform: source.platform, event, title: event});
    pageNotices.push({platform: source.platform, event, start: row.startDate, end: row.endDate,
     source_url: url, source_type: 'campaign_page', verified_at: new Date(now).toISOString()});
   }
   const calendar = buildSaleCalendar({events: pageEvents, notices: pageNotices}, {now});
   need((calendar.records.some(row => row.status === 'verified') || cancelled) && !calendar.held.length, 'SALE_SOURCE_DATES_REQUIRED');
   refreshed.add(url);
   events.push(...pageEvents); notices.push(...pageNotices);
  } catch { held.push({platform: SALE_PLATFORMS.includes(source?.platform) ? source.platform : null, reason: 'SALE_SOURCE_UNVERIFIED'}); }
 }
 if (!refreshed.size) return {status: sources.length ? 'HELD' : 'NEEDS_DATA', reason: sources.length ? 'SALE_SOURCE_UNVERIFIED' : 'SALE_SOURCE_MISSING', calendar: retained, held};
 // Failed sources retain their original dates/check time; successful pages
 // replace their own prior events, including cancellations and removals.
 const old = (retained?.records ?? []).filter(row => row.status === 'verified' && !refreshed.has(row.evidence.source_url));
 // A retained V2-236 calendar may include the same campaigns as a local source.
 // Deduplicate identities only; keep every notice so conflicting dates still hold.
 const unique = new Map();
 for (const row of [...old, ...events]) {
  const previous = unique.get(row.id);
  need(!previous || ['platform', 'event', 'title'].every(key => previous[key] === row[key]) &&
   (previous.fixtureOnly === true) === (row.fixtureOnly === true), 'SALE_SOURCE_ID_CONFLICT');
  unique.set(row.id, row);
 }
 const calendar = buildSaleCalendar({events: [...unique.values()], notices: [...old.map(row => row.evidence), ...notices]}, {now});
 need(!calendar.held.length && calendar.studio.publication === 'READY_OFFLINE', 'SALE_SOURCE_GATE_HELD');
 return {status: 'READY_OFFLINE', calendar, held};
}
