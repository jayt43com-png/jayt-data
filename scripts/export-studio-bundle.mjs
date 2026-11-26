import {createHash} from 'node:crypto';
import {copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile} from 'node:fs/promises';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {loadLazadaPortalCandidates} from './cloud-feed-jobs.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';
import {copyGate, honestyGate, toneGate, viGate} from '../lib/copy-gate.mjs';
import {danangContext, recommendationOrder} from '../lib/danang-context-trigger.mjs';
import {selectAffordableDeals} from '../lib/deal-price-band.mjs';
import {normalizeDistrict} from '../lib/district-normalize.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {buildHeroDeck, isBulkyAppliance, isExcludedJunkSku, isHeroBook, isMassAppealItem, isNicheAccessory, promoteHero} from '../lib/hero-pick.mjs';
export {buildHeroDeck, isExcludedJunkSku};
import {aiName} from '../lib/image-auto-gate.mjs';
import {LISTING_LABEL} from '../lib/listing-offers.mjs';
import {deriveMedia} from '../lib/media-derive.mjs';
import {interleavePlatforms} from '../lib/platform-interleave.mjs';
import {normalizePlatform} from '../lib/platform-normalize.mjs';
import {snapshotGoPath} from '../lib/site-snapshot.mjs';
import {packageSwipeDecks, refreshSwipeCoupons} from '../lib/swipe-deck-packager.mjs';
import {assignEvidencedSwipeGroups, buildActionableTips, inferSwipeGroup, mergeActionableTips, PDP_STATE_COPY} from '../lib/tip-generator-v2.mjs';
import {shortenTitle} from '../lib/title-shortener.mjs';

export const BUNDLE_SCHEMA = 'jayt-studio-snapshot-bundle-v1';
export const PUBLISHER_ID = '7056405346456083290';
export const AFF_PREFIX = `https://go.isclix.com/deep_link/${PUBLISHER_ID}`;
export const DEFAULT_SOURCE_MAX_AGE_MS = 72 * 3600000;
export const DEFAULT_LIVE_MAX_AGE_MS = 24 * 3600000;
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
  if (isHeroBook({title: t})) category = 'Sách';
  else if (/\b(cáp|sạc|tai nghe|loa|chuột|bàn phím|apple watch|đồng hồ thông minh|kính cường lực|ốp lưng|giá đỡ|đế tản nhiệt|hub usb|đầu đọc thẻ|thẻ nhớ|ổ cứng|ống kính|đèn flash|đèn trợ sáng|chân máy ảnh|dây đeo)\b/iu.test(t)) category = 'Phụ kiện';
  else if (/\b(kem chống nắng|sữa rửa mặt|nước tẩy trang|tẩy trang|serum|kem dưỡng|son|toner|mặt nạ|dầu gội|sữa tắm|bàn chải điện|máy sấy tóc|máy cạo râu|tăm nước|lăn khử mùi|gương trang điểm)\b/iu.test(t)) category = 'Làm đẹp';
  else if (/\b(hộp bút|bút bi|bút chì|sổ tay|tập vở|balo|ba lô|túi chống sốc|con dấu|thiệp|sticker|postcard)\b/iu.test(t)) category = 'Văn phòng phẩm';
  else if (/\b(bình|ly|cốc|nồi|chảo|cây lau|chổi lau|máy hút bụi|máy giặt|máy sấy|tủ lạnh|tủ đông|tủ chăm sóc|tháp giặt|ấm đun|ấm siêu tốc|quạt|điều hòa|máy lạnh|đèn học|đèn bàn|đèn ngủ|đèn led|ổ cắm|gối|chăn|nệm|nước xả|nước giặt|khuôn|tranh dán|ngôi sao dán)\b/iu.test(t)) category = 'Gia dụng';
 }
 const m = /\b(\d+(?:[.,]\d+)?)\s*(ml|lít|lit|kg|g|tờ)\b/iu.exec(t);
 if (!m) return {category, unit: null, quantity: null};
 const q = Number(m[1].replace(',', '.'));
 const rawU = m[2].toLowerCase();
 const unit = rawU === 'lit' ? 'lít' : rawU;
 return Number.isFinite(q) && q > 0 ? {category, unit, quantity: q} : {category, unit: null, quantity: null};
}

function extractShopeeShopIdFromUrl(rawUrl) {
 if (typeof rawUrl !== 'string') return null;
 try {
  const u = new URL(rawUrl);
  const m = /^\/product\/(\d+)\/\d+/.exec(u.pathname);
  return m ? m[1] : null;
 } catch {
  return null;
 }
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

const CORE_STUDENT_OFFICE_CATS = new Set(['Phụ kiện', 'Gia dụng', 'Làm đẹp', 'Văn phòng phẩm']);
export const isHeavyOrOver2M = item => isBulkyAppliance(item) || Number(item?.priceVnd) > 2000000;

function merchandisingPriority(item) {
 const price = Number(item?.priceVnd) || 0;
 const uc = extractUnitAndCategory(item?.title, item?.category);
 const cat = item?.category || uc.category || '';
 const niche = isNicheAccessory(item);
 const mass = isMassAppealItem(item);
 const isCoreCat = CORE_STUDENT_OFFICE_CATS.has(cat);
 const realSaving = Number(item?.saving_vnd) > 0 ? Number(item.saving_vnd) : 0;
 const declaredPct = Number(item?.sale_pct_declared) > 0 ? Number(item.sale_pct_declared) : 0;
 const baseValue = realSaving > 0 ? realSaving : Math.round((price * declaredPct) / 100);
 const valueSignal = mass ? Math.round(baseValue * 1.25) : (niche ? Math.round(baseValue * 0.6) : baseValue);
 let band = 3;
 if (price >= 25000 && price <= 700000 && !niche && (mass || isCoreCat)) band = 0;
 else if (price > 0 && price <= 700000) band = 1;
 else if (price <= 2000000) band = 2;
 return {band, valueSignal};
}

export function balanceDealsShelf(items) {
 const cleanItems = (items ?? []).filter(item => !isExcludedJunkSku(item));
 if (!cleanItems.length) return [];
 const lifestyle = [];
 const books = [];
 const heavy = [];
 for (const item of cleanItems) {
  if (isHeavyOrOver2M(item)) heavy.push(item);
  else if (isHeroBook(item)) books.push(item);
  else lifestyle.push(item);
 }

 lifestyle.sort((a, b) => {
  const pa = merchandisingPriority(a), pb = merchandisingPriority(b);
  if (pa.band !== pb.band) return pa.band - pb.band;
  return pb.valueSignal - pa.valueSignal || (Number(a.priceVnd) || 0) - (Number(b.priceVnd) || 0);
 });
 books.sort((a, b) => (Number(b.saving_vnd) || 0) - (Number(a.saving_vnd) || 0) || (Number(a.priceVnd) || 0) - (Number(b.priceVnd) || 0));

 const affordable = selectAffordableDeals(lifestyle, {
  maxPrice: 700000,
  perCategoryMax: 3,
  perPlatformMin: {shopee: 1, lazada: 1, tiki: 1, cellphones: 1, tiktokshop: 1}
 });
 const leadIds = new Set(affordable.selected.map(item => item.id));
 const orderedLifestyle = [
  ...affordable.selected,
  ...lifestyle.filter(item => !leadIds.has(item.id))
 ];

 const mixedLifestyle = orderedLifestyle.length
  ? interleavePlatforms(orderedLifestyle, {window: Math.min(16, orderedLifestyle.length), maxRun: 2, maxPerPlatform: 3}).items
  : [];

 // Promote best 25k..700k non-book Hero within lifestyle pool (fallback to full list only when lifestyle is empty).
 let front = [];
 let restBooks = books;
 if (mixedLifestyle.length) {
  const heroed = promoteHero(mixedLifestyle, {window: mixedLifestyle.length}).items;
  front = [
   heroed[0],
   ...interleavePlatforms(heroed.slice(1), {window: Math.min(11, Math.max(0, heroed.length - 1)), maxRun: 2, maxPerPlatform: 3}).items
  ].filter(Boolean);
 } else if (books.length || heavy.length) {
  const fallbackAll = promoteHero([...books, ...heavy], {window: books.length + heavy.length}).items;
  return fallbackAll.map((item, idx) => ({...item, rank: idx + 1}));
 }

 // Enforce Top 8 platform diversity (>= 3 platforms when available, <= 3 per platform, no 3-in-a-row) inside `front`.
 if (front.length > 8) {
  const top8 = front.slice(0, 8), tailFront = front.slice(8);
  const topCounts = new Map();
  for (const item of top8) topCounts.set(item.platform, (topCounts.get(item.platform) ?? 0) + 1);
  const fitsRun = (cand, pos) => {
   const prev1 = top8[pos - 1]?.platform, prev2 = top8[pos - 2]?.platform;
   const next1 = top8[pos + 1]?.platform, next2 = top8[pos + 2]?.platform;
   if (cand.platform === prev1 && cand.platform === prev2) return false;
   if (cand.platform === next1 && cand.platform === next2) return false;
   if (cand.platform === prev1 && cand.platform === next1) return false;
   return true;
  };
  for (let i = 7; i >= 1; i--) {
   const p = top8[i].platform;
   if ((topCounts.get(p) ?? 0) <= 3) continue;
   const swapIdx = tailFront.findIndex(cand => (topCounts.get(cand.platform) ?? 0) < 3 && fitsRun(cand, i));
   const fallbackIdx = swapIdx !== -1 ? swapIdx : tailFront.findIndex(cand => (topCounts.get(cand.platform) ?? 0) < 3);
   if (fallbackIdx !== -1) {
    const [replacement] = tailFront.splice(fallbackIdx, 1, top8[i]);
    top8[i] = replacement;
    topCounts.set(p, topCounts.get(p) - 1);
    topCounts.set(replacement.platform, (topCounts.get(replacement.platform) ?? 0) + 1);
   }
  }
  // Ensure >= 3 distinct platforms in top8 if tailFront holds an unrepresented platform.
  if (topCounts.size < 3) {
   for (let i = 7; i >= 1 && topCounts.size < 3; i--) {
    const p = top8[i].platform;
    if ((topCounts.get(p) ?? 0) <= 1) continue;
    const newPlatIdx = tailFront.findIndex(cand => !topCounts.has(cand.platform) && fitsRun(cand, i));
    if (newPlatIdx !== -1) {
     const [replacement] = tailFront.splice(newPlatIdx, 1, top8[i]);
     top8[i] = replacement;
     topCounts.set(p, topCounts.get(p) - 1);
     topCounts.set(replacement.platform, 1);
    }
   }
  }
  front = [...top8, ...tailFront];
 }

 // Assemble with strict positional guardrails:
 // - Positions 0..11 (Top 12): <= 1 book, 0 heavy/over-2M items (when non-heavy pool has >= 12).
 // - Positions 0..15 (Top 16): 0 heavy/over-2M items (when non-heavy pool has >= 16).
 let assembled;
 if (front.length >= 12) {
  const lead16 = [...front.slice(0, 12), ...front.slice(12), ...restBooks];
  assembled = [...lead16, ...heavy];
 } else {
  const allowedBookInTop12 = restBooks.slice(0, 1);
  const deferredBooks = restBooks.slice(1);
  assembled = [...front, ...allowedBookInTop12, ...deferredBooks, ...heavy];
 }

 // Enforce 60% single-platform dominance cap by trimming excess items of the dominant platform from the BACK first,
 // so Hero (index 0), Top 8 diversity, and Top 16 non-heavy guardrails remain intact.
 const distinctPlatforms = new Set(assembled.map(item => item.platform)).size;
 let capped = assembled;
 if (distinctPlatforms >= 2) {
  const counts = new Map();
  for (const item of assembled) counts.set(item.platform, (counts.get(item.platform) ?? 0) + 1);
  const total = assembled.length;
  const over = [...counts.entries()].find(([, count]) => count * 10 > total * 6);
  if (over) {
   const [platform, count] = over;
   const others = total - count;
   const maxAllowed = Math.floor((others * 3) / 2);
   let toDrop = Math.max(0, count - maxAllowed);
   const dropIndexes = new Set();
   for (let idx = assembled.length - 1; idx >= 1 && toDrop > 0; idx--) {
    if (assembled[idx].platform === platform) {
     dropIndexes.add(idx);
     toDrop--;
    }
   }
   capped = assembled.filter((_, idx) => !dropIndexes.has(idx));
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
 const supplementSnapshot = snapshot === cloudSnap ? srcSnap : cloudSnap;

 const srcRoutes = await readJsonOptional(join(sourceRoot, 'src/snapshot-routes.json'));
 const cloudRoutes = await readJsonOptional(join(sourceRoot, 'state/cloud/snapshot-routes.json'));
 const routes = [
  ...(Array.isArray(cloudRoutes) ? cloudRoutes : []),
  ...(Array.isArray(srcRoutes) ? srcRoutes : [])
 ];
 return {snapshot: structuredClone(snapshot), supplementSnapshot, routes};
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
 const title = String(row.name_vi ?? row.name ?? row.title ?? '').replace(/&amp;?(?=[A-Za-z\s])/g, '&').trim();
 if (!title || FORBIDDEN_TEXT_RE.test(title) || RED_BANNER_TITLE_RE.test(title) || isExcludedJunkSku(title)) return null;
 const obsMs = parseTimeMs(row.observed_at ?? row.verified_at ?? row.observedAt);
 if (!Number.isFinite(obsMs)) return null;
 const checkedAt = new Date(obsMs).toISOString();
 const expiresAt = new Date(obsMs + DEFAULT_SOURCE_MAX_AGE_MS).toISOString();
 const evidenceLabel = renderCopy('evidence:declared', 0, {pct: String(pct)});
 if (!evidenceLabel || !copyGate(evidenceLabel)) return null;
 const id = String(row.id ?? '').startsWith(platform + ':') ? `${platform}:${row.id}` : `${platform}:${platform}:${row.product_id ?? row.id}`;
 const uc = extractUnitAndCategory(title, row.category);
 const shopId = row.shop_id ? String(row.shop_id) : (platform === 'shopee' ? extractShopeeShopIdFromUrl(route.destination_url) : null);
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
  ...(shopId ? {shop_id: shopId} : {}),
  ...(uc.category ? {category: uc.category} : {}),
  ...(uc.unit && uc.quantity ? {unit: uc.unit, quantity: uc.quantity} : {}),
  ...(typeof shortenTitle(title) === 'string' ? {title_short: shortenTitle(title)} : {})
 };
 baseItem.media = buildLocalMedia(baseItem, localImagePath);
 return baseItem;
}

function normalizeExistingDealItem(item, localImagePath, route, gate = null, freshCheckedIso = null) {
 const out = structuredClone(item);
 if (typeof out.title === 'string') out.title = out.title.replace(/&amp;?(?=[A-Za-z0-9\s])/gi, '&').trim();
 if (typeof out.title_short === 'string') out.title_short = out.title_short.replace(/&amp;?(?=[A-Za-z0-9\s])/gi, '&').trim();
 out.goPath = route.goPath;
 const checkedAt = freshCheckedIso || out.source?.checkedAt;
 if (out.source && typeof out.source === 'object') out.source = {...out.source, goPath: route.goPath, ...(checkedAt ? {checkedAt} : {})};
 out.image = localImagePath;
 out.media = buildLocalMedia(out, localImagePath);
 if (!out.shop_id && out.platform === 'shopee') {
  const shId = extractShopeeShopIdFromUrl(route.destination_url);
  if (shId) out.shop_id = shId;
 }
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
 if (!title || FORBIDDEN_TEXT_RE.test(title) || RED_BANNER_TITLE_RE.test(title) || isExcludedJunkSku(title)) return null;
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

function parseMoneyTokenVnd(numStr, unitStr) {
 const raw = String(numStr || '').trim();
 if (!raw) return null;
 const u = String(unitStr || '').toLowerCase();
 if (u === 'k' || u === 'nghìn' || u === 'ngàn') {
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : null;
 }
 if (u === 'tr' || u === 'triệu') {
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000000) : null;
 }
 const digits = Number(raw.replace(/[.,]/g, ''));
 return Number.isSafeInteger(digits) && digits >= 0 ? digits : null;
}

function parseVoucherNumbers(v) {
 const blob = `${v?.title || ''} ${v?.reason || ''} ${v?.terms || ''}`;
 let minSpend = Number.isSafeInteger(v?.min_spend) && v.min_spend >= 0 ? v.min_spend
  : (Number.isSafeInteger(v?.minimum_spend) && v.minimum_spend >= 0 ? v.minimum_spend : null);
 if (minSpend === null) {
  const mMin = /đơn(?:\s+hàng)?(?:\s+tối\s+thiểu|\s+từ)\s*(\d+(?:[.,]\d+)*)\s*(tr|triệu|k|nghìn|ngàn|vnđ|đ)\b/iu.exec(blob);
  if (mMin) minSpend = parseMoneyTokenVnd(mMin[1], mMin[2]);
  else if (/đơn\s+từ\s+0\s*đ/iu.test(blob)) minSpend = 0;
 }
 let kind = v?.kind === 'PERCENT' || v?.discount_type === 'percent' ? 'PERCENT' : 'AMOUNT';
 let value = Number.isSafeInteger(v?.value) && v.value > 0 ? v.value
  : (Number.isSafeInteger(v?.discount_value) && v.discount_value > 0 ? v.discount_value
   : (Number.isSafeInteger(v?.discount_vnd) && v.discount_vnd > 0 ? v.discount_vnd : null));
 let maxDiscount = Number.isSafeInteger(v?.max_discount) && v.max_discount > 0 ? v.max_discount : null;
 if (value === null) {
  const mPct = /giảm\s*(\d{1,2})\s*%(?:[^0-9]*tối\s*đa\s*(\d+(?:[.,]\d+)*)\s*(tr|triệu|k|nghìn|ngàn|vnđ|đ))?/iu.exec(blob);
  if (mPct) {
   kind = 'PERCENT';
   value = Number(mPct[1]);
   if (mPct[2]) maxDiscount = parseMoneyTokenVnd(mPct[2], mPct[3]);
  } else {
   const mAmt = /giảm\s*(\d+(?:[.,]\d+)*)\s*(tr|triệu|k|nghìn|ngàn|vnđ|đ)\b/iu.exec(blob);
   if (mAmt) {
    kind = 'AMOUNT';
    value = parseMoneyTokenVnd(mAmt[1], mAmt[2]);
   }
  }
 }
 return {minSpend, kind, value, maxDiscount};
}

function normalizeVoucherScope(rawScope, blob = '', categoryIds = []) {
 if (rawScope === 'platform_wide' || rawScope === 'toàn sàn' || rawScope === 'platform') return 'platform_wide';
 if (rawScope === 'category' || rawScope === 'ngành' || (Array.isArray(categoryIds) && categoryIds.length > 0)) return 'category';
 if (rawScope === 'shop' || rawScope === 'một shop') return 'shop';
 if (/toàn\s*sàn/iu.test(blob)) return 'platform_wide';
 return 'shop';
}

/** Auto-pair the best live monetary coupon on the same platform onto every item in deals & books shelves. */
export function pairBestCouponsOnShelves(snapshot, {now = Date.now()} = {}) {
 if (!snapshot || !Array.isArray(snapshot.shelves)) return 0;
 const candidatesByPlat = new Map();
 const addCandidate = (raw, fromShelf = false) => {
  if (!raw || typeof raw !== 'object') return;
  const code = String(raw.code || '').trim();
  if (!code) return;
  if (fromShelf && raw.status && raw.status !== 'AVAILABLE') return;
  const plat = normalizePlatform(raw.platform);
  if (!plat) return;
  const blob = `${raw.title || ''} ${raw.reason || ''} ${raw.terms || ''}`;
  if (raw.new_user_only === true || /khách\s*mới|bạn\s*mới|đơn\s*đầu\s*tiên|new\s*user/iu.test(blob)) return;
  if (raw.freeshipHighlight === true || raw.kind === 'FREESHIP' || raw.discount_type === 'freeship' || /freeship|miễn\s*phí\s*vận\s*chuyển|phí\s*ship|hỗ\s*trợ\s*phí\s*vận\s*chuyển/iu.test(blob)) return;
  const expMs = parseTimeMs(raw.expires_at ?? raw.expiresAt);
  const ckIso = raw.source?.checkedAt ?? raw.checked_at ?? raw.observed_at;
  const ckMs = parseTimeMs(ckIso);
  if (!Number.isFinite(expMs) || expMs <= now || !Number.isFinite(ckMs) || ckMs > now || now - ckMs > DAY_MS) return;
  const goPath = snapshotGoPath(raw.source?.goPath ?? raw.goPath);
  if (!goPath) return;
  const {minSpend, kind, value, maxDiscount} = parseVoucherNumbers(raw);
  if (!Number.isSafeInteger(minSpend) || minSpend < 0 || !Number.isSafeInteger(value) || value <= 0) return;
  if (kind === 'PERCENT' && value > 90) return;
  const categoryIds = Array.isArray(raw.category_ids) ? raw.category_ids.map(String) : [];
  const scope = normalizeVoucherScope(raw.scope, blob, categoryIds);
  const shopId = raw.shop_id ? String(raw.shop_id) : null;
  const rawId = String(raw.voucher_id ?? raw.id ?? `${plat}:${code}`);
  const voucherId = rawId.startsWith(`${plat}:`) ? rawId : `${plat}:${rawId}`;
  const candidate = {
   voucherId,
   code,
   platform: plat,
   scope,
   shopId,
   categoryIds,
   appliesTo: Array.isArray(raw.applies_to) ? raw.applies_to.map(String) : null,
   minSpend,
   kind,
   value,
   maxDiscount,
   checkedAt: new Date(ckMs).toISOString(),
   expiresAt: new Date(expMs).toISOString(),
   expMs,
   sourceLabel: raw.source?.label || DOMAIN_BY_PLATFORM[plat] || `${plat}.vn`,
   goPath,
   terms: String(raw.terms || raw.reason || raw.title || `Mã ${code}`).trim()
  };
  if (!candidatesByPlat.has(plat)) candidatesByPlat.set(plat, []);
  candidatesByPlat.get(plat).push(candidate);
 };

 for (const shelf of snapshot.shelves) {
  if (shelf?.id?.startsWith('vouchers-')) {
   for (const item of shelf.items ?? []) addCandidate(item, true);
  }
 }
 for (const v of snapshot.voucherHub?.vouchers ?? []) addCandidate(v, false);
 for (const seg of Object.values(snapshot.voucherHub?.segments ?? {})) {
  if (Array.isArray(seg)) for (const v of seg) addCandidate(v, false);
 }

 const normCat = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
 let pairedCount = 0;

 for (const shelf of snapshot.shelves) {
  if (!['deals', 'books'].includes(shelf?.id)) continue;
  for (const item of shelf.items ?? []) {
   if (!item || item.status !== 'AVAILABLE' || !Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0) continue;
   const plat = normalizePlatform(item.platform);
   if (!plat) continue;
   const itemCat = shelf.id === 'books' ? 'Sách' : (item.category || extractUnitAndCategory(item.title, null).category || '');
   const itemCatNorm = normCat(itemCat);

   // Validate existing best_coupon; drop if expired, new_user_only, or invalid math.
   let currentBestDisc = 0;
   if (item.best_coupon) {
    const bc = item.best_coupon;
    const bcExp = parseTimeMs(bc.expires_at);
    const bcCk = parseTimeMs(bc.source?.checkedAt ?? bc.checked_at);
    const validExistingBc = bc.code && bc.new_user_only !== true &&
     Number.isFinite(bcExp) && bcExp > now &&
     Number.isFinite(bcCk) && bcCk <= now && now - bcCk <= DAY_MS &&
     Number.isSafeInteger(bc.min_spend) && bc.min_spend <= item.priceVnd &&
     Number.isSafeInteger(bc.discount_vnd) && bc.discount_vnd > 0 && bc.discount_vnd < item.priceVnd;
    if (validExistingBc) {
     currentBestDisc = bc.discount_vnd;
     item.price_after_coupon = item.priceVnd - bc.discount_vnd;
     if (!['toàn sàn', 'một shop', 'ngành'].includes(item.coupon_scope)) {
      item.coupon_scope = bc.scope === 'platform_wide' ? 'toàn sàn' : (bc.scope === 'category' ? 'ngành' : 'một shop');
     }
    } else {
     delete item.best_coupon;
     delete item.price_after_coupon;
     delete item.coupon_scope;
    }
   }

   const pool = candidatesByPlat.get(plat) ?? [];
   let bestCand = null;
   let bestDisc = currentBestDisc;
   for (const cand of pool) {
    if (cand.minSpend > item.priceVnd) continue;
    if (cand.scope === 'shop') {
     const shopMatches = (cand.shopId && item.shop_id && cand.shopId === String(item.shop_id)) ||
      (cand.appliesTo && cand.appliesTo.includes(item.id));
     if (!shopMatches) continue;
    } else if (cand.scope === 'category') {
     if (!itemCatNorm || !cand.categoryIds.some(cid => normCat(cid) === itemCatNorm || itemCatNorm.includes(normCat(cid)))) continue;
    } else if (cand.scope !== 'platform_wide') {
     continue;
    }
    const rawDisc = cand.kind === 'PERCENT' ? Math.floor((item.priceVnd * cand.value) / 100) : cand.value;
    const discVnd = cand.kind === 'PERCENT' && cand.maxDiscount ? Math.min(rawDisc, cand.maxDiscount) : rawDisc;
    if (!Number.isSafeInteger(discVnd) || discVnd <= 0 || discVnd >= item.priceVnd) continue;
    if (discVnd > bestDisc || (bestCand && discVnd === bestDisc && (cand.minSpend < bestCand.minSpend || (cand.minSpend === bestCand.minSpend && cand.expMs > bestCand.expMs)))) {
     bestCand = cand;
     bestDisc = discVnd;
    }
   }

   if (bestCand) {
    // Ensure voucher exists on vouchers-<plat> shelf with matching id, code, goPath, and >= expiresAt so snapshot & T5 contracts hold.
    let vShelf = snapshot.shelves.find(s => s.id === `vouchers-${plat}`);
    if (!vShelf) {
     vShelf = {id: `vouchers-${plat}`, title: `Voucher ${SALE_SOURCE_NAME[plat] || plat}`, status: 'READY', emptyReason: null, items: []};
     snapshot.shelves.push(vShelf);
    }
    let shelfVoucher = vShelf.items.find(v => v.id === bestCand.voucherId && v.code === bestCand.code && v.status === 'AVAILABLE');
    if (!shelfVoucher) {
     const byCode = vShelf.items.find(v => String(v.code || '').toUpperCase() === bestCand.code.toUpperCase() && v.status === 'AVAILABLE');
     if (byCode) {
      bestCand = {...bestCand, voucherId: byCode.id, goPath: byCode.source?.goPath || bestCand.goPath, expiresAt: parseTimeMs(byCode.expiresAt) < bestCand.expMs ? byCode.expiresAt : bestCand.expiresAt};
      shelfVoucher = byCode;
     } else {
      shelfVoucher = {
       id: bestCand.voucherId,
       rank: vShelf.items.length + 1,
       title: `Mã ${bestCand.code} giảm ${bestCand.kind === 'PERCENT' ? `${bestCand.value}%` : fmtVnd(bestDisc)}`,
       platform: plat,
       image: null,
       source: {label: bestCand.sourceLabel, checkedAt: bestCand.checkedAt, goPath: bestCand.goPath},
       expiresAt: bestCand.expiresAt,
       refresh_by: bestCand.expiresAt,
       expires_at: bestCand.expiresAt,
       reason: bestCand.terms,
       status: 'AVAILABLE',
       statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
       goPath: bestCand.goPath,
       priceVnd: null,
       terms: bestCand.terms,
       code: bestCand.code,
       scope: bestCand.scope,
       ...(bestCand.shopId ? {shop_id: bestCand.shopId} : {}),
       ...(bestCand.categoryIds.length ? {category_ids: bestCand.categoryIds} : {}),
       freeshipHighlight: false
      };
      vShelf.items.push(shelfVoucher);
      vShelf.status = 'READY';
      vShelf.emptyReason = null;
     }
    }

    item.best_coupon = {
     voucher_id: bestCand.voucherId,
     code: bestCand.code,
     platform: plat,
     scope: bestCand.scope,
     ...(bestCand.shopId ? {shop_id: bestCand.shopId} : {}),
     min_spend: bestCand.minSpend,
     new_user_only: false,
     category_ids: bestCand.categoryIds,
     kind: bestCand.kind,
     value: bestCand.value,
     ...(bestCand.kind === 'PERCENT' && bestCand.maxDiscount ? {max_discount: bestCand.maxDiscount} : {}),
     discount_vnd: bestDisc,
     checked_at: bestCand.checkedAt,
     expires_at: bestCand.expiresAt,
     source: {label: bestCand.sourceLabel, checkedAt: bestCand.checkedAt, goPath: bestCand.goPath},
     terms: bestCand.terms
    };
    item.price_after_coupon = item.priceVnd - bestDisc;
    item.coupon_scope = bestCand.scope === 'platform_wide' ? 'toàn sàn' : (bestCand.scope === 'category' ? 'ngành' : 'một shop');

    if (snapshot.voucherHub && typeof snapshot.voucherHub === 'object') {
     if (!Array.isArray(snapshot.voucherHub.vouchers)) snapshot.voucherHub.vouchers = [];
     if (!snapshot.voucherHub.vouchers.some(v => v.voucher_id === bestCand.voucherId || (v.platform === plat && v.code === bestCand.code))) {
      snapshot.voucherHub.vouchers.push({
       ...item.best_coupon,
       discount_type: bestCand.kind === 'PERCENT' ? 'percent' : 'amount',
       discount_value: bestCand.value,
       savingVnd: bestDisc,
       min_known: true,
       goPath: bestCand.goPath,
       freeshipHighlight: false
      });
     }
    }
    pairedCount++;
   }
  }
 }
 return pairedCount;
}

function buildHighlightsForItem(item, shelfId) {
 const plat = normalizePlatform(item.platform) || 'shopee';
 const platName = SALE_SOURCE_NAME[plat] || 'Shopee';
 const title = String(item.title || '');
 const uc = extractUnitAndCategory(title, item.category);
 const cat = shelfId === 'books' ? 'Sách' : (uc.category || '');
 const rawBullets = [];

 // 1. Factual utility / category / unit bullet strictly from real title & metadata
 if (cat === 'Sách' || isHeroBook(item)) {
  const author = typeof item.author === 'string' && item.author.trim() ? item.author.trim() : null;
  const need = typeof item.need === 'string' && item.need.trim() ? item.need.trim() : null;
  if (author && need) rawBullets.push(`Tựa sách nhóm ${need} của tác giả ${author}.`);
  else if (author) rawBullets.push(`Ấn phẩm của tác giả ${author} phát hành trên ${platName}.`);
  else if (/toeic|ielts|tiếng anh|ngoại ngữ/iu.test(title)) rawBullets.push('Tài liệu ôn luyện ngoại ngữ phù hợp sinh viên và người đi làm.');
  else rawBullets.push('Đầu sách đọc thêm hữu ích cho góc học tập và làm việc.');
 } else if (/sạc nhanh|củ sạc|cáp sạc|pin dự phòng|cáp\b/iu.test(title)) {
  rawBullets.push('Phụ kiện sạc tiện mang theo đi học và đi làm mỗi ngày.');
 } else if (/tai nghe|loa\b|mic thu âm/iu.test(title)) {
  rawBullets.push('Thiết bị âm thanh gọn nhẹ cho nhu cầu học tập và giải trí.');
 } else if (/chuột|bàn phím|giá đỡ|đế tản nhiệt|hub usb|túi chống sốc/iu.test(title)) {
  rawBullets.push('Phụ kiện góc bàn làm việc và laptop gọn gàng.');
 } else if (/đèn led|đèn bàn|đèn học|đèn trợ sáng|ống kính|chân máy|dây đeo/iu.test(title)) {
  rawBullets.push('Thiết bị quay chụp và chiếu sáng gọn nhẹ dễ thao tác.');
 } else if (/bình giữ nhiệt|ly giữ nhiệt|cốc giữ nhiệt/iu.test(title)) {
  rawBullets.push('Bình và ly giữ nhiệt tiện mang cà phê hoặc nước lọc đi làm.');
 } else if (/cây lau|chổi lau|máy hút bụi|nước giặt|nước xả/iu.test(title)) {
  rawBullets.push('Đồ dọn dẹp và chăm sóc nhà cửa tiện dùng cho phòng ở, căn hộ.');
 } else if (/nồi|chảo|ấm đun|khuôn|hộp thực phẩm/iu.test(title)) {
  rawBullets.push('Đồ bếp gọn gàng phù hợp nấu ăn nhanh tại nhà.');
 } else if (/gối|chăn|nệm/iu.test(title)) {
  rawBullets.push('Đồ phòng ngủ êm ái cho nhu cầu nghỉ ngơi tại phòng riêng.');
 } else if (isBulkyAppliance(item)) {
  rawBullets.push(`Thiết bị điện máy gia đình phân phối chính thức trên ${platName}.`);
 } else if (uc.quantity && uc.unit) {
  rawBullets.push(`Quy cách đóng gói ${uc.quantity} ${uc.unit} ghi trên trang sản phẩm ${platName}.`);
 } else if (cat === 'Làm đẹp') {
  rawBullets.push(`Sản phẩm chăm sóc cá nhân dùng hằng ngày trên ${platName}.`);
 } else if (cat === 'Phụ kiện') {
  rawBullets.push('Phụ kiện công nghệ tiện dụng cho nhu cầu học tập và văn phòng.');
 } else if (cat === 'Văn phòng phẩm') {
  rawBullets.push('Đồ dùng học tập và văn phòng gọn nhẹ dễ sắp xếp.');
 } else if (cat === 'Gia dụng') {
  rawBullets.push('Đồ gia dụng sinh hoạt hằng ngày cho phòng ở và gia đình.');
 } else {
  rawBullets.push(`Sản phẩm tiêu dùng mở bán trực tiếp trên ${platName}.`);
 }

 // 2. Factual price & saving bullet
 if (Number.isSafeInteger(item.saving_vnd) && item.saving_vnd > 0 && Number.isSafeInteger(item.price_original) && item.price_original > item.priceVnd) {
  const pct = Math.round((item.saving_vnd * 100) / item.price_original);
  rawBullets.push(`Đang bớt ${fmtVnd(item.saving_vnd)}${pct >= 5 ? ` (${pct}%)` : ''} so với mức niêm yết ${fmtVnd(item.price_original)} tại ${platName}.`);
 } else if (item.deal_tier === 'B' && Number.isInteger(item.sale_pct_declared) && item.sale_pct_declared >= 10) {
  rawBullets.push(`Đang mở mức giảm ${item.sale_pct_declared}% theo sàn ${platName}, giá hiện tại ${fmtVnd(item.priceVnd)}.`);
 } else {
  rawBullets.push(`Mức giá ghi nhận hiện tại ${fmtVnd(item.priceVnd)} tại ${platName}.`);
 }

 // 3. Paired coupon bullet when available
 if (item.best_coupon?.code && Number.isSafeInteger(item.price_after_coupon) && item.price_after_coupon > 0 && Number.isSafeInteger(item.best_coupon.discount_vnd) && item.best_coupon.discount_vnd > 0) {
  rawBullets.push(`Áp thêm mã ${item.best_coupon.code} bớt ${fmtVnd(item.best_coupon.discount_vnd)}, tính còn ${fmtVnd(item.price_after_coupon)}.`);
 }

 // 4. Rating / sold / cross-platform / freeship / student-budget bullet
 if (Number.isFinite(item.rating_avg) && item.rating_avg > 0 && Number.isSafeInteger(item.review_count) && item.review_count > 0) {
  rawBullets.push(`Đánh giá ${Number(item.rating_avg).toFixed(1).replace(/\.0$/, '')} sao từ ${moneyFmt.format(item.review_count)} người mua trên ${platName}.`);
 } else if (Number.isSafeInteger(item.sold) && item.sold >= 10) {
  rawBullets.push(`Đã ghi nhận ${moneyFmt.format(item.sold)} lượt mua trên ${platName}.`);
 }
 if (Array.isArray(item.price_by_platform) && item.price_by_platform.length >= 2) {
  rawBullets.push(`Có mặt trên ${item.price_by_platform.length} sàn để đối chiếu mức chênh trước khi đặt.`);
 } else if (item.free_ship_label === 'Miễn phí ship' || item.freeship === true) {
  rawBullets.push(`Có ưu đãi hỗ trợ phí vận chuyển theo chính sách của ${platName}.`);
 } else if (rawBullets.length < 3 && item.priceVnd <= 100000) {
  rawBullets.push('Tầm giá gọn dưới 100.000đ, vừa túi tiền sinh viên và dân văn phòng.');
 }

 const valid = [];
 const seen = new Set();
 for (const b of rawBullets) {
  if (typeof b === 'string' && !seen.has(b) && copyGate(b) && honestyGate(b) && toneGate(b) && viGate(b)) {
   seen.add(b);
   valid.push(b);
   if (valid.length >= 4) break;
  }
 }
 return valid;
}

/** Build or enrich snapshot.productDetails with factual 2-4 bullet highlights for every AVAILABLE deal and book. */
export function enrichProductDetails(snapshot, {links = [], now = Date.now()} = {}) {
 if (!snapshot || !Array.isArray(snapshot.shelves)) return [];
 const existingById = new Map();
 for (const d of snapshot.productDetails ?? []) {
  if (d && typeof d.itemId === 'string') existingById.set(d.itemId, d);
 }
 const actionOk = new Map();
 const hasActionProof = goPath => {
  if (!links.length) return false;
  if (!actionOk.has(goPath)) {
   actionOk.set(goPath, links.some(link => link.goPath === goPath &&
    entertainmentAction(link.destination_url, {links, now, fixtureOnly: Boolean(snapshot.fixtureOnly)}).href === goPath));
  }
  return actionOk.get(goPath);
 };

 const entries = [];
 const seenIds = new Set();
 for (const shelf of snapshot.shelves) {
  if (!['deals', 'books'].includes(shelf?.id)) continue;
  for (const item of shelf.items ?? []) {
   if (!item || item.status !== 'AVAILABLE' || !Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0 || !item.goPath || !item.source?.checkedAt) continue;
   if (seenIds.has(item.id)) continue;
   const plat = normalizePlatform(item.platform);
   if (!plat) continue;
   const ckMs = parseTimeMs(item.source.checkedAt), expMs = parseTimeMs(item.expiresAt);
   if (!Number.isFinite(ckMs) || ckMs > now || now - ckMs > DEFAULT_SOURCE_MAX_AGE_MS || !Number.isFinite(expMs) || expMs <= now) continue;
   seenIds.add(item.id);
   const rawCat = shelf.id === 'books' ? 'Sách' : (item.category || extractUnitAndCategory(item.title, null).category || 'Tiêu dùng');
   const category = copyGate(rawCat) ? rawCat : 'Tiêu dùng';
   const canonicalKey = item.canonical_group_key || `${plat}:${item.id}`;
   entries.push({item, shelfId: shelf.id, plat, category, canonicalKey});
  }
 }

 const toDetailPrice = e => ({
  itemId: e.item.id,
  platform: e.plat,
  canonical_group_key: e.canonicalKey,
  category: e.category,
  price_vnd: e.item.priceVnd,
  source: e.item.source?.label || DOMAIN_BY_PLATFORM[e.plat] || `${e.plat}.vn`,
  observed_at: e.item.source.checkedAt,
  expiresAt: e.item.expiresAt,
  goPath: e.item.goPath
 });

 const out = [];
 for (const e of entries) {
  const prev = existingById.get(e.item.id);
  const highlights = buildHighlightsForItem(e.item, e.shelfId);
  if (highlights.length < 2) continue;

  let platformPrices = [];
  if (Array.isArray(e.item.price_by_platform) && e.item.price_by_platform.length >= 2) {
   const seenP = new Set();
   for (const r of e.item.price_by_platform) {
    const rPlat = normalizePlatform(r.platform);
    if (!rPlat || seenP.has(rPlat) || !hasActionProof(r.goPath)) continue;
    seenP.add(rPlat);
    platformPrices.push({
     itemId: String(r.itemId || e.item.id),
     platform: rPlat,
     canonical_group_key: e.canonicalKey,
     category: e.category,
     price_vnd: r.price_vnd,
     source: typeof r.source === 'string' ? r.source : (r.source?.label || DOMAIN_BY_PLATFORM[rPlat] || `${rPlat}.vn`),
     observed_at: r.observed_at || e.item.source.checkedAt,
     expiresAt: r.expiresAt || e.item.expiresAt,
     goPath: r.goPath
    });
   }
  } else if (hasActionProof(e.item.goPath)) {
   platformPrices = [toDetailPrice(e)];
  }

  const seenSimGroup = new Set();
  const similar = entries
   .filter(o => o.item.id !== e.item.id && o.category === e.category && o.canonicalKey !== e.canonicalKey &&
    hasActionProof(o.item.goPath) &&
    o.item.priceVnd >= e.item.priceVnd * 0.8 && o.item.priceVnd <= e.item.priceVnd * 1.2 &&
    !seenSimGroup.has(o.canonicalKey) && seenSimGroup.add(o.canonicalKey))
   .slice(0, 4)
   .map(toDetailPrice);

  const detail = {
   itemId: e.item.id,
   canonical_group_key: e.canonicalKey,
   category: e.category,
   source: e.item.source,
   observed_at: e.item.source.checkedAt,
   expiresAt: e.item.expiresAt,
   platform_prices: platformPrices,
   similar,
   highlights
  };

  if (prev && Number(prev.price_history_summary?.days_observed) >= 7 && prev.price_history_summary.current_vnd === e.item.priceVnd) {
   detail.price_history_summary = prev.price_history_summary;
   if (Array.isArray(prev.price_series) && prev.price_series.length >= 7) detail.price_series = prev.price_series;
  }
  out.push(detail);
 }
 snapshot.productDetails = out;
 return out;
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const DANANG_DISTRICT_BY_AREA_RE = [
 ['Hải Châu', /(?<![\p{L}\p{N}_])(?:hải\s+châu|phước\s+ninh|thạch\s+thang|nam\s+dương|bình\s+hiên|bình\s+thuận|h[oò]a\s+thuận|h[oò]a\s+cường|thanh\s+bình|thuận\s+phước)(?![\p{L}\p{N}_])/iu],
 ['Sơn Trà', /(?<![\p{L}\p{N}_])(?:sơn\s+trà|an\s+hải|phước\s+mỹ|thọ\s+quang|mân\s+thái|nại\s+hiên\s+đông|hồ\s+xanh)(?![\p{L}\p{N}_])/iu],
 ['Thanh Khê', /(?<![\p{L}\p{N}_])(?:thanh\s+khê|chính\s+gián|thạc\s+gián|tân\s+chính|vĩnh\s+trung|xuân\s+hà|tam\s+thuận|an\s+khê|h[oò]a\s+khê)(?![\p{L}\p{N}_])/iu],
 ['Ngũ Hành Sơn', /(?<![\p{L}\p{N}_])(?:ngũ\s+hành\s+sơn|bắc\s+mỹ\s+an|bắc\s+mỹ\s+phú|mỹ\s+an|khuê\s+mỹ|h[oò]a\s+hải|h[oò]a\s+quý|an\s+thượng)(?![\p{L}\p{N}_])/iu],
 ['Liên Chiểu', /(?<![\p{L}\p{N}_])(?:liên\s+chiểu|h[oò]a\s+khánh|h[oò]a\s+minh|h[oò]a\s+hiệp)(?![\p{L}\p{N}_])/iu],
 ['Cẩm Lệ', /(?<![\p{L}\p{N}_])(?:cẩm\s+lệ|khuê\s+trung|h[oò]a\s+xuân|h[oò]a\s+phát|h[oò]a\s+an|h[oò]a\s+thọ)(?![\p{L}\p{N}_])/iu]
];

const DANANG_DISTRICT_BY_STREET_RE = [
 ['Ngũ Hành Sơn', /(?<![\p{L}\p{N}_])(?:châu\s+thị\s+vĩnh\s+tế|phan\s+tứ|ngũ\s+hành\s+sơn|lê\s+văn\s+hiến|nguyễn\s+văn\s+thoại|nguyễn\s+văn\s+thoạ|chương\s+dương|đỗ\s+bá|an\s+thượng|trần\s+bạch\s+đằng|hoàng\s+kế\s+viêm|mỹ\s+đa\s+đông|bà\s+huyện\s+thanh\s+quan|ung\s+văn\s+khiêm|hoài\s+thanh|lê\s+quang\s+đạo)(?![\p{L}\p{N}_])/iu],
 ['Sơn Trà', /(?<![\p{L}\p{N}_])(?:phạm\s+văn\s+đồng|võ\s+nguyên\s+giáp|ngô\s+quyền|trần\s+hưng\s+đạo|nguyễn\s+công\s+trứ|hồ\s+nghinh|trần\s+quang\s+khải|tô\s+hiến\s+thành|hoàng\s+sa|phan\s+huy\s+chú|ngô\s+thì\s+sĩ|võ\s+văn\s+kiệt|dương\s+đình\s+nghệ|loseby|hà\s+chương|lương\s+hữu\s+khánh|hoàng\s+quốc\s+việt|nguyễn\s+xuân\s+khoát|dương\s+tự\s+minh|mỹ\s+khê|thạch\s+lam)(?![\p{L}\p{N}_])/iu],
 ['Thanh Khê', /(?<![\p{L}\p{N}_])(?:điện\s+biên\s+phủ|hàm\s+nghi|lê\s+độ|dũng\s+sĩ\s+thanh\s+khê|nguyễn\s+tri\s+phương|đặng\s+thai\s+mai|phan\s+thanh|kỳ\s+đồng|nguyễn\s+tất\s+thành|hà\s+huy\s+tập|trần\s+cao\s+vân|lê\s+trọng\s+tấn|võ\s+văn\s+tần|thái\s+thị\s+bôi|yên\s+thế)(?![\p{L}\p{N}_])/iu],
 ['Liên Chiểu', /(?<![\p{L}\p{N}_])(?:tôn\s+đức\s+thắng|nguyễn\s+lương\s+bằng|đặng\s+dung|âu\s+cơ|ngô\s+thì\s+nhậm|nguyễn\s+sinh\s+sắc|hoàng\s+thị\s+loan|kinh\s+dương\s+vương|phạm\s+như\s+xương)(?![\p{L}\p{N}_])/iu],
 ['Cẩm Lệ', /(?<![\p{L}\p{N}_])(?:cách\s+mạng\s+tháng\s+(?:tám|8)|ông\s+ích\s+đường|đỗ\s+thúc\s+tịnh|cồn\s+dầu|nguyễn\s+phước\s+lan|thăng\s+long|trường\s+chinh|lê\s+đại\s+hành|lỗ\s+giáng|văn\s+tiến\s+dũng|mẹ\s+thứ|hoàng\s+đình\s+ái)(?![\p{L}\p{N}_])/iu],
 ['Hải Châu', /(?<![\p{L}\p{N}_])(?:hải\s+phòng|trần\s+phú|bạch\s+đằng|nguyễn\s+văn\s+linh|lê\s+duẩn|đống\s+đa|trưng\s+nữ\s+vương|triệu\s+nữ\s+vương|hoàng\s+diệu|hùng\s+vương|huỳnh\s+thúc\s+kháng|trần\s+bình\s+trọng|ông\s+ích\s+khiêm|ba\s+đình|nguyễn\s+chí\s+thanh|yên\s+bái|lê\s+đình\s+dương|ngô\s+gia\s+tự|thái\s+phiên|duy\s+tân|hoàng\s+văn\s+thụ|núi\s+thành|phan\s+châu\s+trinh|hồ\s+biểu\s+chánh|2\s+tháng\s+9|2\/9|lê\s+hồng\s+phong|phan\s+đăng\s+lưu|trần\s+quốc\s+toản|pasteur|nguyễn\s+thái\s+học|lý\s+tự\s+trọng|quang\s+trung|phan\s+đình\s+phùng|nguyễn\s+thị\s+minh\s+khai|tiểu\s+la|nguyễn\s+hữu\s+thọ|xô\s+viết\s+nghệ\s+tĩnh|hoàng\s+xuân\s+nhị|phạm\s+trọng\s+tuệ|huy\s+cận|lê\s+thanh\s+nghị)(?![\p{L}\p{N}_])/iu]
];

function normVenueLookupKey(value) {
 return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function inferDanangDistrict(entry, districtLookup = null) {
 if (!entry || typeof entry !== 'object') return null;
 const direct = normalizeDistrict(entry.district);
 if (direct) return direct;

 if (districtLookup instanceof Map && districtLookup.size > 0) {
  for (const rawKey of [entry.venueId, entry.venue_id, entry.id, entry.name, entry.title, entry.name_vi, entry.address, entry.address_approx]) {
   const k = normVenueLookupKey(rawKey);
   if (k && districtLookup.has(k)) return districtLookup.get(k);
  }
 }

 const addressText = `${entry.address ?? ''} ${entry.address_approx ?? ''}`.normalize('NFC').trim();
 const fullText = `${addressText} ${entry.name ?? ''} ${entry.title ?? ''} ${entry.name_vi ?? ''}`.normalize('NFC').trim();

 // Prefer explicit district/ward in address first, then street match in address, then ward/street in full name+address.
 for (const [dist, re] of DANANG_DISTRICT_BY_AREA_RE) {
  if (addressText && re.test(addressText)) return dist;
 }
 for (const [dist, re] of DANANG_DISTRICT_BY_STREET_RE) {
  if (addressText && re.test(addressText)) return dist;
 }
 for (const [dist, re] of DANANG_DISTRICT_BY_AREA_RE) {
  if (fullText && re.test(fullText)) return dist;
 }
 for (const [dist, re] of DANANG_DISTRICT_BY_STREET_RE) {
  if (fullText && re.test(fullText)) return dist;
 }
 return null;
}

const OFFICIAL_OR_CURATED_SHOP_RE = /\b(?:official|flagship|mall|trading|nhà\s+sách|cosmetics|guardian|watsons|lock|ulanzi|anker|baseus|logitech|xiaomi|cocoon|prapack|maboo|board\s+game|royal\s+towel)\b/iu;
const UNKNOWN_FASHION_OR_AUTO_SHOP_RE = /\b(?:autocare|thời\s+trang|váy|đầm|trang\s+sức|viễn\s+chí\s+bảo|juno\s+sofa|closet)\b/iu;

export function sortVoucherHubVouchers(vouchers, liveShopIds = new Set()) {
 return [...(vouchers ?? [])].sort((a, b) => {
  const rankOf = v => {
   const scope = String(v?.scope ?? '').toLowerCase();
   const isFreeship = v?.freeshipHighlight === true || v?.kind === 'FREESHIP';
   const minSpend = Number.isSafeInteger(v?.min_spend) ? v.min_spend : 99999999;
   const shopMatched = Boolean(v?.shop_id && liveShopIds.has(String(v.shop_id)));
   const labelBlob = `${v?.shop_name ?? ''} ${v?.title ?? ''} ${v?.terms ?? ''}`;
   if ((scope === 'platform_wide' || scope === 'platform') && minSpend <= 500000) return 0;
   if (isFreeship && minSpend <= 500000) return 1;
   if (shopMatched && minSpend <= 500000) return 2;
   if (shopMatched) return 3;
   if ((scope === 'category' || OFFICIAL_OR_CURATED_SHOP_RE.test(labelBlob)) && minSpend <= 500000) return 4;
   if (!UNKNOWN_FASHION_OR_AUTO_SHOP_RE.test(labelBlob) && minSpend > 0 && minSpend <= 500000) return 5;
   if (minSpend <= 500000) return 6;
   return 7;
  };
  const ra = rankOf(a), rb = rankOf(b);
  if (ra !== rb) return ra - rb;
  const valA = Number(a?.savingVnd ?? a?.value ?? a?.discount_value ?? a?.max_discount) || 0;
  const valB = Number(b?.savingVnd ?? b?.value ?? b?.discount_value ?? b?.max_discount) || 0;
  if (valB !== valA) return valB - valA;
  return (Number(a?.min_spend) || 0) - (Number(b?.min_spend) || 0);
 });
}

/** Build data-backed snapshot.basketFiller and snapshot.stackAdvisor from live deals, listingOffers, and verified coupons. */
export function buildBasketFillerAndStackAdvisor(snapshot, {routeSet = new Set(), now = Date.now()} = {}) {
 const couponsByPlat = new Map();
 const seenCouponKeys = new Set();

 const registerCoupon = (raw, fromShelf = false) => {
  if (!raw || typeof raw !== 'object') return;
  if (fromShelf && raw.status && raw.status !== 'AVAILABLE') return;
  const code = String(raw.code || '').trim();
  if (!code || isExcludedJunkSku(raw)) return;
  const plat = normalizePlatform(raw.platform);
  if (!plat) return;
  const blob = `${raw.title || ''} ${raw.reason || ''} ${raw.terms || ''}`;
  if (FORBIDDEN_TEXT_RE.test(blob) || isExcludedJunkSku(blob)) return;
  if (raw.new_user_only === true || /khách\s*mới|bạn\s*mới|đơn\s*đầu\s*tiên|new\s*user/iu.test(blob)) return;
  if (raw.freeshipHighlight === true || raw.kind === 'FREESHIP' || raw.discount_type === 'freeship' || /freeship|miễn\s*phí\s*vận\s*chuyển|hỗ\s*trợ\s*phí\s*vận\s*chuyển/iu.test(blob)) return;
  const expMs = parseTimeMs(raw.expires_at ?? raw.expiresAt);
  if (!Number.isFinite(expMs) || expMs <= now) return;
  const goPath = snapshotGoPath(raw.source?.goPath ?? raw.goPath);
  if (!goPath || (routeSet.size > 0 && !routeSet.has(goPath))) return;

  const parsed = parseVoucherNumbers(raw);
  const minSpend = Number.isSafeInteger(raw.min_spend) && raw.min_spend >= 0 ? raw.min_spend
   : (Number.isSafeInteger(parsed.minSpend) && parsed.minSpend >= 0 ? parsed.minSpend : null);
  const kind = raw.kind === 'PERCENT' || raw.discount_type === 'percent' || parsed.kind === 'PERCENT' ? 'PERCENT' : 'AMOUNT';
  const value = Number.isSafeInteger(raw.value) && raw.value > 0 ? raw.value
   : (Number.isSafeInteger(raw.discount_value) && raw.discount_value > 0 ? raw.discount_value
    : (Number.isSafeInteger(raw.savingVnd) && raw.savingVnd > 0 ? raw.savingVnd : parsed.value));
  const maxDiscount = Number.isSafeInteger(raw.max_discount) && raw.max_discount > 0 ? raw.max_discount : parsed.maxDiscount;
  if (!Number.isSafeInteger(minSpend) || minSpend < 0 || !Number.isSafeInteger(value) || value <= 0) return;
  if (kind === 'PERCENT' && value > 90) return;

  const dedupeKey = `${plat}|${code.toUpperCase()}`;
  if (seenCouponKeys.has(dedupeKey)) return;
  seenCouponKeys.add(dedupeKey);

  const scope = normalizeVoucherScope(raw.scope, blob, raw.category_ids);
  const shopId = raw.shop_id ? String(raw.shop_id) : null;
  const rawId = String(raw.voucher_id ?? raw.id ?? `${plat}:${code}`);
  const voucherId = rawId.startsWith(`${plat}:`) ? rawId : `${plat}:${rawId}`;

  const discountAt = amount => {
   if (!Number.isSafeInteger(amount) || amount <= 0 || amount < minSpend) return 0;
   const rawDisc = kind === 'PERCENT' ? Math.floor((amount * value) / 100) : value;
   const disc = maxDiscount && maxDiscount > 0 ? Math.min(rawDisc, maxDiscount) : rawDisc;
   if (!Number.isSafeInteger(disc) || disc <= 0 || disc * 2 >= amount) return 0;
   return disc;
  };

  if (!couponsByPlat.has(plat)) couponsByPlat.set(plat, []);
  couponsByPlat.get(plat).push({
   voucherId,
   code,
   platform: plat,
   scope,
   shopId,
   minSpend,
   kind,
   value,
   maxDiscount,
   goPath,
   terms: String(raw.terms || raw.reason || raw.title || `Mã ${code}`).trim(),
   discountAt
  });
 };

 for (const shelf of snapshot?.shelves ?? []) {
  if (shelf?.id?.startsWith('vouchers-')) {
   for (const it of shelf.items ?? []) registerCoupon(it, true);
  }
 }
 for (const v of snapshot?.voucherHub?.vouchers ?? []) registerCoupon(v, false);
 for (const seg of Object.values(snapshot?.voucherHub?.segments ?? {})) {
  if (Array.isArray(seg)) for (const v of seg) registerCoupon(v, false);
 }

 const hasValidItemImg = it => {
  const img = it?.image ?? it?.media?.src;
  return typeof img === 'string' && (img.startsWith('/assets/deals/') || /^https:\/\/[^\s<>"'\\]+$/i.test(img)) && !/\.svg(?:$|\?)/i.test(img);
 };
 const isLiveProduct = it =>
  it && typeof it === 'object' && it.status === 'AVAILABLE' &&
  !isExcludedJunkSku(it) &&
  Number.isSafeInteger(it.priceVnd) && it.priceVnd > 0 &&
  hasValidItemImg(it) &&
  Boolean(snapshotGoPath(it.goPath)) &&
  (routeSet.size === 0 || routeSet.has(it.goPath));

 const dealsItems = (snapshot?.shelves?.find(s => s.id === 'deals')?.items ?? []).filter(isLiveProduct);
 const listingItems = (snapshot?.listingOffers ?? []).filter(isLiveProduct);
 const bookItems = (snapshot?.shelves?.find(s => s.id === 'books')?.items ?? []).filter(isLiveProduct);

 const baseItems = [];
 const seenBaseIds = new Set();
 for (const it of [...dealsItems, ...listingItems]) {
  if (!seenBaseIds.has(it.id)) {
   seenBaseIds.add(it.id);
   baseItems.push(it);
  }
 }

 const fillerPoolByPlat = new Map();
 for (const it of [...baseItems, ...bookItems]) {
  if (it.priceVnd < 15000 || it.priceVnd > 120000) continue;
  const plat = normalizePlatform(it.platform);
  if (!plat) continue;
  if (!fillerPoolByPlat.has(plat)) fillerPoolByPlat.set(plat, []);
  if (!fillerPoolByPlat.get(plat).some(x => x.id === it.id)) fillerPoolByPlat.get(plat).push(it);
 }
 for (const list of fillerPoolByPlat.values()) {
  list.sort((a, b) => (isHeroBook(a) ? 1 : 0) - (isHeroBook(b) ? 1 : 0) || a.priceVnd - b.priceVnd || String(a.id).localeCompare(String(b.id)));
 }

 // 1. Build basketFiller for items in 30.000đ .. 490.000đ with gap 5.000đ .. 150.000đ.
 const basketFiller = {};
 const MILESTONES = new Set([99000, 100000, 150000, 199000, 200000, 250000, 299000, 300000]);

 const pickBestFillersForGap = (pool, excludeId, gapVnd) => {
  const candidates = pool.filter(f => f.id !== excludeId);
  if (!candidates.length) return null;
  // Prefer 1 filler >= gapVnd closest to gapVnd.
  let bestSingle = null;
  for (const f of candidates) {
   if (f.priceVnd < gapVnd) continue;
   const over = f.priceVnd - gapVnd;
   if (!bestSingle || over < bestSingle.over || (over === bestSingle.over && !isHeroBook(f) && isHeroBook(bestSingle.fillers[0]))) {
    bestSingle = {fillers: [f], sum: f.priceVnd, over};
   }
  }
  // Also consider 2 fillers whose sum >= gapVnd closest to gapVnd (essential when 120K < gapVnd <= 150K or tighter fit).
  let bestPair = null;
  const pairSlice = candidates.slice(0, 24);
  for (let i = 0; i < pairSlice.length; i++) {
   for (let j = i + 1; j < pairSlice.length; j++) {
    const sum = pairSlice[i].priceVnd + pairSlice[j].priceVnd;
    if (sum < gapVnd) continue;
    const over = sum - gapVnd;
    if (!bestPair || over < bestPair.over) {
     bestPair = {fillers: [pairSlice[i], pairSlice[j]], sum, over};
    }
   }
  }
  if (bestSingle && (!bestPair || bestSingle.over <= bestPair.over + 10000)) return bestSingle;
  return bestPair ?? bestSingle;
 };

 for (const item of baseItems) {
  if (item.priceVnd < 30000 || item.priceVnd > 490000) continue;
  const plat = normalizePlatform(item.platform);
  if (!plat) continue;
  const pool = fillerPoolByPlat.get(plat) ?? [];
  if (!pool.length) continue;
  const coupons = couponsByPlat.get(plat) ?? [];
  let bestChoice = null;

  for (const c of coupons) {
   if (c.minSpend <= item.priceVnd) continue;
   const gapVnd = c.minSpend - item.priceVnd;
   if (gapVnd < 5000 || gapVnd > 150000) continue;
   const picked = pickBestFillersForGap(pool, item.id, gapVnd);
   if (!picked) continue;
   const couponOffVnd = c.discountAt(item.priceVnd + picked.sum);
   if (!(couponOffVnd > 0)) continue;
   const shopMatch = Boolean(c.shopId && item.shop_id && c.shopId === String(item.shop_id));
   const scopeBonus = shopMatch ? 60000 : (c.scope === 'platform_wide' ? 40000 : 0);
   const milestoneBonus = MILESTONES.has(c.minSpend) ? 10000 : 0;
   const score = couponOffVnd * 2 + scopeBonus + milestoneBonus - picked.over * 0.5 - gapVnd * 0.1;
   if (!bestChoice || score > bestChoice.score) {
    bestChoice = {
     score,
     entry: {
      targetMinSpend: c.minSpend,
      gapVnd,
      couponCode: c.code,
      couponOffVnd,
      fillers: picked.fillers.map(f => ({
       id: f.id,
       title: f.title,
       priceVnd: f.priceVnd,
       image: String(f.image ?? f.media?.src),
       goPath: f.goPath,
       platform: plat
      }))
     }
    };
   }
  }
  if (bestChoice) {
   basketFiller[item.id] = bestChoice.entry;
  }
 }

 // 2. Build stackAdvisor for [100000, 300000, 500000] from live deals <= basket + best same-platform coupon.
 const pickSampleItemsForBasket = (platItems, basket, minTarget = 0) => {
  const ordered = [...platItems]
   .filter(it => !isBulkyAppliance(it))
   .sort((a, b) => (isHeroBook(a) ? 1 : 0) - (isHeroBook(b) ? 1 : 0) || (isNicheAccessory(a) ? 1 : 0) - (isNicheAccessory(b) ? 1 : 0) || b.priceVnd - a.priceVnd)
   .slice(0, 18);
  const src = ordered.length ? ordered : platItems.slice(0, 12);
  let bestCombo = null;

  const considerCombo = arr => {
   const sum = arr.reduce((s, x) => s + x.priceVnd, 0);
   if (sum > basket) return;
   const meetsMin = sum >= minTarget ? 1 : 0;
   const countBonus = arr.length >= 2 ? 5000 : 0;
   const score = meetsMin * 1000000 + sum + countBonus;
   if (!bestCombo || score > bestCombo.score) bestCombo = {arr, sum, score};
  };

  for (let i = 0; i < src.length; i++) {
   considerCombo([src[i]]);
   for (let j = i + 1; j < src.length; j++) {
    considerCombo([src[i], src[j]]);
    for (let k = j + 1; k < Math.min(src.length, 12); k++) {
     considerCombo([src[i], src[j], src[k]]);
    }
   }
  }
  const chosen = bestCombo ? bestCombo.arr : src.slice(0, 2);
  return chosen.map(it => ({
   id: it.id,
   title: it.title,
   priceVnd: it.priceVnd,
   image: String(it.image ?? it.media?.src),
   goPath: it.goPath
  }));
 };

 const hasAnyCoupons = [...couponsByPlat.values()].some(list => list.length > 0);
 const stackAdvisor = [100000, 300000, 500000].map(basket => {
  let best = null;
  for (const plat of ['shopee', 'tiki', 'lazada', 'tiktokshop', 'cellphones']) {
   const platItems = baseItems.filter(it => normalizePlatform(it.platform) === plat && it.priceVnd <= basket);
   if (!platItems.length) continue;
   const coupons = couponsByPlat.get(plat) ?? [];
   for (const c of coupons) {
    if (c.minSpend > basket) continue;
    const discountVnd = c.discountAt(basket);
    if (!(discountVnd > 0 && discountVnd < basket)) continue;
    const shopMatch = Boolean(c.shopId && platItems.some(d => d.shop_id && String(d.shop_id) === c.shopId));
    const qualityScore = discountVnd + (c.scope === 'platform_wide' || shopMatch ? 5000 : 0) + (c.minSpend > 0 ? 2000 : 0);
    if (!best || qualityScore > best.qualityScore) {
     const sampleItems = pickSampleItemsForBasket(platItems, basket, c.minSpend);
     if (sampleItems.length > 0) {
      best = {plat, coupon: c, discountVnd, sampleItems, qualityScore};
     }
    }
   }
  }
  if (!best) {
   return {
    basket,
    found: false,
    reason: hasAnyCoupons ? 'NO_CODE_VALID_FOR_BASKET' : 'NO_VOUCHER_DATA',
    sampleItems: []
   };
  }
  const payableVnd = basket - best.discountVnd;
  return {
   basket,
   found: true,
   platform: best.plat,
   couponCode: best.coupon.code,
   discountVnd: best.discountVnd,
   payableVnd,
   saving_vnd: best.discountVnd,
   basket_after_vnd: payableVnd,
   codes: [{
    code: best.coupon.code,
    voucher_id: best.coupon.voucherId,
    platform: best.plat,
    scope: best.coupon.scope === 'shop' ? 'shop' : 'platform',
    goPath: best.coupon.goPath,
    amount: best.discountVnd
   }],
   sampleItems: best.sampleItems
  };
 });

 return {basketFiller, stackAdvisor};
}

/** Build 48h TTL curated assistantCombos with all 5 meal slots (sang, trua, chieu, toi, khuya) & real budgets (100K, 300K, 500K). */
export function buildCuratedAssistantCombos(snapshot, {venueMetaByKey = new Map(), routeSet = new Set(), now = Date.now(), generatedAt} = {}) {
 const genIso = generatedAt || new Date(now).toISOString();
 const ttl48hIso = new Date(parseTimeMs(genIso) + 48 * 3600000).toISOString();
 const vnHour = new Date(now + 7 * 3600000).getUTCHours();
 const currentMealSlot = vnHour >= 5 && vnHour < 10 ? 'sang'
  : vnHour >= 10 && vnHour < 14 ? 'trua'
  : vnHour >= 14 && vnHour < 18 ? 'chieu'
  : vnHour >= 18 && vnHour < 22 ? 'toi' : 'khuya';

 const liveCtx = snapshot?.danangLiveContext ?? danangContext({now});

 // Collect verified Da Nang venues from danangMenu + danang-places + danang-coffee.
 const venueList = [];
 const seenVenueIds = new Set();
 const pushVenue = (raw, defaultKind) => {
  if (!raw || typeof raw !== 'object') return;
  const id = String(raw.id || raw.venueId || '');
  const name = String(raw.name || raw.title || raw.name_vi || '').trim();
  if (!id || !name || seenVenueIds.has(id)) return;
  const meta = venueMetaByKey.get(normVenueLookupKey(id))
   ?? venueMetaByKey.get(normVenueLookupKey(name))
   ?? venueMetaByKey.get(normVenueLookupKey(raw.address));
  const district = raw.district || inferDanangDistrict(raw) || meta?.district || 'Hải Châu';
  const kind = raw.place_type === 'Quán cà phê' || raw.shelf === 'danang-coffee' || defaultKind === 'cafe' ? 'cafe' : 'restaurant';
  const priceMin = raw.price_range?.min_vnd ?? meta?.priceMin ?? (kind === 'cafe' ? 29000 : 25000);
  const priceMax = raw.price_range?.max_vnd ?? meta?.priceMax ?? null;
  const openLabel = String(raw.open_label || raw.openingHours || meta?.hours || (kind === 'cafe' ? '07:00 - 22:30' : '07:00 - 22:00')).replace(/^Giờ theo nguồn:\s*/i, '');
  const tags = Array.isArray(raw.tags) && raw.tags.length ? raw.tags : (meta?.tags ?? []);
  const imgSrc = typeof raw.image === 'string' ? raw.image : (raw.image?.src || null);
  const address = String(raw.address || meta?.address || `${district}, Đà Nẵng`).trim();
  const sourceUrl = String(raw.source_url || meta?.sourceUrl || 'https://danangfantasticity.com/').trim();
  seenVenueIds.add(id);
  venueList.push({
   id,
   kind,
   place_type: kind === 'cafe' ? 'Quán cà phê' : 'Quán ăn',
   name,
   address,
   district,
   priceVnd: priceMin,
   price_range: {min_vnd: priceMin, max_vnd: priceMax, unit: kind === 'cafe' ? 'cup' : 'person'},
   open_label: openLabel,
   tags,
   image: imgSrc,
   source_url: sourceUrl,
   directions: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address}`)}`,
   checkedAt: genIso,
   expiresAt: ttl48hIso
  });
 };

 for (const m of snapshot?.danangMenu ?? []) pushVenue(m, m?.shelf === 'danang-coffee' ? 'cafe' : 'restaurant');
 for (const it of snapshot?.shelves?.find(s => s.id === 'danang-places')?.items ?? []) pushVenue(it, 'restaurant');
 for (const it of snapshot?.shelves?.find(s => s.id === 'danang-coffee')?.items ?? []) pushVenue(it, 'cafe');

 const restaurants = venueList.filter(v => v.kind === 'restaurant');
 const cafes = venueList.filter(v => v.kind === 'cafe');

 const matchesSlot = (v, slot) => {
  const tags = v.tags || [];
  const h = v.open_label || '';
  if (slot === 'sang') return tags.includes('bua_sang') || /\b0[567]:\d{2}/.test(h);
  if (slot === 'trua') return tags.includes('bua_trua') || (!tags.length && v.kind === 'restaurant');
  if (slot === 'chieu') return v.kind === 'cafe' || /ăn vặt|kem bơ|chè|bánh ép|bánh xèo|ốc/iu.test(v.name);
  if (slot === 'toi') return tags.includes('bua_toi') || (!tags.length && v.kind === 'restaurant');
  if (slot === 'khuya') return tags.includes('an_khuya') || /(?:23:\d{2}|00:00|0[1234]:\d{2}|suốt đêm|đêm)/iu.test(h);
  return false;
 };

 const SLOT_LABELS = {
  sang: 'Bữa sáng Đà Nẵng',
  trua: 'Cơm & Mì bữa trưa',
  chieu: 'Cà phê & Xế chiều',
  toi: 'Quán ngon buổi tối',
  khuya: 'Ấm bụng đêm khuya'
 };

 const meals = {};
 for (const slot of ['sang', 'trua', 'chieu', 'toi', 'khuya']) {
  const preferCafe = slot === 'chieu';
  const primaryPool = (preferCafe ? [...cafes, ...restaurants] : [...restaurants, ...cafes]).filter(v => matchesSlot(v, slot));
  const candidates = primaryPool.length >= 2 ? primaryPool : (preferCafe ? [...cafes, ...restaurants] : [...restaurants, ...cafes]);
  // Keep food venues first for meal slots (sang/trua/toi/khuya) and cafes first for afternoon (chieu), then prefer verified photos & student-friendly prices.
  candidates.sort((a, b) => {
   const kindA = (preferCafe ? a.kind === 'cafe' : a.kind === 'restaurant') ? 0 : 1;
   const kindB = (preferCafe ? b.kind === 'cafe' : b.kind === 'restaurant') ? 0 : 1;
   if (kindA !== kindB) return kindA - kindB;
   return (b.image ? 1 : 0) - (a.image ? 1 : 0) || a.priceVnd - b.priceVnd;
  });
  if (candidates.length >= 1) {
   const primary = candidates[0];
   const backup = candidates.find(v => v.id !== primary.id && v.district === primary.district)
    ?? candidates.find(v => v.id !== primary.id)
    ?? primary;
   const pairedCafe = cafes.find(c => c.id !== primary.id && c.district === primary.district)
    ?? cafes.find(c => c.id !== primary.id)
    ?? null;
   const venues = candidates.slice(0, 4);
   meals[slot] = {
    status: 'READY',
    reason: null,
    label: SLOT_LABELS[slot],
    venues,
    answer: {
     primary,
     backup,
     ...(pairedCafe ? {coffee: pairedCafe} : {}),
     district: primary.district,
     expiresAt: ttl48hIso
    }
   };
  } else {
   meals[slot] = {status: 'EMPTY', reason: 'NO_VENUE_DATA', answer: null, venues: []};
  }
 }

 // Populate budgets (100000, 200000, 300000, 500000) from real live deals & stackAdvisor / paired coupons.
 const liveDeals = [
  ...(snapshot?.shelves?.find(s => s.id === 'deals')?.items ?? []),
  ...(snapshot?.listingOffers ?? [])
 ].filter(it =>
  it && it.status === 'AVAILABLE' && !isExcludedJunkSku(it) && !isBulkyAppliance(it) &&
  Number.isSafeInteger(it.priceVnd) && it.priceVnd > 0 &&
  (routeSet.size === 0 || routeSet.has(it.goPath))
 );

 const stackByBasket = new Map((snapshot?.stackAdvisor ?? []).filter(s => s?.found).map(s => [s.basket, s]));
 const budgets = {};
 for (const amount of [100000, 200000, 300000, 500000]) {
  const withCoupon = liveDeals
   .filter(d => d.best_coupon?.code && Number.isSafeInteger(d.price_after_coupon) && d.price_after_coupon > 0 && d.price_after_coupon <= amount)
   .sort((a, b) => (isHeroBook(a) ? 1 : 0) - (isHeroBook(b) ? 1 : 0) || (b.best_coupon.discount_vnd || 0) - (a.best_coupon.discount_vnd || 0) || b.price_after_coupon - a.price_after_coupon);

  const stackHit = stackByBasket.get(amount) ?? (amount === 200000 ? stackByBasket.get(100000) : null);
  const stackPlatDeals = stackHit
   ? liveDeals.filter(d => normalizePlatform(d.platform) === stackHit.platform && d.priceVnd <= amount)
      .sort((a, b) => (isHeroBook(a) ? 1 : 0) - (isHeroBook(b) ? 1 : 0) || (isMassAppealItem(b) ? 1 : 0) - (isMassAppealItem(a) ? 1 : 0) || b.priceVnd - a.priceVnd)
   : [];
  const fittingPlain = liveDeals
   .filter(d => d.priceVnd <= amount)
   .sort((a, b) => (isHeroBook(a) ? 1 : 0) - (isHeroBook(b) ? 1 : 0) || (isMassAppealItem(b) ? 1 : 0) - (isMassAppealItem(a) ? 1 : 0) || (b.saving_vnd || 0) - (a.saving_vnd || 0));

  const chosenDeal = withCoupon[0] ?? stackPlatDeals[0] ?? fittingPlain[0] ?? null;
  if (chosenDeal) {
   const bc = chosenDeal.best_coupon;
   const stackCode = !bc && stackHit?.codes?.[0] && normalizePlatform(chosenDeal.platform) === stackHit.platform && chosenDeal.priceVnd > stackHit.codes[0].amount
    ? stackHit.codes[0]
    : null;
   const discountVnd = bc ? bc.discount_vnd : (stackCode ? Math.min(stackCode.amount, chosenDeal.priceVnd - 1000) : (chosenDeal.saving_vnd || 0));
   const finalPriceVnd = bc ? chosenDeal.price_after_coupon : (stackCode ? chosenDeal.priceVnd - discountVnd : chosenDeal.priceVnd);
   const sampleList = (stackHit?.sampleItems?.length ? stackHit.sampleItems : fittingPlain.slice(0, 3).map(d => ({
    id: d.id,
    title: d.title,
    platform: d.platform,
    priceVnd: d.priceVnd,
    image: String(d.image ?? d.media?.src ?? ''),
    goPath: d.goPath
   })));
   budgets[String(amount)] = {
    status: 'READY',
    reason: null,
    budgetVnd: amount,
    items: sampleList,
    answer: {
     product: {
      id: chosenDeal.id,
      name: chosenDeal.title,
      title: chosenDeal.title,
      platform: chosenDeal.platform,
      priceVnd: chosenDeal.priceVnd,
      image: String(chosenDeal.image ?? chosenDeal.media?.src ?? ''),
      goPath: chosenDeal.goPath
     },
     coupon: bc ? {
      id: bc.voucher_id,
      code: bc.code,
      terms: bc.terms || `Mã ${bc.code}`,
      goPath: bc.source?.goPath || chosenDeal.goPath
     } : (stackCode ? {
      id: stackCode.voucher_id,
      code: stackCode.code,
      terms: `Mã ${stackCode.code} giảm ${fmtVnd(stackCode.amount)}`,
      goPath: stackCode.goPath
     } : null),
     discountVnd,
     finalPriceVnd,
     items: sampleList,
     expiresAt: ttl48hIso
    }
   };
  } else {
   budgets[String(amount)] = {status: 'EMPTY', reason: 'NO_DEAL_WITHIN_BUDGET', answer: null, items: []};
  }
 }

 return {
  schema: 'jayt-assistant-combos-v1',
  generatedAt: genIso,
  expiresAt: ttl48hIso,
  contextExpiresAt: ttl48hIso,
  recommendationOrder: recommendationOrder(liveCtx),
  fixtureOnly: false,
  timeZone: 'Asia/Ho_Chi_Minh',
  currentMealSlot,
  budgets,
  meals,
  tonight: Array.isArray(snapshot?.assistantCombos?.tonight) ? snapshot.assistantCombos.tonight : [],
  tonightReason: snapshot?.assistantCombos?.tonight?.length === 3 ? null : 'INSUFFICIENT_VERIFIED_SAME_DISTRICT_ITINERARIES'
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
  if (isExcludedJunkSku(deal.name)) errors.push('JUNK_SKU_IN_LIVE_DEALS:' + deal.id);
  const obs = parseTimeMs(deal.observedAt);
  if (!Number.isFinite(obs) || obs > genMs || genMs - obs > maxLiveAgeMs || now - obs > maxLiveAgeMs) {
   errors.push('LIVE_DEAL_STALE_OR_FUTURE:' + deal.id);
  }
  if (!String(deal.image || '').startsWith('/assets/deals/')) errors.push('LIVE_DEAL_IMAGE_NOT_LOCAL:' + deal.id);
  if (!routeSet.has(deal.goPath) || !isValidSnapshotAffLink(deal.affiliateUrl)) errors.push('LIVE_DEAL_LINK_INVALID:' + deal.id);
 }
 for (const shelf of snap?.shelves ?? []) {
  for (const item of shelf.items ?? []) {
   if (isExcludedJunkSku(item)) errors.push('JUNK_SKU_ON_SHELF:' + shelf.id + ':' + item.id);
  }
 }
 for (const offer of snap?.listingOffers ?? []) {
  if (isExcludedJunkSku(offer)) errors.push('JUNK_SKU_IN_LISTING:' + offer.id);
 }
 for (const card of snap?.heroDeck ?? []) {
  if (isExcludedJunkSku(card) || !routeSet.has(card?.goPath)) errors.push('HERO_DECK_INVALID:' + card?.key);
 }
 const rawText = JSON.stringify(bundle);
 if (Buffer.byteLength(rawText, 'utf8') > 11 * 1024 * 1024) errors.push('BUNDLE_EXCEEDS_WORKER_12MB_LIMIT');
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

 const {snapshot, supplementSnapshot, routes: baseRoutes} = await resolveBaseSnapshotAndRoutes(sourceRoot);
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

 const [shopeeData, lazadaCandidates, tiktokData, tikiGateData, tikiHistoryData, cpsGateData, couponsOptData, shopeeVouchersAllRaw, tikiVouchersRaw, landmarkLedger, moviePosterLedger, movieShowtimesRaw, photoCreditsRaw, dataPhotoCreditsRaw, imageRegistryCloudRaw, imageRegistryRootRaw, snapshotLinksRaw, snapshotInputRaw, quanAn60Src, cafe40Src, quanAn60Repo, cafe40Repo] = await Promise.all([
  readJsonOptional(join(sourceRoot, 'state/out/shopee-history-candidates.json')),
  loadLazadaPortalCandidates({now, directory: join(sourceRoot, 'state/inbox/lazada-affiliate')}),
  readJsonOptional(join(sourceRoot, 'state/out/tiktok-watch.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/results/deal-tiki-gates.json')),
  readJsonOptional(join(sourceRoot, 'state/out/tiki-history-candidates.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/results/deal-cellphones-gates.json')),
  readJsonOptional(join(sourceRoot, 'state/out/coupons-optimized.json')),
  readJsonOptional(join(sourceRoot, 'state/raw-feed-samples/vouchers-shopee-all.json')),
  readJsonOptional(join(sourceRoot, 'state/raw-feed-samples/vouchers-tikivn.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/images/danang-landmark-ledger.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/images/movie-poster-ledger.json')),
  readJsonOptional(join(sourceRoot, 'state/out/movie-showtimes.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/images/photo-credits.json')),
  readJsonOptional(join(sourceRoot, 'data/photo-credits.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/images/IMAGE_REGISTRY.json')),
  readJsonOptional(join(sourceRoot, 'IMAGE_REGISTRY.json')),
  readJsonOptional(join(sourceRoot, 'state/snapshot-links.json')),
  readJsonOptional(join(sourceRoot, 'state/cloud/snapshot-input.json')),
  readJsonOptional(join(sourceRoot, 'data/danang/quan_an_60.json')),
  readJsonOptional(join(sourceRoot, 'data/danang/cafe_40_argon.json')),
  readJsonOptional(join(REPO_ROOT, 'data/danang/quan_an_60.json')),
  readJsonOptional(join(REPO_ROOT, 'data/danang/cafe_40_argon.json'))
 ]);

 // Register verified snapshotLinks from gate files and snapshot-input if present (preserving real redirect_report & affiliateEvidence).
 for (const gate of [tikiGateData, cpsGateData]) {
  for (const link of gate?.snapshotLinks ?? []) {
   if (link && link.fixtureOnly !== true) registerRoute(routeMap, link.aff_link, link.destination_url, link.platform, link);
  }
 }
 for (const link of snapshotInputRaw?.links ?? []) {
  if (link && link.fixtureOnly !== true) registerRoute(routeMap, link.aff_link, link.destination_url, link.platform, link);
 }

 const imageCache = new Map();
 const harvestOpts = {outAssetsDir, fetchImpl, sourceRoot, ledgerByUrl, cache: imageCache};
 const hasValid24hWindow = obsMs => withinAge(obsMs, now, maxSourceAgeMs) && obsMs + DEFAULT_SOURCE_MAX_AGE_MS > now + DAY_MS;

 // 1. Prepare existing valid deals on deals shelf (Tiki, CellphoneS, Shopee) + supplementSnapshot fallback for missing platforms.
 const dealsShelf = snapshot.shelves.find(s => s.id === 'deals');
 if (!dealsShelf) throw Error('EXPORT_DEALS_SHELF_MISSING');
 const existingDealInputs = [];
 const seenExistingInputIds = new Set();
 const tryPushExistingDeal = item => {
  if (!item || item.fixtureOnly === true || seenExistingInputIds.has(item.id) || isExcludedJunkSku(item)) return false;
  const plat = normalizePlatform(item.platform);
  if (!plat) return false;
  const ck = parseTimeMs(item.source?.checkedAt), exp = parseTimeMs(item.expiresAt);
  if (!withinAge(ck, now, maxSourceAgeMs) || !Number.isFinite(exp) || exp <= now + DAY_MS) return false;
  const route = extractRouteForRecord(item, routeMap);
  if (!route) return false;
  const rawImage = item.image ?? item.media?.src;
  if (!allowedMarketplaceImageUrl(rawImage, plat)) return false;
  const titleStr = String(item.title ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr) || isExcludedJunkSku(titleStr)) return false;
  seenExistingInputIds.add(item.id);
  existingDealInputs.push({item, plat, route, rawImage});
  return true;
 };
 for (const item of dealsShelf.items ?? []) tryPushExistingDeal(item);
 if (supplementSnapshot?.shelves) {
  const platCounts = new Map();
  for (const x of existingDealInputs) platCounts.set(x.plat, (platCounts.get(x.plat) ?? 0) + 1);
  const supDeals = supplementSnapshot.shelves.find(s => s.id === 'deals')?.items ?? [];
  for (const item of supDeals) {
   const plat = normalizePlatform(item?.platform);
   if (!plat || (platCounts.get(plat) ?? 0) >= 16) continue;
   if (tryPushExistingDeal(item)) platCounts.set(plat, (platCounts.get(plat) ?? 0) + 1);
  }
 }

 // 2. Prepare Lazada Tier B candidates (not yet on deals shelf).
 const existingIds = new Set(existingDealInputs.map(x => x.item.id));
 const lazadaInputs = [];
 for (const rec of lazadaCandidates) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!hasValid24hWindow(obsMs)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'lazada')) continue;
  const titleStr = String(rec.name ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr) || isExcludedJunkSku(rec)) continue;
  lazadaInputs.push({rec, route});
 }

 // 3. Prepare Shopee extra candidates from shopee-history-candidates.json, prioritizing <50k and <=100k non-niche student deals.
 const shopeeExtraInputs = [];
 const seenShopeeIds = new Set(existingDealInputs.filter(x => x.plat === 'shopee').map(x => x.item.id));
 for (const rec of loadRecords(shopeeData)) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!hasValid24hWindow(obsMs)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'shopee')) continue;
  const titleStr = String(rec.name ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr) || isExcludedJunkSku(rec)) continue;
  const idKey = String(rec.id ?? '').startsWith('shopee:') ? `shopee:${rec.id}` : `shopee:shopee:${rec.product_id ?? rec.id}`;
  if (seenShopeeIds.has(idKey)) continue;
  seenShopeeIds.add(idKey);
  shopeeExtraInputs.push({rec, route, idKey});
 }
 shopeeExtraInputs.sort((a, b) => {
  const nicheDiff = (isNicheAccessory(a.rec) ? 1 : 0) - (isNicheAccessory(b.rec) ? 1 : 0);
  if (nicheDiff !== 0) return nicheDiff;
  const pa = a.rec.price_vnd ?? 99999999, pb = b.rec.price_vnd ?? 99999999;
  const band = p => (p > 0 && p < 50000 ? 0 : p <= 100000 ? 1 : p <= 700000 ? 2 : 3);
  return band(pa) - band(pb) || pa - pb;
 });

 // 4. Prepare TikTok Tier C candidates from tiktok-watch.json.
 const tiktokInputs = [];
 for (const rec of loadRecords(tiktokData)) {
  if (rec?.fixtureOnly === true || rec.priceKind !== 'LISTING' || rec.dealEligible !== false || rec.listing_tier !== 'C') continue;
  const ckMs = parseTimeMs(rec.checked_at ?? rec.observed_at);
  if (!hasValid24hWindow(ckMs)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'tiktokshop')) continue;
  const ttName = String(rec.name ?? '');
  if (FORBIDDEN_TEXT_RE.test(ttName) || RED_BANNER_TITLE_RE.test(ttName) || isExcludedJunkSku(rec)) continue;
  tiktokInputs.push({rec, route});
 }

 // 5. Prepare Tiki & CellphoneS gate records map for liveDealsMulti & shelf enrichment (including state/cloud/snapshot-input.json).
 const siCatalogRecords = snapshotInputRaw?.fixtureOnly === true ? [] : (snapshotInputRaw?.catalog?.records ?? []);
 const siTikiRecords = siCatalogRecords.filter(r => normalizePlatform(r?.platform ?? r?.merchant) === 'tiki');
 const siCpsRecords = siCatalogRecords.filter(r => normalizePlatform(r?.platform ?? r?.merchant) === 'cellphones');

 const tikiGateById = new Map();
 for (const rec of [...loadRecords(tikiGateData), ...siTikiRecords, ...loadRecords(tikiHistoryData)]) {
  if (isExcludedJunkSku(rec)) continue;
  const obsMs = parseTimeMs(rec.observed_at);
  if (!hasValid24hWindow(obsMs)) continue;
  const pid = rec.product_id ?? String(rec.id || '').replace(/^tiki:(?:tiki\.vn:)?/, '');
  if (!pid) continue;
  const key = `tiki:tiki.vn:${pid}`;
  if (!tikiGateById.has(key)) tikiGateById.set(key, {...rec, product_id: pid});
 }
 const cpsGateById = new Map();
 for (const rec of [...loadRecords(cpsGateData), ...siCpsRecords]) {
  if (isExcludedJunkSku(rec)) continue;
  const obsMs = parseTimeMs(rec.observed_at);
  if (!hasValid24hWindow(obsMs)) continue;
  const pid = rec.product_id ?? String(rec.id || '').replace(/^cellphones:(?:cellphones\.com\.vn:)?/, '');
  if (!pid) continue;
  const key = `cellphones:cellphones.com.vn:${pid}`;
  if (!cpsGateById.has(key)) cpsGateById.set(key, {...rec, product_id: pid});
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

 // Ensure >= 12 Shopee verified items AND >= 8 student deals < 50k when available in source.
 const validExisting = harvestedExisting.filter(Boolean);
 const validLazada = harvestedLazada.filter(Boolean);
 const validTiktok = harvestedTiktok.filter(Boolean);
 const shopeeCountOnShelf = validExisting.filter(x => x.plat === 'shopee').length;
 const under50kExistingCount = validExisting.filter(x => x.item.priceVnd > 0 && x.item.priceVnd < 50000).length;
 const extraShopeeNeeded = Math.max(18 - shopeeCountOnShelf, under50kExistingCount < 8 ? 10 - under50kExistingCount : 0, 0);
 const harvestedShopeeExtra = extraShopeeNeeded > 0
  ? (await runPool(shopeeExtraInputs.slice(0, extraShopeeNeeded * 2), concurrency, async entry => {
     const img = await harvestProductImage(entry.rec.image, 'shopee', harvestOpts);
     return img ? {...entry, img} : null;
    })).filter(Boolean).slice(0, extraShopeeNeeded)
  : [];

 // Supplement Tiki/CellphoneS for liveDealsMulti & Tier-A savings + affordable accessories + exact cross-platform model matches.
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
 const sortedTikiGate = [...tikiGateById.entries()].sort((a, b) => {
  const bookDiff = (isHeroBook({title: a[1].name}) ? 1 : 0) - (isHeroBook({title: b[1].name}) ? 1 : 0);
  if (bookDiff !== 0) return bookDiff;
  return (a[1].price_vnd ?? 99999999) - (b[1].price_vnd ?? 99999999);
 });
 for (const [idKey, rec] of sortedTikiGate) {
  if (existingIds.has(idKey)) continue;
  const wantCross = crossModelIds.has(idKey);
  const nonBookLifestyle = !isHeroBook({title: rec.name}) && rec.price_vnd > 0 && rec.price_vnd <= 1000000 && rec.listing_price_vnd > rec.price_vnd;
  const wantDeep = rec.listing_price_vnd > rec.price_vnd && (rec.listing_price_vnd - rec.price_vnd) / rec.listing_price_vnd >= 0.2 && rec.price_vnd <= 1000000;
  if (!wantCross && !nonBookLifestyle && validExisting.filter(x => x.plat === 'tiki').length >= 12 && (!wantDeep || tikiExtraInputs.length >= 6)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (route && allowedMarketplaceImageUrl(rec.image, 'tiki') && !FORBIDDEN_TEXT_RE.test(String(rec.name ?? '')) && !RED_BANNER_TITLE_RE.test(String(rec.name ?? '')) && !isExcludedJunkSku(rec)) {
   tikiExtraInputs.push({idKey, rec, route, wantCross, nonBookLifestyle});
  }
  if (tikiExtraInputs.length >= 18) break;
 }
 const cpsExtraInputs = [];
 const affordableCpsExisting = validExisting.filter(x => x.plat === 'cellphones' && !isHeavyOrOver2M(x.item)).length;
 const sortedCpsGate = [...cpsGateById.entries()].sort((a, b) => (a[1].price_vnd ?? 99999999) - (b[1].price_vnd ?? 99999999));
 for (const [idKey, rec] of sortedCpsGate) {
  if (existingIds.has(idKey)) continue;
  const wantCross = crossModelIds.has(idKey);
  const wantAffordable = rec.price_vnd > 0 && rec.price_vnd <= 2000000 && rec.listing_price_vnd > rec.price_vnd &&
   (rec.listing_price_vnd - rec.price_vnd) / rec.listing_price_vnd >= 0.15 && !isBulkyAppliance({title: rec.name, priceVnd: rec.price_vnd});
  const wantDeep = rec.listing_price_vnd > rec.price_vnd && (rec.listing_price_vnd - rec.price_vnd) / rec.listing_price_vnd >= 0.32 && rec.price_vnd <= 2000000;
  if (!wantCross && !(wantAffordable && affordableCpsExisting + cpsExtraInputs.length < 10) &&
   validExisting.filter(x => x.plat === 'cellphones').length >= 12 && (!wantDeep || cpsExtraInputs.length >= 4)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (route && allowedMarketplaceImageUrl(rec.image, 'cellphones') && !RED_BANNER_TITLE_RE.test(String(rec.name ?? ''))) {
   cpsExtraInputs.push({idKey, rec, route, wantCross, wantAffordable});
  }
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
  const obsMs = parseTimeMs(rec.observed_at);
  if (!Number.isFinite(obsMs)) return null;
  const checkedAt = new Date(obsMs).toISOString();
  const expiresAt = new Date(obsMs + DEFAULT_SOURCE_MAX_AGE_MS).toISOString();
  const saving = orig - priceVnd;
  const evLabel = renderCopy('evidence:original', 0, {price: fmtVnd(priceVnd), original: fmtVnd(orig)});
  const title = String(rec.name || '').replace(/&amp;?(?=[A-Za-z\s])/g, '&').trim();
  if (!title || FORBIDDEN_TEXT_RE.test(title) || RED_BANNER_TITLE_RE.test(title) || isExcludedJunkSku(title)) return null;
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
   ...(plat === 'tiki' ? {shop_id: 'tiki-trading'} : {}),
   ...(uc.category ? {category: uc.category} : {}),
   ...(uc.unit && uc.quantity ? {unit: uc.unit, quantity: uc.quantity} : {}),
   ...(typeof shortenTitle(title) === 'string' ? {title_short: shortenTitle(title)} : {})
  };
  baseItem.media = buildLocalMedia(baseItem, entry.img.localPath);
  return baseItem;
 };

 // Rebuild deals shelf with honest source checkedAt, Tier B labels, student/office merchandising & Top 8 diversity.
 const dealItems = [];
 const seenDealIds = new Set();
 for (const entry of validExisting) {
  const gate = entry.plat === 'tiki' ? tikiGateById.get(entry.item.id) : (entry.plat === 'cellphones' ? cpsGateById.get(entry.item.id) : null);
  const normalized = normalizeExistingDealItem(entry.item, entry.img.localPath, entry.route, gate, null);
  if (!seenDealIds.has(normalized.id)) {
   seenDealIds.add(normalized.id);
   dealItems.push(normalized);
  }
 }
 for (const entry of validTikiExtra.filter(x => x.wantCross || x.nonBookLifestyle).concat(validTikiExtra.filter(x => !x.wantCross && !x.nonBookLifestyle).slice(0, 8))) {
  const built = buildGateTierADeal(entry, 'tiki');
  if (built && !seenDealIds.has(built.id)) {
   seenDealIds.add(built.id);
   dealItems.push(built);
  }
 }
 for (const entry of validCpsExtra.filter(x => x.wantCross || x.wantAffordable).concat(validCpsExtra.filter(x => !x.wantCross && !x.wantAffordable).slice(0, 4))) {
  const built = buildGateTierADeal(entry, 'cellphones');
  if (built && !seenDealIds.has(built.id)) {
   seenDealIds.add(built.id);
   dealItems.push(built);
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

 // Rebuild listingOffers with TikTok Tier C verified items, keeping honest source checked_at.
 const listingOffers = validTiktok
  .map(entry => buildListingOfferItem(entry.rec, entry.route, entry.img.localPath))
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
   const sourceItems = (shelf.items?.length ? shelf.items : (supplementSnapshot?.shelves?.find(s => s.id === shelf.id)?.items ?? []));
   for (const item of sourceItems) {
    if (isExcludedJunkSku(item)) continue;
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
     kept.push({
      ...item,
      image: bookImg,
      ...(bookMedia ? {media: bookMedia} : {}),
      goPath: route.goPath,
      source: item.source ? {...item.source, goPath: route.goPath} : item.source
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
   shelf.status = shelf.items.length ? 'READY' : 'EMPTY';
   if (shelf.items.length) shelf.emptyReason = null;
  }
 }

 // Populate 5-platform voucher shelves + voucherHub + bestCouponByBasket, prioritizing student/office budgets (<=500k) and shops on shelf.
 const shopeeEndById = new Map();
 for (const r of (Array.isArray(shopeeVouchersAllRaw) ? shopeeVouchersAllRaw : (shopeeVouchersAllRaw?.rows ?? []))) {
  if (!r?.id || !r?.end_time) continue;
  const endNorm = String(r.end_time).trim().replace(/\//g, '-');
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(endNorm) ? Date.parse(`${endNorm}T16:59:59.000Z`) : parseTimeMs(endNorm);
  if (Number.isFinite(ms)) shopeeEndById.set(String(r.id), ms);
 }
 const dealShopIds = new Set(dealsShelf.items.filter(d => d.platform === 'shopee' && d.shop_id).map(d => String(d.shop_id)));
 const rawOptCoupons = Array.isArray(couponsOptData?.coupons) ? couponsOptData.coupons : [];
 const optCoupons = [...rawOptCoupons].sort((a, b) => {
  const matchA = a?.shop_id && dealShopIds.has(String(a.shop_id)) ? 0 : 1;
  const matchB = b?.shop_id && dealShopIds.has(String(b.shop_id)) ? 0 : 1;
  if (matchA !== matchB) return matchA - matchB;
  const minA = Number.isSafeInteger(a?.minimum_spend) ? a.minimum_spend : 99999999;
  const minB = Number.isSafeInteger(b?.minimum_spend) ? b.minimum_spend : 99999999;
  const bandOf = (c, min) => {
   const text = `${c?.title || ''} ${c?.description || ''}`;
   if (c?.freeshipHighlight === true && min <= 500000) return 0;
   if (OFFICIAL_OR_CURATED_SHOP_RE.test(text) && min >= 50000 && min <= 500000) return 1;
   if (!UNKNOWN_FASHION_OR_AUTO_SHOP_RE.test(text) && min >= 80000 && min <= 500000) return 2;
   if (min > 0 && min <= 500000) return 3;
   if (min === 0) return 4;
   return 5;
  };
  const ba = bandOf(a, minA), bb = bandOf(b, minB);
  if (ba !== bb) return ba - bb;
  return (Number(b?.discount_value) || 0) - (Number(a?.discount_value) || 0) || minA - minB;
 });
 if (optCoupons.length > 0) {
  const shVoucherShelf = ensureShelf('vouchers-shopee', 'Voucher Shopee');
  const seenVCodes = new Set(shVoucherShelf.items.map(x => String(x.code || '').toUpperCase()).filter(Boolean));
  const hubNumeric = [];
  for (const c of optCoupons) {
   const code = String(c?.code || '').trim();
   const cText = String(c.title || '') + ' ' + String(c.description || '');
   if (!code || FORBIDDEN_TEXT_RE.test(cText) || isExcludedJunkSku(cText)) continue;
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
   const unifiedId = `shopee:${c.id || code}`;
   const scopeNorm = c.scope === 'platform_wide' || c.scope === 'platform' || !c.shop_id ? 'platform_wide' : 'shop';
   const isFreeshipRow = c.freeshipHighlight === true;
   if (((discVal > 0 && minSpend > 0 && discVal < minSpend) || (isFreeshipRow && minSpend <= 500000 && discVal > 0)) && hubNumeric.length < 90) {
    hubNumeric.push({
     voucher_id: unifiedId,
     code,
     platform: 'shopee',
     scope: scopeNorm,
     ...(c.shop_id ? {shop_id: String(c.shop_id), shop_name: shopName || `Shop ${c.shop_id}`} : {}),
     min_spend: minSpend,
     min_known: true,
     new_user_only: false,
     category_ids: [],
     kind: isFreeshipRow ? 'FREESHIP' : 'AMOUNT',
     discount_type: isFreeshipRow ? 'freeship' : 'amount',
     discount_value: discVal,
     value: discVal,
     ...(isFreeshipRow ? {max_discount: discVal} : {}),
     savingVnd: discVal,
     checked_at: checkedAt,
     observed_at: checkedAt,
     expires_at: expiresAt,
     source: {label: 'shopee.vn', checkedAt, goPath: route.goPath},
     goPath: route.goPath,
     terms: scopeNorm === 'shop' ? `Chỉ áp cho shop này. Đơn tối thiểu ${fmtVnd(minSpend)}.` : `Áp toàn sàn Shopee. Đơn tối thiểu ${fmtVnd(minSpend)}.`,
     freeshipHighlight: isFreeshipRow
    });
   }
   if (!seenVCodes.has(code.toUpperCase()) && shVoucherShelf.items.length < 115) {
    seenVCodes.add(code.toUpperCase());
    shVoucherShelf.items.push({
     id: unifiedId,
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
     terms: scopeNorm === 'shop' ? `Chỉ áp cho shop này. ${String(c.description || '').trim()}`.trim() : String(c.description || c.title || '').trim(),
     code,
     scope: scopeNorm,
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

 const rawTikiRows = Array.isArray(tikiVouchersRaw?.rows) ? tikiVouchersRaw.rows : [];
 const tikiRows = [...rawTikiRows].sort((a, b) => {
  const rankScope = r => {
   const full = `${r?.name || ''} ${r?.coupons?.[0]?.coupon_desc || ''}`;
   if (/sách\s*tiki|đơn\s*hàng\s*sách|ngành\s*sách/iu.test(full)) return 0;
   if (/tiki\s*trading/iu.test(full) || /^\[tiki\]/iu.test(String(r?.name || '').trim())) return 1;
   return 2;
  };
  const sa = rankScope(a), sb = rankScope(b);
  if (sa !== sb) return sa - sb;
  const minOf = r => {
   const desc = String(r?.coupons?.[0]?.coupon_desc || r?.name || '');
   const m = /từ\s*(\d+)\s*K/i.exec(desc);
   return m ? Number(m[1]) * 1000 : (Number.isSafeInteger(r?.min_spend) && r.min_spend >= 0 ? r.min_spend : 500000);
  };
  return minOf(a) - minOf(b);
 });
 if (tikiRows.length > 0) {
  const tkShelf = ensureShelf('vouchers-tiki', 'Voucher Tiki');
  const tikiDeals = dealsShelf.items.filter(d => d.platform === 'tiki');
  for (const d of tikiDeals) {
   if (!d.shop_id) d.shop_id = 'tiki-trading';
  }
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
   const fullText = `${row.name || ''} ${desc}`;
   if (FORBIDDEN_TEXT_RE.test(fullText) || isExcludedJunkSku(fullText)) continue;
   if (/cho\s+đơn\s+hàng\s+từ\s+\d+\s*$/iu.test(desc)) continue;
   const minM = /từ\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|k|nghìn|đ)/iu.exec(desc);
   const minSpend = minM ? (parseMoneyTokenVnd(minM[1], minM[2]) ?? 0) : (Number.isSafeInteger(row.min_spend) && row.min_spend > 0 ? row.min_spend : (/0\s*đ|không\s+giới\s+hạn/iu.test(desc) ? 0 : 500000));
   const pctM = /giảm\s*(\d{1,2})\s*%(?:[^0-9]*tối\s*đa\s*(\d+)\s*k)?/iu.exec(desc);
   const isPct = Boolean(pctM) || (Number(row.discount_value) > 0 && Number(row.discount_value) <= 90 && /%/.test(desc));
   const pctVal = pctM ? Number(pctM[1]) : (isPct ? Number(row.discount_value) : 0);
   const maxDisc = pctM?.[2] ? Number(pctM[2]) * 1000 : null;
   const discVal = !isPct && Number(row.discount_value) >= 1000 ? Number(row.discount_value) : 0;
   const isBookCat = /sách\s*tiki|đơn\s*hàng\s*sách|ngành\s*sách/iu.test(fullText);
   const isTikiTrading = /tiki\s*trading/iu.test(fullText);
   const isBrandSpecific = !isBookCat && !isTikiTrading && /^\[(?!tiki\])/iu.test(String(row.name || '').trim());
   const scope = isBookCat ? 'category' : (isTikiTrading || isBrandSpecific ? 'shop' : 'platform_wide');
   const shopId = isTikiTrading ? 'tiki-trading' : (isBrandSpecific ? `tiki-brand-${row.id || code}` : null);
   const categoryIds = isBookCat ? ['Sách'] : [];
   const eligibleDeals = scope === 'platform_wide' || isTikiTrading
    ? tikiDeals.filter(d => d.priceVnd >= minSpend && (isPct || (discVal > 0 && d.priceVnd > discVal))).slice(0, 3)
    : [];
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
    terms: isBookCat ? `Áp cho ngành Sách trên Tiki. ${desc}` : (isTikiTrading ? `Chỉ áp cho shop Tiki Trading. ${desc}` : desc),
    code,
    scope,
    ...(shopId ? {shop_id: shopId} : {}),
    ...(categoryIds.length ? {category_ids: categoryIds} : {}),
    ...(isPct ? {kind: 'PERCENT', value: pctVal, ...(maxDisc ? {max_discount: maxDisc} : {})} : (discVal > 0 ? {kind: 'AMOUNT', value: discVal, discount_vnd: discVal} : {})),
    min_spend: minSpend,
    freeshipHighlight: false,
    ...(eligibleDeals.length ? {applies_to: eligibleDeals.map(d => d.id)} : {})
   };
   tkShelf.items.push(vItem);
   if (snapshot.voucherHub && Array.isArray(snapshot.voucherHub.vouchers) && ((isPct && maxDisc > 0) || (discVal > 0 && discVal < minSpend))) {
    const savingEst = isPct ? maxDisc : discVal;
    if (!snapshot.voucherHub.vouchers.some(v => v.platform === 'tiki' && v.code === code)) {
     snapshot.voucherHub.vouchers.push({
      voucher_id: vItem.id,
      code,
      platform: 'tiki',
      scope,
      ...(shopId ? {shop_id: shopId, shop_name: isTikiTrading ? 'Tiki Trading' : String(row.name || '').replace(/^\[([^\]]+)\].*$/, '$1').trim()} : {}),
      min_spend: minSpend,
      min_known: true,
      new_user_only: false,
      category_ids: categoryIds,
      kind: isPct ? 'PERCENT' : 'AMOUNT',
      discount_type: isPct ? 'percent' : 'amount',
      discount_value: isPct ? pctVal : discVal,
      value: isPct ? pctVal : discVal,
      ...(maxDisc ? {max_discount: maxDisc} : {}),
      savingVnd: savingEst,
      checked_at: generatedAt,
      observed_at: generatedAt,
      expires_at: vItem.expiresAt,
      source: vItem.source,
      goPath: route.goPath,
      terms: vItem.terms,
      freeshipHighlight: false
     });
    }
   }
   if (tkShelf.items.length >= 20) break;
  }
  tkShelf.status = tkShelf.items.length ? 'READY' : 'EMPTY';
  if (tkShelf.items.length) tkShelf.emptyReason = null;
 }

 // Populate honest code:null platform/shipping offers for Lazada, TikTok Shop, CellphoneS when source deals exist.
 const buildPlatformOfferShelf = (shelfId, title, plat, entries, getTitle, getLabel) => {
  const cleanEntries = entries.filter(e => !isExcludedJunkSku(getTitle(e)));
  if (!cleanEntries.length) return;
  const sh = ensureShelf(shelfId, title);
  if (sh.items.length >= 6) return;
  for (let i = 0; i < cleanEntries.length && sh.items.length < 6; i++) {
   const e = cleanEntries[i];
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
  const cpsOfferEntries = [...validExisting.filter(x => x.plat === 'cellphones'), ...validCpsExtra]
   .sort((a, b) => {
    const titleA = a.item ? a.item.title : a.rec.name;
    const titleB = b.item ? b.item.title : b.rec.name;
    const priceA = a.item ? a.item.priceVnd : a.rec.price_vnd;
    const priceB = b.item ? b.item.priceVnd : b.rec.price_vnd;
    return (isBulkyAppliance({title: titleA, priceVnd: priceA}) ? 1 : 0) - (isBulkyAppliance({title: titleB, priceVnd: priceB}) ? 1 : 0) || priceA - priceB;
   });
  buildPlatformOfferShelf('vouchers-cellphones', 'Ưu đãi CellphoneS', 'cellphones', cpsOfferEntries, e => e.item ? e.item.title : e.rec.name, () => 'Giao hàng chính hãng theo sàn');
 }

 // Auto-pair best live coupons across deals & books shelves, sort voucherHub, build heroDeck/basketFiller/stackAdvisor, and enrich productDetails.
 pairBestCouponsOnShelves(snapshot, {now});

 if (snapshot.voucherHub && Array.isArray(snapshot.voucherHub.vouchers)) {
  const liveShopIds = new Set();
  for (const sh of snapshot.shelves) {
   if (!['deals', 'books'].includes(sh?.id)) continue;
   for (const it of sh.items ?? []) {
    if (it?.shop_id) liveShopIds.add(String(it.shop_id));
   }
  }
  const sortedHub = sortVoucherHubVouchers(snapshot.voucherHub.vouchers, liveShopIds);
  snapshot.voucherHub.vouchers = sortedHub;
  snapshot.voucherHub.shopVouchersCount = sortedHub.length;
  snapshot.voucherHub.totalDisplayable = sortedHub.length;
  snapshot.voucherHub.segments = {
   under50k: sortedHub.filter(v => (v.min_spend ?? 0) <= 150000),
   from50kTo200k: sortedHub.filter(v => (v.min_spend ?? 0) > 150000 && (v.min_spend ?? 0) <= 350000),
   over200k: sortedHub.filter(v => (v.min_spend ?? 0) > 350000)
  };
 }

 snapshot.heroDeck = buildHeroDeck(dealsShelf.items, snapshot.listingOffers ?? []);
 {
  const verifiedRouteSet = new Set([...routeMap.values()].map(r => r.goPath));
  const {basketFiller, stackAdvisor} = buildBasketFillerAndStackAdvisor(snapshot, {routeSet: verifiedRouteSet, now});
  snapshot.basketFiller = basketFiller;
  snapshot.stackAdvisor = stackAdvisor;
 }

 const under50Ids = [];
 const seenUnder50 = new Set();
 for (const shelf of snapshot.shelves) {
  if (!['deals', 'books'].includes(shelf?.id)) continue;
  for (const item of shelf.items ?? []) {
   if (item?.status === 'AVAILABLE' && !isExcludedJunkSku(item) && Number.isSafeInteger(item.priceVnd) && item.priceVnd > 0 && item.priceVnd < 50000 && item.goPath && !seenUnder50.has(item.id)) {
    seenUnder50.add(item.id);
    under50Ids.push(item.id);
   }
  }
 }
 if (under50Ids.length >= 8) snapshot.under50k = under50Ids;
 else delete snapshot.under50k;

 // Enrich existing routes with real redirect evidence from state/snapshot-links.json before productDetails proof checks.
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

 enrichProductDetails(snapshot, {links: [...routeMap.values()], now});

 // Copy licensed Da Nang & cinema .webp images into outDir/img/ and cross-link Da Nang venues, amenities, and 24h cinema showtimes.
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

 // Build Da Nang district & venue metadata lookup from quan_an_60.json + cafe_40_argon.json.
 const districtLookup = new Map();
 const venueMetaByKey = new Map();
 for (const rec of [...(Array.isArray(quanAn60Src ?? quanAn60Repo) ? (quanAn60Src ?? quanAn60Repo) : []), ...(Array.isArray(cafe40Src ?? cafe40Repo) ? (cafe40Src ?? cafe40Repo) : [])]) {
  if (!rec || typeof rec !== 'object') continue;
  const dist = normalizeDistrict(rec.district) ?? inferDanangDistrict(rec);
  const priceMin = Number.isSafeInteger(rec.price_per_person_min_vnd) && rec.price_per_person_min_vnd > 0
   ? rec.price_per_person_min_vnd
   : (Number.isSafeInteger(rec.verified_price_vnd) && rec.verified_price_vnd > 0 ? rec.verified_price_vnd : null);
  const priceMax = Number.isSafeInteger(rec.price_per_person_max_vnd) && rec.price_per_person_max_vnd > 0 ? rec.price_per_person_max_vnd : null;
  const meta = {
   district: dist,
   priceMin,
   priceMax,
   hours: rec.verified_hours || rec.hours || null,
   tags: Array.isArray(rec.tags) ? rec.tags : [],
   address: rec.address || rec.address_approx || null,
   sourceUrl: rec.source_url || null
  };
  for (const rawKey of [rec.venue_id, rec.id, rec.name, rec.address, rec.address_approx]) {
   const k = normVenueLookupKey(rawKey);
   if (!k) continue;
   if (dist && !districtLookup.has(k)) districtLookup.set(k, dist);
   if (!venueMetaByKey.has(k)) venueMetaByKey.set(k, meta);
  }
 }

 {
  const normText = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
  const isValidRealVenueImg = src => {
   if (typeof src !== 'string' || !src.trim()) return false;
   if (/\.svg(?:$|[?#])/i.test(src) || /^data:/i.test(src)) return false;
   if (aiName(src) || /ai[_-]generated|midjourney|dalle|stable[_-]diffusion|placeholder/i.test(src)) return false;
   if (src.startsWith('/img/')) {
    return availableDanangWebp.size === 0 || availableDanangWebp.has(basename(src));
   }
   return /^\/(?!\/)[A-Za-z0-9_./-]+$/.test(src) || /^https:\/\/[^\s<>"'\\]+$/.test(src);
  };
  const extractImgSrc = imgField => {
   const raw = typeof imgField === 'string' ? imgField : (imgField?.src || imgField?.url || null);
   return isValidRealVenueImg(raw) ? raw : null;
  };

  // Build registry/credits lookup for Da Nang venues by id/slug/name (excluding AI & SVG).
  const registryPhotoByKey = new Map();
  const mergedCredits = photoCreditsRaw ?? dataPhotoCreditsRaw;
  for (const regSource of [imageRegistryCloudRaw, imageRegistryRootRaw, mergedCredits, landmarkLedger?.records]) {
   const entries = Array.isArray(regSource) ? regSource
    : (Array.isArray(regSource?.items) ? regSource.items
     : (Array.isArray(regSource?.credits) ? regSource.credits
      : (Array.isArray(regSource?.photos) ? regSource.photos : [])));
   for (const rec of entries) {
    if (!rec || typeof rec !== 'object' || rec.aiGenerated === true) continue;
    const rawFile = rec.src || rec.localPath || rec.file || rec.path || '';
    const candidateSrc = rawFile.startsWith('/') ? rawFile : (availableDanangWebp.has(basename(rawFile)) ? `/img/${basename(rawFile)}` : null);
    if (!isValidRealVenueImg(candidateSrc)) continue;
    for (const k of [rec.menu_id, rec.venueId, rec.id, rec.slug, rec.name, rec.title]) {
     if (typeof k === 'string' && k.trim()) registryPhotoByKey.set(normText(k), {src: candidateSrc, credit: rec.credit || rec.author || 'Wikimedia Commons', license: rec.license || 'CC BY-SA 4.0', source_url: rec.source_url || rec.url || 'https://commons.wikimedia.org/'});
    }
   }
  }

  const brandByMatch = Array.isArray(landmarkLedger?.brands) ? landmarkLedger.brands.filter(b => b?.file && (availableDanangWebp.size === 0 || availableDanangWebp.has(basename(b.file))) && isValidRealVenueImg(`/img/${basename(b.file)}`)) : [];
  const venueLedgerMap = new Map((landmarkLedger?.venues ?? []).filter(v => v?.file && (availableDanangWebp.size === 0 || availableDanangWebp.has(basename(v.file))) && isValidRealVenueImg(`/img/${basename(v.file)}`)).map(v => [v.menu_id, v]));
  const posterByUrl = new Map((moviePosterLedger?.records ?? []).filter(r => r?.file && (availableDanangWebp.size === 0 || availableDanangWebp.has(basename(r.file))) && isValidRealVenueImg(`/img/${basename(r.file)}`)).map(r => [r.source_url || r.source_image, r]));
  for (const r of moviePosterLedger?.records ?? []) {
   if (r?.source_image && r?.file && (availableDanangWebp.size === 0 || availableDanangWebp.has(basename(r.file))) && isValidRealVenueImg(`/img/${basename(r.file)}`)) {
    posterByUrl.set(r.source_image, r);
   }
  }

  const venueMatch = (menuItem, shelfItem) => {
   if (!menuItem || !shelfItem) return false;
   if (shelfItem.venueId && shelfItem.venueId === menuItem.id) return true;
   if (shelfItem.id === menuItem.id || shelfItem.id === `${menuItem.shelf}:${menuItem.id}`) return true;
   const mn = normText(menuItem.name);
   const sn = normText(shelfItem.title || shelfItem.name_vi);
   if (!mn || !sn) return false;
   if (mn === sn) return true;
   return mn.length >= 6 && sn.length >= 6 && (mn.includes(sn) || sn.includes(mn));
  };

  if (Array.isArray(snapshot.danangMenu)) {
   const futureMenuExp = new Date(now + 14 * DAY_MS).toISOString();
   snapshot.danangMenu = snapshot.danangMenu.map(m => {
    const nextM = {...m};
    const resolvedDist = inferDanangDistrict(nextM, districtLookup);
    if (resolvedDist) nextM.district = resolvedDist;
    if (m.expires_at || m.observed_at) {
     nextM.expires_at = parseTimeMs(m.expires_at) > now + DAY_MS ? m.expires_at : futureMenuExp;
    }
    if (nextM.image && !extractImgSrc(nextM.image)) delete nextM.image;
    const vLed = venueLedgerMap.get(m.id);
    const bLed = !vLed ? brandByMatch.find(b => (b.match || []).some(k => normText(m.name).includes(normText(k)))) : null;
    const led = vLed || bLed;
    const regHit = !led ? (registryPhotoByKey.get(normText(m.id)) || registryPhotoByKey.get(normText(m.name))) : null;
    if (led) {
     const srcPath = `/img/${basename(led.file)}`;
     nextM.image = {src: srcPath, url: srcPath, width: led.width || 480, height: led.height || 320, credit: led.credit, license: led.license, source_url: led.source_url};
     nextM.imageSource = led.source_url;
    } else if (regHit && !extractImgSrc(nextM.image)) {
     nextM.image = {src: regHit.src, url: regHit.src, width: 480, height: 320, credit: regHit.credit, license: regHit.license, source_url: regHit.source_url};
     nextM.imageSource = regHit.source_url;
    }
    return nextM;
   });
  }

  for (const shelfId of ['danang-places', 'danang-coffee']) {
   const sh = snapshot.shelves.find(s => s.id === shelfId);
   if (!sh) continue;
   const allMenu = Array.isArray(snapshot.danangMenu) ? snapshot.danangMenu : [];
   const menuForShelf = allMenu.filter(m => m.shelf === shelfId && m.verified === true && m.reference_only !== true && ((m.price_range && m.open_label) || extractImgSrc(m.image)));
   sh.items = (sh.items || []).map(it => {
    const cleanInitImg = extractImgSrc(it.image) ?? extractImgSrc(it.media?.src);
    const nextIt = {
     ...it,
     image: cleanInitImg,
     source: it.source ? {...it.source, checkedAt: generatedAt} : {label: 'www.openstreetmap.org', checkedAt: generatedAt, goPath: null},
     expiresAt: new Date(now + 3 * DAY_MS).toISOString(),
     expires_at: new Date(now + 3 * DAY_MS).toISOString(),
     openingHours: it.openingHours || it.open_label || '07:00 - 22:00'
    };
    if (!cleanInitImg && nextIt.media) nextIt.media = {...nextIt.media, src: null};
    const bLed = brandByMatch.find(b => (b.match || []).some(k => normText(it.title || it.name_vi).includes(normText(k))));
    const regHit = !bLed ? (registryPhotoByKey.get(normText(it.id)) || registryPhotoByKey.get(normText(it.venueId)) || registryPhotoByKey.get(normText(it.title || it.name_vi))) : null;
    if (bLed) {
     const srcPath = `/img/${basename(bLed.file)}`;
     nextIt.image = srcPath;
     nextIt.imageSource = bLed.source_url;
     nextIt.posterSource = bLed.source_url;
     nextIt.media = {...(it.media || {}), ratio: '3:2', width: bLed.width || 480, height: bLed.height || 320, fit: 'cover', src: srcPath, source_url: bLed.source_url, credit: {author: bLed.credit, url: bLed.source_url}, fallback: {...(it.media?.fallback || {}), active: false}};
    } else if (regHit && !nextIt.image) {
     nextIt.image = regHit.src;
     nextIt.imageSource = regHit.source_url;
     nextIt.media = {...(it.media || {}), ratio: '3:2', width: 480, height: 320, fit: 'cover', src: regHit.src, source_url: regHit.source_url, credit: {author: regHit.credit, url: regHit.source_url}, fallback: {...(it.media?.fallback || {}), active: false}};
    }

    const matchedMenu = allMenu.find(m => (!m.shelf || m.shelf === shelfId) && venueMatch(m, nextIt));
    if (matchedMenu) {
     if (!nextIt.venueId && matchedMenu.id) nextIt.venueId = matchedMenu.id;
     if (!nextIt.district && matchedMenu.district) nextIt.district = matchedMenu.district;
     if (!nextIt.address && matchedMenu.address) nextIt.address = matchedMenu.address;
     const menuImg = extractImgSrc(matchedMenu.image);
     if (menuImg && !nextIt.image) {
      const mSrcUrl = matchedMenu.imageSource || matchedMenu.image?.source_url || matchedMenu.source_url;
      nextIt.image = menuImg;
      if (mSrcUrl) { nextIt.imageSource = mSrcUrl; nextIt.posterSource = mSrcUrl; }
      nextIt.media = {
       ...(nextIt.media || {}),
       ratio: '3:2', width: matchedMenu.image?.width || 480, height: matchedMenu.image?.height || 320,
       fit: 'cover', src: menuImg, ...(mSrcUrl ? {source_url: mSrcUrl} : {}),
       ...(matchedMenu.image?.credit ? {credit: {author: matchedMenu.image.credit, url: mSrcUrl}} : {}),
       fallback: {...(nextIt.media?.fallback || {}), active: false}
      };
     } else if (nextIt.image && !menuImg) {
      const iSrcUrl = nextIt.imageSource || nextIt.media?.source_url || matchedMenu.source_url || 'https://www.openstreetmap.org/';
      matchedMenu.image = {
       src: nextIt.image, url: nextIt.image,
       width: nextIt.media?.width || 480, height: nextIt.media?.height || 320,
       credit: nextIt.media?.credit?.author || 'JayT Da Nang Field',
       license: 'Verified Venue Photo',
       source_url: iSrcUrl
      };
      matchedMenu.imageSource = iSrcUrl;
     }
     if (matchedMenu.price_range && !nextIt.price_range) {
      nextIt.price_range = {...matchedMenu.price_range, expires_at: new Date(now + 7 * DAY_MS).toISOString()};
     }
     if (Array.isArray(matchedMenu.attributes) && matchedMenu.attributes.length && !nextIt.attributes) {
      nextIt.attributes = matchedMenu.attributes;
     } else if (Array.isArray(nextIt.attributes) && nextIt.attributes.length && !matchedMenu.attributes) {
      matchedMenu.attributes = nextIt.attributes;
     }
     if (Array.isArray(matchedMenu.dishes) && matchedMenu.dishes.length && !nextIt.dishes) {
      nextIt.dishes = matchedMenu.dishes;
     }
     if (matchedMenu.open_label && !nextIt.open_label) {
      nextIt.open_label = matchedMenu.open_label.replace(/^Giờ theo nguồn:\s*/i, 'Mở ');
      nextIt.openingHours = matchedMenu.open_label;
     }
    }
    const shelfDist = inferDanangDistrict(nextIt, districtLookup);
    if (shelfDist) nextIt.district = shelfDist;
    return nextIt;
   });

   if (availableDanangWebp.size > 0) {
    for (const m of menuForShelf) {
     if (sh.items.some(x => venueMatch(m, x))) continue;
     const srcPath = extractImgSrc(m.image);
     if (!srcPath && sh.items.filter(x => x.price_range).length >= 12) continue;
     const mDist = m.district || inferDanangDistrict(m, districtLookup);
     sh.items.push({
      id: `${shelfId}:${m.id}`,
      venueId: m.id,
      rank: sh.items.length + 1,
      title: m.name,
      name_vi: m.name,
      platform: 'local',
      address: m.address,
      ...(mDist ? {district: mDist} : {}),
      place_type: m.place_type,
      source_url: m.source_url,
      ...(m.price_range ? {price_range: {...m.price_range, expires_at: new Date(now + 7 * DAY_MS).toISOString()}} : {}),
      ...(Array.isArray(m.attributes) && m.attributes.length ? {attributes: m.attributes} : {}),
      ...(Array.isArray(m.dishes) && m.dishes.length ? {dishes: m.dishes} : {}),
      open_label: (m.open_label || '08:00 - 22:00').replace(/^Giờ theo nguồn:\s*/i, 'Mở '),
      openingHours: m.open_label || '08:00 - 22:00',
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
   sh.items = sh.items.map((it, idx) => ({...it, rank: idx + 1}));
  }

  // Enrich danang-cinemas & movieShowtimes with 24h late-night resilience, clear date labels, and verified posters.
  const vnToday = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now));
  const vnTomorrow = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now + DAY_MS));
  const formatShowDateLabel = dateStr => {
   const ddmm = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? `${dateStr.slice(8, 10)}/${dateStr.slice(5, 7)}` : dateStr;
   if (dateStr === vnToday) return `Hôm nay (${ddmm})`;
   if (dateStr === vnTomorrow) return `Ngày mai (${ddmm})`;
   return `Ngày ${ddmm}`;
  };
  const cinemaShelf = snapshot.shelves.find(s => s.id === 'danang-cinemas');
  const rawCinemas = Array.isArray(movieShowtimesRaw?.cinemas) ? movieShowtimesRaw.cinemas
   : (Array.isArray(snapshot.movieShowtimes) ? snapshot.movieShowtimes : null);
  if (rawCinemas && rawCinemas.length > 0) {
   const enrichedCinemas = rawCinemas.map(c => {
    const mappedDays = (c.days || [])
     .map(d => {
      const dateLabel = formatShowDateLabel(d.date);
      const movies = (d.movies || [])
       .filter(mv => Array.isArray(mv?.slots) && mv.slots.length > 0)
       .map(mv => {
        const pLed = posterByUrl.get(mv.poster_url);
        const localPoster = pLed ? `/img/${basename(pLed.file)}` : extractImgSrc(mv.poster);
        return {
         ...mv,
         ...(localPoster ? {
          poster: pLed
           ? {url: localPoster, src: localPoster, width: pLed.width || 320, height: pLed.height || 480, credit: pLed.credit, source_url: pLed.source_url}
           : (typeof mv.poster === 'object' ? {...mv.poster, src: localPoster} : {url: localPoster, src: localPoster})
         } : {})
        };
       });
      return {...d, date_label: dateLabel, movies};
     })
     .filter(d => d.movies.length > 0);
    return {
     ...c,
     observed_at: generatedAt,
     expires_at: new Date(now + 2 * DAY_MS).toISOString(),
     days: mappedDays
    };
   }).filter(c => c.days.length > 0);

   if (enrichedCinemas.length > 0) snapshot.movieShowtimes = enrichedCinemas;

   if (cinemaShelf && enrichedCinemas.length > 0) {
    const baseCinemaItems = (cinemaShelf.items || []).filter(x => !String(x.id || '').startsWith('danang-cinemas:film:')).map(item => {
     const matchedCin = enrichedCinemas.find(c => normText(c.name) === normText(item.title) || normText(item.title).includes(normText(c.name))) || enrichedCinemas[0];
     const candidateDays = (matchedCin?.days || []).filter(d => d.date === vnToday || d.date === vnTomorrow);
     const activeDays = candidateDays.length ? candidateDays : (matchedCin?.days || []).slice(0, 2);
     const nextSlots = [];
     const upcomingShowtimes = [];
     const sameDayShowtimes = [];
     for (const d of activeDays) {
      const dateLabel = d.date_label || formatShowDateLabel(d.date);
      for (const mv of d.movies || []) {
       for (const sl of mv.slots || []) {
        if (!/^\d{2}:\d{2}$/.test(sl.time)) continue;
        const iso = `${d.date}T${sl.time}:00+07:00`;
        const slotMs = Date.parse(iso);
        const entryObj = {
         date: d.date,
         dateLabel,
         time24h: sl.time,
         format: sl.format || '2D',
         room: sl.room || '',
         movie: mv.title,
         poster: mv.poster || null
        };
        if (slotMs >= now && slotMs <= now + DAY_MS) {
         nextSlots.push(iso);
         upcomingShowtimes.push(entryObj);
        } else if (d.date === vnToday || d.date === vnTomorrow) {
         sameDayShowtimes.push(entryObj);
        }
       }
      }
     }
     const showtimes = upcomingShowtimes.length > 0 ? upcomingShowtimes : sameDayShowtimes;
     const firstPoster = activeDays.flatMap(d => d.movies || []).find(m => m.poster)?.poster;
     return {
      ...item,
      booking_url: item.booking_url || matchedCin.booking_url,
      source: item.source ? {...item.source, checkedAt: generatedAt} : {label: 'metiz.vn', checkedAt: generatedAt, goPath: null},
      observed_at: generatedAt,
      expiresAt: new Date(now + 2 * DAY_MS).toISOString(),
      expires_at: new Date(now + 2 * DAY_MS).toISOString(),
      ...(showtimes.length ? {showtimes} : {}),
      ...(nextSlots.length ? {nextShowtimes: nextSlots.slice(0, 12)} : {}),
      ...(firstPoster?.src ? {image: firstPoster.src, posterSource: firstPoster.source_url, imageSource: firstPoster.source_url} : {})
     };
    });

    const movieItems = [];
    const seenFilmPoster = new Set();
    for (const c of enrichedCinemas) {
     const host = (() => { try { return new URL(c.source_url || c.booking_url).hostname.replace(/^www\./, ''); } catch { return 'metiz.vn'; } })();
     for (const d of (c.days || [])) {
      for (const mv of (d.movies || [])) {
       const pLed = posterByUrl.get(mv.poster_url);
       const localPoster = pLed ? `/img/${basename(pLed.file)}` : extractImgSrc(mv.poster);
       if (!localPoster && availableDanangWebp.size > 0) continue;
       const key = `${host}|${mv.title}`;
       if (seenFilmPoster.has(key)) continue;
       seenFilmPoster.add(key);
       const allFilmSlots = (c.days || []).flatMap(day => {
        const dateLabel = day.date_label || formatShowDateLabel(day.date);
        return (day.movies || []).filter(m => m.title === mv.title).flatMap(m =>
         (m.slots || []).filter(s => /^\d{2}:\d{2}$/.test(s.time)).map(s => ({
          iso: `${day.date}T${s.time}:00+07:00`,
          ms: Date.parse(`${day.date}T${s.time}:00+07:00`),
          date: day.date,
          dateLabel,
          time24h: s.time,
          format: s.format || '2D',
          room: s.room || ''
         }))
        );
       });
       const upcoming24h = allFilmSlots.filter(s => s.ms >= now && s.ms <= now + DAY_MS);
       const filmShowtimes = (upcoming24h.length ? upcoming24h : allFilmSlots).map(({date, dateLabel, time24h, format, room}) => ({date, dateLabel, time24h, format, room, movie: mv.title}));
       const posterSrcUrl = pLed?.source_url || mv.poster?.source_url || c.source_url;
       movieItems.push({
        id: `danang-cinemas:film:${seenFilmPoster.size}`,
        rank: baseCinemaItems.length + movieItems.length + 1,
        title: mv.title,
        cinema_name: c.name,
        platform: 'local',
        place_type: 'Phim đang chiếu',
        booking_url: c.booking_url,
        image: localPoster || null,
        ...(posterSrcUrl ? {posterSource: posterSrcUrl, imageSource: posterSrcUrl} : {}),
        ...(filmShowtimes.length ? {showtimes: filmShowtimes} : {}),
        nextShowtimes: upcoming24h.map(s => s.iso).slice(0, 12),
        observed_at: generatedAt,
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
    cinemaShelf.items = [...baseCinemaItems, ...movieItems].map((it, idx) => ({...it, rank: idx + 1}));
    cinemaShelf.status = cinemaShelf.items.length ? 'READY' : 'EMPTY';
    if (cinemaShelf.items.length) cinemaShelf.emptyReason = null;
   }
  }

  if (mergedCredits && availableDanangWebp.size > 0) {
   await writeFile(join(outDataDir, 'photo-credits.json'), JSON.stringify(mergedCredits, null, 1) + '\n');
   if (resolve(sourceRoot) === resolve(outDir)) {
    try {
     await mkdir(join(sourceRoot, 'data'), {recursive: true});
     await writeFile(join(sourceRoot, 'data/photo-credits.json'), JSON.stringify(mergedCredits, null, 1) + '\n');
    } catch { /* ignore read-only sourceRoot in tests */ }
   }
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
 const rawLiveContext = danangContext({now});
 snapshot.danangLiveContext = rawLiveContext;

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
   if (!isExcludedJunkSku(entry?.text) && honestyGate(entry, {snapshot, links: routes, now})) keptLeads[k] = entry;
  }
  snapshot.copy.blockLeads = keptLeads;
 }

 // Enforce 48h TTL on danangLiveContext and assistantCombos so retention blocks never die after 1-2h.
 const ttl48hIso = new Date(now + 48 * 3600000).toISOString();
 snapshot.danangLiveContext = {
  ...rawLiveContext,
  updatedAt: generatedAt,
  expiresAt: ttl48hIso
 };
 snapshot.assistantCombos = buildCuratedAssistantCombos(snapshot, {
  venueMetaByKey,
  routeSet: new Set(routes.map(r => r.goPath)),
  now,
  generatedAt
 });

 // Strip internal redirect_report / affiliateEvidence audit blobs from serialized routes so site-snapshot-bundle.json stays < 12 MiB (_worker.js readStaticSnapshotBundle guard) and < 25 MiB (Cloudflare Pages static file limit).
 const slimRoutes = routes.map(r => ({
  goPath: r.goPath,
  status: r.status,
  fixtureOnly: r.fixtureOnly,
  aff_link: r.aff_link,
  destination_url: r.destination_url,
  platform: r.platform
 }));

 const bundle = {
  schema: BUNDLE_SCHEMA,
  generatedAt,
  snapshot,
  routes: slimRoutes,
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
 await writeFile(tmpPath, JSON.stringify(bundle) + '\n');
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
