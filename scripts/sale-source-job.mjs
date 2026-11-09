import {createHash} from 'node:crypto';
import {buildSaleCalendar, refreshSaleCalendar, SALE_PLATFORMS} from '../lib/sale-calendar.mjs';

const hosts = {shopee: ['shopee.vn'], tiktokshop: ['tiktok.com', 'tiktokshop.com'], lazada: ['lazada.vn'], tiki: ['tiki.vn']};
const need = (ok, code) => { if (!ok) throw Error(code); };
function official(source) {
 const url = new URL(source.url);
 need(SALE_PLATFORMS.includes(source.platform) && url.protocol === 'https:' && !url.username && !url.password &&
  !url.port && !url.hash && hosts[source.platform].some(host => url.hostname === host || url.hostname.endsWith('.' + host)), 'SALE_SOURCE_NOT_OFFICIAL');
 return url.href;
}

// Read explicit Event dates from official pages. Never infer sale dates from
// a title, a recurring occasion, coupon expiry, or an undocumented API shape.
export async function fetchSaleSources({sources = [], previous} = {}, {fetchImpl = globalThis.fetch, now = Date.now()} = {}) {
 need(Array.isArray(sources) && sources.length <= 20, 'SALE_SOURCE_CONFIG_INVALID');
 const retained = previous ? refreshSaleCalendar(previous, {now}) : null;
 const events = [], notices = [], held = [], refreshed = new Set();
 for (const source of sources) {
  try {
   need(source.fixtureOnly !== true, 'SALE_FIXTURE_FORBIDDEN');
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
 const calendar = buildSaleCalendar({events: [...old, ...events], notices: [...old.map(row => row.evidence), ...notices]}, {now});
 need(!calendar.held.length && calendar.studio.publication === 'READY_OFFLINE', 'SALE_SOURCE_GATE_HELD');
 return {status: 'READY_OFFLINE', calendar, held};
}
