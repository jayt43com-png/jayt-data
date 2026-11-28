import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {civil} from '../src/normalize.js';
import {sourceTime, freshWindow} from './data-window.mjs';

// Venue provenance is private evidence, never a customer-facing outbound link.
export function guardVenueFact(fact, {now = Date.now()} = {}) {
 const url = https(fact?.source_url), ttl = 7 * 86400000;
 if (!url || typeof fact?.name !== 'string' || !fact.name.trim() || fact.currency !== 'VND' || typeof fact.unit !== 'string' || !fact.unit.trim() ||
     !Number.isSafeInteger(fact.price) || fact.price <= 0) return {status: 'NEEDS_MANUAL', reason: 'PRICE_NAME_OR_SOURCE_MISSING'};
 const from = sourceTime(fact.valid_from), until = sourceTime(fact.valid_until);
 if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from) return {status: 'NEEDS_MANUAL', reason: 'APPLICABILITY_UNKNOWN'};
 if (!freshWindow(fact.observed_at, fact.expires_at, now, ttl) || until <= now) return {status: 'STALE', reason: 'SOURCE_OR_PRICE_EXPIRED'};
 if (from > now) return {status: 'NEEDS_MANUAL', reason: 'PRICE_NOT_STARTED'};
 return {status: 'PUBLISHED', reason: null};
}

const aliases = {tikivn: 'tiki', tiktok: 'tiktokshop', 'tiktok-shop': 'tiktokshop', 'tiktok shop': 'tiktokshop'};
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const present = value => value !== null && value !== undefined;
function https(value) {
 try {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash ? url : null;
 } catch { return null; }
}
function channelFor(record, config) {
 const keys = ['platform', 'merchant'].filter(key => present(record[key]) && record[key] !== '')
  .map(key => typeof record[key] === 'string' ? record[key].toLowerCase() : record[key])
  .map(key => own(aliases, key) ? aliases[key] : key);
 if (record.affiliateEvidence?.provider === 'LAZAFFILIATE') {
  for (let i = 0; i < keys.length; i++) if (keys[i] === 'lazada') keys[i] = 'lazaffiliate';
  if (!keys.length && record.domain === 'lazada.vn') keys.push('lazaffiliate');
 }
 if (keys.some(key => !own(config.channels, key))) return {reason: 'UNKNOWN_CHANNEL'};
 if (new Set(keys).size > 1) return {reason: 'CHANNEL_DECLARATION_MISMATCH'};
 const channel = keys.length ? config.channels[keys[0]] : Object.values(config.channels).find(c => c.domain === record.domain);
 if (channel && present(record.domain) && record.domain !== channel.domain) return {channel, reason: 'CHANNEL_DOMAIN_MISMATCH'};
 return {channel};
}
function affiliateReason(value, channel, record, config) {
 const link = https(value);
 if (!link) return 'INVALID_AFF_LINK';
 if (record.affiliateEvidence?.provider === 'SHOPEE_AFFILIATE') {
  const proof = record.affiliateEvidence;
  // CSV receipt only; the publication hold still requires a real redirect check.
  if (channel.domain !== 'shopee.vn' || proof.account !== channel.affiliateAccount || !channel.affiliateAccount ||
      proof.issuedLink !== value || link.hostname !== 's.shopee.vn' || !/^\/[A-Za-z0-9]+$/.test(link.pathname) || link.search) return 'AFFILIATE_OWNERSHIP_UNVERIFIED';
  return null;
 }
 if (channel.memberId) {
  const proof = record.affiliateEvidence;
  // A short URL cannot reveal its owner offline. Require the exact issued-link receipt.
  if (link.hostname !== 's.lazada.vn' || !/^\/s\.[A-Za-z0-9]+$/.test(link.pathname) || link.search ||
      proof?.memberId !== channel.memberId || proof?.issuedLink !== value || proof?.provider !== 'LAZAFFILIATE') return 'AFFILIATE_OWNERSHIP_UNVERIFIED';
  return null;
 }
 if (link.hostname !== 'go.isclix.com') return 'UNWRAPPED_AFF_LINK';
 const match = link.pathname.match(/^\/deep_link\/([0-9]+)(?:\/([0-9]+))?$/);
 if (!match || match[1] !== config.publisherId) return 'AFFILIATE_OWNERSHIP_UNVERIFIED';
 if (match[2] && match[2] !== channel.campaignId) return 'AFFILIATE_CAMPAIGN_MISMATCH';
 if (link.searchParams.getAll('url').length !== 1 || [...link.searchParams.keys()].some(key => key !== 'url')) return 'INVALID_AFF_LINK';
 const destination = https(link.searchParams.get('url'));
 if (!destination || !merchantHosts(channel).includes(destination.hostname)) return 'AFFILIATE_DESTINATION_MISMATCH';
 const source = https(record.product_url ?? record.source_url);
 if (source && !source.pathname.startsWith('/api/') && merchantHosts(channel).includes(source.hostname) && source.href !== destination.href) return 'AFFILIATE_DESTINATION_MISMATCH';
 if (channel.domain === 'tiki.vn' && record.product_id && /^\d+$/.test(String(record.product_id))) {
  if (destination.pathname.match(/-p([1-9]\d*)\.html$/)?.[1] !== String(record.product_id) ||
      (record.spid && destination.searchParams.get('spid') !== String(record.spid))) return 'AFFILIATE_DESTINATION_MISMATCH';
 }
 return null;
}

const metrics = {
 freeship: 'shipping',
 rating: 'rating', rating_avg: 'rating', ratingAverage: 'rating', rating_average: 'rating', stars: 'rating',
 reviewCount: 'reviews', review_count: 'reviews', ratingCount: 'reviews', rating_count: 'reviews', review_count_total: 'reviews',
 sold: 'sales', sold_count: 'sales', soldCount: 'sales', units_sold: 'sales', productSold: 'sales',
 stock: 'stock', stock_count: 'stock', stockCount: 'stock', inventory: 'stock', has_inventory: 'inventory',
 countdown: 'countdown', countdownSeconds: 'countdown', countdown_seconds: 'countdown', time_left: 'countdown'
};
// Evidence clocks must carry a timezone; the host's local timezone is not provenance.
function evidenceTime(value) {
 return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
}
function expiryTime(value) {
 if (typeof value !== 'string') return NaN;
 // Feed civil dates have no timezone. Use the same conservative cutoff as windowFor().
 const local = civil(value);
 if (local !== null) return local - 14 * 3600000;
 const date = value.match(/^(\d{4})-(\d{2})-(\d{2})T/);
 return date && civil(date.slice(1).join('/')) !== null ? evidenceTime(value) : NaN;
}
function platformFreeshipRow(record) {
 const code = record.code ?? record.coupon_code;
 return typeof code === 'string' && /^FSV-[0-9]+$/.test(code) && [1, '1'].includes(record.prior_type) && [0, '0'].includes(record.raw_shop_id) && record.scope === 'toan_san';
}
function shopeeUnknownExpiry(record, key, channel, now) {
 // The captured Shopee placeholder is not a customer expiry or a countdown.
 if (!['end_time', 'provider_end_time'].includes(key) || !['2038/01/18 00:00', '2038/01/18'].includes(record[key]) ||
     // Date-only placeholder (17/11, Argon SAFE-WITH-CHANGES): only the platform-wide Shopee freeship codes FSV-<digits>, prior_type 1, shop 0, platform scope; a shop or club code never passes.
     record[key] === '2038/01/18' && !platformFreeshipRow(record) ||
     channel?.domain !== 'shopee.vn' || record.expiry_known !== false || record.expires_at !== null ||
     present(record.expiresAt) || record.current_feed !== true || record.provider_status !== 1 ||
     record.is_next_day_coupon !== false) return false;
 const observed = evidenceTime(record.observed_at), source = https(record.source_endpoint);
 return Number.isFinite(observed) && observed <= now && now - observed < 48 * 3600000 &&
  source?.origin === 'https://api.accesstrade.vn' && source.pathname === '/v1/offers_informations/coupon' &&
  source.searchParams.get('is_next_day_coupon') === 'false';
}
function validProof(proof, value, now, record, channel, goRoutes) {
 const observed = evidenceTime(proof?.observed_at);
 if (!proof || !channel || !Object.is(proof.value, value) || !Number.isFinite(observed) ||
     observed > now || now - observed > 3 * 86400000) return false;
 const source = https(proof.source_url);
 if (!source) return false;
 // Bind provenance to the product, never just to a feed endpoint or merchant.
 const action = record.aff_link || record.affiliate_url || record.goPath;
 const affiliate = https(goRoutes[action] || action);
 const product = https(record.product_url) || https(record.source_url) || https(affiliate?.searchParams.get('url'));
 if (!product || !merchantHosts(channel).includes(product.hostname) || product.pathname === '/') return false;
 if (source.href === product.href) return true;
 const endpoint = channel.domain === 'tiktok.com' ? '/v1/tiktokshop_product_feeds' : '/v1/datafeeds';
 if (channel.api !== 'AVAILABLE' || source.origin !== 'https://api.accesstrade.vn' || source.pathname !== endpoint ||
     (source.searchParams.has('domain') && source.searchParams.get('domain') !== channel.domain)) return false;
 return https(proof.product_url)?.href === product.href;
}

// Pure/offline gate. Structural validation never claims a live redirect or a commission.
// source_url is private provenance, not a customer href; public secondary links belong
// in publicLinks and must pass the same gate as the primary action.
// Query comparison on ALL values of a key (HPP): ?spid=111&spid=999 is not the same as ?spid=111. utm_* may differ when skipUtm is set.
// Observed on real chains (Tiki, CellphoneS, TikTok Shop, Shopee): affiliate/tracking and app-launch plumbing only. Anything that could name another product or variant (spid, sku_id, product_id, shop_id, region...) is NOT in this list.
const TRACKING_KEY = /^(?:utm_[a-z_]+|af_[a-z_0-9]+|aff[a-z_0-9]*|affiliate_id|publisher_id|click_?id|track_?id|tclid|uls_trackid|mmp_pid|sub_id\d*|atnct\d*|at_[a-z_0-9]+|fbclid|gclid|fsl|isopenstore|osname|isfbapp|deeplink|deeplinkdata|fullurl|hash|tiki_uri)$/i;
function sameQuery(source, target, skipUtm) {
 for (const key of new Set(source.searchParams.keys())) {
  if (skipUtm && /^utm_/i.test(key)) continue;
  const want = source.searchParams.getAll(key), got = target.searchParams.getAll(key);
  if (want.length !== got.length || want.some((value, index) => value !== got[index])) return false;
 }
 // A key the registry URL does not carry may only be an affiliate/tracking parameter: ?spid=999 appended to a product URL is a different variant, not tracking.
 for (const key of new Set(target.searchParams.keys())) if (!source.searchParams.has(key) && !TRACKING_KEY.test(key)) return false;
 return true;
}
// TikTok Shop product pages live on shop.tiktok.com (the AccessTrade TikTok feed's detail_link); only that exact subdomain is added to the channel's merchant hosts.
const merchantHosts = channel => [channel.domain, 'www.' + channel.domain, ...(channel.domain === 'tiktok.com' ? ['shop.tiktok.com'] : [])];
export function guardRecord(record, {now = Date.now(), config = permissions, goRoutes = {}, purpose} = {}) {
 const reasons = [], details = [];
 const add = (code, field) => { if (!reasons.includes(code)) reasons.push(code); if (field) details.push({code, field}); };
 if (!record || typeof record !== 'object' || Array.isArray(record)) return {status: 'HELD', reasons: ['INVALID_RECORD'], details: []};
 if (!Number.isFinite(now)) return {status: 'HELD', reasons: ['INVALID_GUARD_CLOCK'], details: []};
 if (record.status === 'HELD' || record.state === 'HELD') add('UPSTREAM_HELD');
 const {channel, reason: channelReason} = channelFor(record, config);
 if (channelReason) add(channelReason);
 if (!channel && !channelReason) add('UNKNOWN_CHANNEL');
 else if (channel && (channel.campaign !== 'APPROVED' || channel.publication !== 'ALLOWED_WITH_GUARD')) add('CAMPAIGN_NOT_APPROVED');
 else if (channel && channel.link !== 'ISSUED_LINK_REQUIRED') add('LINK_NOT_PERMITTED');
 const candidates = ['aff_link', 'affiliate_url', 'goPath'].filter(key => present(record[key]) && record[key] !== '');
 // Only source price observations opt out; the context alone cannot exempt an offer.
 const privatePrice = purpose === 'price-observation' && channel?.domain === 'tiki.vn' &&
  /^[1-9]\d{0,19}$/.test(record.product_id) && /^[1-9]\d{0,19}$/.test(record.spid) &&
  Number.isSafeInteger(record.price_vnd) && record.price_vnd > 0 &&
  Number.isSafeInteger(record.listing_price_vnd) && record.listing_price_vnd >= record.price_vnd &&
  !Object.keys(record.publicLinks || {}).length;
 if (!candidates.length && !privatePrice) add('MISSING_AFF_LINK');
 const checkLink = (value, field) => {
  let link = value;
  if (typeof link === 'string' && link.startsWith('/go/')) {
   if (!/^\/go\/[A-Za-z0-9_-]+\/?$/.test(link) || !own(goRoutes, link)) { add('UNVERIFIED_GO_PATH', field); return; }
   link = goRoutes[link];
  }
  if (channel) { const reason = affiliateReason(link, channel, record, config); if (reason) add(reason, field); }
 };
 for (const key of candidates) checkLink(record[key], key);
 for (const [key, value] of Object.entries(record.publicLinks || {})) checkLink(value, 'publicLinks.' + key);
 const inspect = (object, prefix = '') => {
  for (const [field, kind] of Object.entries(metrics)) {
   const value = object[field];
   if (!present(value)) continue; // Missing evidence stays null, including stock.
   const path = prefix + field, proof = record.fieldEvidence?.[path];
   if (!validProof(proof, value, now, record, channel, goRoutes)) { add('UNSOURCED_' + kind.toUpperCase(), path); continue; }
   if (kind === 'rating' && (typeof value !== 'number' || value <= 0 || value > 5)) add('INVALID_RATING', path);
    else if (['inventory', 'shipping'].includes(kind) && typeof value !== 'boolean') add('INVALID_' + (kind === 'inventory' ? 'STOCK' : 'SHIPPING'), path);
    else if (!['rating', 'inventory', 'shipping', 'countdown'].includes(kind) && (!Number.isSafeInteger(value) || value < 0)) add('INVALID_' + kind.toUpperCase(), path);
   if (kind === 'countdown') {
    const expiry = evidenceTime(proof.expires_at);
    if (!Number.isFinite(expiry) || expiry <= now || expiry - now >= 48 * 3600000 || proof.exact !== true ||
        !Number.isSafeInteger(value) || Math.abs(value - Math.floor((expiry - now) / 1000)) > 1) add('UNSOURCED_COUNTDOWN', path);
   }
  }
 };
 inspect(record);
 if (record.marketplaceEvidence && typeof record.marketplaceEvidence === 'object') inspect(record.marketplaceEvidence, 'marketplaceEvidence.');
 const listing = record.listingPrice ?? record.listing_price_vnd ?? record.original_price;
 const sale = record.salePrice ?? record.price_vnd ?? record.sales_price;
 const discount = record.discount_rate ?? record.discountRate ?? record.discount_percentage;
 if (present(listing) && present(sale) && Number(listing) <= Number(sale) &&
     (Number(discount) > 0 || record.source_price_lower === true || record.isDiscounted === true)) add('FAKE_DISCOUNT_STRIPPED');
 for (const key of ['expires_at', 'expiresAt', 'end_time', 'provider_end_time']) {
  if (!present(record[key])) continue;
  const expiry = expiryTime(record[key]);
  if (!Number.isFinite(expiry)) add('SUSPICIOUS_EXPIRY', key);
  else if (expiry <= now) add('EXPIRED', key);
  else if (!shopeeUnknownExpiry(record, key, channel, now) &&
      Number(record[key].slice(0, 4)) >= new Date(now).getUTCFullYear() + 5) add('SUSPICIOUS_EXPIRY', key);
 }
 return {status: reasons.length ? 'HELD' : 'AVAILABLE', reasons, details};
}

// Return record-level failures. Callers may filter them or retain a valid snapshot.
export function guardFeed(records, options = {}) {
 const held = [];
 for (const [index, record] of records.entries()) {
  const result = guardRecord(record, options);
  if (result.status === 'HELD') held.push({index, id: record?.id ?? record?.product_id ?? record?.spid ?? index, ...result});
 }
 return {status: held.length ? 'HELD' : 'AVAILABLE', checked: records.length, held};
}

// These names are observed by scripts/source-audit.mjs. Do not count arbitrary
// utm campaigns, a wrapper's publisher ID, or an intermediate hop as proof.
export function affiliateTracking(value, config = permissions) {
 const url = https(value), parameters = {};
 if (!url) return {found: false, parameters};
 for (const key of ['af_siteid', 'uls_trackid', 'utm_source', 'utm_medium']) {
  if (url.searchParams.getAll(key).length > 1) return {found: false, parameters: {}};
  if (url.searchParams.has(key)) parameters[key] = url.searchParams.get(key);
 }
 return {parameters, found: parameters.af_siteid === config.publisherId || Boolean(parameters.uls_trackid?.trim()) ||
  (/^an_\S+/.test(parameters.utm_source ?? '') && /^affiliates?$/i.test(parameters.utm_medium ?? ''))};
}

export function affiliateHopAllowed(value, channel, config = permissions) {
 const url = https(value), domain = config.channels[channel]?.domain;
 const hosts = ['go.isclix.com', 'click.accesstrade.vn', domain, 'www.' + domain,
  ...(channel === 'shopee' ? ['s.shopee.vn'] : channel === 'lazada' ? ['s.lazada.vn'] : channel === 'tiki' ? ['ti.ki'] : [])];
 return Boolean(url && hosts.includes(url.hostname) && !/\/(login|signin|checkout|cart|oauth)(?:\/|$)/i.test(url.pathname));
}

// Tiki's official short domain ti.ki (decision 11/11): exact host, channel tiki only, only after go.isclix.com and then
// click.accesstrade.vn were traversed, and only when the page (or verified tiki.vn hop right after ti.ki) names the very
// same tiki.vn product (host + path + non-utm query) carrying Tiki's affiliate tracking.
function tikiShortPass(result, source, final, config) {
 if (final.protocol !== 'https:') return false;
 const domain = config.channels.tiki?.domain;
 const merchantHostsList = [domain, 'www.' + domain];
 const endedOnShort = final.hostname === 'ti.ki';
 const endedOnMerchant = merchantHostsList.includes(final.hostname);
 if (!endedOnShort && !endedOnMerchant) return false;
 const dest = endedOnShort ? https(result?.destination_url) : final;
 if (!dest || !merchantHostsList.includes(dest.hostname) || dest.pathname !== source.pathname) return false;
 if (!sameQuery(source, dest, true)) return false;
 if (!(affiliateTracking(dest.href, config).found || dest.searchParams.get('utm_source') === 'accesstrade' && dest.searchParams.get('utm_medium') === 'tiki-aff')) return false;
 const hosts = (result.steps ?? []).map(step => { try { return new URL(step?.url).hostname; } catch { return null; } });
 const isclix = hosts.indexOf('go.isclix.com'), click = hosts.indexOf('click.accesstrade.vn'), tikiShort = hosts.indexOf('ti.ki');
 if (!(isclix >= 0 && click > isclix && tikiShort > click && hosts.filter(host => host === 'ti.ki').length === 1)) return false;
 return endedOnShort ? hosts.at(-1) === 'ti.ki' : (tikiShort === hosts.length - 2 && merchantHostsList.includes(hosts.at(-1)));
}

// CellphoneS (decision 11/11): the AccessTrade click page /internal_cl.php may end the chain only when its own meta-refresh names the very
// same cellphones.com.vn product (host + path + non-utm query) with utm_source=accesstrade and utm_medium=aff, after go.isclix.com.
function cellphonesClickPass(result, source, final, config) {
 if (final.hostname !== 'click.accesstrade.vn' || final.protocol !== 'https:' || !['/internal_cl.php', '/adv.php'].includes(final.pathname)) return false;
 const dest = https(result?.destination_url), domain = config.channels.cellphones?.domain;
 if (!dest || ![domain, 'www.' + domain].includes(dest.hostname) || dest.pathname !== source.pathname) return false;
 if (!sameQuery(source, dest, true)) return false;
 if (dest.searchParams.get('utm_source') !== 'accesstrade' || dest.searchParams.get('utm_medium') !== 'aff') return false;
 const hosts = (result.steps ?? []).map(step => { try { return new URL(step?.url).hostname; } catch { return null; } });
 return hosts.includes('go.isclix.com') && hosts.at(-1) === 'click.accesstrade.vn' && hosts.filter(host => host === 'click.accesstrade.vn').length === 1;
}

// Shopee via AccessTrade (decision 23/11): the click chain ends on shopee.vn/opaanlp/<shopId>/<itemId>, not on the /product/ URL. Every test is an exact comparison on the RAW strings (a parsed URL
// has already lost ":443", dot segments, userinfo, upper case): 1) the start link is JayT's own go.isclix.com deep link (publisher id from config, only a `url` parameter) and that `url` is exactly the
// registry product URL; 2) the hosts of the steps are, in this order, go.isclix.com (1 or more), click.accesstrade.vn (exactly 1), s.shopee.vn (exactly 1), then shopee.vn; at most 5 steps in all;
// 3) every URL is https, canonical host (no port, no userinfo, no upper case), has no control/BOM/zero-width character and no login/checkout path; 4) the final RAW path is ^/opaanlp/<shop>/<item>$ with
// the same shop and item as the registry product URL; 5) mmp_pid is exactly the one AccessTrade pid configured for the channel and uls_trackid is present once as ^[A-Za-z0-9_-]{6,128}$.
// The customer link stays JayT's own issued link; this function never produces a link.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u;
const LOGIN_PATH = /\/(?:login|signin|checkout|cart|oauth)(?:\/|$)/i;
// Hidden characters are looked for in every percent-decoding layer (up to 3): %E2%80%8B in a query is a zero-width space too.
 function hiddenAnywhere(value) {
  let current = value;
  for (let layer = 0; layer < 4; layer++) {
   if (HIDDEN.test(current)) return true;
   let next; try { next = decodeURIComponent(current); } catch { return true; } // a broken %-sequence (e.g. %ZZ) cannot be inspected => treated as hidden content, fail closed
   if (next === current) return false;
   current = next;
  }
  return true;
 }
 function rawParts(value) {
 if (typeof value !== 'string' || value.includes('#') || hiddenAnywhere(value) || !/^https:\/\/[a-z0-9.-]+(?:[/?#]|$)/.test(value)) return null;
 const rest = value.slice(8), end = rest.search(/[/?#]/), host = end < 0 ? rest : rest.slice(0, end), tail = end < 0 ? '' : rest.slice(end);
 return {host, path: tail.split(/[?#]/)[0] || '/'};
}
// Percent-decoding up to 3 layers: '%256fpaanlp' is 'opaanlp' too, and must reach the Shopee branch (never the looser general rules).
function deepDecode(value) { let current = String(value); for (let layer = 0; layer < 3; layer++) { const next = safeDecode(current); if (next === current) break; current = next; } return current; }
function safeDecode(value) { try { return decodeURIComponent(value); } catch { return String(value); } }
function shopeeClickPass(result, source, final, config, expected) {
 // The registry's own product URL and affiliate link are MANDATORY: a self-consistent trace for any other product must not pass. Missing -> HELD.
 if (!expected || typeof expected.product_url !== 'string' || typeof expected.aff_link !== 'string' || result.source_url !== expected.product_url || result.start_url !== expected.aff_link) return false;
 const pid = config.channels.shopee?.clickPid, publisher = config.publisherId;
 if (typeof pid !== 'string' || !/^an_\d+$/.test(pid) || typeof publisher !== 'string' || !/^\d+$/.test(publisher)) return false;
 const sourceRaw = rawParts(result.source_url), finalRaw = rawParts(result.final_url);
 if (!sourceRaw || !finalRaw || sourceRaw.host !== 'shopee.vn' || finalRaw.host !== 'shopee.vn' || result.final_url.includes('#')) return false;
 const wanted = /^\/product\/(\d+)\/(\d+)$/.exec(sourceRaw.path), got = /^\/opaanlp\/(\d+)\/(\d+)$/.exec(finalRaw.path);
 if (!wanted || !got || wanted[1] !== got[1] || wanted[2] !== got[2] || source.search !== '' || final.hostname !== 'shopee.vn') return false;
 if (final.searchParams.getAll('mmp_pid').length !== 1 || final.searchParams.get('mmp_pid') !== pid ||
     final.searchParams.getAll('uls_trackid').length !== 1 || !/^[A-Za-z0-9_-]{6,128}$/.test(final.searchParams.get('uls_trackid'))) return false;
 const steps = result.steps;
 if (!Array.isArray(steps) || steps.length < 4 || steps.length > 5) return false;
 const hosts = [];
 for (const step of steps) {
  const parts = rawParts(step?.url);
  if (!parts || LOGIN_PATH.test(parts.path)) return false;
  // Round-2 review: every hop path is plain (no %-encoding, no dot segments); a go.isclix.com hop is a deep link carrying JayT's publisher id and exactly the registry product URL.
  if (!/^\/[A-Za-z0-9_.\/-]*$/.test(parts.path) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(parts.path)) return false;
  if (parts.host === 'go.isclix.com') {
   const link = new URL(step.url), ids = (step === steps[0] ? new RegExp('^/deep_link/' + publisher + '(?:/\\d+)?$') : new RegExp('^/deep_link/v2/\\d+/' + publisher + '$')).test(parts.path);
   if (!ids || [...link.searchParams.keys()].some(key => key !== 'url') || link.searchParams.getAll('url').length !== 1 || link.searchParams.get('url') !== result.source_url) return false;
  }
  hosts.push(parts.host);
 }
 if (steps.at(-1).url !== result.final_url) return false;
 const chain = hosts.join('>'), pattern = /^(?:go\.isclix\.com>)+click\.accesstrade\.vn>s\.shopee\.vn>shopee\.vn$/;
 if (!pattern.test(chain)) return false;
 // The start link: exact JayT deep link whose single `url` parameter is exactly the registry product URL.
 let start; try { start = new URL(result.start_url); } catch { return false; }
 const startRaw = rawParts(result.start_url);
 if (!startRaw || startRaw.host !== 'go.isclix.com' || !new RegExp('^/deep_link/' + publisher + '(?:/\\d+)?$').test(startRaw.path) || start.hash ||
     [...start.searchParams.keys()].some(key => key !== 'url') || start.searchParams.getAll('url').length !== 1 || start.searchParams.get('url') !== result.source_url) return false;
 return true;
}
// TikTok Shop via AccessTrade: the chain ends on click.accesstrade.vn/adv.php (HTTP 200) whose meta refresh names the shop.tiktok.com product page with utm_source=accesstrade and an aff_sid. Passes ONLY by exact
// comparison on raw strings: the registry's product URL and affiliate link are mandatory; start link = go.isclix.com/deep_link/<publisher>/<campaign> whose single `url` is the registry product URL; every
// go.isclix.com hop carries the publisher id at its fixed position and the same single `url`; the steps are go.isclix.com (1+) then click.accesstrade.vn exactly once at the end (3-4 steps); the refresh
// target is https shop.tiktok.com/view/product/<same id>, keeps the registry's own query, utm_source === accesstrade, one aff_sid [A-Za-z0-9]{20,100}; no hidden characters, no %-encoding in paths.
function tiktokClickPass(result, source, config, expected) {
 if (!expected || typeof expected.product_url !== 'string' || typeof expected.aff_link !== 'string' || result.source_url !== expected.product_url || result.start_url !== expected.aff_link) return false;
 const channel = config.channels.tiktokshop, campaign = channel?.campaignId, publisher = config.publisherId;
 if (typeof campaign !== 'string' || !/^\d+$/.test(campaign) || typeof publisher !== 'string' || !/^\d+$/.test(publisher)) return false;
 const sourceRaw = rawParts(result.source_url), destRaw = rawParts(result.destination_url), dest = https(result.destination_url);
 if (!sourceRaw || !destRaw || !dest || sourceRaw.host !== 'shop.tiktok.com' || destRaw.host !== 'shop.tiktok.com' || result.destination_url.includes('#')) return false;
 const wanted = /^\/view\/product\/(\d+)$/.exec(sourceRaw.path), got = /^\/view\/product\/(\d+)$/.exec(destRaw.path);
 if (!wanted || !got || wanted[1] !== got[1]) return false;
 if (!sameQuery(source, dest, false)) return false;
 if (dest.searchParams.getAll('utm_source').length !== 1 || dest.searchParams.get('utm_source') !== 'accesstrade' ||
     dest.searchParams.getAll('aff_sid').length !== 1 || !/^[A-Za-z0-9]{20,100}$/.test(dest.searchParams.get('aff_sid'))) return false;
 const steps = result.steps;
 if (!Array.isArray(steps) || steps.length < 3 || steps.length > 4) return false;
 const hosts = [];
 for (const step of steps) {
  const parts = rawParts(step?.url);
  if (!parts || LOGIN_PATH.test(parts.path) || !/^\/[A-Za-z0-9_.\/-]*$/.test(parts.path) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(parts.path)) return false;
  hosts.push(parts.host);
 }
 if (!/^(?:go\.isclix\.com>)+click\.accesstrade\.vn$/.test(hosts.join('>')) || steps.at(-1).url !== result.final_url || !/^https:\/\/click\.accesstrade\.vn\/(?:adv|internal_cl)\.php(?:\?|$)/.test(result.final_url)) return false;
 for (let i = 0; i < steps.length - 1; i++) {
  const url = new URL(steps[i].url), path = rawParts(steps[i].url).path;
  const okPath = i === 0 ? new RegExp('^/deep_link/' + publisher + '/' + campaign + '$').test(path) : new RegExp('^/deep_link/v2/\\d+/' + publisher + '$').test(path);
  if (!okPath || [...url.searchParams.keys()].some(key => key !== 'url') || url.searchParams.getAll('url').length !== 1 || url.searchParams.get('url') !== result.source_url) return false;
 }
 return rawParts(result.start_url)?.host === 'go.isclix.com' && steps[0].url === result.start_url;
}
export function redirectResultPass(result, channel, config = permissions, expected = undefined) {
 const source = https(result?.source_url), final = https(result?.final_url);
 if (channel === 'tiktokshop' && (source?.hostname === 'shop.tiktok.com' || final?.hostname === 'click.accesstrade.vn' || final?.hostname === 'shop.tiktok.com')) {
  // Every AccessTrade-feed TikTok Shop result (source or final on shop.tiktok.com, or ending on the click page) is judged ONLY here: not ending on the click page or no registry binding => false, never the general rules. (www/vt.tiktok.com short-link flows keep the old general rules.)
  return Boolean(source && final) && final.hostname === 'click.accesstrade.vn' && result?.status === 'PASS' && result.http_status === 200 && result.page_check === 'URL_REACHED' &&
   tiktokClickPass(result, source, config, expected) && (result.steps ?? []).every((step, i, all) => i === all.length - 1 ? step.location == null : [301, 302, 303, 307, 308].includes(step.status) && step.location === all[i + 1].url) &&
   result.steps.at(-1).status === result.http_status &&
   guardRecord({platform: channel, product_url: result.source_url, aff_link: result.start_url, affiliateEvidence: undefined}, {config}).status === 'AVAILABLE';
 }
 // A Shopee click-page landing is judged ONLY by shopeeClickPass (never falls through to the looser general rules).
 if (channel === 'shopee' && source && final && /^\/opaanlp(?:\/|$)/i.test(deepDecode(final.pathname))) {
  return result?.status === 'PASS' && result.http_status === 200 && result.page_check === 'URL_REACHED' &&
   shopeeClickPass(result, source, final, config, expected) && (result.steps ?? []).every((step, i, all) => i === all.length - 1 ? step.location == null : [301, 302, 303, 307, 308].includes(step.status) && step.location === all[i + 1].url) &&
   result.steps[0].url === result.start_url && result.steps.at(-1).url === result.final_url && result.steps.at(-1).status === result.http_status &&
   guardRecord({platform: channel, product_url: result.source_url, aff_link: result.start_url, affiliateEvidence: undefined}, {config}).status === 'AVAILABLE';
 }
 // General rules never judge a result that is not the registry's own: whenever the caller supplies the registry binding, the trace must be for exactly that product URL and affiliate link (a self-consistent trace for another product is refused).
 if (expected !== undefined && (!expected || typeof expected.product_url !== 'string' || typeof expected.aff_link !== 'string' || result?.source_url !== expected.product_url || result?.start_url !== expected.aff_link)) return false;
 const merchant = [config.channels[channel]?.domain, 'www.' + config.channels[channel]?.domain];
 const short = Boolean(source && final && (channel === 'tiki' && tikiShortPass(result, source, final, config) ||
  channel === 'cellphones' && cellphonesClickPass(result, source, final, config)));
 if (!source || !final || !(merchant.includes(final.hostname) || short) ||
     !merchant.includes(source.hostname) ||
     (!short && source.pathname !== final.pathname) || result?.status !== 'PASS' || !(result.http_status >= 200 && result.http_status < 300) ||
     !(short || affiliateTracking(final.href, config).found) || result.page_check === 'BLOCKED_OR_LOGIN' || result.page_check === 'UNCONFIRMED_CONTENT_TYPE' ||
     !affiliateHopAllowed(final.href, channel, config)) return false;
 if (!short && !sameQuery(source, final, true)) return false;
 const steps = result.steps;
 if (!Array.isArray(steps) || !steps.length || steps.length > 8 ||
     steps.some(step => !step || typeof step !== 'object' || Array.isArray(step) || !affiliateHopAllowed(step.url, channel, config)) ||
     steps[0].url !== result.start_url ||
     steps.at(-1).url !== result.final_url || steps.at(-1).status !== result.http_status || steps.at(-1).location != null) return false;
 for (let i = 0; i < steps.length - 1; i++) {
  if (![301, 302, 303, 307, 308].includes(steps[i].status) || steps[i].location !== steps[i + 1].url) return false;
 }
 return guardRecord({platform: channel, product_url: result.source_url, aff_link: result.start_url,
  affiliateEvidence: result.affiliateEvidence}, {config}).status === 'AVAILABLE';
}

// Advisory only: the existing publication decision is deliberately unchanged.
export function redirectEvidenceWarnings(reports = [], {now = Date.now(), config = permissions} = {}) {
 const channels = ['shopee', 'tiktokshop', 'tiki', 'cellphones', 'lazada'];
 const statuses = channels.map(channel => {
  const recent = reports.filter(report => {
   const at = evidenceTime(report?.checked_at);
   return report?.schema === 'jayt-redirect-evidence-v1' && report.channel === channel && report.mode === 'HOST' &&
    report.fixtureOnly === false && Number.isFinite(at) && at <= now && now - at <= 7 * 86400000 &&
    Array.isArray(report.results) && report.results.length > 0 && report.results.length <= 3 &&
    report.results.every(result => redirectResultPass(result, channel, config, {product_url: result.source_url, aff_link: result.start_url})); // advisory only: the registry binding is enforced by the publishing callers
  }).sort((a, b) => Date.parse(b.checked_at) - Date.parse(a.checked_at));
  return {channel, warning: !recent.length, reason: recent.length ? null : 'NO_PASSING_REDIRECT_EVIDENCE_WITHIN_7_DAYS',
   checked_at: recent[0]?.checked_at ?? null};
 });
 return {status: statuses.some(row => row.warning) ? 'WARNING' : 'PASS', blocksPublication: false, channels: statuses};
}

// 23/11 (Chairman-side decision TDH): LazAffiliate CAMPAIGN links (s.lazada.vn answers a JS bridge, no 30x). Proven only by a real-browser trace: mode BROWSER, start s.lazada.vn/s.X (no query),
// <=4 hops all on lazada.vn hosts, last host *.lazada.vn (not the short host), final URL carries a non-empty single exlaz (opaque token, never used to infer the member), exact LAZAFFILIATE receipt, trace <=24h and for this very link.
// Trust boundary (Codex review 23/11): the card is data. A card only passes when its link is in `issuedLinks`, the set the collector issued through the member's own API key in this very run;
// self-declared receipts/traces never pass alone. Campaign permissions come from config. Own properties only, strict clock and ISO timestamp with timezone.
const lazadaHost = host => host === 'lazada.vn' || host.endsWith('.lazada.vn');
const ownGet = (object, key) => object !== null && typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
export function campaignBrowserPass(card, {now = Date.now(), config = permissions, issuedLinks, traces} = {}) {
 const held = reason => ({status: 'HELD', reason});
 if (!Number.isFinite(now)) return held('CLOCK_INVALID');
 const proof = ownGet(card, 'affiliateEvidence'), link = ownGet(card, 'affiliate_url');
 const channel = ownGet(ownGet(config, 'channels'), 'lazaffiliate'), member = ownGet(channel, 'memberId');
 const start = https(link);
 if (!start || start.hostname !== 's.lazada.vn' || !/^\/s\.[A-Za-z0-9]+$/.test(start.pathname) || start.search) return held('START_LINK_INVALID');
 if (!(issuedLinks instanceof Set) || !issuedLinks.has(link)) return held('LINK_NOT_ISSUED_BY_COLLECTOR');
 // The trace comes from the caller's own collector run (Map link -> trace), never from the card: a card cannot vouch for itself.
 const trace = traces instanceof Map ? traces.get(link) : undefined;
 if (!member || ownGet(channel, 'campaign') !== 'APPROVED' || ownGet(channel, 'publication') !== 'ALLOWED_WITH_GUARD' || ownGet(channel, 'link') !== 'ISSUED_LINK_REQUIRED') return held('CAMPAIGN_PERMISSION_NOT_GRANTED');
 if (ownGet(proof, 'provider') !== 'LAZAFFILIATE' || ownGet(proof, 'memberId') !== member || ownGet(proof, 'issuedLink') !== link) return held('AFFILIATE_OWNERSHIP_UNVERIFIED');
 if (ownGet(trace, 'mode') !== 'BROWSER' || ownGet(trace, 'fixtureOnly') !== false || ownGet(trace, 'start_url') !== link) return held('TRACE_NOT_FOR_THIS_LINK');
 const stamp = ownGet(trace, 'checked_at'), at = typeof stamp === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(stamp) ? Date.parse(stamp) : NaN;
 if (!Number.isFinite(at) || at > now || now - at > 86400000 || new Date(at).toISOString().slice(0, 10) !== stamp.slice(0, 10) && !/[+-]\d{2}:\d{2}$/.test(stamp)) return held('TRACE_STALE');
 const [y, mo, d] = stamp.slice(0, 10).split('-').map(Number), probe = new Date(Date.UTC(y, mo - 1, d));
 if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return held('TRACE_STALE');
 const steps = ownGet(trace, 'steps');
 if (!Array.isArray(steps) || steps.length < 2 || steps.length > 4 || steps[0] !== link || Array.from({length: steps.length}, (_, i) => i).some(i => !Object.prototype.hasOwnProperty.call(steps, i))) return held('HOP_CHAIN_INVALID');
 // Design invariant (23/11): the customer link is ONLY the collector's own issuedLink (returned as link); trace URLs are never used as a link and never decoded or scanned. They are only compared:
 // every trace URL must already be in canonical form (raw === URL.href, so invisible/format characters the parser would strip make it HELD), hosts must be lazada.vn family, exactly one exlaz.
 if (!steps.every(step => typeof step === 'string')) return held('HOP_CHAIN_INVALID');
 const urls = steps.map(https);
 if (urls.some(url => !url || !lazadaHost(url.hostname))) return held('HOP_OUTSIDE_LAZADA');
 if (steps.some((step, i) => urls[i].href !== step) || typeof ownGet(trace, 'final_url') !== 'string') return held('HOP_NOT_CANONICAL');
 const final = urls.at(-1);
 if (final.hostname === 's.lazada.vn' || steps.at(-1) !== ownGet(trace, 'final_url')) return held('FINAL_HOST_INVALID');
 // exlaz is matched on the RAW query text (exact name, no decoding of names): exactly one exlaz=<non-empty> pair, no other pair whose name decodes to exlaz.
 const pairs = final.search.replace(/^\?/, '').split('&').filter(Boolean), names = pairs.map(p => p.split('=')[0]);
 if (names.some(n => n !== 'exlaz' && /exlaz/i.test(decodeURIComponent(n.replace(/%(?![0-9a-f]{2})/gi, '%25')))) || names.filter(n => n === 'exlaz').length !== 1) return held('EXLAZ_MISSING');
 const exlaz = final.searchParams.getAll('exlaz');
 if (exlaz.length !== 1 || !exlaz[0].trim()) return held('EXLAZ_MISSING');
 return {status: 'PASS', reason: null, link};
}
