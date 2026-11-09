import {normalizeDestination} from './deeplink-factory.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {affiliateHopAllowed, guardRecord, redirectResultPass} from './truth-and-affiliate-guard.mjs';
import {matchCoupons, discountAmount} from './coupon-matcher.mjs';
import {copyGate} from './copy-gate.mjs';

const hosts = { 's.shopee.vn': 'shopee', 'shopee.vn': 'shopee', 'www.shopee.vn': 'shopee',
 'vt.tiktok.com': 'tiktokshop', 'vm.tiktok.com': 'tiktokshop', 'tiktok.com': 'tiktokshop', 'www.tiktok.com': 'tiktokshop',
 's.lazada.vn': 'lazada', 'lazada.vn': 'lazada', 'www.lazada.vn': 'lazada',
 'ti.ki': 'tiki', 'tiki.vn': 'tiki', 'www.tiki.vn': 'tiki', 'cellphones.com.vn': 'cellphones', 'www.cellphones.com.vn': 'cellphones'};
const shortHosts = new Set(['s.shopee.vn', 'vt.tiktok.com', 'vm.tiktok.com', 's.lazada.vn', 'ti.ki']);
const redirects = new Set([301, 302, 303, 307, 308]);
export function marketplaceURL(value) {
 let url;
 try { url = new URL(value); } catch { throw Error('INVALID_LINK'); }
 if (typeof value !== 'string' || value.length > 4096 || url.protocol !== 'https:' || url.username || url.password || url.port ||
     !Object.hasOwn(hosts, url.hostname) || /^\/api(?:\/|$)/i.test(url.pathname)) throw Error('INVALID_LINK');
 url.hash = '';
 return {url, platform: hosts[url.hostname]};
}

export function productIdentity(value) {
 const {url, platform} = marketplaceURL(value), path = url.pathname;
 let itemId = null, shopId = null;
 if (platform === 'shopee') {
  const ids = path.match(/(?:-i\.|\/product\/)(\d+)[./](\d+)(?:\/|$)/);
  shopId = ids?.[1] ?? null; itemId = ids?.[2] ?? null;
 } else if (platform === 'tiktokshop') {
  itemId = path.match(/\/(?:product|view\/product)\/(\d+)/)?.[1] ?? url.searchParams.get('product_id');
  shopId = url.searchParams.get('shop_id');
 } else if (platform === 'lazada') itemId = path.match(/-i(\d+)(?:-s\d+)?\.html$/)?.[1] ?? null;
 else if (platform === 'tiki') itemId = path.match(/-p(\d+)\.html$/)?.[1] ?? null;
 else if (platform === 'cellphones' && /^\/[a-z0-9-]+\.html$/i.test(path)) itemId = path.slice(1, -5);
 if (!itemId || !/^[a-z0-9-]+$/i.test(itemId)) throw Error('PRODUCT_LINK_REQUIRED');
 return {platform, itemId, shopId, url: normalizeDestination(url.href, platform).url};
}

// Every hop stays on the selected marketplace. Never let fetch auto-follow an untrusted Location.
export async function expandLink(value, {fetchImpl = globalThis.fetch, signal} = {}) {
 let {url, platform} = marketplaceURL(value);
 if (!shortHosts.has(url.hostname)) return productIdentity(url.href);
 const visited = new Set();
 for (let index = 0; index < 8; index++) {
  if (visited.has(url.href)) throw Error('REDIRECT_LOOP');
  visited.add(url.href);
  const response = await fetchImpl(url.href, {redirect: 'manual', credentials: 'omit', signal});
  const location = response.headers.get('location');
  await response.body?.cancel();
  if (!redirects.has(response.status)) {
   if (response.status < 200 || response.status >= 300) throw Error('REDIRECT_HTTP_ERROR');
   return productIdentity(url.href);
  }
  if (!location) throw Error('REDIRECT_LOCATION_REQUIRED');
  const next = marketplaceURL(new URL(location, url).href);
  if (next.platform !== platform) throw Error('REDIRECT_PLATFORM_MISMATCH');
  url = next.url;
  // Expansion only identifies the product. The affiliate verifier checks the purchase journey separately.
  if (!shortHosts.has(url.hostname)) {
   try { return productIdentity(url.href); }
   catch (error) { if (error.message !== 'PRODUCT_LINK_REQUIRED') throw error; }
  }
 }
 throw Error('REDIRECT_LIMIT');
}

export function registeredProduct(target, links, options) {
 const matches = links.filter(link => {
  try { return productIdentity(link.destination_url).url === target.url; } catch { return false; }
 });
 if (matches.length !== 1) return null;
 return entertainmentAction(matches[0].destination_url, {...options, links}).href ? matches[0] : null;
}

// A newly issued affiliate link needs the same final tracking evidence as a published registry entry.
export async function verifyAffiliate(target, candidate, {fetchImpl = globalThis.fetch, signal, now = Date.now(), fixtureOnly = false} = {}) {
 const record = {platform: target.platform, product_url: target.url, aff_link: candidate};
 if (guardRecord(record, {now}).status !== 'AVAILABLE') throw Error('AFFILIATE_NOT_VERIFIED');
 const result = {source_url: target.url, start_url: candidate, steps: [], status: 'PASS'};
 let current = candidate;
 for (let index = 0; index < 8; index++) {
  if (!affiliateHopAllowed(current, target.platform) || result.steps.some(step => step.url === current)) throw Error('AFFILIATE_UNSAFE_REDIRECT');
  const response = await fetchImpl(current, {redirect: 'manual', credentials: 'omit', signal});
  const location = response.headers.get('location'), type = response.headers.get('content-type') ?? '';
  const next = location ? new URL(location, current).href : null;
  result.steps.push({url: current, status: response.status, location: redirects.has(response.status) ? next : null});
  if (redirects.has(response.status) && next) { await response.body?.cancel(); current = next; continue; }
  result.final_url = current; result.http_status = response.status;
  let html = '';
  if (response.body && type.includes('text/html')) {
   const reader = response.body.getReader(), decoder = new TextDecoder(); let size = 0;
   try {
    while (size < 32768) {
     const part = await reader.read(); if (part.done) break;
     const chunk = part.value.subarray(0, 32768 - size); size += chunk.length; html += decoder.decode(chunk, {stream: true});
    }
   } finally { await reader.cancel(); }
  } else await response.body?.cancel();
  if (!type.includes('text/html') || /\/(?:login|captcha|challenge)(?:\/|\?|$)/i.test(current) ||
      /cf-chl-|verify you are human|access denied|sign in to continue|log in to continue|đăng nhập để tiếp tục|<title[^>]*>[^<]*(captcha|login|đăng nhập)/i.test(html) ||
      !redirectResultPass(result, target.platform)) throw Error('FINAL_TRACKING_NOT_VERIFIED');
  return {schema: 'jayt-redirect-evidence-v1', channel: target.platform, checked_at: new Date(now).toISOString(),
   fixtureOnly, mode: fixtureOnly ? 'FIXTURE' : 'HOST', results: [result]};
 }
 throw Error('AFFILIATE_REDIRECT_LIMIT');
}

export function resolveCoupons(target, {snapshot, coupons = [], product, now = Date.now(), links = [], fixtureOnly = false} = {}) {
 const live = snapshot.shelves.find(shelf => shelf.id === 'vouchers-' + target.platform)?.items ?? [];
 const published = new Map(live.filter(item => item.status === 'AVAILABLE' && Date.parse(item.expiresAt) > now &&
  copyGate(item.title) && copyGate(item.terms) && copyGate(item.code)).map(item => [item.id, item]));
 const eligible = coupons.filter(coupon => published.has(target.platform + ':' + coupon.id) &&
  registeredProductLink(coupon, published.get(target.platform + ':' + coupon.id), links, {now, fixtureOnly}));
 let ranking;
 if (product) ranking = matchCoupons(product, eligible, {now}).applicable;
 else {
  // Unknown variant price: offer general platform codes with their actual conditions, never invent savings.
  ranking = eligible.filter(coupon => coupon.scope === 'toan_san' && coupon.item_id == null && !coupon.product_url && !coupon.payment_method &&
   coupon.classification?.all_categories === true && coupon.classification.new_customer_only === false &&
   coupon.validation === 'PUBLISHED' && Number.isSafeInteger(coupon.classification.minimum_spend) && coupon.classification.minimum_spend >= 0 &&
   discountAmount(coupon.classification, Math.max(1, coupon.classification.minimum_spend)) > 0 &&
   Date.parse(coupon.not_before ?? coupon.starts_at) <= now &&
   Date.parse(coupon.expires_at) > now && Date.parse(coupon.stop_display_at) > now &&
   Date.parse(coupon.observed_at) <= now && now - Date.parse(coupon.observed_at) < 72 * 3600000 &&
   (fixtureOnly || coupon.fixtureOnly !== true && coupon.publication !== 'HELD_FIXTURE') &&
   guardRecord(coupon, {now}).status === 'AVAILABLE')
   .sort((a, b) => (b.classification.max_value ?? b.classification.discount_value ?? 0) - (a.classification.max_value ?? a.classification.discount_value ?? 0))
   .map(coupon => ({coupon, discount_vnd: null}));
 }
 const seen = new Set();
 const choices = ranking.filter(({coupon}) => !seen.has(coupon.code) && seen.add(coupon.code)).map(({coupon, discount_vnd}) => {
  const item = published.get(target.platform + ':' + coupon.id);
  return {id: item.id, code: item.code, title: item.title, terms: item.terms, goPath: item.goPath,
   source: item.source, expiresAt: item.expiresAt, discountVnd: discount_vnd, requiresConditions: !product};
 });
 return {primaryCoupon: choices[0] ?? null, backupCoupons: choices.slice(1, 3)};
}

function registeredProductLink(coupon, item, links, options) {
 const entry = links.find(link => link.goPath === item.goPath);
 return entry && entertainmentAction(entry.destination_url, {...options, links}).href &&
  entry.aff_link === (coupon.aff_link ?? coupon.affiliate_url);
}
