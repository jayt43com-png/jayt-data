import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {sourceTime, freshWindow} from '../lib/data-window.mjs';
import {queueTraffic} from './traffic.js';

const HOUR = 3600000;
export const DISCOVERY_BUCKETS = {books: 35, coffee_offers: 5, cinema_dn: 5, events_dn: 5};
export const CINEMAS = {cgv: 'cgv.vn', galaxy: 'galaxycine.vn', metiz: 'metiz.vn', lotte: 'lottecinemavn.com', starlight: 'starlight.vn'};
export const TTL = {books: 72 * HOUR, coffee_offers: 7 * 24 * HOUR, cinema_dn: 24 * HOUR, events_dn: 7 * 24 * HOUR, cross_sell: 72 * HOUR, book_coupons: 48 * HOUR};
const clean = value => typeof value === 'string' && value.trim() && !/[<>]/.test(value);
const https = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash ? url : null; } catch { return null; } };
const hostMatches = (url, domain) => url && domain && [domain, 'www.' + domain].includes(url.hostname);
const need = (ok, reason) => { if (!ok) throw Error(reason); };

export function discoveryReason(record, now = Date.now()) {
 try {
  need(record && Object.hasOwn(TTL, record.bucket) && /^[a-zA-Z0-9:_-]{1,160}$/.test(record.id) && clean(record.title), 'IDENTITY_REQUIRED');
  need(record.status === 'AVAILABLE', 'NOT_AVAILABLE');
  need(https(record.source_url), 'SOURCE_REQUIRED');
  need(freshWindow(record.observed_at, record.expires_at, now, TTL[record.bucket]) &&
   sourceTime(record.expires_at) <= sourceTime(record.observed_at) + TTL[record.bucket], 'STALE_OR_EXPIRED');
  if (record.not_before !== undefined) need(sourceTime(record.not_before) <= now, 'NOT_STARTED');
  if (record.bucket === 'events_dn') {
   need(clean(record.location) && sourceTime(record.start_at) < sourceTime(record.end_at) && sourceTime(record.end_at) > now &&
    sourceTime(record.expires_at) <= sourceTime(record.end_at), 'EVENT_WINDOW_REQUIRED');
   if (record.recurring === true) need(freshWindow(record.exceptions_checked_at, record.expires_at, now, 7 * 24 * HOUR), 'EXCEPTIONS_CHECK_REQUIRED');
  }
  if (['books', 'cross_sell'].includes(record.bucket) || record.product_deal === true) {
   need(Number.isSafeInteger(record.price_vnd) && record.price_vnd > 0 && Number.isSafeInteger(record.listing_price_vnd) &&
    BigInt(record.price_vnd) * 100n <= BigInt(record.listing_price_vnd) * 80n, 'DISCOUNT_BELOW_20');
   need(https(record.image_url) && record.in_stock === true, 'PRODUCT_EVIDENCE_REQUIRED');
  }
  if (record.link_policy === 'OFFICIAL_NO_AFFILIATE') {
   const source = https(record.source_url), action = https(record.action_url);
   need(['cinema_dn', 'events_dn'].includes(record.bucket) && clean(record.reviewed_by) && clean(record.no_affiliate_reason), 'LINK_REVIEW_REQUIRED');
   need(action?.href === source?.href, 'OFFICIAL_LINK_MISMATCH');
   if (record.bucket === 'cinema_dn') need(hostMatches(source, CINEMAS[record.cinema]), 'OFFICIAL_CINEMA_REQUIRED');
   else need(['danangfantasticity.com', 'danang.gov.vn'].some(domain => hostMatches(source, domain)), 'OFFICIAL_EVENT_SOURCE_REQUIRED');
  } else {
   const channel = record.partner_channel;
   const config = channel ? {...permissions, channels: {...permissions.channels, [record.merchant]: channel}} : permissions;
   if (channel) need(['highlands', 'thecoffeehouse', 'phela', 'kimdong'].includes(record.merchant) && channel.campaign === 'APPROVED' &&
    channel.publication === 'ALLOWED_WITH_GUARD' && /^\d+$/.test(channel.campaignId) &&
    hostMatches(https(record.source_url), {highlands: 'highlandscoffee.com.vn', thecoffeehouse: 'thecoffeehouse.com', phela: 'phela.vn', kimdong: 'nxbkimdong.com.vn'}[record.merchant]), 'PARTNER_CHANNEL_INVALID');
   need(guardRecord({merchant: record.merchant, product_id: record.product_id, spid: record.spid, source_url: record.source_url,
    aff_link: record.affiliate_url, affiliateEvidence: record.affiliateEvidence, publicLinks: {source: record.affiliate_url}}, {now, config}).status === 'AVAILABLE', 'AFFILIATE_INVALID');
  }
  return null;
 } catch (error) { return /^[A-Z_0-9]+$/.test(error.message) ? error.message : 'RECORD_INVALID'; }
}

// Redirect witnesses are supplied by the operator after following the issued URL.
// A syntactically correct deeplink alone never authorizes publication.
export function redirectVerified(record, witness, now) {
 // Official facts may be kept privately, but /go cannot exempt raw partner URLs.
 if (record.link_policy === 'OFFICIAL_NO_AFFILIATE') return false;
 const final = https(witness?.final_url), source = https(record.source_url);
 const observed = sourceTime(witness?.observed_at);
 return witness?.affiliate_url === record.affiliate_url && witness?.publisher_id === permissions.publisherId &&
  observed <= now && now - observed < 24 * HOUR && final?.hostname === source?.hostname && final?.pathname === source?.pathname &&
  (!source?.searchParams.has('spid') || final?.searchParams.get('spid') === source.searchParams.get('spid')) &&
  ['aff_id', 'aff_sid', 'affiliate_id', 'publisher_id', 'click_id'].includes(witness?.tracking_key) &&
  typeof witness.tracking_value === 'string' && witness.tracking_value.length > 0 &&
  final.searchParams.get(witness.tracking_key) === witness.tracking_value &&
  (!['aff_id', 'affiliate_id', 'publisher_id'].includes(witness.tracking_key) || witness.tracking_value === permissions.publisherId);
}

export function inventoryHealth(records, {now = Date.now(), fixtureOnly = false, publication = 'HELD_REDIRECT_NOT_CHECKED'} = {}) {
 return Object.entries(DISCOVERY_BUCKETS).map(([bucket_key, min_threshold]) => {
  const tracked = records.filter(record => record.bucket === bucket_key);
  const active = tracked.filter(record => !discoveryReason(record, now));
  const published = publication === 'PUBLISHED' && !fixtureOnly;
  return {bucket_key, active_count: published ? active.length : null, candidate_count: active.length, total_tracked: tracked.length,
   fresh_24h_count: published ? active.filter(record => now - sourceTime(record.observed_at) < 24 * HOUR).length : null,
   last_observed_at: active.map(record => record.observed_at).sort().at(-1) ?? null,
   min_threshold, health_state: published ? active.length >= min_threshold ? 'OK' : active.length ? 'LOW' : 'HIDDEN' : 'UNVERIFIED',
   fixtureOnly, publication};
 });
}

const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}});
export async function discoveryFetch(request, env, {now = Date.now(), ctx} = {}) {
 const url = new URL(request.url);
 if (!['/v1/discovery', '/v1/inventory-health', '/go/discovery'].includes(url.pathname)) return null;
 if (request.method !== 'GET') return json({error: 'METHOD_NOT_ALLOWED'}, 405);
 if (!env.JAYT_DATA_DB) return json({error: 'DISCOVERY_STORE_UNAVAILABLE'}, 503);
 const rows = await env.JAYT_DATA_DB.prepare(`SELECT payload, redirect_witness FROM discovery_records WHERE status = 'AVAILABLE' AND observed_at <= ? AND expires_at > ? ORDER BY id LIMIT 501`).bind(new Date(now).toISOString(), new Date(now).toISOString()).all();
 if (rows.results?.length > 500) return json({error: 'DISCOVERY_RECORD_LIMIT'}, 503);
 const records = (rows.results || []).flatMap(row => {
  try {
   const record = JSON.parse(row.payload), witness = JSON.parse(row.redirect_witness || 'null');
   return !record.fixtureOnly && !discoveryReason(record, now) && redirectVerified(record, witness, now) ? [record] : [];
  } catch { return []; }
 });
 if (url.pathname === '/v1/inventory-health') {
  const totals = await env.JAYT_DATA_DB.prepare('SELECT bucket_key, COUNT(*) AS total_tracked FROM discovery_records GROUP BY bucket_key').bind().all();
  const buckets = inventoryHealth(records, {now, publication: 'PUBLISHED'}).map(bucket => ({...bucket,
   total_tracked: totals.results?.find(row => row.bucket_key === bucket.bucket_key)?.total_tracked ?? 0}));
  return json({schema: 'jayt-inventory-health-v1', observed_at: new Date(now).toISOString(), buckets});
 }
 if (url.pathname === '/go/discovery') {
  const record = records.find(row => row.id === url.searchParams.get('id'));
  if (record) await queueTraffic(request, env, ctx, {kind: 'click', platform: record.merchant, id: record.id, now});
  return record ? new Response(null, {status: 302, headers: {Location: record.affiliate_url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}}) : json({error: 'EXPIRED_OR_UNVERIFIED'}, 410);
 }
 return json({records: records.map(record => {
  const go_path = '/go/discovery?id=' + encodeURIComponent(record.id);
  // Raw provenance remains private; every public source and action uses /go.
  return {id: record.id, bucket: record.bucket, title: record.title, price_vnd: record.price_vnd, listing_price_vnd: record.listing_price_vnd,
   image_url: record.image_url, book: record.book, editorial: record.editorial, terms: record.terms, codes: record.codes,
   location: record.location, start_at: record.start_at, end_at: record.end_at, kind: record.kind,
   observed_at: record.observed_at, expires_at: record.expires_at, source_url: go_path, go_path};
 })});
}
