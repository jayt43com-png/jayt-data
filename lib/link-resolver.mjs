import {createDeeplinkFactory} from './deeplink-factory.mjs';
import {affiliateHopAllowed, guardRecord, redirectResultPass} from './truth-and-affiliate-guard.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {sourceTime} from './data-window.mjs';
import {discountAmount, itemPrice} from './coupon-matcher.mjs';
import {copyGate} from './copy-gate.mjs';

const hosts = {
 shopee: ['shopee.vn', 'www.shopee.vn', 's.shopee.vn', 'shope.ee'],
 tiktokshop: ['tiktok.com', 'www.tiktok.com', 'shop.tiktok.com', 'vt.tiktok.com', 'vm.tiktok.com'],
 lazada: ['lazada.vn', 'www.lazada.vn', 's.lazada.vn'],
 tiki: ['tiki.vn', 'www.tiki.vn', 'ti.ki'], cellphones: ['cellphones.com.vn', 'www.cellphones.com.vn']
};
const redirects = [301, 302, 303, 307, 308];
const need = (ok, code) => { if (!ok) throw Error(code); };
function safeURL(value, platform) {
 let url;
 try { url = new URL(value); } catch { throw Error('INVALID_URL'); }
 need(url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
  (platform ? hosts[platform] : Object.values(hosts).flat()).includes(url.hostname) &&
  !/\/(?:api|login|signin|checkout|cart|oauth)(?:\/|$)/i.test(url.pathname), 'UNSAFE_URL');
 return url;
}

export function identifyProduct(value) {
 const url = safeURL(value), platform = Object.keys(hosts).find(key => hosts[key].includes(url.hostname));
 let itemId = null, shopId = null, variantId = null, match;
 if (platform === 'shopee') {
  match = url.pathname.match(/(?:-i\.|\/product\/)(\d+)[./](\d+)\/?$/);
  if (match) [, shopId, itemId] = match;
 } else if (platform === 'tiktokshop') {
  itemId = url.pathname.match(/\/(?:(?:view|shop)\/)?product\/(\d+)\/?$/)?.[1] ?? url.searchParams.get('product_id');
  shopId = url.searchParams.get('shop_id');
  if (itemId && !/^\d+$/.test(itemId) || shopId && !/^\d+$/.test(shopId)) throw Error('INVALID_URL');
 }
 else if (platform === 'lazada') {
  match = url.pathname.match(/-i(\d+)(?:-s(\d+))?\.html$/);
  if (match) { itemId = match[1]; variantId = match[2] ?? null; }
 }
 else if (platform === 'tiki') itemId = url.pathname.match(/-p(\d+)\.html$/)?.[1] ?? null;
 else if (platform === 'cellphones') itemId = url.pathname.match(/^\/([a-z0-9-]+)\.html$/)?.[1] ?? null;
 for (const key of [...url.searchParams.keys()])
  if (/^(?:utm_.+|fbclid|gclid|af_.+|affiliate_id|publisher_id|click_id|uls_trackid)$/i.test(key)) url.searchParams.delete(key);
 url.hostname = {shopee: 'shopee.vn', tiktokshop: 'www.tiktok.com', lazada: 'www.lazada.vn', tiki: 'tiki.vn', cellphones: 'cellphones.com.vn'}[platform];
 url.searchParams.sort();
 return {platform, itemId, shopId, variantId, url: url.href};
}

function sameProduct(left, right) {
 return left.platform === right.platform && left.itemId && left.itemId === right.itemId && left.shopId === right.shopId &&
  left.variantId === right.variantId &&
  new URL(left.url).search === new URL(right.url).search;
}

// Manual redirects: validate every hop before fetching; no cookies or user headers.
export async function expandProduct(value, {fetchImpl = fetch, signal} = {}) {
 const start = safeURL(value), platform = Object.keys(hosts).find(key => hosts[key].includes(start.hostname));
 let current = start.href;
 const seen = new Set();
 for (let i = 0; i < 7; i++) {
  safeURL(current, platform);
  need(!seen.has(current), 'REDIRECT_LOOP'); seen.add(current);
  const response = await fetchImpl(current, {redirect: 'manual', credentials: 'omit', signal});
  await response.body?.cancel();
  if (response.status >= 200 && response.status < 300 || [401, 403, 429].includes(response.status)) {
   // A blocked page does not invalidate its parsed identity; affiliate proof is checked separately.
   const product = identifyProduct(current);
   need(product.itemId, 'PRODUCT_REDIRECT_REQUIRED');
   return product;
  }
  need(redirects.includes(response.status), 'PRODUCT_REDIRECT_REQUIRED');
  need(response.headers.get('location'), 'REDIRECT_LOCATION_REQUIRED');
  current = new URL(response.headers.get('location'), current).href;
 }
 throw Error('REDIRECT_LIMIT');
}

export async function verifyAffiliate(record, {fetchImpl = fetch, signal, now = Date.now(), fixtureOnly = false} = {}) {
 need(guardRecord(record, {now}).status === 'AVAILABLE', 'AFFILIATE_INVALID');
 let current = record.aff_link;
 const steps = [], seen = new Set();
 for (let i = 0; i < 8; i++) {
  need(affiliateHopAllowed(current, record.platform) && !seen.has(current), 'UNSAFE_AFFILIATE_REDIRECT');
  seen.add(current);
  const response = await fetchImpl(current, {redirect: 'manual', credentials: 'omit', signal});
  const step = {url: current, status: response.status, location: null}; steps.push(step);
  if (redirects.includes(response.status)) {
   await response.body?.cancel();
   need(response.headers.get('location'), 'REDIRECT_LOCATION_REQUIRED');
   step.location = new URL(response.headers.get('location'), current).href;
   current = step.location; continue;
  }
  need(/text\/html/i.test(response.headers.get('content-type') ?? ''), 'DESTINATION_CONTENT_REQUIRED');
  // Read a bounded prefix to reject common bot/login pages without downloading assets.
  const reader = response.body?.getReader(); let prefix = '', size = 0;
  try {
   while (reader && size < 8192) {
    const {done, value} = await reader.read(); if (done) break;
    size += value.byteLength; prefix += new TextDecoder().decode(value.slice(0, Math.max(0, 8192 - prefix.length)));
   }
  } finally { await reader?.cancel(); }
  need(!/\/(?:login|captcha|challenge)(?:\/|\?|$)/i.test(current) && !/captcha|cf-chl-|verify you are human|access denied|sign in to continue|log in to continue|<title[^>]*>[^<]*(?:login|sign in|đăng nhập)/i.test(prefix), 'DESTINATION_BLOCKED');
  // The page was read and is neither a login/captcha page nor a non-HTML answer: that is what "URL_REACHED" means to the redirect gates. A click page (CellphoneS, TikTok Shop) names the product page in its meta refresh.
  const refresh = /<meta[^>]+http-equiv=["']refresh["'][^>]*content=["']\d+;\s*url=([^"']+)/i.exec(prefix);
  const result = {source_url: record.product_url, start_url: record.aff_link, final_url: current,
   affiliateEvidence: record.affiliateEvidence, status: 'PASS', http_status: response.status, page_check: 'URL_REACHED', steps, ...(refresh ? {destination_url: refresh[1].replace(/&amp;/g, '&')} : {})};
  need(redirectResultPass(result, record.platform, undefined, {product_url: record.product_url, aff_link: record.aff_link}), 'FINAL_TRACKING_REQUIRED');
  return {schema: 'jayt-redirect-evidence-v1', channel: record.platform, checked_at: new Date(now).toISOString(),
   mode: fixtureOnly ? 'FIXTURE' : 'HOST', fixtureOnly, results: [result]};
 }
 throw Error('AFFILIATE_REDIRECT_LIMIT');
}

// Shared by publication, matching and /go: shelf membership is not coupon validity.
export function resolverCouponAction(coupon, {links = [], now = Date.now(), fixtureOnly = false} = {}) {
 const c = coupon?.classification;
 if (!c || coupon.id == null || !hosts[coupon.platform] || coupon.validation !== 'PUBLISHED' ||
   !copyGate(coupon.code) || !copyGate(coupon.terms ?? coupon.description ?? '') ||
   coupon.optimizerStatus === 'RECHECK_REQUIRED' || !fixtureOnly && (coupon.fixtureOnly || coupon.publication === 'HELD_FIXTURE') ||
   !(sourceTime(coupon.observed_at) <= now && now - sourceTime(coupon.observed_at) < 72 * 3600000 &&
     sourceTime(coupon.not_before ?? coupon.starts_at) <= now && sourceTime(coupon.expires_at) > now && sourceTime(coupon.stop_display_at) > now) ||
   !Number.isSafeInteger(c.minimum_spend) || c.minimum_spend < 0 || c.new_customer_only !== false || coupon.payment_method ||
   !['shop', 'toan_san'].includes(coupon.scope) || guardRecord(coupon, {now}).status !== 'AVAILABLE' ||
   !(discountAmount(c, Number.MAX_SAFE_INTEGER) > 0)) return null;
 const source = coupon.source_url ?? coupon.product_url;
 const action = entertainmentAction(source, {links, now, fixtureOnly});
 const entry = links.find(link => link.goPath === action.href);
 return entry && entry.platform === coupon.platform &&
  entry.aff_link === (coupon.aff_link ?? coupon.affiliate_url ?? coupon.affiliateUrl) ? action.href : null;
}

export function selectResolverCoupons(product, {coupons = [], links = [], now = Date.now(), fixtureOnly = false} = {}) {
 const amount = itemPrice(product), ranked = [];
 for (const coupon of coupons) {
  const c = coupon?.classification;
  const goPath = resolverCouponAction(coupon, {links, now, fixtureOnly});
  if (!goPath || coupon.platform !== product.platform ||
   coupon.scope === 'shop' && (!product.shopId || String(coupon.shop_id) !== product.shopId) ||
   coupon.item_id != null && String(coupon.item_id) !== product.itemId || coupon.product_url && !matchesProduct(coupon.product_url, product) ||
   c.all_categories !== true && !(typeof product.category === 'string' && Array.isArray(c.categories) &&
    c.categories.some(category => typeof category === 'string' && category.toLowerCase() === product.category.toLowerCase())) ||
   amount && amount < c.minimum_spend) continue;
  const saving = amount ? discountAmount(c, amount) : null;
  if (amount && !(saving > 0)) continue;
  ranked.push({id: String(coupon.id), code: coupon.code, terms: coupon.terms ?? coupon.description, goPath,
   source: {goPath, checkedAt: coupon.observed_at}, expiresAt: new Date(Math.min(sourceTime(coupon.expires_at), sourceTime(coupon.stop_display_at), sourceTime(coupon.observed_at) + 72 * 3600000)).toISOString(),
   minimumSpend: c.minimum_spend, discountValue: c.discount_value, discountPercentage: c.discount_percentage,
   maxDiscount: c.max_value, discountVnd: saving, conditional: !amount,
   rankingBasis: amount ? 'VERIFIED_PRICE' : 'CONDITIONS_ONLY',
   rankValue: saving ?? (c.kind === 'AMOUNT' ? discountAmount(c, Number.MAX_SAFE_INTEGER) : null)});
 }
 // Unknown price: prefer the lowest verified threshold. At the same threshold,
 // larger capped fixed discounts are always at least as good for an eligible basket.
 // Keep incomparable percentage offers in their stable slots; never invent a price.
 ranked.sort((a, b) => (amount ? b.rankValue - a.rankValue : 0) || a.minimumSpend - b.minimumSpend || a.id.localeCompare(b.id));
 if (!amount) {
  const fixed = new Map();
  for (const coupon of ranked) if (coupon.rankValue !== null) {
   if (!fixed.has(coupon.minimumSpend)) fixed.set(coupon.minimumSpend, {rows: [], index: 0});
   fixed.get(coupon.minimumSpend).rows.push(coupon);
  }
  for (const group of fixed.values()) group.rows.sort((a, b) => b.rankValue - a.rankValue || a.id.localeCompare(b.id));
  for (let i = 0; i < ranked.length; i++) if (ranked[i].rankValue !== null) {
   const group = fixed.get(ranked[i].minimumSpend);
   ranked[i] = group.rows[group.index++];
  }
 }
 // Feed aliases of the same code cannot count as an independent backup.
 // Deduplicate after ranking so the strongest eligible receipt wins.
 const seen = new Set();
 return ranked.filter(coupon => {
  const code = coupon.code.normalize('NFC').trim().toUpperCase();
  if (seen.has(code)) return false;
  seen.add(code); return true;
 }).slice(0, 3).map(({rankValue, ...coupon}) => coupon);
}

function matchesProduct(value, product) {
 try { return sameProduct(identifyProduct(value), product); } catch { return false; }
}

export async function resolveProduct(value, {bundle, fetchImpl = fetch, signal, now = Date.now(), fixtureOnly = false} = {}) {
 need(bundle && (fixtureOnly || bundle.fixtureOnly !== true), 'RESOLVER_DATA_REQUIRED');
 const product = await expandProduct(value, {fetchImpl, signal});
 const catalog = bundle.catalog ?? [];
 const known = catalog.find(row => {
  try { return matchesProduct(row.product_url, product) &&
   sourceTime(row.observed_at) <= now && now - sourceTime(row.observed_at) < 72 * 3600000 && sourceTime(row.expires_at) > now &&
   (fixtureOnly || !row.fixtureOnly && row.publication !== 'HELD_FIXTURE') && guardRecord(row, {now}).status === 'AVAILABLE'; }
  catch { return false; }
 });
 const links = bundle.links ?? [];
 const existing = links.find(link => {
  try { return identifyProduct(link.destination_url).url === product.url && entertainmentAction(link.destination_url, {links, now, fixtureOnly}).href; }
  catch { return false; }
 });
 let entry = existing;
 if (!entry) {
  // Direct-provider receipts may authorize only their exact issued destination.
  const witness = (bundle.issuedLinks ?? []).find(row => {
   try { return row.verified === true && typeof row.source === 'string' && row.source.trim() && (fixtureOnly || !row.fixtureOnly) &&
    identifyProduct(row.url).url === product.url && guardRecord({platform: product.platform,
     product_url: product.url, aff_link: row.aff_link, affiliateEvidence: row.affiliateEvidence}, {now}).status === 'AVAILABLE'; }
   catch { return false; }
  });
  const factory = createDeeplinkFactory({templates: bundle.templates, issuedLinks: bundle.issuedLinks, intervalMs: 0, maxRetries: 0, fixtureOnly});
  const issued = witness ? {status: 'READY', aff_link: witness.aff_link, affiliateEvidence: witness.affiliateEvidence} : await factory.create(product.url, product.platform);
  need(issued.status === 'READY', issued.reason ?? 'LINK_ISSUE_FAILED');
  const record = {platform: product.platform, product_url: product.url, aff_link: issued.aff_link, affiliateEvidence: issued.affiliateEvidence};
  const report = await verifyAffiliate(record, {fetchImpl, signal, now, fixtureOnly});
  entry = {platform: product.platform, destination_url: product.url, aff_link: issued.aff_link, affiliateEvidence: issued.affiliateEvidence, status: 'verified',
   fixtureOnly, redirect_report: report};
 }
 const coupons = selectResolverCoupons({...product, ...(known ? {observedPrice: itemPrice(known), category: known.category} : {})},
  {coupons: bundle.coupons, links, now, fixtureOnly});
 return {status: coupons.length >= 2 ? 'READY' : 'PURCHASE_ONLY',
  product, entry, primaryCoupon: coupons[0] ?? null, backupCoupons: coupons.slice(1),
  couponStatus: coupons.length >= 2 ? 'READY' : coupons.length ? 'PRIMARY_ONLY' : 'SOURCE_REFRESH_REQUIRED',
  message: coupons.length ? 'Mã cùng sàn · Xem điều kiện' : 'Xem ưu đãi tại sàn'};
}


const marketplaceHosts = { 'shope.ee': 'shopee', 's.shopee.vn': 'shopee', 'shopee.vn': 'shopee', 'www.shopee.vn': 'shopee',
 'vt.tiktok.com': 'tiktokshop', 'vm.tiktok.com': 'tiktokshop', 'tiktok.com': 'tiktokshop', 'www.tiktok.com': 'tiktokshop', 'shop.tiktok.com': 'tiktokshop',
 's.lazada.vn': 'lazada', 'lazada.vn': 'lazada', 'www.lazada.vn': 'lazada',
 'ti.ki': 'tiki', 'tiki.vn': 'tiki', 'www.tiki.vn': 'tiki', 'cellphones.com.vn': 'cellphones', 'www.cellphones.com.vn': 'cellphones'};
const marketplaceRedirects = new Set([301, 302, 303, 307, 308]);
export function marketplaceURL(value) {
 let url;
 try { url = new URL(value); } catch { throw Error('INVALID_LINK'); }
 if (typeof value !== 'string' || value.length > 4096 || url.protocol !== 'https:' || url.username || url.password || url.port ||
     !Object.hasOwn(marketplaceHosts, url.hostname) || /\/(?:api|login|signin|checkout|cart|oauth)(?:\/|$)/i.test(url.pathname)) throw Error('INVALID_LINK');
 url.hash = '';
 return {url, platform: marketplaceHosts[url.hostname]};
}

export function productIdentity(value) {
 const {url} = marketplaceURL(value), product = identifyProduct(url.href);
 if (!product.itemId) throw Error('PRODUCT_LINK_REQUIRED');
 return product;
}

// Every hop stays on the selected marketplace. Never let fetch auto-follow an untrusted Location.
export async function expandLink(value, {fetchImpl = globalThis.fetch, signal} = {}) {
 let {url, platform} = marketplaceURL(value);
 const visited = new Set();
 for (let index = 0; index < 8; index++) {
  if (visited.has(url.href)) throw Error('REDIRECT_LOOP');
  visited.add(url.href);
  const response = await fetchImpl(url.href, {redirect: 'manual', credentials: 'omit', signal});
  const location = response.headers.get('location');
  await response.body?.cancel();
  if (!marketplaceRedirects.has(response.status)) {
   // Bot/rate limits do not erase an identity already present in this safe URL.
   // This is not affiliate evidence: purchase links still need their own verified receipt.
   if (![401, 403, 429].includes(response.status) && (response.status < 200 || response.status >= 300)) throw Error('REDIRECT_HTTP_ERROR');
   return productIdentity(url.href);
  }
  if (!location) throw Error('REDIRECT_LOCATION_REQUIRED');
  const next = marketplaceURL(new URL(location, url).href);
  if (next.platform !== platform) throw Error('REDIRECT_PLATFORM_MISMATCH');
  url = next.url;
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
export async function verifyIssuedAffiliate(target, candidate, options = {}) {
 return verifyAffiliate({platform: target.platform, product_url: target.url, aff_link: candidate,
  affiliateEvidence: options.affiliateEvidence}, options);
}

export function resolveCoupons(target, {coupons = [], product, now = Date.now(), links = [], fixtureOnly = false, suggestedIds = []} = {}) {
 const choices = selectResolverCoupons({...product, ...target}, {coupons, links, now, fixtureOnly}).map(coupon => {
  const source = coupons.find(row => String(row.id) === coupon.id);
  return {...coupon, title: copyGate(source?.title) ? source.title : coupon.code, requiresConditions: coupon.conditional};
 });
 const sameShop = choice => coupons.some(row => String(row.id) === choice.id && row.scope === 'shop' &&
  target.shopId && String(row.shop_id) === target.shopId);
 choices.sort((a, b) => Number(sameShop(b)) - Number(sameShop(a)) ||
  Number(suggestedIds.includes(b.id)) - Number(suggestedIds.includes(a.id)));
 return {primaryCoupon: choices[0] ?? null, backupCoupons: choices.slice(1, 3)};
}
