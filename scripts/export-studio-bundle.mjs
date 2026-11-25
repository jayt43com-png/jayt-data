import {createHash} from 'node:crypto';
import {mkdir, readFile, readdir, rename, rm, stat, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadLazadaPortalCandidates} from './cloud-feed-jobs.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';
import {copyGate, honestyGate} from '../lib/copy-gate.mjs';
import {danangContext} from '../lib/danang-context-trigger.mjs';
import {selectAffordableDeals} from '../lib/deal-price-band.mjs';
import {promoteHero} from '../lib/hero-pick.mjs';
import {aiName} from '../lib/image-auto-gate.mjs';
import {LISTING_LABEL} from '../lib/listing-offers.mjs';
import {deriveMedia} from '../lib/media-derive.mjs';
import {interleavePlatforms} from '../lib/platform-interleave.mjs';
import {normalizePlatform} from '../lib/platform-normalize.mjs';
import {snapshotGoPath} from '../lib/site-snapshot.mjs';
import {shortenTitle} from '../lib/title-shortener.mjs';

export const BUNDLE_SCHEMA = 'jayt-studio-snapshot-bundle-v1';
export const PUBLISHER_ID = '7056405346456083290';
export const AFF_PREFIX = `https://go.isclix.com/deep_link/${PUBLISHER_ID}`;
export const DEFAULT_SOURCE_MAX_AGE_MS = 72 * 3600000;
export const DEFAULT_LIVE_MAX_AGE_MS = 6 * 3600000;
export const MIN_IMAGE_BYTES = 1024;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const DAY_MS = 24 * 3600000;

const SNAPSHOT_DEST_HOSTS = new Set([
 'tiki.vn', 'www.tiki.vn',
 'cellphones.com.vn', 'www.cellphones.com.vn',
 'shopee.vn', 'www.shopee.vn',
 'shop.tiktok.com', 'www.tiktok.com', 'tiktok.com',
 'lazada.vn', 'www.lazada.vn'
]);

const IMAGE_CDN_HOSTS = Object.freeze({
 shopee: ['shopee.vn', 'susercontent.com'],
 tiktokshop: ['ibyteimg.com', 'tiktokcdn.com', 'tiktokcdn-us.com'],
 lazada: ['lazada.vn', 'slatic.net', 'alicdn.com', 'lazcdn.com'],
 tiki: ['tikicdn.com'],
 cellphones: ['cellphones.com.vn']
});

const TITLECASE_PLATFORM = Object.freeze({
 shopee: 'Shopee',
 lazada: 'Lazada',
 tiktokshop: 'TikTok',
 tiki: 'Tiki',
 cellphones: 'CellphoneS'
});

const SALE_SOURCE_NAME = Object.freeze({
 shopee: 'Shopee',
 lazada: 'Lazada',
 tiktokshop: 'TikTok Shop',
 tiki: 'Tiki',
 cellphones: 'CellphoneS'
});

const DOMAIN_BY_PLATFORM = Object.freeze({
 shopee: 'shopee.vn',
 lazada: 'lazada.vn',
 tiktokshop: 'tiktok.com',
 tiki: 'tiki.vn',
 cellphones: 'cellphones.com.vn'
});

const FORBIDDEN_TEXT_RE = /hoa\s*h[oồ]ng|hoa\s*hong|commission/i;
const SECRET_KEY_RE = /"(api[_-]?key|secret|access[_-]?token)"\s*:\s*"[A-Za-z0-9_\-]{24,}"/i;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function readJsonOptional(file) {
 try {
  return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
 } catch (error) {
  if (error?.code === 'ENOENT') return null;
  throw error;
 }
}

function sha256Hex(value) {
 return createHash('sha256').update(value).digest('hex');
}

function parseTimeMs(value) {
 if (typeof value !== 'string' || !value.trim()) return NaN;
 const ms = Date.parse(value);
 return Number.isFinite(ms) ? ms : NaN;
}

/** Validate destination URL against official marketplace host allowlist. */
export function isValidSnapshotDestUrl(raw) {
 if (typeof raw !== 'string' || !raw.startsWith('https://') || raw.length > 4096 || /[\x00-\x1f\x7f\s]/.test(raw)) return false;
 let url;
 try { url = new URL(raw); } catch { return false; }
 if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
 const authority = raw.slice(8).split(/[/?#]/, 1)[0];
 if (!authority || /[:@\\]/.test(authority)) return false;
 return SNAPSHOT_DEST_HOSTS.has(url.hostname);
}

/** Validate AccessTrade deep_link URL matching studio/_worker.js rules. */
export function isValidSnapshotAffLink(raw) {
 if (typeof raw !== 'string' || !raw.startsWith(AFF_PREFIX) || raw.length > 4096 || raw.includes('#') || /[\x00-\x1f\x7f\s]/.test(raw)) return false;
 let url;
 try { url = new URL(raw); } catch { return false; }
 if (url.protocol !== 'https:' || url.username || url.password || url.port || url.host !== 'go.isclix.com') return false;
 if (!new RegExp(`^/deep_link/${PUBLISHER_ID}(?:/\\d{10,25})?$`).test(url.pathname) || url.hash) return false;
 for (const key of url.searchParams.keys()) if (key !== 'url') return false;
 const embedded = url.searchParams.getAll('url');
 return embedded.length === 1 && isValidSnapshotDestUrl(embedded[0]);
}

/** Validate route entry against studio/_worker.js isValidSnapshotRouteEntry contract. */
export function isValidRouteEntry(route) {
 if (!route || typeof route !== 'object') return false;
 const match = typeof route.goPath === 'string' ? /^\/go\/snapshot-([0-9a-f]{24})$/.exec(route.goPath) : null;
 if (!match) return false;
 if (route.status !== 'verified' || route.fixtureOnly !== false) return false;
 if (!isValidSnapshotAffLink(route.aff_link) || !isValidSnapshotDestUrl(route.destination_url)) return false;
 try {
  return new URL(route.aff_link).searchParams.get('url') === route.destination_url;
 } catch {
  return false;
 }
}

/** Build a verified route entry from aff_link and destination_url, returning null if invalid. */
export function makeVerifiedRoute(affLink, destinationUrl, platform) {
 if (!isValidSnapshotAffLink(affLink) || !isValidSnapshotDestUrl(destinationUrl)) return null;
 try {
  if (new URL(affLink).searchParams.get('url') !== destinationUrl) return null;
 } catch {
  return null;
 }
 const hash = sha256Hex(affLink).slice(0, 24);
 return {
  goPath: `/go/snapshot-${hash}`,
  status: 'verified',
  fixtureOnly: false,
  aff_link: affLink,
  destination_url: destinationUrl,
  platform: normalizePlatform(platform) ?? String(platform || '')
 };
}

/** Check whether a remote image URL belongs to an official marketplace CDN and is non-AI/non-SVG. */
export function allowedMarketplaceImageUrl(rawUrl, platform) {
 if (typeof rawUrl !== 'string' || !rawUrl.startsWith('https://') || /[\x00-\x1f\x7f\s<>'"\\]/.test(rawUrl)) return false;
 if (aiName(rawUrl)) return false;
 let url;
 try { url = new URL(rawUrl); } catch { return false; }
 if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return false;
 if (/\.svg(?:$|\?)/i.test(url.pathname)) return false;
 const canon = normalizePlatform(platform);
 const allowed = IMAGE_CDN_HOSTS[canon] ?? [];
 return allowed.some(host => url.hostname === host || url.hostname.endsWith('.' + host));
}

/** Inspect raster magic bytes to reject HTML error pages, SVGs, and malformed binaries. */
export function detectRasterExtension(bytes, contentType = '') {
 if (!bytes || bytes.length < MIN_IMAGE_BYTES) return null;
 const headText = bytes.subarray(0, Math.min(256, bytes.length)).toString('utf8').trimStart();
 if (/^(?:<\?xml|<svg|<!doctype|<html)/i.test(headText)) return null;
 if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return '.jpg';
 if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return '.png';
 if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
 if (bytes.subarray(0, 4).toString('ascii') === 'GIF8') return '.gif';
 if (bytes.subarray(4, 8).toString('ascii') === 'ftyp') return '.avif';
 if (/^image\/(?:jpeg|jpg)(?:;|$)/i.test(contentType)) return '.jpg';
 if (/^image\/png(?:;|$)/i.test(contentType)) return '.png';
 if (/^image\/webp(?:;|$)/i.test(contentType)) return '.webp';
 return null;
}

function candidateImageUrls(rawUrl, platform) {
 const urls = [rawUrl];
 if (normalizePlatform(platform) === 'shopee') {
  try {
   const u = new URL(rawUrl);
   if (u.hostname === 'cf.shopee.vn' && u.pathname.startsWith('/file/')) {
    urls.push(`https://down-vn.img.susercontent.com${u.pathname}`);
   }
  } catch { /* ignore */ }
 }
 return urls;
}

async function readLocalCachedImage(sourceRoot, ledgerByUrl, rawUrl, platform) {
 if (!sourceRoot || !ledgerByUrl) return null;
 const fileRel = ledgerByUrl.get(rawUrl);
 if (!fileRel) return null;
 const fullPath = resolve(sourceRoot, fileRel);
 try {
  const st = await stat(fullPath);
  if (!st.isFile() || st.size < MIN_IMAGE_BYTES || st.size > MAX_IMAGE_BYTES) return null;
  const bytes = await readFile(fullPath);
  const ext = detectRasterExtension(bytes);
  if (!ext) return null;
  return {bytes, ext, verifiedAt: Date.now(), sourceUrl: rawUrl, platform};
 } catch {
  return null;
 }
}

/** Download and verify a real product image from official CDN or local deal cache. */
export async function harvestProductImage(rawUrl, platform, {outAssetsDir, fetchImpl = globalThis.fetch, sourceRoot, ledgerByUrl, cache} = {}) {
 if (!allowedMarketplaceImageUrl(rawUrl, platform)) return null;
 const canon = normalizePlatform(platform) ?? 'deal';
 const cacheKey = `${canon}:${rawUrl}`;
 if (cache?.has(cacheKey)) return cache.get(cacheKey);

 const task = (async () => {
  const localHit = await readLocalCachedImage(sourceRoot, ledgerByUrl, rawUrl, canon);
  if (localHit) {
   const fileName = `${canon}-${sha256Hex(localHit.bytes).slice(0, 16)}${localHit.ext}`;
   const outPath = join(outAssetsDir, fileName);
   await writeFile(outPath, localHit.bytes);
   return {localPath: `/assets/deals/${fileName}`, fileName, bytes: localHit.bytes.length, verifiedAt: localHit.verifiedAt};
  }
  for (const url of candidateImageUrls(rawUrl, canon)) {
   if (!allowedMarketplaceImageUrl(url, canon)) continue;
   try {
    const response = await fetchImpl(url, {
     method: 'GET',
     redirect: 'follow',
     credentials: 'omit',
     signal: AbortSignal.timeout(15000),
     headers: {
      'user-agent': BROWSER_UA,
      accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
     }
    });
    if (!response || response.status !== 200) {
     await response?.body?.cancel?.().catch(() => {});
     continue;
    }
    const contentType = response.headers?.get?.('content-type') ?? '';
    if (!/^image\//i.test(contentType) || /^image\/svg/i.test(contentType)) {
     await response.body?.cancel?.().catch(() => {});
     continue;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < MIN_IMAGE_BYTES || bytes.length > MAX_IMAGE_BYTES) continue;
    const ext = detectRasterExtension(bytes, contentType);
    if (!ext) continue;
    const fileName = `${canon}-${sha256Hex(bytes).slice(0, 16)}${ext}`;
    await writeFile(join(outAssetsDir, fileName), bytes);
    return {localPath: `/assets/deals/${fileName}`, fileName, bytes: bytes.length, verifiedAt: Date.now()};
   } catch {
    // Try fallback CDN URL if available.
   }
  }
  return null;
 })();
 if (cache) cache.set(cacheKey, task);
 return task;
}

async function runPool(items, concurrency, fn) {
 const results = new Array(items.length);
 let cursor = 0;
 const worker = async () => {
  while (cursor < items.length) {
   const index = cursor++;
   results[index] = await fn(items[index], index);
  }
 };
 await Promise.all(Array.from({length: Math.min(concurrency, Math.max(1, items.length))}, worker));
 return results;
}

function buildRouteMap(routesList) {
 const map = new Map();
 for (const route of Array.isArray(routesList) ? routesList : []) {
  if (!isValidRouteEntry(route)) continue;
  const hash = route.goPath.slice('/go/snapshot-'.length);
  if (!map.has(hash)) map.set(hash, route);
 }
 return map;
}

function registerRoute(routeMap, affLink, destinationUrl, platform) {
 const route = makeVerifiedRoute(affLink, destinationUrl, platform);
 if (!route) return null;
 const hash = route.goPath.slice('/go/snapshot-'.length);
 if (!routeMap.has(hash)) routeMap.set(hash, route);
 return route;
}

function extractRouteForRecord(row, routeMap) {
 const aff = row?.aff_link ?? row?.affiliate_url ?? row?.affiliateUrl;
 let dest = row?.product_url ?? row?.destination_url ?? row?.source_url ?? row?.sourceUrl ?? null;
 if (!dest && typeof aff === 'string') {
  try { dest = new URL(aff).searchParams.get('url'); } catch { dest = null; }
 }
 if (aff && dest) {
  return registerRoute(routeMap, aff, dest, row.platform ?? row.merchant);
 }
 const gp = snapshotGoPath(row?.goPath ?? row?.source?.goPath);
 const m = typeof gp === 'string' ? /^\/go\/snapshot-([0-9a-f]{24})$/.exec(gp) : null;
 return m ? routeMap.get(m[1]) ?? null : null;
}

function buildLocalMedia(item, localImagePath) {
 const base = deriveMedia({...item, kind: 'product', image: {aiGenerated: false, feedUrl: localImagePath}});
 return {...base, src: localImagePath, srcset: '', fallback: {...base.fallback, active: false}};
}

function balanceDealsShelf(items) {
 if (!items.length) return [];
 const affordable = selectAffordableDeals(items, {
  perPlatformMin: {shopee: 1, lazada: 1, tiki: 1, cellphones: 1}
 });
 const lead = new Set(affordable.selected.map(item => item.id));
 const mixed = interleavePlatforms(
  [...affordable.selected, ...items.filter(item => !lead.has(item.id))],
  {window: 8, maxRun: 2, maxPerPlatform: 3}
 ).items;
 const heroed = promoteHero(mixed).items;
 const balanced = [
  heroed[0],
  ...interleavePlatforms(heroed.slice(1), {window: 7, maxRun: 2, maxPerPlatform: 3}).items
 ].filter(Boolean);

 if (balanced.length > 8) {
  const top8 = balanced.slice(0, 8), tail = balanced.slice(8);
  const topCounts = new Map();
  for (const item of top8) topCounts.set(item.platform, (topCounts.get(item.platform) ?? 0) + 1);
  for (let i = 7; i >= 1; i--) {
   const p = top8[i].platform;
   if ((topCounts.get(p) ?? 0) <= 3) continue;
   const fitsRun = (cand, pos) => {
    const prev1 = top8[pos - 1]?.platform, prev2 = top8[pos - 2]?.platform;
    const next1 = top8[pos + 1]?.platform, next2 = top8[pos + 2]?.platform;
    if (cand.platform === prev1 && cand.platform === prev2) return false;
    if (cand.platform === next1 && cand.platform === next2) return false;
    if (cand.platform === prev1 && cand.platform === next1) return false;
    return true;
   };
   const swapIdx = tail.findIndex(cand => (topCounts.get(cand.platform) ?? 0) < 3 && fitsRun(cand, i));
   const fallbackIdx = swapIdx !== -1 ? swapIdx : tail.findIndex(cand => (topCounts.get(cand.platform) ?? 0) < 3);
   if (fallbackIdx !== -1) {
    const [replacement] = tail.splice(fallbackIdx, 1, top8[i]);
    top8[i] = replacement;
    topCounts.set(p, topCounts.get(p) - 1);
    topCounts.set(replacement.platform, (topCounts.get(replacement.platform) ?? 0) + 1);
   }
  }
  balanced.splice(0, balanced.length, ...top8, ...tail);
 }

 const distinctPlatforms = new Set(balanced.map(item => item.platform)).size;
 let capped = balanced;
 if (distinctPlatforms >= 2) {
  const counts = new Map();
  for (const item of balanced) counts.set(item.platform, (counts.get(item.platform) ?? 0) + 1);
  const total = balanced.length;
  const over = [...counts.entries()].find(([, count]) => count * 10 > total * 6);
  if (over) {
   const [platform, count] = over;
   const others = total - count;
   const maxAllowed = Math.floor((others * 3) / 2);
   let kept = 0;
   capped = balanced.filter(item => item.platform !== platform || (++kept <= maxAllowed));
  }
 }
 return capped.map((item, index) => ({...item, rank: index + 1}));
}

async function resolveBaseSnapshotAndRoutes(sourceRoot) {
 const srcSnap = await readJsonOptional(join(sourceRoot, 'src/site-snapshot.json'));
 const cloudSnap = await readJsonOptional(join(sourceRoot, 'state/cloud/site-snapshot.json'));
 const hasItems = snap => Array.isArray(snap?.shelves) && snap.shelves.some(s => Array.isArray(s.items) && s.items.length > 0);
 const snapshot = hasItems(srcSnap) ? srcSnap : (hasItems(cloudSnap) ? cloudSnap : (srcSnap ?? cloudSnap));
 if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.shelves)) {
  throw Error('EXPORT_BASE_SNAPSHOT_MISSING');
 }

 const srcRoutes = await readJsonOptional(join(sourceRoot, 'src/snapshot-routes.json'));
 const cloudRoutes = await readJsonOptional(join(sourceRoot, 'state/cloud/snapshot-routes.json'));
 const routes = Array.isArray(srcRoutes) && srcRoutes.length > 0 ? srcRoutes : (Array.isArray(cloudRoutes) ? cloudRoutes : []);
 return {snapshot: structuredClone(snapshot), routes};
}

function loadRecords(data) {
 if (!data || data.fixtureOnly === true) return [];
 if (Array.isArray(data)) return data;
 if (Array.isArray(data.acceptedRecords)) return data.acceptedRecords;
 if (Array.isArray(data.records)) return data.records;
 if (Array.isArray(data.offers)) return data.offers;
 return [];
}

function withinAge(ts, now, maxAgeMs) {
 return Number.isFinite(ts) && ts <= now && now - ts <= maxAgeMs;
}

function buildTierBDealFromRecord(row, route, localImagePath) {
 const platform = normalizePlatform(row.platform ?? row.merchant);
 const pct = row.sale_pct_declared ?? row.declaredSalePct ?? row.discount_rate;
 if (!['shopee', 'lazada'].includes(platform) || !Number.isInteger(pct) || pct < 10 || pct > 50) return null;
 const priceVnd = row.price_vnd ?? row.priceVnd;
 if (!Number.isSafeInteger(priceVnd) || priceVnd <= 0) return null;
 const title = String(row.name_vi ?? row.name ?? row.title ?? '').trim();
 if (!title || FORBIDDEN_TEXT_RE.test(title)) return null;
 const obsMs = parseTimeMs(row.observed_at ?? row.verified_at ?? row.observedAt);
 if (!Number.isFinite(obsMs)) return null;
 const checkedAt = new Date(obsMs).toISOString();
 const expiresAt = new Date(obsMs + DEFAULT_SOURCE_MAX_AGE_MS).toISOString();
 const evidenceLabel = renderCopy('evidence:declared', 0, {pct: String(pct)});
 if (!evidenceLabel || !copyGate(evidenceLabel)) return null;
 const id = String(row.id ?? '').startsWith(platform + ':') ? `${platform}:${row.id}` : `${platform}:${platform}:${row.product_id ?? row.id}`;
 const baseItem = {
  id,
  rank: 1,
  title,
  platform,
  image: localImagePath,
  source: {label: DOMAIN_BY_PLATFORM[platform], checkedAt, goPath: route.goPath},
  expiresAt,
  refresh_by: expiresAt,
  reason: `${evidenceLabel} · kiểm gần đây`,
  status: 'AVAILABLE',
  statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
  goPath: route.goPath,
  priceVnd,
  terms: null,
  code: null,
  evidence_level: 'none',
  evidence_label: evidenceLabel,
  deal_tier: 'B',
  sale_pct_declared: pct,
  sale_source: SALE_SOURCE_NAME[platform],
  ...(typeof shortenTitle(title) === 'string' ? {title_short: shortenTitle(title)} : {})
 };
 baseItem.media = buildLocalMedia(baseItem, localImagePath);
 return baseItem;
}

function normalizeExistingDealItem(item, localImagePath, route) {
 const out = structuredClone(item);
 out.goPath = route.goPath;
 if (out.source && typeof out.source === 'object') out.source = {...out.source, goPath: route.goPath};
 out.image = localImagePath;
 out.media = buildLocalMedia(out, localImagePath);
 if (out.deal_tier === 'B') {
  delete out.price_original;
  delete out.saving_vnd;
  const pct = Number(out.sale_pct_declared);
  if (Number.isInteger(pct) && pct >= 10 && pct <= 50) {
   out.sale_source = out.sale_source || SALE_SOURCE_NAME[out.platform];
   out.evidence_label = renderCopy('evidence:declared', 0, {pct: String(pct)});
  }
 }
 return out;
}

function buildListingOfferItem(row, route, localImagePath) {
 if (!row || row.fixtureOnly === true || row.priceKind !== 'LISTING' || row.dealEligible !== false || row.listing_tier !== 'C') return null;
 const platform = normalizePlatform(row.platform);
 if (platform !== 'tiktokshop') return null;
 const price = row.listingPrice;
 const unitsSold = row.units_sold;
 if (!Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(unitsSold) || unitsSold <= 0) return null;
 const title = String(row.name ?? row.title ?? '').trim();
 if (!title || FORBIDDEN_TEXT_RE.test(title)) return null;
 const checkedMs = parseTimeMs(row.checked_at ?? row.observed_at);
 if (!Number.isFinite(checkedMs)) return null;
 const checkedAt = new Date(checkedMs).toISOString();
 const expiresAt = new Date(checkedMs + DEFAULT_SOURCE_MAX_AGE_MS).toISOString();
 const item = {
  id: String(row.id ?? `tiktokshop:${row.product_id ?? Date.now()}`),
  title,
  platform: 'tiktokshop',
  listing_tier: 'C',
  priceKind: 'LISTING',
  price_kind: 'LISTING',
  price_label: LISTING_LABEL,
  priceVnd: price,
  listingPrice: price,
  units_sold: unitsSold,
  image: localImagePath,
  status: 'AVAILABLE',
  checked_at: checkedAt,
  goPath: route.goPath,
  source: {label: 'tiktok.com', checkedAt, goPath: route.goPath},
  expiresAt
 };
 item.media = buildLocalMedia(item, localImagePath);
 return item;
}

function makeLiveDealMulti({id, platformKey, name, category = null, priceVnd, listingPriceVnd = null, discountRate = null, salePctDeclared, dealTier, listingTier, unitsSold, route, localImagePath, observedAtIso, sourceUpdatedAtIso}) {
 const titleCase = TITLECASE_PLATFORM[platformKey];
 if (!titleCase || !route || !localImagePath || !Number.isSafeInteger(priceVnd) || priceVnd <= 0) return null;
 const rate = Number.isInteger(discountRate) ? discountRate
  : (Number.isSafeInteger(listingPriceVnd) && listingPriceVnd > priceVnd ? Math.floor((listingPriceVnd - priceVnd) * 100 / listingPriceVnd) : null);
 return {
  id: String(id),
  domain: DOMAIN_BY_PLATFORM[platformKey],
  platform: titleCase,
  merchant: titleCase,
  name: String(name).slice(0, 500),
  category,
  priceVnd,
  listingPriceVnd: Number.isSafeInteger(listingPriceVnd) && listingPriceVnd > 0 ? listingPriceVnd : null,
  discountRate: rate,
  ...(Number.isInteger(salePctDeclared) ? {sale_pct_declared: salePctDeclared} : {}),
  ...(dealTier ? {deal_tier: dealTier} : {}),
  ...(listingTier ? {listing_tier: listingTier} : {}),
  ...(Number.isSafeInteger(unitsSold) ? {units_sold: unitsSold} : {}),
  unverifiedDiscount: rate !== null && rate >= 60,
  affiliateUrl: route.aff_link,
  goPath: route.goPath,
  image: localImagePath,
  observedAt: observedAtIso,
  sourceUpdatedAt: sourceUpdatedAtIso
 };
}

/** Validate an exported bundle against all studio/_worker.js and jayt-data contracts. */
export function validateExportedBundle(bundle, {now = Date.now(), maxLiveAgeMs = DEFAULT_LIVE_MAX_AGE_MS} = {}) {
 const errors = [];
 if (!bundle || bundle.schema !== BUNDLE_SCHEMA) errors.push('BUNDLE_SCHEMA_INVALID');
 const snap = bundle?.snapshot;
 if (!snap || snap.schema !== 'site-snapshot-v1' || snap.fixtureOnly !== false || !Array.isArray(snap.shelves)) {
  errors.push('SNAPSHOT_INVALID');
 }
 if (bundle?.generatedAt !== snap?.generatedAt || !Number.isFinite(parseTimeMs(bundle?.generatedAt))) {
  errors.push('GENERATED_AT_MISMATCH');
 }
 const genMs = parseTimeMs(bundle?.generatedAt);
 const routes = Array.isArray(bundle?.routes) ? bundle.routes : null;
 if (!routes) errors.push('ROUTES_INVALID');
 const routeSet = new Set();
 const seenHashes = new Set();
 for (const route of routes ?? []) {
  if (!isValidRouteEntry(route)) { errors.push('ROUTE_ENTRY_INVALID:' + route?.goPath); continue; }
  const hash = route.goPath.slice('/go/snapshot-'.length);
  if (seenHashes.has(hash)) errors.push('DUPLICATE_ROUTE_HASH:' + hash);
  seenHashes.add(hash);
  routeSet.add(route.goPath);
 }
 for (const shelf of snap?.shelves ?? []) {
  if (!['deals', 'books'].includes(shelf.id) && !shelf.id?.startsWith('vouchers-')) continue;
  for (const item of shelf.items ?? []) {
   const gp = snapshotGoPath(item.goPath);
   if (!gp || !routeSet.has(gp)) errors.push('SHELF_ROUTE_MISSING:' + shelf.id + ':' + item.id);
   const ck = parseTimeMs(item.source?.checkedAt), exp = parseTimeMs(item.expiresAt);
   if (!Number.isFinite(ck) || ck > genMs) errors.push('SHELF_CHECKED_AT_FUTURE:' + item.id);
   if (!Number.isFinite(exp) || exp <= genMs + DAY_MS) errors.push('SHELF_EXPIRES_TOO_SOON:' + item.id);
   if (shelf.id === 'deals') {
    if (!String(item.image || '').startsWith('/assets/deals/') || !String(item.media?.src || '').startsWith('/assets/deals/')) {
     errors.push('DEAL_IMAGE_NOT_LOCAL:' + item.id);
    }
   }
  }
 }
 for (const offer of snap?.listingOffers ?? []) {
  const gp = snapshotGoPath(offer.goPath);
  if (!gp || !routeSet.has(gp)) errors.push('LISTING_ROUTE_MISSING:' + offer.id);
  const ck = parseTimeMs(offer.source?.checkedAt), exp = parseTimeMs(offer.expiresAt);
  if (!Number.isFinite(ck) || ck > genMs || !Number.isFinite(exp) || exp <= genMs + DAY_MS) errors.push('LISTING_WINDOW_INVALID:' + offer.id);
  if (!String(offer.image || '').startsWith('/assets/deals/') || !String(offer.media?.src || '').startsWith('/assets/deals/')) {
   errors.push('LISTING_IMAGE_NOT_LOCAL:' + offer.id);
  }
 }
 for (const deal of bundle?.liveDealsMulti ?? []) {
  const obs = parseTimeMs(deal.observedAt);
  if (!Number.isFinite(obs) || obs > genMs || genMs - obs > maxLiveAgeMs || now - obs > maxLiveAgeMs) {
   errors.push('LIVE_DEAL_STALE_OR_FUTURE:' + deal.id);
  }
  if (!String(deal.image || '').startsWith('/assets/deals/')) errors.push('LIVE_DEAL_IMAGE_NOT_LOCAL:' + deal.id);
  if (!routeSet.has(deal.goPath) || !isValidSnapshotAffLink(deal.affiliateUrl)) errors.push('LIVE_DEAL_LINK_INVALID:' + deal.id);
 }
 const rawText = JSON.stringify(bundle);
 if (FORBIDDEN_TEXT_RE.test(rawText)) errors.push('FORBIDDEN_COMMISSION_WORD');
 if (SECRET_KEY_RE.test(rawText)) errors.push('SECRET_PATTERN_FOUND');
 return errors;
}

/** Export static studio snapshot bundle + verified local deal images. */
export async function exportStudioBundle({
 sourceRoot = process.cwd(),
 outDir,
 now = Date.now(),
 maxSourceAgeMs = DEFAULT_SOURCE_MAX_AGE_MS,
 maxLiveAgeMs = DEFAULT_LIVE_MAX_AGE_MS,
 fetchImpl = globalThis.fetch,
 refreshObservedAt = true,
 concurrency = 8
} = {}) {
 if (!outDir) throw Error('EXPORT_OUT_DIR_REQUIRED');
 const generatedAt = new Date(now).toISOString();
 const outAssetsDir = join(outDir, 'assets', 'deals');
 const outDataDir = join(outDir, 'data');
 await mkdir(outAssetsDir, {recursive: true});
 await mkdir(outDataDir, {recursive: true});

 const {snapshot, routes: baseRoutes} = await resolveBaseSnapshotAndRoutes(sourceRoot);
 const routeMap = buildRouteMap(baseRoutes);

 const ledgerData = await readJsonOptional(join(sourceRoot, 'state/cloud/images/deal-image-ledger.json'));
 const ledgerByUrl = new Map();
 for (const entry of ledgerData?.items ?? []) {
  if (entry?.localFile && Array.isArray(entry.product?.images)) {
   for (const img of entry.product.images) {
    const u = typeof img === 'string' ? img : img?.url;
    if (u) ledgerByUrl.set(u, entry.localFile);
   }
  }
 }

 const [shopeeData, lazadaCandidates, tiktokData, tikiGateData, cpsGateData] = await Promise.all([
  readJsonOptional(join(sourceRoot, 'state/out/shopee-history-candidates.json')),
  loadLazadaPortalCandidates({now, directory: join(sourceRoot, 'state/inbox/lazada-affiliate')}),
  readJsonOptional(join(sourceRoot, 'state/out/tiktok-watch.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/results/deal-tiki-gates.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/results/deal-cellphones-gates.json'))
 ]);

 // Register verified snapshotLinks from gate files if present.
 for (const gate of [tikiGateData, cpsGateData]) {
  for (const link of gate?.snapshotLinks ?? []) {
   if (link && link.fixtureOnly !== true) registerRoute(routeMap, link.aff_link, link.destination_url, link.platform);
  }
 }

 const imageCache = new Map();
 const harvestOpts = {outAssetsDir, fetchImpl, sourceRoot, ledgerByUrl, cache: imageCache};

 // 1. Prepare existing valid deals on deals shelf (Tiki, CellphoneS, Shopee).
 const dealsShelf = snapshot.shelves.find(s => s.id === 'deals');
 if (!dealsShelf) throw Error('EXPORT_DEALS_SHELF_MISSING');
 const existingDealInputs = [];
 for (const item of dealsShelf.items ?? []) {
  if (!item || item.fixtureOnly === true) continue;
  const plat = normalizePlatform(item.platform);
  if (!plat) continue;
  const ck = parseTimeMs(item.source?.checkedAt), exp = parseTimeMs(item.expiresAt);
  if (!withinAge(ck, now, maxSourceAgeMs) || !Number.isFinite(exp) || exp <= now + DAY_MS) continue;
  const route = extractRouteForRecord(item, routeMap);
  if (!route) continue;
  const rawImage = item.image ?? item.media?.src;
  if (!allowedMarketplaceImageUrl(rawImage, plat)) continue;
  if (FORBIDDEN_TEXT_RE.test(String(item.title ?? ''))) continue;
  existingDealInputs.push({item, plat, route, rawImage});
 }

 // 2. Prepare Lazada Tier B candidates (not yet on deals shelf).
 const existingIds = new Set(existingDealInputs.map(x => x.item.id));
 const lazadaInputs = [];
 for (const rec of lazadaCandidates) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!withinAge(obsMs, now, maxSourceAgeMs)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'lazada')) continue;
  if (FORBIDDEN_TEXT_RE.test(String(rec.name ?? ''))) continue;
  lazadaInputs.push({rec, route});
 }

 // 3. Prepare Shopee extra candidates from shopee-history-candidates.json for liveDealsMulti / shelf supplement.
 const shopeeExtraInputs = [];
 const seenShopeeIds = new Set(existingDealInputs.filter(x => x.plat === 'shopee').map(x => x.item.id));
 for (const rec of loadRecords(shopeeData)) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!withinAge(obsMs, now, maxSourceAgeMs)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'shopee')) continue;
  if (FORBIDDEN_TEXT_RE.test(String(rec.name ?? ''))) continue;
  const idKey = String(rec.id ?? '').startsWith('shopee:') ? `shopee:${rec.id}` : `shopee:shopee:${rec.product_id ?? rec.id}`;
  if (seenShopeeIds.has(idKey)) continue;
  seenShopeeIds.add(idKey);
  shopeeExtraInputs.push({rec, route, idKey});
 }

 // 4. Prepare TikTok Tier C candidates from tiktok-watch.json.
 const tiktokInputs = [];
 for (const rec of loadRecords(tiktokData)) {
  if (rec?.fixtureOnly === true || rec.priceKind !== 'LISTING' || rec.dealEligible !== false || rec.listing_tier !== 'C') continue;
  const ckMs = parseTimeMs(rec.checked_at ?? rec.observed_at);
  if (!withinAge(ckMs, now, maxSourceAgeMs)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'tiktokshop')) continue;
  if (FORBIDDEN_TEXT_RE.test(String(rec.name ?? ''))) continue;
  tiktokInputs.push({rec, route});
 }

 // 5. Prepare Tiki & CellphoneS gate records map for liveDealsMulti enrichment.
 const tikiGateById = new Map();
 for (const rec of loadRecords(tikiGateData)) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!withinAge(obsMs, now, maxSourceAgeMs)) continue;
  const key = `tiki:tiki.vn:${rec.product_id}`;
  tikiGateById.set(key, rec);
 }
 const cpsGateById = new Map();
 for (const rec of loadRecords(cpsGateData)) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!withinAge(obsMs, now, maxSourceAgeMs)) continue;
  const key = `cellphones:cellphones.com.vn:${rec.product_id}`;
  cpsGateById.set(key, rec);
 }

 // Download/verify all needed images concurrently.
 const harvestedExisting = await runPool(existingDealInputs, concurrency, async entry => {
  const img = await harvestProductImage(entry.rawImage, entry.plat, harvestOpts);
  return img ? {...entry, img} : null;
 });
 const harvestedLazada = await runPool(lazadaInputs, concurrency, async entry => {
  const img = await harvestProductImage(entry.rec.image, 'lazada', harvestOpts);
  return img ? {...entry, img} : null;
 });
 const harvestedTiktok = await runPool(tiktokInputs, concurrency, async entry => {
  const img = await harvestProductImage(entry.rec.image, 'tiktokshop', harvestOpts);
  return img ? {...entry, img} : null;
 });

 // Ensure at least 12 Shopee verified items even if existing deals had fewer.
 const validExisting = harvestedExisting.filter(Boolean);
 const validLazada = harvestedLazada.filter(Boolean);
 const validTiktok = harvestedTiktok.filter(Boolean);
 const shopeeCountOnShelf = validExisting.filter(x => x.plat === 'shopee').length;
 const extraShopeeNeeded = Math.max(0, 14 - shopeeCountOnShelf);
 const harvestedShopeeExtra = extraShopeeNeeded > 0
  ? (await runPool(shopeeExtraInputs.slice(0, extraShopeeNeeded * 2), concurrency, async entry => {
     const img = await harvestProductImage(entry.rec.image, 'shopee', harvestOpts);
     return img ? {...entry, img} : null;
    })).filter(Boolean).slice(0, extraShopeeNeeded)
  : [];

 // Supplement Tiki/CellphoneS for liveDealsMulti if deals shelf had < 12.
 const tikiExtraInputs = [];
 if (validExisting.filter(x => x.plat === 'tiki').length < 12) {
  for (const [idKey, rec] of tikiGateById) {
   if (existingIds.has(idKey)) continue;
   const route = extractRouteForRecord(rec, routeMap);
   if (route && allowedMarketplaceImageUrl(rec.image, 'tiki')) tikiExtraInputs.push({idKey, rec, route});
   if (tikiExtraInputs.length >= 16) break;
  }
 }
 const cpsExtraInputs = [];
 if (validExisting.filter(x => x.plat === 'cellphones').length < 12) {
  for (const [idKey, rec] of cpsGateById) {
   if (existingIds.has(idKey)) continue;
   const route = extractRouteForRecord(rec, routeMap);
   if (route && allowedMarketplaceImageUrl(rec.image, 'cellphones')) cpsExtraInputs.push({idKey, rec, route});
   if (cpsExtraInputs.length >= 16) break;
  }
 }
 const validTikiExtra = (await runPool(tikiExtraInputs, concurrency, async e => {
  const img = await harvestProductImage(e.rec.image, 'tiki', harvestOpts);
  return img ? {...e, img} : null;
 })).filter(Boolean);
 const validCpsExtra = (await runPool(cpsExtraInputs, concurrency, async e => {
  const img = await harvestProductImage(e.rec.image, 'cellphones', harvestOpts);
  return img ? {...e, img} : null;
 })).filter(Boolean);

 // Rebuild deals shelf with V2-11448 Tier B labels & Top 8 diversity + 60% cap.
 const dealItems = [];
 const seenDealIds = new Set();
 for (const entry of validExisting) {
  const normalized = normalizeExistingDealItem(entry.item, entry.img.localPath, entry.route);
  if (!seenDealIds.has(normalized.id)) {
   seenDealIds.add(normalized.id);
   dealItems.push(normalized);
  }
 }
 for (const entry of harvestedShopeeExtra) {
  const built = buildTierBDealFromRecord(entry.rec, entry.route, entry.img.localPath);
  if (built && !seenDealIds.has(built.id)) {
   seenDealIds.add(built.id);
   dealItems.push(built);
  }
 }
 for (const entry of validLazada) {
  const built = buildTierBDealFromRecord(entry.rec, entry.route, entry.img.localPath);
  if (built && !seenDealIds.has(built.id)) {
   seenDealIds.add(built.id);
   dealItems.push(built);
  }
 }

 dealsShelf.items = balanceDealsShelf(dealItems);
 dealsShelf.status = dealsShelf.items.length ? 'READY' : 'EMPTY';
 if (dealsShelf.items.length) dealsShelf.emptyReason = null;

 // Rebuild listingOffers with TikTok Tier C verified items.
 const listingOffers = validTiktok
  .map(entry => buildListingOfferItem(entry.rec, entry.route, entry.img.localPath))
  .filter(Boolean);
 if (listingOffers.length) snapshot.listingOffers = listingOffers;
 else delete snapshot.listingOffers;

 // Validate books and vouchers-* windows and routes cleanly without dropping intact Da Nang shelves.
 for (const shelf of snapshot.shelves) {
  if (shelf.id === 'books' || shelf.id.startsWith('vouchers-')) {
   const kept = [];
   for (const item of shelf.items ?? []) {
    const ck = parseTimeMs(item.source?.checkedAt), exp = parseTimeMs(item.expiresAt);
    const route = extractRouteForRecord(item, routeMap);
    if (!Number.isFinite(ck) || ck > now || !Number.isFinite(exp) || exp <= now + DAY_MS || !route) continue;
    kept.push({
     ...item,
     goPath: route.goPath,
     source: item.source ? {...item.source, goPath: route.goPath} : item.source
    });
   }
   shelf.items = kept.map((item, idx) => ({...item, rank: idx + 1}));
  }
 }

 // Refresh snapshot top-level metadata to match generatedAt cleanly.
 snapshot.schema = 'site-snapshot-v1';
 snapshot.generatedAt = generatedAt;
 snapshot.fixtureOnly = false;
 if (snapshot.danangLiveContext) snapshot.danangLiveContext = danangContext({now});

 // Build liveDealsMulti across all 5 platforms with TitleCase platform & merchant.
 const observedStamp = verifiedAt => {
  if (!refreshObservedAt) return null;
  const ts = Math.min(now, Number.isFinite(verifiedAt) ? verifiedAt : now);
  return new Date(ts).toISOString();
 };
 const liveAgeOk = isoStr => {
  const ts = parseTimeMs(isoStr);
  return Number.isFinite(ts) && ts <= now && now - ts <= maxLiveAgeMs;
 };

 const liveShopee = [];
 for (const entry of [...validExisting.filter(x => x.plat === 'shopee'), ...harvestedShopeeExtra]) {
  const srcIso = entry.item ? entry.item.source.checkedAt : new Date(parseTimeMs(entry.rec.observed_at)).toISOString();
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const row = entry.item ? makeLiveDealMulti({
   id: entry.item.id, platformKey: 'shopee', name: entry.item.title,
   priceVnd: entry.item.priceVnd, listingPriceVnd: entry.item.price_original ?? null,
   discountRate: entry.item.sale_pct_declared ?? null, salePctDeclared: entry.item.sale_pct_declared,
   dealTier: entry.item.deal_tier, route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso
  }) : makeLiveDealMulti({
   id: entry.idKey, platformKey: 'shopee', name: entry.rec.name,
   priceVnd: entry.rec.price_vnd, listingPriceVnd: entry.rec.listing_price_vnd ?? null,
   discountRate: entry.rec.sale_pct_declared ?? entry.rec.declaredSalePct ?? null,
   salePctDeclared: entry.rec.sale_pct_declared ?? entry.rec.declaredSalePct,
   dealTier: 'B', route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso
  });
  if (row && !liveShopee.some(x => x.id === row.id)) liveShopee.push(row);
  if (liveShopee.length >= 16) break;
 }

 const liveLazada = [];
 for (const entry of validLazada) {
  const srcIso = entry.rec.observed_at;
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const row = makeLiveDealMulti({
   id: entry.rec.id, platformKey: 'lazada', name: entry.rec.name, category: entry.rec.category,
   priceVnd: entry.rec.price_vnd, discountRate: entry.rec.sale_pct_declared,
   salePctDeclared: entry.rec.sale_pct_declared, dealTier: 'B',
   route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso
  });
  if (row) liveLazada.push(row);
  if (liveLazada.length >= 9) break;
 }

 const liveTiktok = [];
 for (const entry of validTiktok) {
  const srcIso = new Date(parseTimeMs(entry.rec.checked_at ?? entry.rec.observed_at)).toISOString();
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const row = makeLiveDealMulti({
   id: entry.rec.id, platformKey: 'tiktokshop', name: entry.rec.name,
   priceVnd: entry.rec.listingPrice, listingPriceVnd: entry.rec.listingPrice,
   listingTier: 'C', unitsSold: entry.rec.units_sold,
   route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso
  });
  if (row) liveTiktok.push(row);
 }

 const liveTiki = [];
 for (const entry of [...validExisting.filter(x => x.plat === 'tiki'), ...validTikiExtra]) {
  const gate = entry.rec ?? tikiGateById.get(entry.item.id);
  const priceVnd = entry.item ? entry.item.priceVnd : gate.price_vnd;
  const listingVnd = gate?.listing_price_vnd ?? entry.item?.price_original ?? null;
  const discRate = gate?.discount_rate ?? (listingVnd && listingVnd > priceVnd ? Math.floor((listingVnd - priceVnd) * 100 / listingVnd) : null);
  const srcIso = entry.item ? entry.item.source.checkedAt : gate.observed_at;
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const row = makeLiveDealMulti({
   id: entry.item ? entry.item.id : entry.idKey, platformKey: 'tiki',
   name: entry.item ? entry.item.title : gate.name, category: gate?.category ?? null,
   priceVnd, listingPriceVnd: listingVnd, discountRate: discRate,
   route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso
  });
  if (row && !liveTiki.some(x => x.id === row.id)) liveTiki.push(row);
  if (liveTiki.length >= 12) break;
 }

 const liveCellphones = [];
 for (const entry of [...validExisting.filter(x => x.plat === 'cellphones'), ...validCpsExtra]) {
  const gate = entry.rec ?? cpsGateById.get(entry.item.id);
  const priceVnd = entry.item ? entry.item.priceVnd : gate.price_vnd;
  const listingVnd = gate?.listing_price_vnd ?? entry.item?.price_original ?? null;
  const discRate = gate?.discount_rate ?? (listingVnd && listingVnd > priceVnd ? Math.floor((listingVnd - priceVnd) * 100 / listingVnd) : null);
  const srcIso = entry.item ? entry.item.source.checkedAt : gate.observed_at;
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const row = makeLiveDealMulti({
   id: entry.item ? entry.item.id : entry.idKey, platformKey: 'cellphones',
   name: entry.item ? entry.item.title : gate.name, category: gate?.category ?? null,
   priceVnd, listingPriceVnd: listingVnd, discountRate: discRate,
   route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso
  });
  if (row && !liveCellphones.some(x => x.id === row.id)) liveCellphones.push(row);
  if (liveCellphones.length >= 12) break;
 }

 const liveDealsMulti = [...liveShopee, ...liveLazada, ...liveTiktok, ...liveTiki, ...liveCellphones];

 // Collect deduplicated routes used anywhere in snapshot or liveDealsMulti, preserving valid base routes.
 const routes = [...routeMap.values()];
 if (snapshot.copy) {
  snapshot.copy.generatedAt = generatedAt;
  snapshot.copy.tips = (snapshot.copy.tips ?? []).filter(entry => honestyGate(entry, {snapshot, links: routes, now}));
  const keptLeads = {};
  for (const [k, entry] of Object.entries(snapshot.copy.blockLeads ?? {})) {
   if (honestyGate(entry, {snapshot, links: routes, now})) keptLeads[k] = entry;
  }
  snapshot.copy.blockLeads = keptLeads;
 }

 const bundle = {
  schema: BUNDLE_SCHEMA,
  generatedAt,
  snapshot,
  routes,
  liveDealsMulti
 };

 const validationErrors = validateExportedBundle(bundle, {now, maxLiveAgeMs});
 if (validationErrors.length) {
  throw Error('EXPORT_BUNDLE_VALIDATION_FAILED:' + validationErrors.slice(0, 10).join(','));
 }

 const usedAssetNames = new Set();
 for (const item of dealsShelf.items) if (item.image?.startsWith('/assets/deals/')) usedAssetNames.add(item.image.slice('/assets/deals/'.length));
 for (const offer of snapshot.listingOffers ?? []) if (offer.image?.startsWith('/assets/deals/')) usedAssetNames.add(offer.image.slice('/assets/deals/'.length));
 for (const deal of liveDealsMulti) if (deal.image?.startsWith('/assets/deals/')) usedAssetNames.add(deal.image.slice('/assets/deals/'.length));
 for (const f of await readdir(outAssetsDir)) {
  if (!usedAssetNames.has(f)) await rm(join(outAssetsDir, f), {force: true});
 }

 const bundlePath = join(outDataDir, 'site-snapshot-bundle.json');
 const tmpPath = bundlePath + '.tmp';
 await writeFile(tmpPath, JSON.stringify(bundle, null, 1) + '\n');
 await rename(tmpPath, bundlePath);

 const files = await readdir(outAssetsDir);
 let totalBytes = 0;
 for (const f of files) totalBytes += (await stat(join(outAssetsDir, f))).size;

 return {
  bundlePath,
  outAssetsDir,
  generatedAt,
  routeCount: routes.length,
  dealCount: dealsShelf.items.length,
  listingOfferCount: (snapshot.listingOffers ?? []).length,
  liveDealsMultiCount: liveDealsMulti.length,
  liveCountsByPlatform: {
   Shopee: liveShopee.length,
   Lazada: liveLazada.length,
   TikTok: liveTiktok.length,
   Tiki: liveTiki.length,
   CellphoneS: liveCellphones.length
  },
  imageFiles: files.length,
  imageTotalBytes: totalBytes
 };
}

function parseCliArgs(argv) {
 const out = {};
 for (let i = 0; i < argv.length; i++) {
  const flag = argv[i];
  const val = argv[++i];
  if (!val || val.startsWith('--')) throw Error('EXPORT_ARGUMENT_INVALID:' + flag);
  if (flag === '--source-root') out.sourceRoot = val;
  else if (flag === '--out-dir') out.outDir = val;
  else if (flag === '--now') out.now = Number.isFinite(Number(val)) ? Number(val) : Date.parse(val);
  else if (flag === '--max-source-age-hours') out.maxSourceAgeMs = Number(val) * 3600000;
  else if (flag === '--max-live-age-hours') out.maxLiveAgeMs = Number(val) * 3600000;
  else throw Error('EXPORT_UNKNOWN_FLAG:' + flag);
 }
 return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const opts = parseCliArgs(process.argv.slice(2));
  const summary = await exportStudioBundle(opts);
  console.log(JSON.stringify(summary));
 } catch (error) {
  console.error(error?.message || 'EXPORT_STUDIO_BUNDLE_FAILED');
  process.exitCode = 1;
 }
}
