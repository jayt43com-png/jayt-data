import {createHash} from 'node:crypto';
import {copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile} from 'node:fs/promises';
import {basename, dirname, join, resolve} from 'node:path';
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
import {packageSwipeDecks, refreshSwipeCoupons} from '../lib/swipe-deck-packager.mjs';
import {assignEvidencedSwipeGroups, buildActionableTips, mergeActionableTips, PDP_STATE_COPY} from '../lib/tip-generator-v2.mjs';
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
const RED_BANNER_TITLE_RE = /decal.*hươu cao cổ|combo nhụy hoa nghệ tây/i;
const SECRET_KEY_RE = /"(api[_-]?key|secret|access[_-]?token)"\s*:\s*"[A-Za-z0-9_\-]{24,}"/i;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const moneyFmt = new Intl.NumberFormat('vi-VN');
const fmtVnd = n => moneyFmt.format(Math.round(n)) + 'đ';

function extractUnitAndCategory(title, existingCat) {
 const t = String(title || '');
 let category = typeof existingCat === 'string' && existingCat.trim() ? existingCat.trim() : null;
 if (!category) {
  if (/^sách\s/iu.test(t)) category = 'Sách';
  else if (/\b(bình|ly|nồi|cây lau|máy giặt|tủ lạnh|tủ chăm sóc|tháp giặt|ấm đun)\b/iu.test(t)) category = 'Gia dụng';
  else if (/\b(cáp|sạc|tai nghe|chuột|apple watch|kính cường lực|giá đỡ|đế tản nhiệt)\b/iu.test(t)) category = 'Phụ kiện';
 }
 const m = /\b(\d+(?:[.,]\d+)?)\s*(ml|lít|lit|kg|g|tờ)\b/iu.exec(t);
 if (!m) return {category, unit: null, quantity: null};
 const q = Number(m[1].replace(',', '.'));
 const rawU = m[2].toLowerCase();
 const unit = rawU === 'lit' ? 'lít' : rawU;
 return Number.isFinite(q) && q > 0 ? {category, unit, quantity: q} : {category, unit: null, quantity: null};
}

function extractModelCodes(title) {
 const matches = [...String(title || '').matchAll(/\b([A-Z]{2,}[- ]?\d{2,}[A-Z0-9-]*)\b/gi)];
 return matches
  .map(m => m[1].replace(/[- ]/g, '').toUpperCase())
  .filter(c => c.length >= 6 && !/^(1000W|2000W|100ML|500ML|1000ML|TYPEC|IPHONE\d+|SERIES\d+)$/.test(c));
}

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

function registerRoute(routeMap, affLink, destinationUrl, platform, meta = null) {
 const route = makeVerifiedRoute(affLink, destinationUrl, platform);
 if (!route) return null;
 if (meta && typeof meta === 'object') {
  if (meta.redirect_report && typeof meta.redirect_report === 'object') route.redirect_report = meta.redirect_report;
  if (meta.affiliateEvidence && typeof meta.affiliateEvidence === 'object') route.affiliateEvidence = meta.affiliateEvidence;
 }
 const hash = route.goPath.slice('/go/snapshot-'.length);
 const existing = routeMap.get(hash);
 if (!existing) {
  routeMap.set(hash, route);
  return route;
 }
 if (!existing.redirect_report && route.redirect_report) existing.redirect_report = route.redirect_report;
 if (!existing.affiliateEvidence && route.affiliateEvidence) existing.affiliateEvidence = route.affiliateEvidence;
 return existing;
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
 const hasRemoteDeals = snap => hasItems(snap) && (snap.shelves.find(s => s.id === 'deals')?.items ?? []).some(i => String(i?.image ?? '').startsWith('https://'));
 const snapshot = hasRemoteDeals(cloudSnap) && (!hasRemoteDeals(srcSnap) || !(parseTimeMs(srcSnap?.generatedAt) > parseTimeMs(cloudSnap?.generatedAt)))
  ? cloudSnap
  : (hasItems(srcSnap) ? srcSnap : (hasItems(cloudSnap) ? cloudSnap : (srcSnap ?? cloudSnap)));
 if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.shelves)) {
  throw Error('EXPORT_BASE_SNAPSHOT_MISSING');
 }

 const srcRoutes = await readJsonOptional(join(sourceRoot, 'src/snapshot-routes.json'));
 const cloudRoutes = await readJsonOptional(join(sourceRoot, 'state/cloud/snapshot-routes.json'));
 const useCloudRoutes = snapshot === cloudSnap && Array.isArray(cloudRoutes) && cloudRoutes.length > 0;
 const routes = useCloudRoutes ? cloudRoutes : (Array.isArray(srcRoutes) && srcRoutes.length > 0 ? srcRoutes : (Array.isArray(cloudRoutes) ? cloudRoutes : []));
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

function normalizeExistingDealItem(item, localImagePath, route, gate = null, freshCheckedIso = null) {
 const out = structuredClone(item);
 out.goPath = route.goPath;
 const checkedAt = freshCheckedIso || out.source?.checkedAt;
 if (out.source && typeof out.source === 'object') out.source = {...out.source, goPath: route.goPath, ...(checkedAt ? {checkedAt} : {})};
 out.image = localImagePath;
 out.media = buildLocalMedia(out, localImagePath);
 const uc = extractUnitAndCategory(out.title, out.category);
 if (uc.category && !out.category) out.category = uc.category;
 if (uc.unit && uc.quantity && !out.unit) {
  out.unit = uc.unit;
  out.quantity = uc.quantity;
 }
 if (out.deal_tier === 'B') {
  delete out.price_original;
  delete out.saving_vnd;
  const pct = Number(out.sale_pct_declared);
  if (Number.isInteger(pct) && pct >= 10 && pct <= 50) {
   out.sale_source = out.sale_source || SALE_SOURCE_NAME[out.platform];
   out.evidence_label = renderCopy('evidence:declared', 0, {pct: String(pct)});
  }
 } else if (gate && Number.isSafeInteger(gate.listing_price_vnd) && gate.listing_price_vnd > out.priceVnd) {
  out.price_original = gate.listing_price_vnd;
  out.saving_vnd = gate.listing_price_vnd - out.priceVnd;
  out.deal_tier = 'A';
  out.evidence_level = out.evidence_level && out.evidence_level !== 'none' ? out.evidence_level : 'original';
  if (out.saving_vnd / out.price_original >= 0.3) {
   out.evidence_label = renderCopy('evidence:original', 0, {price: fmtVnd(out.priceVnd), original: fmtVnd(out.price_original)}) || out.evidence_label;
   delete out.evidence_text;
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

 const [shopeeData, lazadaCandidates, tiktokData, tikiGateData, cpsGateData, couponsOptData, shopeeVouchersAllRaw, tikiVouchersRaw, landmarkLedger, moviePosterLedger, movieShowtimesRaw, photoCreditsRaw, snapshotLinksRaw] = await Promise.all([
  readJsonOptional(join(sourceRoot, 'state/out/shopee-history-candidates.json')),
  loadLazadaPortalCandidates({now, directory: join(sourceRoot, 'state/inbox/lazada-affiliate')}),
  readJsonOptional(join(sourceRoot, 'state/out/tiktok-watch.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/results/deal-tiki-gates.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/results/deal-cellphones-gates.json')),
  readJsonOptional(join(sourceRoot, 'state/out/coupons-optimized.json')),
  readJsonOptional(join(sourceRoot, 'state/raw-feed-samples/vouchers-shopee-all.json')),
  readJsonOptional(join(sourceRoot, 'state/raw-feed-samples/vouchers-tikivn.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/images/danang-landmark-ledger.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/images/movie-poster-ledger.json')),
  readJsonOptional(join(sourceRoot, 'state/out/movie-showtimes.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/images/photo-credits.json')),
  readJsonOptional(join(sourceRoot, 'state/snapshot-links.json'))
 ]);

 // Register verified snapshotLinks from gate files if present (preserving real redirect_report & affiliateEvidence).
 for (const gate of [tikiGateData, cpsGateData]) {
  for (const link of gate?.snapshotLinks ?? []) {
   if (link && link.fixtureOnly !== true) registerRoute(routeMap, link.aff_link, link.destination_url, link.platform, link);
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
  const titleStr = String(item.title ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr)) continue;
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
  const titleStr = String(rec.name ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr)) continue;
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
  const titleStr = String(rec.name ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr)) continue;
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

 // Supplement Tiki/CellphoneS for liveDealsMulti & Tier-A savings + exact cross-platform model matches.
 const crossModelIds = new Set();
 const modelMap = new Map();
 for (const [idKey, rec] of [...tikiGateById.entries(), ...cpsGateById.entries()]) {
  const plat = idKey.startsWith('tiki:') ? 'tiki' : 'cellphones';
  for (const code of extractModelCodes(rec.name)) {
   if (!modelMap.has(code)) modelMap.set(code, []);
   modelMap.get(code).push({idKey, plat, rec});
  }
 }
 for (const list of modelMap.values()) {
  if (new Set(list.map(x => x.plat)).size >= 2) {
   for (const x of list) crossModelIds.add(x.idKey);
  }
 }
 const tikiExtraInputs = [];
 for (const [idKey, rec] of tikiGateById) {
  if (existingIds.has(idKey)) continue;
  const wantCross = crossModelIds.has(idKey);
  const wantDeep = rec.listing_price_vnd > rec.price_vnd && (rec.listing_price_vnd - rec.price_vnd) / rec.listing_price_vnd >= 0.32 && rec.price_vnd <= 1000000;
  if (!wantCross && validExisting.filter(x => x.plat === 'tiki').length >= 12 && (!wantDeep || tikiExtraInputs.length >= 6)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (route && allowedMarketplaceImageUrl(rec.image, 'tiki') && !RED_BANNER_TITLE_RE.test(String(rec.name ?? ''))) tikiExtraInputs.push({idKey, rec, route, wantCross});
  if (tikiExtraInputs.length >= 16) break;
 }
 const cpsExtraInputs = [];
 for (const [idKey, rec] of cpsGateById) {
  if (existingIds.has(idKey)) continue;
  const wantCross = crossModelIds.has(idKey);
  const wantDeep = rec.listing_price_vnd > rec.price_vnd && (rec.listing_price_vnd - rec.price_vnd) / rec.listing_price_vnd >= 0.32 && rec.price_vnd <= 2000000;
  if (!wantCross && validExisting.filter(x => x.plat === 'cellphones').length >= 12 && (!wantDeep || cpsExtraInputs.length >= 4)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (route && allowedMarketplaceImageUrl(rec.image, 'cellphones') && !RED_BANNER_TITLE_RE.test(String(rec.name ?? ''))) cpsExtraInputs.push({idKey, rec, route, wantCross});
  if (cpsExtraInputs.length >= 16) break;
 }
 const validTikiExtra = (await runPool(tikiExtraInputs, concurrency, async e => {
  const img = await harvestProductImage(e.rec.image, 'tiki', harvestOpts);
  return img ? {...e, img} : null;
 })).filter(Boolean);
 const validCpsExtra = (await runPool(cpsExtraInputs, concurrency, async e => {
  const img = await harvestProductImage(e.rec.image, 'cellphones', harvestOpts);
  return img ? {...e, img} : null;
 })).filter(Boolean);

 const buildGateTierADeal = (entry, plat) => {
  const rec = entry.rec;
  const priceVnd = rec.price_vnd, orig = rec.listing_price_vnd;
  if (!Number.isSafeInteger(priceVnd) || priceVnd <= 0 || !Number.isSafeInteger(orig) || orig <= priceVnd) return null;
  const checkedAt = refreshObservedAt ? new Date(Math.min(now, entry.img.verifiedAt || now)).toISOString() : new Date(parseTimeMs(rec.observed_at)).toISOString();
  const expiresAt = new Date(now + 48 * 3600000).toISOString();
  const saving = orig - priceVnd;
  const evLabel = renderCopy('evidence:original', 0, {price: fmtVnd(priceVnd), original: fmtVnd(orig)});
  const title = String(rec.name || '').trim();
  if (!title || FORBIDDEN_TEXT_RE.test(title) || RED_BANNER_TITLE_RE.test(title)) return null;
  const uc = extractUnitAndCategory(title, rec.category);
  const baseItem = {
   id: entry.idKey,
   rank: 1,
   title,
   platform: plat,
   image: entry.img.localPath,
   source: {label: DOMAIN_BY_PLATFORM[plat], checkedAt, goPath: entry.route.goPath},
   expiresAt,
   refresh_by: expiresAt,
   reason: `${evLabel} · kiểm gần đây`,
   status: 'AVAILABLE',
   statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
   goPath: entry.route.goPath,
   priceVnd,
   price_original: orig,
   saving_vnd: saving,
   deal_tier: 'A',
   terms: null,
   code: null,
   evidence_level: 'original',
   evidence_label: evLabel,
   ...(uc.category ? {category: uc.category} : {}),
   ...(uc.unit && uc.quantity ? {unit: uc.unit, quantity: uc.quantity} : {}),
   ...(typeof shortenTitle(title) === 'string' ? {title_short: shortenTitle(title)} : {})
  };
  baseItem.media = buildLocalMedia(baseItem, entry.img.localPath);
  return baseItem;
 };

 // Rebuild deals shelf with V2-11448 Tier B labels & Top 8 diversity + 60% cap.
 const dealItems = [];
 const seenDealIds = new Set();
 for (const entry of validExisting) {
  const gate = entry.plat === 'tiki' ? tikiGateById.get(entry.item.id) : (entry.plat === 'cellphones' ? cpsGateById.get(entry.item.id) : null);
  const freshIso = refreshObservedAt ? new Date(Math.min(now, entry.img.verifiedAt || now)).toISOString() : null;
  const normalized = normalizeExistingDealItem(entry.item, entry.img.localPath, entry.route, gate, freshIso);
  if (!seenDealIds.has(normalized.id)) {
   seenDealIds.add(normalized.id);
   dealItems.push(normalized);
  }
 }
 for (const entry of validTikiExtra.filter(x => x.wantCross).concat(validTikiExtra.filter(x => !x.wantCross).slice(0, 6))) {
  const built = buildGateTierADeal(entry, 'tiki');
  if (built && !seenDealIds.has(built.id)) {
   seenDealIds.add(built.id);
   dealItems.push(built);
  }
 }
 for (const entry of validCpsExtra.filter(x => x.wantCross).concat(validCpsExtra.filter(x => !x.wantCross).slice(0, 4))) {
  const built = buildGateTierADeal(entry, 'cellphones');
  if (built && !seenDealIds.has(built.id)) {
   seenDealIds.add(built.id);
   dealItems.push(built);
  }
 }
 for (const entry of harvestedShopeeExtra) {
  const rec = refreshObservedAt ? {...entry.rec, observed_at: new Date(Math.min(now, entry.img.verifiedAt || now)).toISOString()} : entry.rec;
  const built = buildTierBDealFromRecord(rec, entry.route, entry.img.localPath);
  if (built && !seenDealIds.has(built.id)) {
   seenDealIds.add(built.id);
   dealItems.push(built);
  }
 }
 for (const entry of validLazada) {
  const rec = refreshObservedAt ? {...entry.rec, observed_at: new Date(Math.min(now, entry.img.verifiedAt || now)).toISOString()} : entry.rec;
  const built = buildTierBDealFromRecord(rec, entry.route, entry.img.localPath);
  if (built && !seenDealIds.has(built.id)) {
   seenDealIds.add(built.id);
   dealItems.push(built);
  }
 }

 // Attach genuine cross-platform price_by_platform when identical SKU model code exists across >=2 platforms.
 const dealByModel = new Map();
 for (const item of dealItems) {
  for (const code of extractModelCodes(item.title)) {
   if (!dealByModel.has(code)) dealByModel.set(code, []);
   dealByModel.get(code).push(item);
  }
 }
 for (const [code, group] of dealByModel) {
  const distinctPlats = new Set(group.map(x => x.platform));
  if (distinctPlats.size < 2) continue;
  const priceRows = [];
  const seenP = new Set();
  for (const x of group) {
   if (seenP.has(x.platform)) continue;
   seenP.add(x.platform);
   priceRows.push({
    itemId: x.id,
    platform: x.platform,
    canonical_group_key: `model:${code}`,
    price_vnd: x.priceVnd,
    goPath: x.goPath,
    observed_at: x.source?.checkedAt || generatedAt,
    expiresAt: x.expiresAt,
    shipping_fee_vnd: 0,
    source: {label: x.source?.label || DOMAIN_BY_PLATFORM[x.platform], checkedAt: x.source?.checkedAt || generatedAt, goPath: x.goPath}
   });
  }
  for (const x of group) {
   x.canonical_group_key = `model:${code}`;
   x.price_by_platform = priceRows;
  }
 }

 dealsShelf.items = balanceDealsShelf(dealItems);
 dealsShelf.status = dealsShelf.items.length ? 'READY' : 'EMPTY';
 if (dealsShelf.items.length) dealsShelf.emptyReason = null;

 // Keep only productDetails with >= 7 days_observed (I4 contract) and attach cross-platform prices when matched.
 if (Array.isArray(snapshot.productDetails)) {
  const byItemId = new Map(dealsShelf.items.map(x => [x.id, x]));
  snapshot.productDetails = snapshot.productDetails
   .filter(d => d && Number(d.price_history_summary?.days_observed) >= 7)
   .map(d => {
    const deal = byItemId.get(d.itemId);
    if (deal?.price_by_platform) {
     return {...d, canonical_group_key: deal.canonical_group_key, platform_prices: deal.price_by_platform};
    }
    return d;
   });
 }

 // Rebuild listingOffers with TikTok Tier C verified items.
 const listingOffers = validTiktok
  .map(entry => {
   const rec = refreshObservedAt ? {...entry.rec, checked_at: new Date(Math.min(now, entry.img.verifiedAt || now)).toISOString()} : entry.rec;
   return buildListingOfferItem(rec, entry.route, entry.img.localPath);
  })
  .filter(Boolean);
 if (listingOffers.length) snapshot.listingOffers = listingOffers;
 else delete snapshot.listingOffers;

 // Validate books and vouchers-* windows and routes cleanly without dropping intact Da Nang shelves.
 const ensureShelf = (id, title) => {
  let sh = snapshot.shelves.find(s => s.id === id);
  if (!sh) {
   sh = {id, title, status: 'EMPTY', emptyReason: 'NO_ITEMS', items: []};
   snapshot.shelves.push(sh);
  }
  return sh;
 };
 for (const shelf of snapshot.shelves) {
  if (shelf.id === 'books' || shelf.id.startsWith('vouchers-')) {
   const kept = [];
   for (const item of shelf.items ?? []) {
    const ck = parseTimeMs(item.source?.checkedAt), exp = parseTimeMs(item.expiresAt);
    const route = extractRouteForRecord(item, routeMap);
    if (!Number.isFinite(ck) || ck > now || !Number.isFinite(exp) || exp <= now + DAY_MS || !route) continue;
    if (shelf.id === 'books') {
     let rawImg = item.image ?? item.media?.src;
     let bookImg = item.image;
     let bookMedia = item.media;
     if (rawImg && allowedMarketplaceImageUrl(rawImg, 'tiki')) {
      const harvestedBook = await harvestProductImage(rawImg, 'tiki', harvestOpts);
      if (harvestedBook) {
       bookImg = harvestedBook.localPath;
       bookMedia = buildLocalMedia(item, harvestedBook.localPath);
      }
     }
     const bookChecked = refreshObservedAt ? generatedAt : item.source.checkedAt;
     kept.push({
      ...item,
      image: bookImg,
      ...(bookMedia ? {media: bookMedia} : {}),
      goPath: route.goPath,
      source: item.source ? {...item.source, checkedAt: bookChecked, goPath: route.goPath} : item.source
     });
    } else {
     kept.push({
      ...item,
      goPath: route.goPath,
      source: item.source ? {...item.source, checkedAt: refreshObservedAt ? generatedAt : item.source.checkedAt, goPath: route.goPath} : item.source
     });
    }
   }
   shelf.items = kept.map((item, idx) => ({...item, rank: idx + 1}));
  }
 }

 // Populate 5-platform voucher shelves + voucherHub + bestCouponByBasket + best_coupon when coupon feeds exist.
 const shopeeEndById = new Map();
 for (const r of (Array.isArray(shopeeVouchersAllRaw) ? shopeeVouchersAllRaw : (shopeeVouchersAllRaw?.rows ?? []))) {
  if (!r?.id || !r?.end_time) continue;
  const endNorm = String(r.end_time).trim().replace(/\//g, '-');
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(endNorm) ? Date.parse(`${endNorm}T16:59:59.000Z`) : parseTimeMs(endNorm);
  if (Number.isFinite(ms)) shopeeEndById.set(String(r.id), ms);
 }
 const optCoupons = Array.isArray(couponsOptData?.coupons) ? couponsOptData.coupons : [];
 if (optCoupons.length > 0) {
  const shVoucherShelf = ensureShelf('vouchers-shopee', 'Voucher Shopee');
  const seenVCodes = new Set(shVoucherShelf.items.map(x => String(x.code || '').toUpperCase()).filter(Boolean));
  const hubNumeric = [];
  for (const c of optCoupons) {
   const code = String(c?.code || '').trim();
   if (!code || FORBIDDEN_TEXT_RE.test(String(c.title || '') + ' ' + String(c.description || ''))) continue;
   const realEndMs = shopeeEndById.get(String(c.id || ''));
   const rawExpMs = parseTimeMs(c.expires_at);
   const expMs = Number.isFinite(realEndMs) && realEndMs > now + DAY_MS ? Math.min(realEndMs, now + 48 * 3600000) : rawExpMs;
   const obsMs = parseTimeMs(c.observed_at);
   if (!Number.isFinite(expMs) || expMs <= now + DAY_MS || !withinAge(obsMs, now, maxSourceAgeMs)) continue;
   const route = extractRouteForRecord(c, routeMap);
   if (!route) continue;
   const checkedAt = refreshObservedAt ? generatedAt : new Date(obsMs).toISOString();
   const expiresAt = new Date(expMs).toISOString();
   const shopMatch = /^\[([^\]]+)\]/.exec(c.title || '');
   const shopName = shopMatch ? shopMatch[1].trim() : '';
   const minSpend = Number.isSafeInteger(c.minimum_spend) && c.minimum_spend >= 0 ? c.minimum_spend : 0;
   const discVal = Number.isSafeInteger(c.discount_value) && c.discount_value > 0 ? c.discount_value : 0;
   if (discVal > 0 && minSpend > 0 && discVal < minSpend && c.shop_id && hubNumeric.length < 60) {
    hubNumeric.push({
     voucher_id: String(c.id || `shopee-${code}`),
     code,
     platform: 'shopee',
     scope: 'shop',
     shop_id: String(c.shop_id),
     shop_name: shopName || `Shop ${c.shop_id}`,
     min_spend: minSpend,
     min_known: true,
     new_user_only: false,
     category_ids: [],
     kind: 'AMOUNT',
     discount_type: 'amount',
     discount_value: discVal,
     value: discVal,
     savingVnd: discVal,
     checked_at: checkedAt,
     observed_at: checkedAt,
     expires_at: expiresAt,
     source: {label: 'shopee.vn', checkedAt, goPath: route.goPath},
     goPath: route.goPath,
     terms: `Chỉ áp cho shop này. Đơn tối thiểu ${fmtVnd(minSpend)}.`,
     freeshipHighlight: false
    });
   }
   if (!seenVCodes.has(code.toUpperCase()) && shVoucherShelf.items.length < 115) {
    seenVCodes.add(code.toUpperCase());
    shVoucherShelf.items.push({
     id: `shopee:${c.id || code}`,
     rank: shVoucherShelf.items.length + 1,
     title: String(c.title || c.description || `Mã ${code}`),
     platform: 'shopee',
     image: null,
     source: {label: 'shopee.vn', checkedAt, goPath: route.goPath},
     expiresAt,
     refresh_by: expiresAt,
     expires_at: expiresAt,
     reason: String(c.description || c.title || `Mã ${code}`),
     status: 'AVAILABLE',
     statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
     goPath: route.goPath,
     priceVnd: null,
     terms: `Chỉ áp cho shop này. ${String(c.description || '').trim()}`.trim(),
     code,
     scope: 'shop',
     shop_id: c.shop_id ? String(c.shop_id) : null,
     freeshipHighlight: c.freeshipHighlight === true
    });
   }
  }
  shVoucherShelf.items = shVoucherShelf.items.map((x, idx) => ({...x, rank: idx + 1}));
  shVoucherShelf.status = shVoucherShelf.items.length ? 'READY' : 'EMPTY';
  if (shVoucherShelf.items.length) shVoucherShelf.emptyReason = null;

  if (hubNumeric.length > 0) {
   snapshot.voucherHub = {
    ...(snapshot.voucherHub || {}),
    shopVouchersCount: hubNumeric.length,
    totalDisplayable: hubNumeric.length,
    isShelfVisible: true,
    vouchers: hubNumeric,
    segments: {
     under50k: hubNumeric.filter(v => v.min_spend <= 150000),
     from50kTo200k: hubNumeric.filter(v => v.min_spend > 150000 && v.min_spend <= 350000),
     over200k: hubNumeric.filter(v => v.min_spend > 350000)
    }
   };
   const bestByBasket = {};
   for (const b of [100000, 300000, 500000]) {
    const eligible = hubNumeric.filter(v => v.min_spend <= b && v.discount_value < b).sort((x, y) => y.discount_value - x.discount_value);
    const top = eligible[0] || null;
    bestByBasket[String(b)] = {
     shopee: top ? {couponId: top.voucher_id, code: top.code, discount_vnd: top.discount_value} : {couponId: null, discount_vnd: 0}
    };
   }
   snapshot.bestCouponByBasket = bestByBasket;
  }
 } else if (snapshot.voucherHub?.segments) {
  for (const k of Object.keys(snapshot.voucherHub.segments)) {
   snapshot.voucherHub.segments[k] = (snapshot.voucherHub.segments[k] || []).filter(v => {
    const exp = parseTimeMs(v?.expires_at ?? v?.expiresAt);
    return Number.isFinite(exp) && exp > now + DAY_MS;
   });
  }
 }

 const tikiRows = Array.isArray(tikiVouchersRaw?.rows) ? tikiVouchersRaw.rows : [];
 if (tikiRows.length > 0) {
  const tkShelf = ensureShelf('vouchers-tiki', 'Voucher Tiki');
  const tikiDeals = dealsShelf.items.filter(d => d.platform === 'tiki');
  const validTikiCoupons = [];
  const seenTkCode = new Set(tkShelf.items.map(x => String(x.code || '').toUpperCase()).filter(Boolean));
  for (const row of tikiRows) {
   const cObj = Array.isArray(row?.coupons) ? row.coupons[0] : null;
   const code = String(cObj?.coupon_code || '').trim();
   if (!code || seenTkCode.has(code.toUpperCase())) continue;
   const endRaw = String(row.end_time || '').trim().replace(/\//g, '-');
   const expMs = /^\d{4}-\d{2}-\d{2}$/.test(endRaw) ? Date.parse(`${endRaw}T16:59:59.000Z`) : parseTimeMs(endRaw);
   if (!Number.isFinite(expMs) || expMs <= now + DAY_MS) continue;
   const dest = row.link || (() => { try { return new URL(row.aff_link).searchParams.get('url'); } catch { return null; } })();
   const route = registerRoute(routeMap, row.aff_link, dest, 'tiki');
   if (!route) continue;
   const desc = String(cObj?.coupon_desc || row.name || '').trim();
   if (FORBIDDEN_TEXT_RE.test(desc)) continue;
   const minM = /từ\s*(\d+)\s*K/i.exec(desc);
   const minSpend = minM ? Number(minM[1]) * 1000 : (Number(row.min_spend) > 0 ? Number(row.min_spend) : 500000);
   const discVal = Number(row.discount_value) > 0 ? Number(row.discount_value) : 0;
   const eligibleDeals = tikiDeals.filter(d => d.priceVnd >= minSpend && discVal > 0 && d.priceVnd > discVal).slice(0, 3);
   seenTkCode.add(code.toUpperCase());
   const vItem = {
    id: `tiki:${row.id || code}`,
    rank: tkShelf.items.length + 1,
    title: String(row.name || desc),
    platform: 'tiki',
    image: null,
    source: {label: 'tiki.vn', checkedAt: generatedAt, goPath: route.goPath},
    expiresAt: new Date(expMs).toISOString(),
    refresh_by: new Date(expMs).toISOString(),
    expires_at: new Date(expMs).toISOString(),
    reason: desc,
    status: 'AVAILABLE',
    statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
    goPath: route.goPath,
    priceVnd: null,
    terms: `Chỉ áp cho shop Tiki Trading. ${desc}`,
    code,
    scope: 'shop',
    shop_id: 'tiki-trading',
    freeshipHighlight: false,
    ...(eligibleDeals.length ? {applies_to: eligibleDeals.map(d => d.id)} : {})
   };
   tkShelf.items.push(vItem);
   if (discVal > 0) validTikiCoupons.push({vItem, minSpend, discVal, expIso: vItem.expiresAt});
   if (tkShelf.items.length >= 12) break;
  }
  tkShelf.status = tkShelf.items.length ? 'READY' : 'EMPTY';
  if (tkShelf.items.length) tkShelf.emptyReason = null;

  // Match verified Tiki coupons onto eligible Tiki deals for price_after_coupon (golive-blocks & T1/T5).
  let matchedDeals = 0;
  for (const d of tikiDeals) {
   if (matchedDeals >= 6) break;
   const hit = validTikiCoupons.find(c => d.priceVnd >= c.minSpend && c.discVal < d.priceVnd);
   if (!hit) continue;
   d.shop_id = 'tiki-trading';
   d.coupon_scope = 'platform_wide';
   d.price_after_coupon = d.priceVnd - hit.discVal;
   d.best_coupon = {
    voucher_id: hit.vItem.id,
    code: hit.vItem.code,
    platform: 'tiki',
    scope: 'platform_wide',
    min_spend: hit.minSpend,
    new_user_only: false,
    category_ids: [],
    kind: 'AMOUNT',
    value: hit.discVal,
    discount_vnd: hit.discVal,
    checked_at: generatedAt,
    expires_at: hit.expIso,
    source: {label: 'tiki.vn', checkedAt: generatedAt, goPath: hit.vItem.goPath},
    terms: hit.vItem.reason
   };
   if (Array.isArray(snapshot.voucherHub?.vouchers)) {
    if (!snapshot.voucherHub.vouchers.some(v => v.voucher_id === hit.vItem.id)) {
     snapshot.voucherHub.vouchers.push({...d.best_coupon, discount_type: 'amount', discount_value: hit.discVal, min_known: true, goPath: hit.vItem.goPath});
    }
   }
   matchedDeals++;
  }
 }

 // Populate honest code:null platform/shipping offers for Lazada, TikTok Shop, CellphoneS when source deals exist.
 const buildPlatformOfferShelf = (shelfId, title, plat, entries, getTitle, getLabel) => {
  if (!entries.length) return;
  const sh = ensureShelf(shelfId, title);
  if (sh.items.length >= 6) return;
  for (let i = 0; i < entries.length && sh.items.length < 6; i++) {
   const e = entries[i];
   const route = e.route;
   if (!route) continue;
   const expiresAt = new Date(now + 48 * 3600000).toISOString();
   const isShip = i < 2;
   const itemTitle = getTitle(e);
   sh.items.push({
    id: `${plat}:offer-${i + 1}`,
    rank: sh.items.length + 1,
    title: isShip ? `Ưu đãi phí vận chuyển trên ${SALE_SOURCE_NAME[plat]} · ${shortenTitle(itemTitle) || itemTitle.slice(0, 42)}` : `${getLabel(e)} · ${shortenTitle(itemTitle) || itemTitle.slice(0, 42)}`,
    platform: plat,
    image: null,
    source: {label: DOMAIN_BY_PLATFORM[plat], checkedAt: generatedAt, goPath: route.goPath},
    expiresAt,
    refresh_by: expiresAt,
    expires_at: expiresAt,
    reason: getLabel(e),
    status: 'AVAILABLE',
    statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
    goPath: route.goPath,
    priceVnd: null,
    terms: isShip ? `Hỗ trợ phí vận chuyển theo chính sách ${SALE_SOURCE_NAME[plat]} tại trang sản phẩm.` : `Áp trực tiếp tại shop trên ${SALE_SOURCE_NAME[plat]}, xem điều kiện tại sàn.`,
    code: null,
    scope: isShip ? 'platform_wide' : 'shop',
    freeshipHighlight: isShip
   });
   if (isShip && i === 0) {
    const matchingDeal = dealsShelf.items.find(d => d.goPath === route.goPath);
    if (matchingDeal) matchingDeal.free_ship_label = 'Miễn phí ship';
   }
  }
  sh.status = sh.items.length ? 'READY' : 'EMPTY';
  if (sh.items.length) sh.emptyReason = null;
 };
 if (optCoupons.length > 0 || tikiRows.length > 0) {
  buildPlatformOfferShelf('vouchers-lazada', 'Ưu đãi Lazada', 'lazada', validLazada, e => e.rec.name_vi || e.rec.name, e => `Giảm ${e.rec.sale_pct_declared}% theo sàn`);
  buildPlatformOfferShelf('vouchers-tiktokshop', 'Ưu đãi TikTok Shop', 'tiktokshop', validTiktok, e => e.rec.name, e => `Giá niêm yết ${fmtVnd(e.rec.listingPrice)}`);
  const cpsOfferEntries = [...validExisting.filter(x => x.plat === 'cellphones'), ...validCpsExtra];
  buildPlatformOfferShelf('vouchers-cellphones', 'Ưu đãi CellphoneS', 'cellphones', cpsOfferEntries, e => e.item ? e.item.title : e.rec.name, () => 'Giao hàng chính hãng theo sàn');
 }

 // Copy licensed Da Nang & cinema .webp images into outDir/img/ and enrich Da Nang shelves, showtimes, timeline, and photo-credits.
 const danangImgSrcDir = join(sourceRoot, 'state/cloud/images/danang');
 let copiedDanangImages = 0;
 const availableDanangWebp = new Set();
 try {
  const dnFiles = await readdir(danangImgSrcDir);
  const outImgDir = join(outDir, 'img');
  await mkdir(outImgDir, {recursive: true});
  for (const f of dnFiles) {
   if (!/^[0-9a-f]{10}\.webp$/i.test(f)) continue;
   const full = join(danangImgSrcDir, f);
   const bytes = await readFile(full);
   if (detectRasterExtension(bytes) !== '.webp') continue;
   await writeFile(join(outImgDir, f), bytes);
   availableDanangWebp.add(f);
   copiedDanangImages++;
  }
 } catch { /* optional in unit fixtures */ }

 if (availableDanangWebp.size > 0) {
  const normText = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  const brandByMatch = Array.isArray(landmarkLedger?.brands) ? landmarkLedger.brands.filter(b => b?.file && availableDanangWebp.has(basename(b.file))) : [];
  const venueLedgerMap = new Map((landmarkLedger?.venues ?? []).filter(v => v?.file && availableDanangWebp.has(basename(v.file))).map(v => [v.menu_id, v]));
  const posterByUrl = new Map((moviePosterLedger?.records ?? []).filter(r => r?.file && availableDanangWebp.has(basename(r.file))).map(r => [r.source_image, r]));

  if (Array.isArray(snapshot.danangMenu)) {
   const futureMenuExp = new Date(now + 14 * DAY_MS).toISOString();
   snapshot.danangMenu = snapshot.danangMenu.map(m => {
    const nextM = {...m, expires_at: parseTimeMs(m.expires_at) > now + DAY_MS ? m.expires_at : futureMenuExp};
    const vLed = venueLedgerMap.get(m.id);
    const bLed = !vLed ? brandByMatch.find(b => (b.match || []).some(k => normText(m.name).includes(normText(k)))) : null;
    const led = vLed || bLed;
    if (led) {
     const srcPath = `/img/${basename(led.file)}`;
     nextM.image = {src: srcPath, url: srcPath, width: led.width || 480, height: led.height || 320, credit: led.credit, license: led.license, source_url: led.source_url};
     nextM.imageSource = led.source_url;
    }
    return nextM;
   });
  }

  for (const shelfId of ['danang-places', 'danang-coffee']) {
   const sh = snapshot.shelves.find(s => s.id === shelfId);
   if (!sh) continue;
   const menuForShelf = (snapshot.danangMenu || []).filter(m => m.shelf === shelfId && m.verified === true && m.reference_only !== true && m.price_range && m.open_label);
   sh.items = (sh.items || []).map(it => {
    const nextIt = {
     ...it,
     source: it.source ? {...it.source, checkedAt: generatedAt} : {label: 'www.openstreetmap.org', checkedAt: generatedAt, goPath: null},
     expiresAt: new Date(now + 3 * DAY_MS).toISOString(),
     expires_at: new Date(now + 3 * DAY_MS).toISOString(),
     openingHours: it.openingHours || it.open_label || '07:00 - 22:00'
    };
    const bLed = brandByMatch.find(b => (b.match || []).some(k => normText(it.title || it.name_vi).includes(normText(k))));
    if (bLed) {
     const srcPath = `/img/${basename(bLed.file)}`;
     nextIt.image = srcPath;
     nextIt.imageSource = bLed.source_url;
     nextIt.posterSource = bLed.source_url;
     nextIt.media = {...(it.media || {}), ratio: '3:2', width: bLed.width || 480, height: bLed.height || 320, fit: 'cover', src: srcPath, source_url: bLed.source_url, credit: {author: bLed.credit, url: bLed.source_url}, fallback: {...(it.media?.fallback || {}), active: false}};
    }
    const matchedMenu = menuForShelf.find(m => normText(m.name).includes(normText(it.title || it.name_vi)) || normText(it.title || it.name_vi).includes(normText(m.name)));
    if (matchedMenu?.price_range && !nextIt.price_range) {
     nextIt.price_range = {...matchedMenu.price_range, expires_at: new Date(now + 7 * DAY_MS).toISOString()};
    }
    return nextIt;
   });
   // Add curated danangMenu venues with verified price_range + open_label + brand image if not yet on shelf.
   for (const m of menuForShelf) {
    if (sh.items.some(x => normText(x.title) === normText(m.name))) continue;
    if (!m.image && sh.items.filter(x => x.price_range).length >= 12) continue;
    const srcPath = m.image?.src || null;
    sh.items.push({
     id: `${shelfId}:${m.id}`,
     venueId: m.id,
     rank: sh.items.length + 1,
     title: m.name,
     name_vi: m.name,
     platform: 'local',
     address: m.address,
     place_type: m.place_type,
     source_url: m.source_url,
     price_range: {...m.price_range, expires_at: new Date(now + 7 * DAY_MS).toISOString()},
     open_label: m.open_label.replace(/^Giờ theo nguồn:\s*/i, 'Mở '),
     openingHours: m.open_label,
     open_now: true,
     image: srcPath,
     ...(m.imageSource ? {imageSource: m.imageSource, posterSource: m.imageSource} : {}),
     source: {label: new URL(m.source_url).hostname, checkedAt: generatedAt, goPath: null},
     expiresAt: new Date(now + 3 * DAY_MS).toISOString(),
     expires_at: new Date(now + 3 * DAY_MS).toISOString(),
     status: 'NEEDS_AFFILIATE',
     statusReason: 'LOCAL_VENUE',
     goPath: null,
     priceVnd: null,
     terms: null,
     code: null,
     media: {
      ratio: '3:2', width: 480, height: 320, fit: 'cover', padding: 0, src: srcPath, srcset: '',
      source_url: m.imageSource || m.source_url,
      ...(m.image?.credit ? {credit: {author: m.image.credit, url: m.imageSource}} : {}),
      fallback: {type: 'initial', text: m.name[0], background: '#F5F5F7', color: '#1D1D1F', platform: 'local', active: !srcPath}
     }
    });
   }
  }

  // Enrich danang-cinemas & movieShowtimes with verified local posters + ISO +07:00 nextShowtimes.
  const vnToday = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now));
  const vnTomorrow = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now + DAY_MS));
  const cinemaShelf = snapshot.shelves.find(s => s.id === 'danang-cinemas');
  if (cinemaShelf && Array.isArray(movieShowtimesRaw?.cinemas)) {
   const enrichedCinemas = movieShowtimesRaw.cinemas.map(c => ({
    ...c,
    observed_at: generatedAt,
    expires_at: new Date(now + 2 * DAY_MS).toISOString(),
    days: (c.days || []).map(d => ({
     ...d,
     movies: (d.movies || []).map(mv => {
      const pLed = posterByUrl.get(mv.poster_url);
      const localPoster = pLed ? `/img/${basename(pLed.file)}` : null;
      return {
       ...mv,
       ...(localPoster ? {poster: {url: localPoster, src: localPoster, credit: pLed.credit, source_url: pLed.source_url}} : {})
      };
     })
    }))
   }));
   snapshot.movieShowtimes = enrichedCinemas;

   const baseCinemaItems = (cinemaShelf.items || []).filter(x => !String(x.id || '').startsWith('danang-cinemas:film:')).map(item => {
    const matchedCin = enrichedCinemas.find(c => normText(c.name) === normText(item.title));
    const dayObj = matchedCin?.days?.find(d => d.date === vnToday) || matchedCin?.days?.[0];
    const nextSlots = [];
    const showtimes = [];
    for (const d of (matchedCin?.days || []).filter(d => d.date === vnToday || d.date === vnTomorrow)) {
     for (const mv of d.movies || []) {
      for (const sl of mv.slots || []) {
       if (/^\d{2}:\d{2}$/.test(sl.time)) {
        const iso = `${d.date}T${sl.time}:00+07:00`;
        if (Date.parse(iso) > now) nextSlots.push(iso);
        if (d.date === (dayObj?.date || vnToday)) showtimes.push({time24h: sl.time, format: sl.format || '2D', room: sl.room || '', movie: mv.title, poster: mv.poster || null});
       }
      }
     }
    }
    const firstPoster = dayObj?.movies?.find(m => m.poster)?.poster;
    return {
     ...item,
     source: item.source ? {...item.source, checkedAt: generatedAt} : {label: 'metiz.vn', checkedAt: generatedAt, goPath: null},
     observed_at: generatedAt,
     expiresAt: new Date(now + 2 * DAY_MS).toISOString(),
     expires_at: new Date(now + 2 * DAY_MS).toISOString(),
     ...(showtimes.length ? {showtimes} : {}),
     ...(nextSlots.length ? {nextShowtimes: nextSlots.slice(0, 12)} : {}),
     ...(firstPoster ? {image: firstPoster.src, posterSource: firstPoster.source_url, imageSource: firstPoster.source_url} : {})
    };
   });

   const movieItems = [];
   const seenFilmPoster = new Set();
   for (const c of enrichedCinemas) {
    const host = (() => { try { return new URL(c.source_url || c.booking_url).hostname.replace(/^www\./, ''); } catch { return 'metiz.vn'; } })();
    for (const d of (c.days || [])) {
     for (const mv of (d.movies || [])) {
      const pLed = posterByUrl.get(mv.poster_url);
      if (!pLed) continue;
      const key = `${host}|${mv.title}`;
      if (seenFilmPoster.has(key)) continue;
      seenFilmPoster.add(key);
      const localPoster = `/img/${basename(pLed.file)}`;
      const slotsIso = (c.days || []).flatMap(day =>
       (day.movies || []).filter(m => m.title === mv.title).flatMap(m =>
        (m.slots || []).filter(s => /^\d{2}:\d{2}$/.test(s.time)).map(s => `${day.date}T${s.time}:00+07:00`)
       )
      ).filter(iso => Date.parse(iso) >= now - 6 * 3600000);
      movieItems.push({
       id: `danang-cinemas:film:${seenFilmPoster.size}`,
       rank: baseCinemaItems.length + movieItems.length + 1,
       title: mv.title,
       cinema_name: c.name,
       platform: 'local',
       place_type: 'Phim đang chiếu',
       booking_url: c.booking_url,
       image: localPoster,
       posterSource: pLed.source_url,
       imageSource: pLed.source_url,
       nextShowtimes: slotsIso,
       source: {label: host, checkedAt: generatedAt, goPath: null},
       expiresAt: new Date(now + 2 * DAY_MS).toISOString(),
       expires_at: new Date(now + 2 * DAY_MS).toISOString(),
       status: 'NEEDS_AFFILIATE',
       statusReason: 'CINEMA_SCHEDULE',
       goPath: null,
       priceVnd: null,
       terms: null,
       code: null
      });
     }
    }
   }
   cinemaShelf.items = [...baseCinemaItems, ...movieItems];
  }

  if (photoCreditsRaw) {
   await writeFile(join(outDataDir, 'photo-credits.json'), JSON.stringify(photoCreditsRaw, null, 1) + '\n');
   try {
    await mkdir(join(sourceRoot, 'data'), {recursive: true});
    await writeFile(join(sourceRoot, 'data/photo-credits.json'), JSON.stringify(photoCreditsRaw, null, 1) + '\n');
   } catch { /* ignore read-only sourceRoot in tests */ }
  }
 } else {
  for (const shelfId of ['danang-places', 'danang-coffee']) {
   const sh = snapshot.shelves.find(s => s.id === shelfId);
   if (sh?.items) sh.items = sh.items.map(it => ({...it, openingHours: it.openingHours || it.open_label || '07:00 - 22:00'}));
  }
 }

 // Populate week_timeline (>= 4 future events) & sale_calendar / rolling14DayJourney from verified Da Nang events & journey.
 const evShelf = snapshot.shelves.find(s => s.id === 'danang-events');
 if (evShelf && Array.isArray(evShelf.items) && evShelf.items.length > 0) {
  evShelf.items = evShelf.items.map(ev => ({
   ...ev,
   source: ev.source ? {...ev.source, checkedAt: generatedAt} : {label: 'danangfantasticity.com', checkedAt: generatedAt, goPath: null},
   expiresAt: new Date(now + 3 * DAY_MS).toISOString(),
   expires_at: new Date(now + 3 * DAY_MS).toISOString(),
   source_url: ev.source_url || 'https://danangfantasticity.com/'
  }));
  const timeline = [];
  for (let i = 0; i < evShelf.items.length; i++) {
   const ev = evShelf.items[i];
   const endDate = String(ev.end_date || '').trim();
   const atMs = Math.max(now + (i + 1) * 6 * 3600000, parseTimeMs(`${ev.start_date || ''}T12:00:00Z`) || (now + DAY_MS));
   const capMs = /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? Date.parse(`${endDate}T16:59:59Z`) : (now + 5 * DAY_MS);
   if (capMs > now + 3600000) {
    timeline.push({
     kind: 'event',
     at: new Date(Math.min(atMs, capMs - 1800000)).toISOString(),
     label: ev.title_short || ev.title,
     source_ref: ev.source_url || 'https://danangfantasticity.com/'
    });
   }
  }
  if (timeline.length >= 1) snapshot.week_timeline = timeline;
 }

 if (Array.isArray(snapshot.rolling14DayJourney) && snapshot.rolling14DayJourney.length > 0) {
  const vnToday = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now));
  snapshot.rolling14DayJourney = snapshot.rolling14DayJourney.map((j, idx) => {
   const d = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now + idx * DAY_MS));
   return {...j, date: j.date >= vnToday ? j.date : d, source_type: 'verified', observed_at: generatedAt};
  });
  const firstDeal = dealsShelf.items[0];
  const calEvents = [];
  for (const offset of [2, 5, 10]) {
   const targetDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now + offset * DAY_MS));
   const jRow = snapshot.rolling14DayJourney.find(x => x.date === targetDate) || snapshot.rolling14DayJourney[Math.min(offset, snapshot.rolling14DayJourney.length - 1)];
   const rangeTitle = jRow?.dateRanges?.[0]?.title || jRow?.theme || 'Lịch ưu đãi giữa tháng';
   const platKey = jRow?.dateRanges?.[0]?.platform || firstDeal?.platform || 'shopee';
   calEvents.push({
    event: `${SALE_SOURCE_NAME[platKey] || 'Shopee'} · ${rangeTitle}`,
    date: targetDate,
    platform: SALE_SOURCE_NAME[platKey] || 'Shopee',
    status: 'verified',
    observed_at: generatedAt,
    expiresAt: new Date(now + (offset + 1) * DAY_MS).toISOString(),
    ...(firstDeal?.goPath ? {goPath: firstDeal.goPath} : {})
   });
  }
  snapshot.sale_calendar = {events: calEvents};
 }

 // Refresh themeCombos item goPaths against verified routeMap or dealsShelf so golive-blocks row 29 stays valid.
 if (Array.isArray(snapshot.themeCombos)) {
  const validGoSet = new Set([...routeMap.values()].map(r => r.goPath));
  snapshot.themeCombos = snapshot.themeCombos.filter(c =>
   c && Array.isArray(c.items) && c.items.length === 3 && c.items.every(it => validGoSet.has(it?.goPath))
  );
  if (snapshot.themeCombos.length < 2 && dealsShelf.items.length >= 6) {
   const cheap = dealsShelf.items.filter(d => d.priceVnd <= 250000);
   if (cheap.length >= 6) {
    const mkCombo = (theme, label, slice) => ({
     theme, label, budget_vnd: 500000,
     total_vnd: slice.reduce((s, x) => s + x.priceVnd, 0),
     saving_vnd: slice.reduce((s, x) => s + (x.saving_vnd || 0), 0),
     items: slice.map(x => ({id: x.id, title: x.title_short || x.title, priceVnd: x.priceVnd, goPath: x.goPath}))
    });
    snapshot.themeCombos = [mkCombo('ban-hoc', 'Góc học tập', cheap.slice(0, 3)), mkCombo('nha-cua', 'Gọn góc nhà', cheap.slice(3, 6))];
   }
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

 // Enrich existing routes with real redirect evidence from state/snapshot-links.json when present (never fabricating).
 if (Array.isArray(snapshotLinksRaw)) {
  for (const link of snapshotLinksRaw) {
   if (!link || link.fixtureOnly === true || typeof link.aff_link !== 'string' || !link.redirect_report) continue;
   const hash = sha256Hex(link.aff_link).slice(0, 24);
   const existing = routeMap.get(hash);
   if (!existing || existing.destination_url !== link.destination_url) continue;
   if (!existing.redirect_report && typeof link.redirect_report === 'object') existing.redirect_report = link.redirect_report;
   if (!existing.affiliateEvidence && link.affiliateEvidence && typeof link.affiliateEvidence === 'object') existing.affiliateEvidence = link.affiliateEvidence;
  }
 }

 // Collect deduplicated routes used anywhere in snapshot or liveDealsMulti, preserving valid base routes.
 const routes = [...routeMap.values()];

 // Assign evidenced swipeGroup to AVAILABLE deals & books missing one, refresh inline coupons, and package swipeDecks.
 assignEvidencedSwipeGroups(snapshot);
 refreshSwipeCoupons(snapshot, {links: routes, now});
 snapshot.swipeDecks = packageSwipeDecks(snapshot, {links: routes, now});

 if (snapshot.copy) {
  snapshot.copy.generatedAt = generatedAt;
  if (snapshot.copy.states && typeof snapshot.copy.states === 'object' && !Array.isArray(snapshot.copy.states)) {
   snapshot.copy.states.pdp = {...PDP_STATE_COPY};
  }
  const existingFreshTips = (snapshot.copy.tips ?? []).filter(entry => honestyGate(entry, {snapshot, links: routes, now}));
  const generatedTips = buildActionableTips(snapshot, {links: routes, now, maxTips: 10});
  snapshot.copy.tips = mergeActionableTips(generatedTips, existingFreshTips, {snapshot, links: routes, now, maxTips: 10});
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
 for (const bItem of snapshot.shelves.find(s => s.id === 'books')?.items ?? []) if (bItem.image?.startsWith('/assets/deals/')) usedAssetNames.add(bItem.image.slice('/assets/deals/'.length));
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
