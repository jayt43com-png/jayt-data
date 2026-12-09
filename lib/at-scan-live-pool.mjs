// 08/12 V2 Hàng & Mã (P0 Luật 15 tiếp nối a58b8791 & e32bf774):
// Mở rộng nguồn ứng viên liveDealsMulti cho đủ 5 sàn (Shopee, Lazada, Tiki, CellphoneS, TikTok)
// từ state/out/at-deep-deals.json (hoặc tệp quét jayt-at-scan-v1) để đạt >= 100 deal >= 30% mỗi sàn.
// Tuyệt đối không bịa dữ liệu khi sàn có 0 dòng từ AccessTrade (ví dụ TikTok hiện tại).
import {classifyItemCategory} from './item-category.mjs';

export const AT_DEEP_LIVE_SCHEMA = 'jayt-at-deep-deals-v1';
export const AT_SCAN_FILE_SCHEMA = 'jayt-at-scan-v1';
export const ALL_AT_DEEP_PLATFORMS = Object.freeze(['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop']);
export const DEFAULT_MIN_DEEP_PCT = 30;
export const DEFAULT_MAX_DEEP_PCT = 90;
export const DEFAULT_MIN_PRICE_VND = 10_000;
export const DEFAULT_MAX_PRICE_VND = 100_000_000;
export const DEFAULT_MAX_SOURCE_AGE_MS = 72 * 3600000;

const HELD_STATUS_RE = /^(?:HELD|FAIL|ERROR|NEEDS_DATA|NO_DATA|MISSING|SOURCE_.*(?:MISSING|NOT_STAGED))/i;
const UNSAFE_TEXT_RE = /[<>]|https?:\/\/|javascript:|data:/i;

const IMAGE_HOSTS_BY_PLATFORM = Object.freeze({
 shopee: Object.freeze(['shopee.vn', 'susercontent.com']),
 lazada: Object.freeze(['lazada.vn', 'slatic.net', 'alicdn.com', 'lazcdn.com']),
 tiki: Object.freeze(['tikicdn.com']),
 cellphones: Object.freeze(['cellphones.com.vn']),
 tiktokshop: Object.freeze(['ibyteimg.com', 'tiktokcdn.com', 'tiktokcdn-us.com'])
});

const DEST_HOSTS_BY_PLATFORM = Object.freeze({
 shopee: Object.freeze(['shopee.vn']),
 lazada: Object.freeze(['lazada.vn']),
 tiki: Object.freeze(['tiki.vn']),
 cellphones: Object.freeze(['cellphones.com.vn']),
 tiktokshop: Object.freeze(['tiktok.com'])
});

const DOMAIN_BY_PLATFORM = Object.freeze({
 shopee: 'shopee.vn',
 lazada: 'lazada.vn',
 tiki: 'tiki.vn',
 cellphones: 'cellphones.com.vn',
 tiktokshop: 'tiktok.com'
});

const ALLOWED_AFF_HOSTS = Object.freeze([
 'go.isclix.com',
 'isclix.com',
 'fast.accesstrade.com.vn',
 'click.accesstrade.vn',
 'accesstrade.vn',
 'accesstrade.com.vn'
]);

function hostMatches(hostname, allowedHosts) {
 const host = String(hostname || '').toLowerCase();
 return allowedHosts.some(domain => host === domain || host.endsWith('.' + domain));
}

function parseHttpsUrl(raw) {
 if (typeof raw !== 'string') return null;
 const trimmed = raw.trim();
 if (!trimmed || /[\r\n\t\u0000-\u001F\u007F<>]/.test(trimmed)) return null;
 try {
  const u = new URL(trimmed);
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password || u.port) return null;
  return u;
 } catch {
  return null;
 }
}

function cleanText(raw) {
 if (typeof raw !== 'string') return '';
 const out = raw.normalize('NFC').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
 return out && !UNSAFE_TEXT_RE.test(out) ? out : '';
}

function parseMoney(raw) {
 const n = typeof raw === 'string' && raw.trim() ? Number(raw.trim()) : raw;
 if (!Number.isFinite(n) || n <= 0) return null;
 const rounded = Math.round(n);
 return Number.isSafeInteger(rounded) && rounded > 0 ? rounded : null;
}

export function normalizeAtDeepPlatform(raw, domain = '') {
 const key = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
 if (key === 'shopee' || key === 'shopeevn') return 'shopee';
 if (key === 'lazada' || key === 'lazadavn') return 'lazada';
 if (key === 'tiki' || key === 'tikivn') return 'tiki';
 if (key === 'cellphones' || key === 'cellphonescomvn' || key === 'cps') return 'cellphones';
 if (key === 'tiktok' || key === 'tiktokshop' || key === 'tiktokvn') return 'tiktokshop';
 const d = String(domain || '').trim().toLowerCase();
 if (d === 'shopee.vn' || d.endsWith('.shopee.vn')) return 'shopee';
 if (d === 'lazada.vn' || d.endsWith('.lazada.vn')) return 'lazada';
 if (d === 'tiki.vn' || d.endsWith('.tiki.vn')) return 'tiki';
 if (d === 'cellphones.com.vn' || d.endsWith('.cellphones.com.vn')) return 'cellphones';
 if (d === 'tiktok.com' || d.endsWith('.tiktok.com')) return 'tiktokshop';
 return '';
}

function normalizeProductId(row, platform) {
 const raw = row?.product_id ?? row?.id ?? '';
 const str = String(raw).trim().replace(new RegExp(`^${platform}:(?:${platform}(?:\\.com)?(?:\\.vn)?:)?`, 'i'), '');
 if (!str || /[\s<>]/.test(str) || str.length > 128) return '';
 return str;
}

function extractDiscountPct(row, priceVnd, listPriceVnd) {
 if (listPriceVnd && listPriceVnd > priceVnd) {
  return Math.round(((listPriceVnd - priceVnd) * 100) / listPriceVnd);
 }
 const raw = row?.sale_pct_declared ?? row?.declaredSalePct ?? row?.pct ?? row?.discount_rate;
 const num = typeof raw === 'string' && raw.trim() ? Number(raw.trim()) : raw;
 if (!Number.isFinite(num)) return null;
 const pct = Math.round(num > 0 && num < 1 ? num * 100 : num);
 return Number.isInteger(pct) ? pct : null;
}

export function normalizeAtDeepLiveRecords(doc, {
 platforms = ALL_AT_DEEP_PLATFORMS,
 now = Date.now(),
 maxSourceAgeMs = DEFAULT_MAX_SOURCE_AGE_MS,
 minPct = DEFAULT_MIN_DEEP_PCT,
 maxPct = DEFAULT_MAX_DEEP_PCT,
 minPriceVnd = DEFAULT_MIN_PRICE_VND,
 maxPriceVnd = DEFAULT_MAX_PRICE_VND
} = {}) {
 const dropped = {};
 const drop = reason => { dropped[reason] = (dropped[reason] ?? 0) + 1; };
 if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return {records: [], dropped: {DOC_INVALID: 1}};
 if (doc.fixtureOnly === true || (typeof doc.status === 'string' && HELD_STATUS_RE.test(doc.status))) {
  return {records: [], dropped: {DOC_HELD_OR_FIXTURE: 1}};
 }

 const isScanFile = doc.schema === AT_SCAN_FILE_SCHEMA || (!Array.isArray(doc.records) && Array.isArray(doc.items));
 if (doc.schema && doc.schema !== AT_DEEP_LIVE_SCHEMA && doc.schema !== AT_SCAN_FILE_SCHEMA) {
  return {records: [], dropped: {SCHEMA_UNSUPPORTED: 1}};
 }

 const targetPlatforms = new Set(platforms.map(p => normalizeAtDeepPlatform(p)).filter(Boolean));
 const rawRows = isScanFile ? (Array.isArray(doc.items) ? doc.items : []) : (Array.isArray(doc.records) ? doc.records : []);
 const docObsMs = Date.parse(doc.observed_at ?? doc.at ?? '');

 const records = [];
 const seenIds = new Set();
 const seenUrls = new Set();

 for (const row of rawRows) {
  if (!row || typeof row !== 'object' || row.fixtureOnly === true) { drop('ROW_INVALID'); continue; }
  const platform = normalizeAtDeepPlatform(row.platform ?? row.merchant, row.domain ?? doc.domain);
  if (!platform || !targetPlatforms.has(platform)) { drop('PLATFORM_EXCLUDED'); continue; }

  const pid = normalizeProductId(row, platform);
  if (!pid) { drop('ID_INVALID'); continue; }

  const name = cleanText(row.title ?? row.name_vi ?? row.name);
  if (!name) { drop('NAME_INVALID'); continue; }

  const priceVnd = parseMoney(row.price_vnd ?? row.priceVnd ?? row.price);
  if (!priceVnd || priceVnd < minPriceVnd || priceVnd > maxPriceVnd) { drop('PRICE_OUT_OF_RANGE'); continue; }

  const rawOrig = parseMoney(row.price_original ?? row.listing_price_vnd ?? row.original_price_vnd);
  const listPriceVnd = rawOrig && rawOrig > priceVnd && rawOrig <= maxPriceVnd ? rawOrig : null;

  const pct = extractDiscountPct(row, priceVnd, listPriceVnd);
  if (!Number.isInteger(pct) || pct < minPct || pct > maxPct) { drop('PCT_OUT_OF_RANGE'); continue; }

  const obsMs = Date.parse(row.observed_at ?? row.source?.observed_at ?? doc.observed_at ?? doc.at ?? '');
  const effectiveObsMs = Number.isFinite(obsMs) ? obsMs : docObsMs;
  if (!Number.isFinite(effectiveObsMs) || effectiveObsMs > now + 5 * 60_000 || now - effectiveObsMs > maxSourceAgeMs) {
   drop('STALE');
   continue;
  }

  const destParsed = parseHttpsUrl(row.url ?? row.product_url ?? row.destination_url ?? row.source_url);
  if (!destParsed || !hostMatches(destParsed.hostname, DEST_HOSTS_BY_PLATFORM[platform])) { drop('DEST_URL_INVALID'); continue; }

  const affParsed = parseHttpsUrl(row.aff_link ?? row.affiliate_url);
  if (!affParsed || !hostMatches(affParsed.hostname, ALLOWED_AFF_HOSTS)) { drop('AFF_LINK_INVALID'); continue; }

  const imgParsed = parseHttpsUrl(row.image ?? row.image_url);
  if (!imgParsed || !hostMatches(imgParsed.hostname, IMAGE_HOSTS_BY_PLATFORM[platform])) { drop('IMAGE_HOST_INVALID'); continue; }

  const canonicalId = `${platform}:${pid}`;
  if (seenIds.has(canonicalId) || seenUrls.has(destParsed.href)) { drop('DUPLICATE'); continue; }
  seenIds.add(canonicalId);
  seenUrls.add(destParsed.href);

  const observedAtIso = new Date(Math.min(effectiveObsMs, now)).toISOString();
  const srcUpdMs = Date.parse(row.source_updated_at ?? '');
  const sourceUpdatedAtIso = Number.isFinite(srcUpdMs) && srcUpdMs <= now ? new Date(srcUpdMs).toISOString() : observedAtIso;

  records.push({
   id: canonicalId,
   product_id: pid,
   platform,
   merchant: platform,
   domain: DOMAIN_BY_PLATFORM[platform],
   name,
   title: name,
   category: cleanText(row.category ?? row.cate) || null,
   price_vnd: priceVnd,
   ...(listPriceVnd ? {listing_price_vnd: listPriceVnd, price_original: listPriceVnd} : {}),
   sale_pct_declared: pct,
   declaredSalePct: pct,
   discount_rate: pct,
   image: imgParsed.href,
   url: destParsed.href,
   product_url: destParsed.href,
   destination_url: destParsed.href,
   source_url: destParsed.href,
   aff_link: affParsed.href,
   affiliate_url: affParsed.href,
   observed_at: observedAtIso,
   source_updated_at: sourceUpdatedAtIso,
   fixtureOnly: false,
   source_tag: 'at-deep-deals'
  });
 }

 return {records, dropped};
}

function entryDiscountPct(entry) {
 const src = entry?.item ?? entry?.rec ?? entry ?? {};
 const price = Number(src.priceVnd ?? src.price_vnd ?? src.listingPrice ?? 0);
 const orig = Number(src.price_original ?? src.listing_price_vnd ?? src.listingPriceVnd ?? 0);
 if (orig > price && price > 0) return Math.round(((orig - price) * 100) / orig);
 const declared = Number(src.sale_pct_declared ?? src.declaredSalePct ?? src.discountRate ?? src.discount_rate ?? 0);
 return Number.isFinite(declared) && declared > 0 ? Math.round(declared) : 0;
}

function entryPriceVnd(entry) {
 const src = entry?.item ?? entry?.rec ?? entry ?? {};
 const price = Number(src.priceVnd ?? src.price_vnd ?? src.listingPrice ?? 0);
 return Number.isFinite(price) && price > 0 ? price : Number.MAX_SAFE_INTEGER;
}

function entryHasListPrice(entry) {
 const src = entry?.item ?? entry?.rec ?? entry ?? {};
 const price = Number(src.priceVnd ?? src.price_vnd ?? 0);
 const orig = Number(src.price_original ?? src.listing_price_vnd ?? src.listingPriceVnd ?? 0);
 return orig > price && price > 0 ? 1 : 0;
}

function entryId(entry) {
 const src = entry?.item ?? entry?.rec ?? entry ?? {};
 return String(src.id ?? entry?.idKey ?? '');
}

/**
 * 09/12 TĐH (chip Tiki 31/157): lưới deal trang chủ (studio ui/home-v3.js collectUnifiedDeals) loại món tên bắt đầu
 * "Sách" vì sách có kệ riêng. Cùng luật ở đây để khâu chọn suất deal không phí suất cho món khách không thấy ở lưới.
 */
export function isBookTitle(title) {
 const t = String(title ?? '').normalize('NFD').replace(/\p{M}+/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().trim();
 return /^sach\b/.test(t);
}

/**
 * Lấy tối đa `cap` món từ danh sách ĐÃ XẾP: món thường trước, sách tối đa `maxBookShare` suất;
 * thiếu món thường thì bù sách để tổng không rơi. Giữ thứ tự gốc trong từng nhóm, trả theo thứ tự gốc.
 */
export function pickWithBookShare(sorted = [], cap = Infinity, {maxBookShare = 0.2, titleOf = x => x?.title ?? x?.name ?? x?.rec?.name ?? x?.rec?.title} = {}) {
 const list = Array.isArray(sorted) ? sorted : [];
 if (list.length <= cap) return [...list];
 const books = [], others = [];
 for (const x of list) (isBookTitle(titleOf(x)) ? books : others).push(x);
 const bookSlots = Math.max(cap - others.length, Math.floor(cap * maxBookShare));
 const keep = new Set([...books.slice(0, bookSlots), ...others.slice(0, cap - Math.min(bookSlots, books.length))]);
 return list.filter(x => keep.has(x));
}

/** Keep a category from taking over the capped CellphoneS pool while preserving source rank. */
export function pickWithCategoryShare(sorted = [], cap = Infinity, {
 maxCategoryShare = 0.4,
 categoryOf = x => classifyItemCategory(titleOf(x), x?.category ?? x?.cate).category,
 titleOf = x => x?.title ?? x?.name ?? x?.rec?.name ?? x?.rec?.title
} = {}) {
 const list = Array.isArray(sorted) ? sorted : [];
 if (!Number.isSafeInteger(cap) || cap < 1 || list.length <= cap) return [...list];
 if (!Number.isFinite(maxCategoryShare) || maxCategoryShare <= 0 || maxCategoryShare > 1) throw Error('CATEGORY_SHARE_INVALID');
 const limit = Math.max(1, Math.floor(cap * maxCategoryShare));
 const counts = new Map();
 const keep = [];
 for (const item of list) {
  const category = String(categoryOf(item) || 'other').normalize('NFC').trim().toLocaleLowerCase('vi-VN');
  const count = counts.get(category) ?? 0;
  if (count >= limit) continue;
  counts.set(category, count + 1);
  keep.push(item);
  if (keep.length === cap) break;
 }
 // Fill unused slots when the available catalog has fewer than ceil(cap/share) categories.
 if (keep.length < cap) {
  const seen = new Set(keep);
  for (const item of list) {
   if (seen.has(item)) continue;
   keep.push(item);
   if (keep.length === cap) break;
  }
 }
 const selected = new Set(keep);
 return list.filter(item => selected.has(item));
}

/**
 * Xếp ứng viên liveDealsMulti ưu tiên deal giảm sâu >= minDeepPct (30%) lên đầu.
 * Trong cùng nhóm >= 30%, ưu tiên vùng 30..59% (không gắn unverifiedDiscount), có giá niêm yết gốc,
 * vùng giá thực dụng 30K..5M, rồi giảm sâu hơn -> giá tăng dần -> id ổn định.
 */
export function prioritizeLivePlatformEntries(entries = [], {minDeepPct = DEFAULT_MIN_DEEP_PCT} = {}) {
 return [...entries].sort((a, b) => {
  const pa = entryDiscountPct(a);
  const pb = entryDiscountPct(b);
  const deepDiff = (pb >= minDeepPct ? 1 : 0) - (pa >= minDeepPct ? 1 : 0);
  if (deepDiff !== 0) return deepDiff;

  if (pa >= minDeepPct && pb >= minDeepPct) {
   const verifiedBandDiff = (pb < 60 ? 1 : 0) - (pa < 60 ? 1 : 0);
   if (verifiedBandDiff !== 0) return verifiedBandDiff;
  }

  const listDiff = entryHasListPrice(b) - entryHasListPrice(a);
  if (listDiff !== 0) return listDiff;

  const priceA = entryPriceVnd(a);
  const priceB = entryPriceVnd(b);
  const bandA = priceA >= 30_000 && priceA <= 5_000_000 ? 0 : 1;
  const bandB = priceB >= 30_000 && priceB <= 5_000_000 ? 0 : 1;
  if (bandA !== bandB) return bandA - bandB;

  if (pb !== pa) return pb - pa;
  if (priceA !== priceB) return priceA - priceB;
  return entryId(a).localeCompare(entryId(b));
 });
}
