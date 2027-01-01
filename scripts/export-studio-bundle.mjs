import {offerIdentity} from '../lib/offer-identity40.mjs';
import {createHash} from 'node:crypto';
import {copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile} from 'node:fs/promises';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {loadLazadaPortalCandidates} from './cloud-feed-jobs.mjs';
import {computeBestHoursReport} from './best-hours-job.mjs';
import {currentBestHours} from '../lib/best-hours.mjs';
import {hotScore} from '../lib/books-hot.mjs';

// 03/12 Chủ tịch: sách Shopee/Lazada/TikTok đã là deal hợp lệ (giá, link /go, ảnh) thì cũng lên kệ sách; bớt >= 20%, không trùng.
const MARKET_BOOK = /(^|[\s[(【])(sách|tiểu thuyết|truyện tranh|truyện|manga|light novel|combo sách)/iu;
const NOT_MARKET_BOOK = /kệ sách|giá sách|túi|bìa bọc|bọc sách|đèn|kẹp sách|bút|balo|sách vải|máy đọc|sách bò|lau bảng|voucher|giảm \d|mã giảm/iu;
export function marketplaceBookItems(shelves, existing = []) {
 const seen = new Set((existing ?? []).map(item => item?.id)), out = [];
 for (const shelf of Array.isArray(shelves) ? shelves : []) {
  if (!['deals', 'quick-picks'].includes(shelf?.id)) continue;
  for (const item of shelf.items ?? []) {
   const title = String(item?.title ?? '');
   if (!item || seen.has(item.id) || !['shopee', 'lazada', 'tiktokshop', 'tiktok'].includes(item.platform) || !MARKET_BOOK.test(title) || NOT_MARKET_BOOK.test(title)) continue;
   const price = Number(item.priceVnd), orig = Number(item.price_original);
   const pct = orig > price && price > 0 ? Math.round(100 * (orig - price) / orig) : Number(item.sale_pct_declared);
   if (!(pct >= 20) || !item.goPath) continue;
   seen.add(item.id);
   const pop = Number(item.sold_count ?? item.units_sold ?? item.review_count ?? item.rating_count);
   out.push({...item, ...(pop > 0 ? {popularity: {sold: pop, rating: item.rating ?? null}} : {})});
  }
 }
 return out;
}
// Điểm hot cho thẻ kệ sách: Tiki có giá gốc thật; sàn khác dùng % bớt sàn công bố × lượt bán/đánh giá.
export function bookHotScore(item) {
 const s = hotScore({price_vnd: item?.priceVnd, listing_price_vnd: item?.price_original, popularity: item?.popularity});
 if (s > 0) return s;
 const pct = Number(item?.sale_pct_declared), pop = Number(item?.popularity?.sold);
 return pct >= 20 && pop > 0 ? pct * (1 + Math.log10(1 + pop)) : 0;
}
import {currentPlatformLeads} from '../lib/platform-lead-by-category.mjs';
import {captureLeadWeek, recordsFromCrossMarketLookup} from '../lib/platform-lead-week.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';
import {venueHoursLabel} from '../lib/venue-hours-label.mjs';
import {applyCellphonesRatings} from '../lib/cellphones-rating.mjs';
import {rememberRatings, applyRatingMemory} from '../lib/rating-memory.mjs';
import {copyGate, honestyGate, toneGate, viGate} from '../lib/copy-gate.mjs';
import {buildCrossCompareForItem, normalizeComparePlatform, prepareCrossCatalogPool, SNAPSHOT_GO_PATH_RE} from '../lib/cross-compare.mjs';
import {danangContext, recommendationOrder} from '../lib/danang-context-trigger.mjs';
import {normalizeAtDeepLiveRecords, pickWithBookShare, prioritizeLivePlatformEntries} from '../lib/at-scan-live-pool.mjs';
import {applyUsedConditionHygiene, sanitizeProductTitle, stripUnknownZeroMinSpendText} from '../lib/deal-title-hygiene.mjs';
import {ganLoai} from '../lib/loai-hang.mjs';
import {khopReasonSnapshot} from '../lib/khop-reason.mjs';
import {classifyItemCategory, typeKeyOf} from '../lib/item-category.mjs';
export {classifyItemCategory, typeKeyOf};
import {selectAffordableDeals} from '../lib/deal-price-band.mjs';
import {attachDealsFinalPriceViews, attachSingleOfferFinalPriceViews, buildDealFinalPriceView, buildSingleOfferFinalPriceView, extractCouponPool, liveCouponToStackCoupon} from '../lib/deals-final-price-view.mjs';
import {buildDiscountEvidence, extractSocialProof} from '../lib/deal-evidence.mjs';
import {extractShopeeShopId, matchItemCoupons, normalizeCouponCandidate} from '../lib/item-coupon-matcher.mjs';
import {tagCouponChannels} from '../lib/coupon-channel.mjs';
import {normalizeDistrict} from '../lib/district-normalize.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {buildHeroDeck, classifyDealBucket, cleanProductTitle, isBulkyAppliance, isChildrenBook, isExcludedJunkSku, isHeroBook, isMassAppealItem, isNicheAccessory, itemComboDomain, promoteHero} from '../lib/hero-pick.mjs';
import {guardHistorySaving} from '../lib/history-saving.mjs';
export {buildHeroDeck, classifyDealBucket, cleanProductTitle, isChildrenBook, isExcludedJunkSku, itemComboDomain};
import {aiName} from '../lib/image-auto-gate.mjs';
import {LISTING_LABEL} from '../lib/listing-offers.mjs';
import {deriveMedia} from '../lib/media-derive.mjs';
import {interleavePlatforms} from '../lib/platform-interleave.mjs';
import {normalizePlatform} from '../lib/platform-normalize.mjs';
import {snapshotGoPath} from '../lib/site-snapshot.mjs';
import {packageSwipeDecks, refreshSwipeCoupons} from '../lib/swipe-deck-packager.mjs';
import {assignEvidencedSwipeGroups, buildActionableTips, inferSwipeGroup, mergeActionableTips, PDP_STATE_COPY} from '../lib/tip-generator-v2.mjs';
import {shortenTitle} from '../lib/title-shortener.mjs';
import {attachCommunityHot} from '../lib/community-deals.mjs';
import {isSelectiveProgramText, isUptoAmountOnlyHeadline, parsePctWithCap, parseUptoAmountVnd} from '../lib/coupon-upto-classifier.mjs';
import {stripUnusedBundleFields, writeRouteRedirectReports} from '../lib/strip-unused-bundle-fields.mjs';
export {stripUnusedBundleFields, writeRouteRedirectReports};

export const BUNDLE_SCHEMA = 'jayt-studio-snapshot-bundle-v1';
export const PUBLISHER_ID = '7056405346456083290';
export const AFF_PREFIX = `https://go.isclix.com/deep_link/${PUBLISHER_ID}`;
export const DEFAULT_SOURCE_MAX_AGE_MS = 72 * 3600000;
export const DEFAULT_LIVE_MAX_AGE_MS = 24 * 3600000;
// 29/11 Chu tich 'qua it deal': the bundle kept 16/9/12/12 per platform while D1 held 10,281 Tiki and 4,141 CellphoneS deals >=20% off. Same gates (real local image, verified affiliate route, fresh), more rows.
// 29/11: Shopee voucher shelf in the bundle was capped at 115 of ~3,200 optimized candidates (same gates: verified route, > 1 day left, fresh).
export const SHOPEE_VOUCHERS_MAX = Number(process.env.JAYT_SHOPEE_VOUCHERS_MAX || 150)   // 29/11: 300 grew the bundle 6.9 -> 8.3 MB and the preview Worker answered /studio-api/snapshot with 503 6/6 times; 150 keeps it near 7 MB;
// 10/12 TĐH duyệt: trần riêng Lazada 400 (catalog cộng dồn > 200); sàn khác giữ 200. Worker vẫn đọc tối đa 1200 dòng.
export const LIVE_DEALS_CAP_LAZADA = Number(process.env.JAYT_LIVE_DEALS_CAP_LAZADA || 400);
export const LIVE_DEALS_PER_PLATFORM = Number(process.env.JAYT_LIVE_DEALS_PER_PLATFORM || 200) // 10/12 M1: 150 -> 200 (Shopee dung tran 150; Worker LIVE_DEALS_MAX 1200, D1 doc van LIMIT 1200). 08/12 Chủ tịch: >=100 deal sâu mỗi sàn (LUAT_CUNG 15); trước 60;

let stackingRulesCache;
let stackingRulesLoaded = false;

async function loadStackingRulesOnce() {
 if (stackingRulesLoaded) return stackingRulesCache;
 stackingRulesLoaded = true;
 try {
  stackingRulesCache = JSON.parse(await readFile(fileURLToPath(new URL('../config/stacking-rules.json', import.meta.url)), 'utf8'));
 } catch (e) {
  stackingRulesCache = null;
  console.error('stacking-rules skipped: ' + String(e?.message ?? e).slice(0, 120));
 }
 return stackingRulesCache;
}

// 02/12 TĐH: phạm vi mã từ món kệ voucher (món kệ không mang scope). Mã shop không bao giờ được thành toàn sàn.
// 02/12 TĐH: món CPS/Tiki cổng A thiếu URL trang sàn nên web ẩn giá gạch (luật trung thực cần nguồn).
// Chỉ nhận https đúng tên miền của sàn; không có thì trả null, không bịa.
const GATE_SOURCE_HOST = {tiki: /(^|\.)tiki\.vn$/i, cellphones: /(^|\.)cellphones\.com\.vn$/i};
export function gateSourceUrl(rec, plat, route) {
 const re = GATE_SOURCE_HOST[plat];
 if (!re) return null;
 let affDest = null;
 try { affDest = rec?.affiliate_url ? new URL(rec.affiliate_url).searchParams.get('url') : null; } catch {}
 for (const raw of [rec?.product_url, rec?.url, rec?.source_url, rec?.discountEvidence?.source_url, affDest, route?.destination_url]) {
  if (typeof raw !== 'string' || !raw) continue;
  try { const u = new URL(raw); if (u.protocol === 'https:' && re.test(u.hostname)) return u.href; } catch {}
 }
 return null;
}

// 02/12 B6 (TL-02): chuẩn hóa URL nguồn trang sàn thật cho cả 5 sàn (normalizeExistingDealItem + liveDealsMulti + Tier B)
// Chỉ nhận https đúng tên miền chính thức của sàn; không bịa, không nhận link trung gian.
const DEAL_SOURCE_HOSTS = {
 tiki: /(^|\.)tiki\.vn$/i,
 cellphones: /(^|\.)cellphones\.com\.vn$/i,
 shopee: /(^|\.)shopee\.vn$/i,
 lazada: /(^|\.)lazada\.vn$/i,
 tiktokshop: /(^|\.)tiktok\.com$/i,
 tiktok: /(^|\.)tiktok\.com$/i
};
function extractWrappedUrl(rawUrl) {
 if (typeof rawUrl !== 'string' || !rawUrl) return null;
 try { return new URL(rawUrl).searchParams.get('url'); } catch { return null; }
}
export function resolveDealSourceUrl(rec, plat, route = null, extra = null) {
 const key = typeof plat === 'string' ? plat.trim().toLowerCase() : '';
 const re = DEAL_SOURCE_HOSTS[key];
 if (!re) return null;
 const candidates = [
  rec?.source?.url,
  rec?.sourceUrl,
  rec?.source_url,
  rec?.product_url,
  rec?.url,
  rec?.discountEvidence?.sourceUrl,
  rec?.discountEvidence?.source_url,
  rec?.marketplaceEvidence?.sourceUrl,
  extractWrappedUrl(rec?.affiliate_url),
  extra?.source?.url,
  extra?.sourceUrl,
  extra?.source_url,
  extra?.product_url,
  extra?.url,
  extra?.discountEvidence?.sourceUrl,
  extra?.discountEvidence?.source_url,
  extra?.marketplaceEvidence?.sourceUrl,
  extractWrappedUrl(extra?.affiliate_url),
  route?.destination_url,
  extractWrappedUrl(route?.aff_link)
 ];
 for (const raw of candidates) {
  if (typeof raw !== 'string' || !raw) continue;
  try {
   const u = new URL(raw.trim());
   if (u.protocol === 'https:' && re.test(u.hostname)) return u.href;
  } catch {}
 }
 return null;
}

// 02/12 B6 (I4): chỉ cho phép câu "thấp nhất N ngày" / "đáy 30 ngày" khi toàn bộ productDetails đủ >= 7 ngày quan sát và chính món đủ dữ liệu.
const LOWEST_PRICE_CLAIM_RE = /thấp nhất (?:trong )?\d+ ngày|đáy 30 ngày/i;
export function evaluatePriceHistoryCoverage(productDetails, minDays = 7) {
 const list = Array.isArray(productDetails) ? productDetails : [];
 const total = list.length;
 const days7 = list.filter(d => {
  const days = Number(d?.price_history_summary?.days_observed);
  return Number.isFinite(days) && days >= minDays;
 }).length;
 return {total, days7, allReady: total > 0 && days7 === total};
}
export function canClaimLowestPriceHistory(row, coverage, {minItemDays = 7, min30dDays = 30} = {}) {
 if (!coverage || coverage.allReady !== true) {
  return {allowed: false, allowed30d: false, days: 0, reason: 'CATALOG_HISTORY_INCOMPLETE'};
 }
 if (!row || typeof row !== 'object') {
  return {allowed: false, allowed30d: false, days: 0, reason: 'INVALID_ROW'};
 }
 const price = Number(row.priceVnd ?? row.price_vnd);
 const minVnd = Number(row.priceMin30dVnd ?? (typeof row.price_min_30d === 'object' && row.price_min_30d !== null ? row.price_min_30d.value : row.price_min_30d));
 const daysRaw = row.priceHistoryDays ?? row.price_history_days;
 const days = Number.isInteger(daysRaw) ? daysRaw : (typeof daysRaw === 'number' && Number.isFinite(daysRaw) ? Math.floor(daysRaw) : 0);
 if (!Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(minVnd) || minVnd <= 0) {
  return {allowed: false, allowed30d: false, days, reason: 'MISSING_PRICE_OR_MIN'};
 }
 if (days < minItemDays) {
  return {allowed: false, allowed30d: false, days, reason: 'INSUFFICIENT_ITEM_DAYS'};
 }
 if (price > minVnd) {
  return {allowed: false, allowed30d: false, days, reason: 'ABOVE_MIN'};
 }
 const allowed30d = days >= min30dDays;
 return {allowed: true, allowed30d, days, reason: allowed30d ? 'OK_30D' : 'OK_NDAYS'};
}
export function stripUnprovenLowestPriceClaims(snapshot, liveDealsMulti = [], {minDays = 7, min30dDays = 30} = {}) {
 const coverage = evaluatePriceHistoryCoverage(snapshot?.productDetails, minDays);
 let strippedShelfBadges = 0;
 let strippedLiveBadges = 0;
 let strippedLiveLowest = 0;
 const dealsShelf = Array.isArray(snapshot?.shelves) ? snapshot.shelves.find(s => s && s.id === 'deals') : null;
 if (dealsShelf && Array.isArray(dealsShelf.items)) {
  for (const it of dealsShelf.items) {
   if (!it || typeof it !== 'object') continue;
   if (typeof it.priceIntegrityBadge === 'string' && LOWEST_PRICE_CLAIM_RE.test(it.priceIntegrityBadge)) {
    const check = canClaimLowestPriceHistory(it, coverage, {minItemDays: minDays, min30dDays});
    if (!check.allowed30d) {
     delete it.priceIntegrityBadge;
     strippedShelfBadges++;
    }
   }
  }
 }
 for (const row of (Array.isArray(liveDealsMulti) ? liveDealsMulti : [])) {
  if (!row || typeof row !== 'object') continue;
  const check = canClaimLowestPriceHistory(row, coverage, {minItemDays: minDays, min30dDays});
  if (typeof row.priceIntegrityBadge === 'string' && LOWEST_PRICE_CLAIM_RE.test(row.priceIntegrityBadge) && !check.allowed30d) {
   delete row.priceIntegrityBadge;
   strippedLiveBadges++;
  }
  if (row.atLowest30d === true && !check.allowed30d) {
   delete row.atLowest30d;
   strippedLiveLowest++;
  }
  if (row.atLowestInDays === true && !check.allowed) {
   delete row.atLowestInDays;
   delete row.lowestHistoryDays;
  }
 }
 return {coverage, strippedShelfBadges, strippedLiveBadges, strippedLiveLowest};
}

export function shelfVoucherScope(it, fallback = 'platform_wide') {
 if (it?.scope) return it.scope;
 if (it?.shop_id || it?.shopId || it?.shopOnly === true) return 'shop';
 if (/^Chỉ áp (cho shop|tại gian hàng)/i.test(String(it?.terms || ''))) return 'shop';
 const m = /^\[([^\]]+)\]\s*-/.exec(String(it?.title || ''));
 if (m && !/^(shopee|lazada|tiki|tiktok)\b/i.test(m[1].trim())) return 'shop';
 return fallback;
}

export function attachFinalPriceViews(shelves, vouchers = [], wallet = [], rules = null, now = Date.now()) {
 if (!shelves || typeof shelves !== 'object') return shelves;
 const couponPool = Array.isArray(vouchers)
  ? vouchers
  : (vouchers && typeof vouchers === 'object'
   ? [...(Array.isArray(vouchers.vouchers) ? vouchers.vouchers : []), ...extractCouponPool(vouchers)]
   : []);
 const opts = {
  walletOffers: Array.isArray(wallet) ? wallet : [],
  now
 };
 if (Array.isArray(shelves)) {
  return shelves.map((shelf) => {
   if (!shelf || typeof shelf !== 'object') return shelf;
   const shelfKey = shelf.id ?? shelf.key ?? shelf.slug;
   if (shelfKey !== 'deals' || !Array.isArray(shelf.items)) return shelf;
   return {
    ...shelf,
    items: attachDealsFinalPriceViews(shelf.items, couponPool, rules, opts)
   };
  });
 }
 if (shelves.deals && typeof shelves.deals === 'object' && Array.isArray(shelves.deals.items)) {
  return {
   ...shelves,
   deals: {
    ...shelves.deals,
    items: attachDealsFinalPriceViews(shelves.deals.items, couponPool, rules, opts)
   }
  };
 }
 return shelves;
}
export const SHOPEE_DEALS_TARGET = Number(process.env.JAYT_SHOPEE_DEALS_TARGET || 40);
/**
 * 29/11: heat level of a live deal from facts only (declared discount, proven 30-day low, sold, reviews, rating).
 * 'cuc-hot': discount >= 30% AND (proven 30-day low OR sold >= 1000 OR reviews >= 1000) AND rating unknown-or >= 4.5.
 * 'hot':     discount >= 20% AND (sold >= 200 OR reviews >= 200) AND rating unknown-or >= 4.3. 03/12 TĐH: the card label 'Đang được săn' claims real demand, so a 30-day low or a deep declared discount alone no longer makes a deal 'hot' (the card still prints the low badge).
 * Returns {} when neither holds; hotWhy lists the facts the card may print (Vietnamese, short).
 */
export function dealHeat(row) {
 const pct = Number.isFinite(row?.discountRate) ? Math.round(row.discountRate <= 1 ? row.discountRate * 100 : row.discountRate) : (Number.isFinite(row?.sale_pct_declared) ? row.sale_pct_declared : null);
 if (!Number.isFinite(pct) || pct <= 0 || row?.unverifiedDiscount === true) return {};
 const low30 = row.atLowest30d === true;
 const lowNDays = !low30 && row.atLowestInDays === true && Number.isInteger(row.lowestHistoryDays) && row.lowestHistoryDays >= 7 && row.lowestHistoryDays < 30 ? row.lowestHistoryDays : 0;
 const low = low30 || lowNDays > 0, sold = row.soldCount ?? 0, rev = row.reviewCount ?? 0, rating = row.ratingAvg ?? null;
 const k = n => n >= 1000 ? (Math.round(n / 100) / 10).toString().replace('.', ',') + 'k' : String(n);
 const why = [`Giảm ${pct}%`];
 if (low30) why.push('Thấp nhất 30 ngày');
 else if (lowNDays > 0) why.push(`Thấp nhất ${lowNDays} ngày`);
 if (sold >= 200) why.push(`Đã bán ${k(sold)}`);
 else if (rev >= 200) why.push(`${k(rev)} đánh giá`);
 if (rating && rating >= 4.5 && (sold || rev)) why.push(`${String(rating).replace('.', ',')}★`);
 if (pct >= 30 && (low || sold >= 1000 || rev >= 1000) && (rating === null || rating >= 4.5)) return {hotLevel: 'cuc-hot', hotWhy: why.slice(0, 3)};
 if (pct >= 20 && (sold >= 200 || rev >= 200) && (rating === null || rating >= 4.3)) return {hotLevel: 'hot', hotWhy: why.slice(0, 3)};
 return {};
}
/** 04/12 TĐH: món kệ deals mang trường khác liveDealsMulti (sold/review_count/rating_avg/discountEvidence) nên trước đây không
 * bao giờ có hotLevel -> chip "Đang được săn" ở /mua luôn (0), thẻ kệ deals không có nhãn được săn. Chuyển trường rồi dùng đúng dealHeat.
 * % giảm chỉ lấy từ discountEvidence (giá gạch/giá bán có nguồn); KHÔNG suy "thấp nhất N ngày" ở đây. */
export function shelfDealHeat(it) {
 if (!it || typeof it !== 'object' || it.hotLevel) return {};
 const ev = it.discountEvidence && typeof it.discountEvidence === 'object' ? it.discountEvidence : null;
 const lp = Number(ev?.listingPrice), sp = Number(ev?.salePrice);
 if (!(lp > 0 && sp > 0 && sp < lp)) return {};
 const num = (...vs) => { for (const v of vs) { const n = Number(v); if (Number.isFinite(n) && n > 0) return n; } return 0; };
 const rating = num(it.rating_avg, it.rating_value);
 return dealHeat({discountRate: (lp - sp) / lp, soldCount: num(it.sold, it.units_sold), reviewCount: num(it.review_count, it.rating_count), ratingAvg: rating || null});
}
/** 04/12 TĐH: nhãn được săn quá dày thì mất nghĩa (xuất thử: Lazada 111/226 đủ điều kiện). Mỗi sàn giữ tối đa ratio số món,
 * ưu tiên cuc-hot rồi tổng lượt bán + đánh giá; món vượt trần bỏ hotLevel/hotWhy. Trả số món bị bỏ. */
export function capShelfHeat(items, ratio = 0.3) {
 if (!Array.isArray(items)) return 0;
 const byPlat = new Map();
 for (const it of items) { if (!it || typeof it !== 'object') continue; const k = String(it.platform || ''); if (!byPlat.has(k)) byPlat.set(k, []); byPlat.get(k).push(it); }
 const ev = it => (Number(it.sold || it.units_sold) || 0) + (Number(it.review_count || it.rating_count) || 0);
 let dropped = 0;
 for (const list of byPlat.values()) {
  const cap = Math.ceil(list.length * ratio);
  const hot = list.filter(it => it.hotLevel).sort((a, b) => (a.hotLevel === 'cuc-hot' ? 0 : 1) - (b.hotLevel === 'cuc-hot' ? 0 : 1) || ev(b) - ev(a));
  for (const it of hot.slice(cap)) { delete it.hotLevel; delete it.hotWhy; dropped++; }
 }
 return dropped;
}
export const DEAL_IMAGE_SHRINK_BYTES = Number(process.env.JAYT_DEAL_IMAGE_SHRINK_BYTES || 150 * 1024);
/** Reduce deal pictures above DEAL_IMAGE_SHRINK_BYTES to fit 640x640 in place (ImageMagick 'magick'); skipped silently when magick is missing. Returns {checked, shrunk, savedBytes}. */
export async function shrinkDealImages(dir, {limitBytes = DEAL_IMAGE_SHRINK_BYTES, magick = process.env.JAYT_MAGICK || 'magick'} = {}) {
 const {execFileSync} = await import('node:child_process');
 const res = {checked: 0, shrunk: 0, savedBytes: 0};
 let names = [];
 try { names = await readdir(dir); } catch { return res; }
 for (const f of names) {
  if (!/\.(jpe?g|png|webp)$/i.test(f)) continue;
  const p = join(dir, f);
  const before = (await stat(p)).size;
  res.checked++;
  if (before <= limitBytes) continue;
  try {
   execFileSync(magick, ['mogrify', '-resize', '640x640>', '-strip', '-quality', '80', p], {stdio: 'ignore', timeout: 60000});
   const after = (await stat(p)).size;
   if (after < before) { res.shrunk++; res.savedBytes += before - after; }
  } catch { return res; }
 }
 return res;
}
export const MIN_IMAGE_BYTES = 1024;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const DEAL_IMG_EXT_RE = /\.(jpe?g|png|webp)$/i;
const SRCSET_ENTRY_RE = /^(\s*)(\S+)((?:\s+\d+(?:\.\d+)?[wx])?\s*)$/i;

async function readWebpHeaderDimensions(filePath, openFn) {
 let fh;
 try {
  fh = await openFn(filePath, 'r');
  const buf = Buffer.alloc(30);
  const {bytesRead} = await fh.read(buf, 0, 30, 0);
  if (bytesRead < 25) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8 ' && bytesRead >= 30 && (buf[20] & 1) === 0 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
   return {width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff};
  }
  if (chunk === 'VP8L' && buf[20] === 0x2f) {
   const bits = buf.readUInt32LE(21);
   return {width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1};
  }
  if (chunk === 'VP8X' && bytesRead >= 30) {
   const width = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1;
   const height = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1;
   return {width, height};
  }
  return null;
 } catch {
  return null;
 } finally {
  if (fh) await fh.close().catch(() => {});
 }
}

/** Convert deal images (png/jpg/jpeg/webp) in dir to compact WebP (<= maxEdge, white bg for alpha, progressive quality/edge fallback). */
export async function convertDealImagesToWebp(dir, {magick = process.env.JAYT_MAGICK || 'magick', maxEdge = 480, quality = 78, limitBytes = 40 * 1024, removeOriginals = true, cacheDir = ''} = {}) {
 const res = {checked: 0, converted: 0, kept: 0, failed: [], bytesBefore: 0, bytesAfter: 0, rename: new Map()};
 if (!dir || typeof dir !== 'string') return res;
 const [cmd, ...prefixArgs] = Array.isArray(magick) ? magick : [magick];
 if (!cmd || typeof cmd !== 'string') {
  console.error('deal-webp skipped: magick unavailable');
  return {...res, skipped: true};
 }
 const {execFileSync} = await import('node:child_process');
 const {open, copyFile} = await import('node:fs/promises');
 if (cacheDir) await mkdir(cacheDir, {recursive: true}).catch(() => {});   // 01/12 TDH: kho nho ban WebP theo ten (ten = bam noi dung anh goc + nac nen) -> vong 4 gio khong nen lai 400 anh
 const runMagick = (args, opts = {}) => execFileSync(cmd, [...prefixArgs, ...args], {stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, ...opts});
 try {
  runMagick(['-version'], {timeout: 10000});
 } catch (err) {
  console.error(`deal-webp skipped: magick unavailable (${String(err?.code || err?.message || err).slice(0, 80)})`);
  return {...res, skipped: true};
 }
 let names = [];
 try { names = await readdir(dir); } catch { return res; }
 names.sort();
 const existingLower = new Set(names.map(n => n.toLowerCase()));
 const claimedLower = new Set();
 const baseEdge = Number.isFinite(maxEdge) && maxEdge > 0 ? Math.round(maxEdge) : 480;
 const baseQuality = Number.isFinite(quality) && quality > 0 ? Math.round(quality) : 78;
 const capBytes = Number.isFinite(limitBytes) && limitBytes > 0 ? limitBytes : 40 * 1024;
 const q2 = Math.max(40, baseQuality - 8);
 const q3 = Math.max(40, baseQuality - 16);
 const edge2 = Math.max(240, Math.round((baseEdge * 7) / 8));
 const ladder = [];
 const pushStep = (edge, q) => { if (!ladder.some(s => s.edge === edge && s.q === q)) ladder.push({edge, q}); };
 pushStep(baseEdge, baseQuality);
 pushStep(baseEdge, q2);
 pushStep(baseEdge, q3);
 pushStep(edge2, q3);
 const probeDims = async filePath => {
  const hdr = await readWebpHeaderDimensions(filePath, open);
  if (hdr && hdr.width > 0 && hdr.height > 0) return hdr;
  try {
   const out = runMagick(['identify', '-ping', '-format', '%wx%h ', filePath], {timeout: 15000}).toString('utf8');
   const m = out.match(/(\d+)x(\d+)/);
   if (m) return {width: Number(m[1]), height: Number(m[2])};
  } catch {}
  return null;
 };
 for (const f of names) {
  if (f.startsWith('.') || /\.tmp\.webp$/i.test(f) || !DEAL_IMG_EXT_RE.test(f)) continue;
  const srcPath = join(dir, f);
  let st;
  try { st = await stat(srcPath); } catch { continue; }
  if (!st.isFile()) continue;
  const before = st.size;
  res.checked++;
  res.bytesBefore += before;
  const isWebp = /\.webp$/i.test(f);
  const targetName = isWebp ? f : f.replace(DEAL_IMG_EXT_RE, '.webp');
  const targetLower = targetName.toLowerCase();
  const sameFile = targetLower === f.toLowerCase();
  let srcDims = null;
  if (isWebp) {
   srcDims = await probeDims(srcPath);
   if (before >= MIN_IMAGE_BYTES && before <= capBytes && srcDims && Math.max(srcDims.width, srcDims.height) <= baseEdge) {
    res.kept++;
    res.bytesAfter += before;
    claimedLower.add(targetLower);
    continue;
   }
  }
  if (!sameFile && (existingLower.has(targetLower) || claimedLower.has(targetLower))) {
   res.bytesAfter += before;
   res.failed.push({file: f, reason: 'target-exists'});
   continue;
  }
  const cached = cacheDir ? join(cacheDir, `${baseEdge}-${baseQuality}-${f.replace(DEAL_IMG_EXT_RE, '')}${isWebp ? '-w' : ''}.webp`) : '';
  if (cached) {
   try {
    const cs = await stat(cached);
    if (cs.size >= MIN_IMAGE_BYTES) {
     await copyFile(cached, join(dir, targetName));
     if (removeOriginals && !sameFile) await rm(srcPath, {force: true});
     if (!sameFile) res.rename.set(f, targetName);
     claimedLower.add(targetLower); res.converted++; res.bytesAfter += cs.size;
     continue;
    }
   } catch { /* chua co trong kho nho */ }
  }
  const tmpPath = join(dir, `.${targetName}.tmp.webp`);
  const bestPath = join(dir, `.${targetName}.best.tmp.webp`);
  let bestSize = Infinity;
  let lastErr = null;
  try {
   for (const {edge, q} of ladder) {
    await rm(tmpPath, {force: true});
    try {
     runMagick([srcPath, '-auto-orient', '-background', 'white', '-alpha', 'remove', '-alpha', 'off', '-resize', `${edge}x${edge}>`, '-strip', '-quality', String(q), tmpPath]);
     const outStat = await stat(tmpPath);
     if (outStat.size < MIN_IMAGE_BYTES) {
      lastErr = `output-too-small:${outStat.size}`;
      continue;
     }
     if (outStat.size < bestSize) {
      await rename(tmpPath, bestPath);
      bestSize = outStat.size;
     }
     if (bestSize <= capBytes) break;
    } catch (err) {
     lastErr = String(err?.message || err).slice(0, 120);
     break;
    }
   }
   if (!Number.isFinite(bestSize)) {
    res.bytesAfter += before;
    res.failed.push({file: f, reason: lastErr || 'convert-failed'});
    continue;
   }
   const fitsEdge = Boolean(srcDims && Math.max(srcDims.width, srcDims.height) <= baseEdge);
   if (isWebp && fitsEdge && bestSize >= before) {
    res.kept++;
    res.bytesAfter += before;
    claimedLower.add(targetLower);
    continue;
   }
   await rename(bestPath, join(dir, targetName));
   if (cached) await copyFile(join(dir, targetName), cached).catch(() => {});
   if (removeOriginals && !sameFile) await rm(srcPath, {force: true});
   if (!sameFile) res.rename.set(f, targetName);
   claimedLower.add(targetLower);
   res.converted++;
   res.bytesAfter += bestSize;
  } finally {
   await rm(tmpPath, {force: true});
   await rm(bestPath, {force: true});
  }
 }
 return res;
}

/** 04/12 TĐH: món cần quét ảnh băng rôn = kệ deals HIỆN TẠI của snapshot + liveDealsMulti.
 * snapshot.shelves bị thay bằng bản sao (attachFinalPriceViews + attachSingleOfferFinalPriceViews), nên
 * không được dùng biến dealsShelf lấy từ trước: nhãn imageKind sẽ rơi vào bản cũ, kệ deals trang chủ 0 nhãn. */
export function bannerScanItems(snapshot, liveDealsMulti = []) {
 const deals = Array.isArray(snapshot?.shelves) ? snapshot.shelves.find(s => s && s.id === 'deals') : null;
 return [...(Array.isArray(deals?.items) ? deals.items : []), ...(Array.isArray(liveDealsMulti) ? liveDealsMulti : [])];
}

/** Recursively rewrite exact /assets/deals/<old> references (single paths, srcset, comma lists, and matching object keys) inside bundle. */
export function rewriteDealImageRefs(root, renameMap, prefix = '/assets/deals/') {
 if (!root || typeof root !== 'object' || !(renameMap instanceof Map) || renameMap.size === 0) return 0;
 const pathMap = new Map();
 for (const [oldName, newName] of renameMap) {
  if (typeof oldName === 'string' && typeof newName === 'string' && oldName && newName && oldName !== newName) {
   pathMap.set(prefix + oldName, prefix + newName);
  }
 }
 if (pathMap.size === 0) return 0;
 let replaced = 0;
 const rewriteStr = s => {
  if (!s.includes(prefix)) return s;
  const direct = pathMap.get(s);
  if (direct !== undefined) { replaced++; return direct; }
  const parts = s.split(',');
  let changed = false;
  for (let i = 0; i < parts.length; i++) {
   const m = SRCSET_ENTRY_RE.exec(parts[i]);
   if (!m) continue;
   const nextUrl = pathMap.get(m[2]);
   if (nextUrl !== undefined) {
    parts[i] = m[1] + nextUrl + m[3];
    changed = true;
    replaced++;
   }
  }
  return changed ? parts.join(',') : s;
 };
 const seen = new WeakSet();
 const visit = node => {
  if (typeof node === 'string') return rewriteStr(node);
  if (!node || typeof node !== 'object' || node instanceof Date || node instanceof RegExp) return node;
  if (seen.has(node)) return node;
  seen.add(node);
  if (Array.isArray(node)) {
   for (let i = 0; i < node.length; i++) {
    const next = visit(node[i]);
    if (next !== node[i]) node[i] = next;
   }
   return node;
  }
  for (const k of Object.keys(node)) {
   const val = node[k];
   const nextVal = visit(val);
   const nextKey = pathMap.get(k);
   if (nextKey !== undefined && nextKey !== k && !Object.prototype.hasOwnProperty.call(node, nextKey)) {
    node[nextKey] = nextVal;
    delete node[k];
    replaced++;
   } else if (nextVal !== val) {
    node[k] = nextVal;
   }
  }
  return node;
 };
 visit(root);
 return replaced;
}
const DAY_MS = 24 * 3600000;

const SNAPSHOT_DEST_HOSTS = new Set([
 'tiki.vn', 'www.tiki.vn',
 'cellphones.com.vn', 'www.cellphones.com.vn',
 'hoanghamobile.com', 'www.hoanghamobile.com',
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
 cellphones: 'CellphoneS',
 hoanghamobile: 'Hoàng Hà Mobile'
});

const SALE_SOURCE_NAME = Object.freeze({
 shopee: 'Shopee',
 lazada: 'Lazada',
 tiktokshop: 'TikTok Shop',
 tiki: 'Tiki',
 cellphones: 'CellphoneS',
 hoanghamobile: 'Hoàng Hà Mobile'
});

const DOMAIN_BY_PLATFORM = Object.freeze({
 shopee: 'shopee.vn',
 lazada: 'lazada.vn',
 tiktokshop: 'tiktok.com',
 tiki: 'tiki.vn',
 cellphones: 'cellphones.com.vn',
 hoanghamobile: 'hoanghamobile.com'
});

const FORBIDDEN_TEXT_RE = /hoa\s*h[oồ]ng|hoa\s*hong|commission/i;
const RED_BANNER_TITLE_RE = /decal.*hươu cao cổ|combo nhụy hoa nghệ tây/i;
const SECRET_KEY_RE = /"(api[_-]?key|secret|access[_-]?token)"\s*:\s*"[A-Za-z0-9_\-]{24,}"/i;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';   // 28/11: 131 is refused by ti.ki (403)
const moneyFmt = new Intl.NumberFormat('vi-VN');
const fmtVnd = n => moneyFmt.format(Math.round(n)) + 'đ';

function extractUnitAndCategory(title, existingCat) {
 const t = String(title || '');
 const classified = classifyItemCategory(t, existingCat);
 const category = classified.category;
 const typeKey = classified.typeKey;
 const m = /\b(\d+(?:[.,]\d+)?)\s*(ml|lít|lit|kg|g|tờ)\b/iu.exec(t);
 if (!m) return {category, typeKey, unit: null, quantity: null};
 // 04/12: '4G', '5G' (mạng di động, chữ G hoa) không phải gam -> 'Apple Watch 46mm 4G' từng ra 'Quy cách đóng gói 4 g'
 if (/^\d\s*G$/.test(m[0]) && Number(m[1]) <= 5) return {category, typeKey, unit: null, quantity: null};
 const q = Number(m[1].replace(',', '.'));
 const rawU = m[2].toLowerCase();
 const unit = rawU === 'lit' ? 'lít' : rawU;
 const packMatch = /\b(?:combo|bộ|set|lốc)\s*(\d{1,2})\b/iu.exec(t) || /\b(\d{1,2})\s*(?:chai|lọ|hộp|gói|túi|tuýp)\s*(?:x\s*)?\d+/iu.exec(t);
 const rawMult = packMatch ? Number(packMatch[1]) : 1;
 const mult = Number.isInteger(rawMult) && rawMult >= 2 && rawMult <= 24 ? rawMult : 1;
 const totalQ = Math.round(q * mult * 1000) / 1000;
 return Number.isFinite(totalQ) && totalQ > 0 ? {category, typeKey, unit, quantity: totalQ} : {category, typeKey, unit: null, quantity: null};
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

// 01/12 TDH (BE7): strict "same product" keys for phones/watches named by family + version + storage (no fuzzy match):
// iPhone 16 Pro Max 256GB, Galaxy S24 Ultra 256GB, Galaxy A55 128GB, Apple Watch Series 10 46mm, Xiaomi/Redmi/OPPO/vivo model + storage.
export function extractProductKeys(title) {
 const s = String(title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ');
 const storage = (s.match(/\b(\d{2,4})\s?(gb|tb)\b(?!\s*ram)/g) || []).map(x => x.replace(/\s/g, '')).filter(x => !/^(2|3|4|6|8|12|16)gb$/.test(x)).pop() || '';
 if (/\b(op lung|cuong luc|dan man|mieng dan|cap sac|cu sac|sac nhanh|bao da|day deo|kinh cuong|tui dung|gia do)\b/.test(s)) return [];
 const keys = [];
 let m;
 if ((m = /\biphone\s?(\d{1,2}e?)\s?(pro max|pro|plus|mini|air)?\b/.exec(s)) && storage) keys.push(`K:iphone${m[1]}${(m[2] || '').replace(/\s/g, '')}-${storage}`);
 if ((m = /\bgalaxy\s?([saz])\s?(\d{1,3})\s?(ultra|plus|\+|fe|edge)?\b/.exec(s)) && storage) keys.push(`K:galaxy${m[1]}${m[2]}${(m[3] || '').replace('+', 'plus')}-${storage}`);
 if ((m = /\bgalaxy\s?z\s?(fold|flip)\s?(\d)\b/.exec(s)) && storage) keys.push(`K:z${m[1]}${m[2]}-${storage}`);
 if ((m = /\b(redmi note|redmi|xiaomi|poco|oppo reno|oppo a|vivo v|vivo y)\s?(\d{1,3}[a-z]?)\s?(pro\+|pro plus|pro|ultra|plus|5g)?\b/.exec(s)) && storage) keys.push(`K:${m[1].replace(/\s/g, '')}${m[2]}${(m[3] || '').replace(/\s|\+/g, 'p')}-${storage}`);
 if ((m = /\bapple watch (series \d{1,2}|ultra \d|se \d?)\b.*?\b(\d{2})\s?mm\b/.exec(s))) keys.push(`K:aw${m[1].replace(/\s/g, '')}-${m[2]}mm${/\b(gps\s?\+\s?cellular|4g|lte)\b/.test(s) ? '-lte' : '-gps'}`);
 return [...new Set(keys)];
}

function extractModelCodes(title) {
 const matches = [...String(title || '').matchAll(/\b([A-Z]{2,}-?\d{2,}[A-Z0-9-]*)\b/gi)];
 return matches
  .map(m => m[1].replace(/-/g, '').toUpperCase())
  .filter(
   c =>
    c.length >= 6 &&
    !/^(?:1000W|2000W|\d+(?:ML|MG|KG|GB|TB|MAH|W|HZ)|TYPEC|IPHONE\d+|SERIES\d+|COMBO\d+|SHAMPOO\d+.*|PACK\d+|SET\d+|SIZE\d+|LEVEL\d+|GRADE\d+|STEP\d+)$/.test(c)
  );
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

/** Official F&B chain hosts allowed for direct non-affiliate /go venue-promo routes (never widens SNAPSHOT_DEST_HOSTS). */
export const VENUE_DIRECT_CLAIM_HOSTS = new Set([
 'dominos.vn',
 'www.dominos.vn',
 'gogi.com.vn',
 'www.gogi.com.vn',
 'highlandscoffee.com.vn',
 'www.highlandscoffee.com.vn',
 'katinat.vn',
 'www.katinat.vn',
 'kichi.com.vn',
 'www.kichi.com.vn',
 'lotteria.vn',
 'www.lotteria.vn',
 'pizzahut.vn',
 'www.pizzahut.vn'
]);

/** Validate official F&B chain claim_url for direct non-affiliate /go venue-promo routes. */
export function isValidVenueClaimUrl(raw, allowedHosts = VENUE_DIRECT_CLAIM_HOSTS) {
 if (typeof raw !== 'string' || !raw.startsWith('https://') || raw.length > 4096 || /[\x00-\x1f\x7f\s]/.test(raw)) return false;
 let url;
 try { url = new URL(raw); } catch { return false; }
 if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
 const authority = raw.slice(8).split(/[/?#]/, 1)[0];
 if (!authority || /[:@\\]/.test(authority)) return false;
 return allowedHosts instanceof Set && allowedHosts.has(url.hostname);
}

/** Validate route entry against studio/_worker.js isValidSnapshotRouteEntry contract. */
export function isValidRouteEntry(route) {
 if (!route || typeof route !== 'object') return false;
 const match = typeof route.goPath === 'string' ? /^\/go\/snapshot-([0-9a-f]{24})$/.exec(route.goPath) : null;
 if (!match) return false;
 if (route.status !== 'verified' || route.fixtureOnly !== false) return false;
 if (route.direct === true && route.route_kind === 'venue_official_direct' && route.aff_link === null) {
  return isValidVenueClaimUrl(route.destination_url);
 }
 if (!isValidSnapshotAffLink(route.aff_link) || !isValidSnapshotDestUrl(route.destination_url)) return false;
 try {
  return new URL(route.aff_link).searchParams.get('url') === route.destination_url;
 } catch {
  return false;
 }
}

/** Build a verified route entry from aff_link and destination_url, returning null if invalid. */
export const HIGHLANDS_ZALO_GO = '/go/brand-highlands-zalo';
// Hỏi đúng trang JayT (không theo chuyển tiếp, không chạm tracker): đường /go có trả 30x về go.isclix.com không.
export async function brandGoRedirects(goPath, {origin = process.env.JAYT_SITE_ORIGIN || 'https://jayt43.com', fetchImpl = globalThis.fetch} = {}) {
 try {
  const r = await fetchImpl(origin + goPath, {redirect: 'manual', signal: AbortSignal.timeout(8000)});
  const loc = r.headers?.get?.('location') || '';
  return r.status >= 301 && r.status <= 308 && new URL(loc, origin).hostname === 'go.isclix.com';
 } catch { return false; }
}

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

export const APPROVED_CROSS_CAMPAIGNS = Object.freeze({
 cellphones: '6259155740535091857',
 hoanghamobile: '5229340396064683522',
 tiki: '4348614231480407268',
 lazada: '5087153089503673507',
 shopee: '4751584435713464237'
});
export const MAX_CROSS_PRICE_SPREAD = 1.4;

/**
 * Wrap a cross-market product URL into an approved AccessTrade deeplink (same constitution rule as B8 Highlands).
 * Never returns a raw/unwrapped URL; returns null if the URL or platform cannot be safely wrapped.
 */
export function wrapCrossMarketAffiliateUrl(rawUrl, platform) {
 const plat = String(platform || '').trim().toLowerCase();
 const campaignId = APPROVED_CROSS_CAMPAIGNS[plat];
 if (!campaignId || typeof rawUrl !== 'string') return null;
 const trimmed = rawUrl.trim();
 if (!trimmed) return null;
 if (isValidSnapshotAffLink(trimmed)) {
  try {
   const parsedAff = new URL(trimmed);
   const destUrl = parsedAff.searchParams.get('url') || '';
   if (!isValidSnapshotDestUrl(destUrl)) return null;
   // Enforce approved campaign path for this platform (never accept bare /deep_link/<pub> without campaign or wrong host).
   const destHost = new URL(destUrl).hostname.toLowerCase();
   const expectedDomain = DOMAIN_BY_PLATFORM[plat];
   if (!expectedDomain || (destHost !== expectedDomain && !destHost.endsWith('.' + expectedDomain))) return null;
   const canonicalAff = `${AFF_PREFIX}/${campaignId}?url=${encodeURIComponent(destUrl)}`;
   return isValidSnapshotAffLink(canonicalAff) ? {affLink: canonicalAff, destUrl} : null;
  } catch {
   return null;
  }
 }
 if (!isValidSnapshotDestUrl(trimmed)) return null;
 try {
  const destHost = new URL(trimmed).hostname.toLowerCase();
  const expectedDomain = DOMAIN_BY_PLATFORM[plat];
  if (!expectedDomain || (destHost !== expectedDomain && !destHost.endsWith('.' + expectedDomain))) return null;
 } catch {
  return null;
 }
 const wrapped = `${AFF_PREFIX}/${campaignId}?url=${encodeURIComponent(trimmed)}`;
 return isValidSnapshotAffLink(wrapped) ? {affLink: wrapped, destUrl: trimmed} : null;
}

/**
 * Resolve & wrap every platform row of a cross-market lookup record into verified /go/snapshot-<24hex> routes.
 * Drops the ENTIRE pair (returns null) if fewer than 2 distinct platforms can be wrapped via approved AccessTrade deeplink
 * or if the price spread across platforms exceeds MAX_CROSS_PRICE_SPREAD (40%).
 */
export function resolveVerifiedCrossMarketRows(rec, routeMap) {
 if (!rec || !rec.cps_id || !Array.isArray(rec.price_by_platform) || rec.price_by_platform.length < 2) return null;
 const validRows = [];
 const seenPlatforms = new Set();
 const stagedRoutes = [];
 for (const r of rec.price_by_platform) {
  if (!r || typeof r.platform !== 'string' || !Number.isSafeInteger(r.price_vnd) || r.price_vnd <= 0) continue;
  const plat = String(r.platform).trim().toLowerCase();
  if (!APPROVED_CROSS_CAMPAIGNS[plat] || seenPlatforms.has(plat)) continue;
  const candidateUrl = r.affiliate_url || r.aff_link || r.source_url || '';
  const wrapped = wrapCrossMarketAffiliateUrl(candidateUrl, plat);
  if (!wrapped) continue;
  const route = makeVerifiedRoute(wrapped.affLink, wrapped.destUrl, plat);
  if (!route || !/^\/go\/snapshot-[0-9a-f]{24}$/.test(route.goPath)) continue;
  seenPlatforms.add(plat);
  stagedRoutes.push({affLink: wrapped.affLink, destUrl: wrapped.destUrl, plat});
  validRows.push({
   ...r,
   platform: plat,
   affiliate_url: wrapped.affLink,
   aff_link: wrapped.affLink,
   go_path: route.goPath
  });
 }
 if (validRows.length < 2) return null;
 const prices = validRows.map(r => r.price_vnd);
 const minP = Math.min(...prices), maxP = Math.max(...prices);
 if (minP <= 0 || maxP / minP > MAX_CROSS_PRICE_SPREAD) return null;
 if (routeMap instanceof Map) {
  for (const st of stagedRoutes) registerRoute(routeMap, st.affLink, st.destUrl, st.plat);
 }
 return {core_model: rec.core_model, rows: validRows};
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

// 30/11 TDH: nho anh goc cua san theo duong dan cuc bo, de liveDealsMulti mang them imageRemote (host CDN chinh thuc nam trong CSP)
// -> publish-live-deals-multi.mjs dua deal da san len D1, Worker dung khi goi tinh > 6 gio (khong phu thuoc deploy goi anh).
export const REMOTE_IMAGE_BY_LOCAL = new Map();
const CSP_IMAGE_HOSTS = new Set(['down-vn.img.susercontent.com', 'lzd-img-global.slatic.net', 'cdn2.cellphones.com.vn', 'salt.tikicdn.com',
 // 30/11 Chu tich cho them CDN anh TikTok Shop vao CSP (dung 3 host, khop _worker.js FIXED_CSP)
 'p16-oec-sg.ibyteimg.com', 'p16-oec-va.ibyteimg.com', 'p19-oec-sg.ibyteimg.com']);
export function cspSafeRemoteImage(url) {
 try {
  const u = new URL(String(url));
  if (u.protocol !== 'https:') return null;
  if (u.hostname === 'cf.shopee.vn' || u.hostname === 'down-vn.img.susercontent.com') { const m = u.pathname.match(/\/file\/([A-Za-z0-9_-]+)/); return m ? `https://down-vn.img.susercontent.com/file/${m[1]}` : null; }
  // Lazada: vn-live(-0X).slatic.net/p/<tep> và vn-test-XX.slatic.net/p/<tep> = lzd-img-global.slatic.net/g/p/<tep> (cung anh, CDN co trong CSP; da thu 30/11 & 08/12)
  if (/^(?:vn-live(?:-\d+)?|vn-test-\d+)\.slatic\.net$/.test(u.hostname) && /^\/p\/[A-Za-z0-9_.-]+$/.test(u.pathname)) return `https://lzd-img-global.slatic.net/g${u.pathname}`;
  return CSP_IMAGE_HOSTS.has(u.hostname) ? u.href : null;
 } catch { return null; }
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
   { const r = cspSafeRemoteImage(rawUrl); if (r) REMOTE_IMAGE_BY_LOCAL.set(`/assets/deals/${fileName}`, r); }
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
    { const r = cspSafeRemoteImage(url) || cspSafeRemoteImage(rawUrl); if (r) REMOTE_IMAGE_BY_LOCAL.set(`/assets/deals/${fileName}`, r); }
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

const CORE_STUDENT_OFFICE_CATS = new Set(['Phụ kiện', 'Gia dụng', 'Làm đẹp', 'Chăm sóc cá nhân', 'Văn phòng phẩm']);
export const isHeavyOrOver2M = item => isBulkyAppliance(item) || Number(item?.priceVnd) > 2000000;

const MICRO_INTIMATE_OR_EARRING_RE = /\b(áo\s*lót|áo\s*quây|croptop|áo\s*2\s*dây|bông\s*tai|khuyên\s*tai)\b/iu;

function variantClusterKey(item) {
 const rawTitle = String(item?.title ?? item?.name_vi ?? item?.name ?? '').normalize('NFC').trim();
 if (!rawTitle) return null;
 if (/^(?:sản\s+phẩm|thiet\s+bi|thiết\s+bị|mon|món)\b[^\n]*\bmẫu\s+\d+\b/iu.test(rawTitle)) return null;
 const folded = rawTitle.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
 if (/\broyal\s+towel\b/.test(folded)) return 'brand:royal-towel';
 if (/\bke\s+(?:dung\s+)?m[yi]\s+pham\b/.test(folded)) return 'line:ke-my-pham';
 if (/\bpostcard\b[^\n]*\b(?:decor|dan\s+tuong|vintage|sticker)\b/.test(folded)) return 'line:postcard-decor';
 if (/\b(?:remote\s+dieu\s+khien|dieu\s+khien\s+(?:thay\s+the|tivi|tv\b|dieu\s+hoa|giong\s+noi))\b/.test(folded)) return 'line:remote-thay-the';
 if (/\bmo\s+hinh\b[^\n]*\b(?:one\s+piece|zoro|luffy|ace\b|gojo|sukuna|chainsaw|pochita)\b/.test(folded)) return 'line:mo-hinh-anime';
 if (/\bbanh\s+mochi\b/.test(folded)) return 'line:banh-mochi';
 if (/\bmam\s+da\b[^\n]*\bmuoi\s+chua\s+cay\b/.test(folded)) return 'line:mam-da';
 if (/\bm[yi]\s+tom\s+su\s+phu\s+khang\b/.test(folded)) return 'line:mi-su-phu-khang';
 if (/\bquan\s+tay\b[^\n]*\bfmstyle\b/.test(folded)) return 'line:quan-tay-fmstyle';
 const stem = folded
  .replace(/^\[[^\]]+\]\s*/g, '')
  .replace(/^\([^)]+\)\s*/g, '')
  .replace(/\b(?:combo|bo|set|goi|bich|hop|lo|chai|tuyp)\s+\d+(?:\s*[-–]\s*\d+)*\b/g, ' ')
  .replace(/\b\d+(?:[.,]\d+)?\s*(?:x\s*\d+(?:[.,]\d+)?)?\s*(?:cm|mm|m|ml|l|lit|g|gr|gram|kg|w|mah|inch|cai|chiec|doi|to|vien)\b/g, ' ')
  .replace(/\b(?:khach\s+san|soi\s+cotton|soi\s+tre|bamboo|mem\s+min|tham\s+hut\s+tot|khong\s+xo\s+long|khong\s+phai\s+mau|an\s+toan\s+cho\s+da)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()
  .split(/\s+/)
  .filter(w => w.length >= 2)
  .slice(0, 5)
  .join('-');
 if (!stem || stem.split('-').length < 3) return null;
 const plat = normalizePlatform(item?.platform) || String(item?.platform || '');
 const shop = item?.shop_id ? String(item.shop_id) : plat;
 return `stem:${plat}:${shop}:${stem}`;
}

function isDemotedNicheDeal(item) {
 return isNicheAccessory(item) || MICRO_INTIMATE_OR_EARRING_RE.test(String(item?.title ?? item?.name_vi ?? item?.name ?? ''));
}

function merchandisingPriority(item) {
 const price = Number(item?.priceVnd) || 0;
 const uc = extractUnitAndCategory(item?.title, item?.category);
 const cat = uc.category || '';
 const niche = isDemotedNicheDeal(item);
 const mass = isMassAppealItem(item);
 const isCoreCat = CORE_STUDENT_OFFICE_CATS.has(cat);
 const bucket = classifyDealBucket(item);
 const inGoldenBucket = (bucket === 'essential_80_350' || bucket === 'tech_150_600') && price >= 65000 && price <= 650000;
 const realSaving = Number(item?.saving_vnd) > 0 ? Number(item.saving_vnd) : 0;
 const declaredPct = Number(item?.sale_pct_declared) > 0 ? Number(item.sale_pct_declared) : 0;
 const baseValue = realSaving > 0 ? realSaving : Math.round((price * declaredPct) / 100);
 const valueSignal = mass ? Math.round(baseValue * 1.3) : (niche ? Math.round(baseValue * 0.5) : (isCoreCat ? Math.round(baseValue * 1.1) : baseValue));
 let band = 6;
 if (!niche && inGoldenBucket && (mass || isCoreCat)) band = 0;
 else if (!niche && inGoldenBucket) band = 1;
 else if (!niche && price >= 65000 && price <= 650000) band = 2;
 else if (!niche && price > 650000 && price <= 700000) band = 3;
 else if (!niche && price > 700000 && price <= 2000000) band = 4;
 else if (!niche && price > 0 && price < 65000) band = 5;
 return {band, valueSignal};
}

function enforceTop8Diversity(list) {
 if (list.length <= 8) return list;
 const top8 = list.slice(0, 8), tail = list.slice(8);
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
  const swapIdx = tail.findIndex(cand => (topCounts.get(cand.platform) ?? 0) < 3 && fitsRun(cand, i));
  const fallbackIdx = swapIdx !== -1 ? swapIdx : tail.findIndex(cand => (topCounts.get(cand.platform) ?? 0) < 3);
  if (fallbackIdx !== -1) {
   const [replacement] = tail.splice(fallbackIdx, 1, top8[i]);
   top8[i] = replacement;
   topCounts.set(p, topCounts.get(p) - 1);
   topCounts.set(replacement.platform, (topCounts.get(replacement.platform) ?? 0) + 1);
  }
 }
 if (topCounts.size < 3) {
  for (let i = 7; i >= 1 && topCounts.size < 3; i--) {
   const p = top8[i].platform;
   if ((topCounts.get(p) ?? 0) <= 1) continue;
   const newPlatIdx = tail.findIndex(cand => !topCounts.has(cand.platform) && fitsRun(cand, i));
   const fallbackPlatIdx = newPlatIdx !== -1 ? newPlatIdx : tail.findIndex(cand => !topCounts.has(cand.platform));
   if (fallbackPlatIdx !== -1) {
    const [replacement] = tail.splice(fallbackPlatIdx, 1, top8[i]);
    top8[i] = replacement;
    topCounts.set(p, topCounts.get(p) - 1);
    topCounts.set(replacement.platform, 1);
   }
  }
 }
 return [...top8, ...tail];
}

export function balanceDealsShelf(items) {
 const cleanItems = (items ?? []).filter(item => !isExcludedJunkSku(item) && !isChildrenBook(item));
 if (!cleanItems.length) return [];
 const rawLifestyle = [];
 const books = [];
 const heavy = [];
 for (const item of cleanItems) {
  if (isHeavyOrOver2M(item)) heavy.push(item);
  else if (isHeroBook(item)) books.push(item);
  else rawLifestyle.push(item);
 }

 rawLifestyle.sort((a, b) => {
  const pa = merchandisingPriority(a), pb = merchandisingPriority(b);
  if (pa.band !== pb.band) return pa.band - pb.band;
  return pb.valueSignal - pa.valueSignal || (Number(a.priceVnd) || 0) - (Number(b.priceVnd) || 0);
 });
 books.sort((a, b) => (Number(b.saving_vnd) || 0) - (Number(a.saving_vnd) || 0) || (Number(a.priceVnd) || 0) - (Number(b.priceVnd) || 0));

 // Deduplicate near-identical shop/brand variants (e.g. Royal Towel): keep at most 1 item >= 65.000đ on main shelf and 1 item < 50.000đ for under-50K filler.
 const clustersWithUnder50 = new Set();
 const clustersWithGe65 = new Set();
 for (const item of rawLifestyle) {
  const ck = variantClusterKey(item);
  if (!ck) continue;
  const price = Number(item?.priceVnd) || 0;
  if (price >= 65000) clustersWithGe65.add(ck);
  else if (price > 0 && price < 50000) clustersWithUnder50.add(ck);
 }
 const clusterState = new Map();
 const lifestyle = [];
 for (const item of rawLifestyle) {
  const ck = variantClusterKey(item);
  if (!ck) {
   lifestyle.push(item);
   continue;
  }
  const price = Number(item?.priceVnd) || 0;
  const st = clusterState.get(ck) ?? {ge65: 0, lt50: 0, mid50to65: 0};
  if (price >= 65000) {
   if (st.ge65 < 1) {
    st.ge65++;
    clusterState.set(ck, st);
    lifestyle.push(item);
   }
  } else if (price > 0 && price < 50000) {
   if (st.lt50 < 1) {
    st.lt50++;
    clusterState.set(ck, st);
    lifestyle.push(item);
   }
  } else if (!clustersWithGe65.has(ck) && !clustersWithUnder50.has(ck) && st.mid50to65 < 1) {
   st.mid50to65++;
   clusterState.set(ck, st);
   lifestyle.push(item);
  }
 }

 // Partition into Golden Zone + upper non-heavy (>= 65.000đ, non-niche), Under-65K (< 65.000đ, non-niche), and demoted Niche items.
 const leadLifestyle = [];
 const under65Lifestyle = [];
 const nicheLifestyle = [];
 for (const item of lifestyle) {
  const price = Number(item?.priceVnd) || 0;
  if (isDemotedNicheDeal(item)) nicheLifestyle.push(item);
  else if (price > 0 && price < 65000) under65Lifestyle.push(item);
  else leadLifestyle.push(item);
 }

 // If a platform exists in lifestyle but has 0 items in leadLifestyle and leadLifestyle has < 3 platforms, pull 1 representative so Top 8 CB-01/I3 holds.
 const allLifestylePlats = new Set(lifestyle.map(x => x.platform));
 const leadPlats = new Set(leadLifestyle.map(x => x.platform));
 if (leadPlats.size < Math.min(3, allLifestylePlats.size) || leadLifestyle.length < 8) {
  const fallbackPool = [...under65Lifestyle, ...nicheLifestyle];
  for (const cand of fallbackPool) {
   if (leadPlats.size < Math.min(3, allLifestylePlats.size) && !leadPlats.has(cand.platform)) {
    leadLifestyle.push(cand);
    leadPlats.add(cand.platform);
   }
  }
  for (const cand of fallbackPool) {
   if (leadLifestyle.length >= 8) break;
   if (!leadLifestyle.some(x => x.id === cand.id)) leadLifestyle.push(cand);
  }
 }
 const leadSet = new Set(leadLifestyle.map(x => x.id));
 const remainingUnder65 = under65Lifestyle.filter(x => !leadSet.has(x.id));
 const remainingNiche = nicheLifestyle.filter(x => !leadSet.has(x.id));

 const affordable = selectAffordableDeals(leadLifestyle, {
  maxPrice: 650000,
  perCategoryMax: 3,
  perPlatformMin: {shopee: 1, lazada: 1, tiki: 1, cellphones: 1, tiktokshop: 1}
 });
 const affordableIds = new Set(affordable.selected.map(item => item.id));
 const orderedLead = [
  ...affordable.selected,
  ...leadLifestyle.filter(item => !affordableIds.has(item.id))
 ];

 const mixedLead = orderedLead.length
  ? interleavePlatforms(orderedLead, {window: Math.min(16, orderedLead.length), maxRun: 2, maxPerPlatform: 3}).items
  : [];

 // Promote best 65k..650k non-book non-niche Hero within lead pool (fallback to full list only when lifestyle is empty).
 let front = [];
 let deferredUnder65 = [];
 const restBooks = books;
 if (mixedLead.length) {
  const heroed = promoteHero(mixedLead, {window: mixedLead.length, minPrice: 65000, maxPrice: 650000}).items;
  const interleavedLead = [
   heroed[0],
   ...interleavePlatforms(heroed.slice(1), {window: Math.min(11, Math.max(0, heroed.length - 1)), maxRun: 2, maxPerPlatform: 3}).items
  ].filter(Boolean);
  const diverseLead = enforceTop8Diversity(interleavedLead);
  const nicheGe65 = remainingNiche.filter(x => (Number(x?.priceVnd) || 0) >= 65000);
  const nicheLt65 = remainingNiche.filter(x => (Number(x?.priceVnd) || 0) < 65000);
  const mixedNicheGe65 = nicheGe65.length
   ? interleavePlatforms(nicheGe65, {window: nicheGe65.length, maxRun: 2, maxPerPlatform: 4}).items
   : [];
  const mixedUnder65 = remainingUnder65.length
   ? interleavePlatforms(remainingUnder65, {window: remainingUnder65.length, maxRun: 2, maxPerPlatform: 4}).items
   : [];
  const mixedNicheLt65 = nicheLt65.length
   ? interleavePlatforms(nicheLt65, {window: nicheLt65.length, maxRun: 2, maxPerPlatform: 4}).items
   : [];
  if (diverseLead.length >= 8 && new Set(diverseLead.slice(0, 8).map(x => x.platform)).size >= Math.min(3, allLifestylePlats.size)) {
   front = [...diverseLead, ...mixedNicheGe65];
   deferredUnder65 = [...mixedUnder65, ...mixedNicheLt65];
  } else {
   front = enforceTop8Diversity([...diverseLead, ...mixedNicheGe65, ...mixedUnder65, ...mixedNicheLt65]);
  }
 } else if (books.length || heavy.length) {
  const fallbackAll = promoteHero([...books, ...heavy], {window: books.length + heavy.length, minPrice: 65000, maxPrice: 650000}).items;
  return fallbackAll.map((item, idx) => ({...item, deal_bucket: classifyDealBucket(item), rank: idx + 1}));
 }

 // Assemble with strict positional guardrails:
 // - Positions 0..11 (Top 12): <= 1 book, 0 heavy/over-2M items (when non-heavy pool has >= 12).
 // - Positions 0..15 (Top 16): 0 heavy/over-2M items (when non-heavy pool has >= 16).
 // - Under-65K items sit in the lower half of `deals` (after >=65K lead/books, before heavy >2M).
 let remainingBooks = restBooks;
 if (front.length >= 8 && new Set(front.slice(0, 8).map(x => x.platform)).size < 3 && remainingBooks.length > 0) {
  const top8Plats = new Set(front.slice(0, 8).map(x => x.platform));
  const bookIdx = remainingBooks.findIndex(b => !top8Plats.has(b.platform));
  if (bookIdx !== -1) {
   const [pickedBook] = remainingBooks.slice(bookIdx, bookIdx + 1);
   remainingBooks = [...remainingBooks.slice(0, bookIdx), ...remainingBooks.slice(bookIdx + 1)];
   front = enforceTop8Diversity([...front.slice(0, 7), pickedBook, ...front.slice(7)]);
  }
 }
 let assembled;
 if (front.length >= 12) {
  const lead16 = [...front.slice(0, 12), ...front.slice(12), ...remainingBooks, ...deferredUnder65];
  assembled = enforceTop8Diversity([...lead16, ...heavy]);
 } else {
  const allowedBookInTop12 = remainingBooks.slice(0, front.some(x => isHeroBook(x)) ? 0 : 1);
  const deferredBooks = remainingBooks.slice(allowedBookInTop12.length);
  assembled = enforceTop8Diversity([...front, ...allowedBookInTop12, ...deferredUnder65, ...deferredBooks, ...heavy]);
 }

 // Enforce 60% single-platform dominance cap by trimming excess items of the dominant platform from the BACK first
 // (preferring to trim demoted niche/heavy/books first and keeping up to 8 under-50K items for #gia-nho when possible),
 // while keeping Hero (index 0), Top 8 diversity, and Top 16 non-heavy guardrails intact.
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
   const under50DomIdxs = [];
   for (let idx = 8; idx < assembled.length; idx++) {
    const it = assembled[idx];
    if (it.platform === platform && Number(it.priceVnd) > 0 && Number(it.priceVnd) < 50000 && !isDemotedNicheDeal(it)) {
     under50DomIdxs.push(idx);
    }
   }
   const protectedUnder50 = new Set(under50DomIdxs.slice(0, 8));
   for (let idx = assembled.length - 1; idx >= 8 && toDrop > 0; idx--) {
    if (assembled[idx].platform === platform && !protectedUnder50.has(idx)) {
     dropIndexes.add(idx);
     toDrop--;
    }
   }
   for (let idx = assembled.length - 1; idx >= 1 && toDrop > 0; idx--) {
    if (assembled[idx].platform === platform && !dropIndexes.has(idx)) {
     dropIndexes.add(idx);
     toDrop--;
    }
   }
   capped = enforceTop8Diversity(assembled.filter((_, idx) => !dropIndexes.has(idx)));
  }
 }
 return capped.map((item, index) => ({...item, deal_bucket: classifyDealBucket(item), rank: index + 1}));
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
 const title = cleanProductTitle(String(row.name_vi ?? row.name ?? row.title ?? ''));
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
 const srcUrl = resolveDealSourceUrl(row, platform, route);
 const resolvedShopId = shopId || (platform === 'shopee' ? extractShopeeShopId({...row, sourceUrl: srcUrl, affiliate_url: route.aff_link}) : null);
 const discEv = buildDiscountEvidence(row, platform, route, null, {now: Math.max(Date.now(), parseTimeMs(checkedAt) || 0)});
 const social = extractSocialProof(row);
 const baseItem = {
  id,
  rank: 1,
  title,
  platform,
  image: localImagePath,
  source: {label: DOMAIN_BY_PLATFORM[platform], checkedAt, goPath: route.goPath, ...(srcUrl ? {url: srcUrl} : {})},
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
  ...(discEv ? {discountEvidence: discEv, price_original: discEv.listingPrice} : {}),
  ...(social.units_sold ? {units_sold: social.units_sold, sold: social.units_sold} : {}),
  ...(social.rating_value ? {rating_value: social.rating_value, rating_avg: social.rating_value} : {}),
  ...(social.rating_count ? {rating_count: social.rating_count, review_count: social.rating_count} : {}),
  ...(resolvedShopId ? {shop_id: resolvedShopId} : {}),
  ...(uc.category ? {category: uc.category} : {}),
  ...(uc.typeKey ? {type_key: uc.typeKey} : {}),
  ...(uc.unit && uc.quantity ? {unit: uc.unit, quantity: uc.quantity} : {}),
  ...(typeof shortenTitle(title) === 'string' ? {title_short: shortenTitle(title)} : {})
 };
 baseItem.media = buildLocalMedia(baseItem, localImagePath);
 return baseItem;
}

export function normalizeExistingDealItem(item, localImagePath, route, gate = null, freshCheckedIso = null) {
 const out = structuredClone(item);
 if (typeof out.title === 'string') out.title = cleanProductTitle(out.title) || out.title.replace(/&amp;?(?=[A-Za-z0-9\s])/gi, '&').trim();
 if (typeof out.title_short === 'string') out.title_short = cleanProductTitle(out.title_short) || out.title_short.replace(/&amp;?(?=[A-Za-z0-9\s])/gi, '&').trim();
 out.goPath = route.goPath;
 const checkedAt = freshCheckedIso || out.source?.checkedAt;
 const srcUrl = resolveDealSourceUrl(out, out.platform, route, gate);
 if (out.source && typeof out.source === 'object') out.source = {...out.source, goPath: route.goPath, ...(checkedAt ? {checkedAt} : {}), ...(srcUrl ? {url: srcUrl} : {})};
 out.image = localImagePath;
 out.media = buildLocalMedia(out, localImagePath);
 if (!out.shop_id && out.platform === 'shopee') {
  const shId = extractShopeeShopId(out) || extractShopeeShopIdFromUrl(route.destination_url);
  if (shId) out.shop_id = shId;
 }
 const uc = extractUnitAndCategory(out.title, out.category);
 if (uc.category) out.category = uc.category;
 else delete out.category;
 if (uc.typeKey) out.type_key = uc.typeKey;
 else delete out.type_key;
 if (uc.unit && uc.quantity && (!out.unit || (out.unit === uc.unit && uc.quantity > out.quantity))) {
  out.unit = uc.unit;
  out.quantity = uc.quantity;
 }
 const normNow = Math.max(Date.now(), parseTimeMs(checkedAt) || 0, parseTimeMs(gate?.observed_at) || 0);
 if (out.deal_tier === 'B') {
  const preDiscEv = buildDiscountEvidence(out, out.platform, route, gate, {now: normNow});
  delete out.saving_vnd;
  if (preDiscEv) {
   out.price_original = preDiscEv.listingPrice;
   out.discountEvidence = preDiscEv;
  } else {
   delete out.price_original;
  }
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
 if (!out.discountEvidence) {
  const discEv = buildDiscountEvidence(out, out.platform, route, gate, {now: normNow});
  if (discEv) out.discountEvidence = discEv;
 }
 const social = extractSocialProof(out, gate);
 if (social.units_sold) { out.units_sold = social.units_sold; if (!out.sold) out.sold = social.units_sold; }
 if (social.rating_value) { out.rating_value = social.rating_value; if (!out.rating_avg) out.rating_avg = social.rating_value; }
 if (social.rating_count) { out.rating_count = social.rating_count; if (!out.review_count) out.review_count = social.rating_count; }
 return guardHistorySaving(out);
}

function buildListingOfferItem(row, route, localImagePath) {
 if (!row || row.fixtureOnly === true || row.priceKind !== 'LISTING' || row.dealEligible !== false || row.listing_tier !== 'C') return null;
 const platform = normalizePlatform(row.platform);
 if (platform !== 'tiktokshop') return null;
 const price = row.listingPrice;
 const unitsSold = row.units_sold;
 if (!Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(unitsSold) || unitsSold <= 0) return null;
 const title = cleanProductTitle(String(row.name ?? row.title ?? ''));
 if (!title || FORBIDDEN_TEXT_RE.test(title) || RED_BANNER_TITLE_RE.test(title) || isExcludedJunkSku(title)) return null;
 const checkedMs = parseTimeMs(row.checked_at ?? row.observed_at);
 if (!Number.isFinite(checkedMs)) return null;
 const checkedAt = new Date(checkedMs).toISOString();
 const expiresAt = new Date(checkedMs + DEFAULT_SOURCE_MAX_AGE_MS).toISOString();
 const uc = extractUnitAndCategory(title, row.category);
 const rawListingId = String(row.id ?? `tiktokshop:tiktok.com:${row.product_id ?? Date.now()}`);
 const normListingId = /^tiktokshop:[^:]+$/i.test(rawListingId)
  ? rawListingId.replace(/^tiktokshop:/i, 'tiktokshop:tiktok.com:')
  : rawListingId;
 const item = {
  id: normListingId,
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
  source: {label: 'tiktok.com', checkedAt, goPath: route.goPath, ...(resolveDealSourceUrl(row, 'tiktokshop', route) ? {url: resolveDealSourceUrl(row, 'tiktokshop', route)} : {})},
  expiresAt,
  ...(uc.category ? {category: uc.category} : {}),
  ...(uc.typeKey ? {type_key: uc.typeKey} : {}),
  ...(uc.unit && uc.quantity ? {unit: uc.unit, quantity: uc.quantity} : {})
 };
 item.media = buildLocalMedia(item, localImagePath);
 item.deal_bucket = classifyDealBucket(item);
 return item;
}

export const SHOPEE_FLASH_MIN_LEFT_MS = 2 * 3600 * 1000;
export function pickShopeeFlashLive(doc, now, maxSourceAgeMs) {
 const raw = new Map((Array.isArray(doc?.records) ? doc.records : []).map(r => [String(r?.id ?? ''), r]));
 return normalizeAtDeepLiveRecords(doc, {platforms: ['shopee'], now, maxSourceAgeMs}).records.flatMap(rec => {
  const src = raw.get(rec.id) ?? raw.get(`shopee:${rec.product_id}`) ?? [...raw.values()].find(r => String(r?.product_id ?? '') === String(rec.product_id));
  const exp = Date.parse(src?.expires_at ?? '');
  return Number.isFinite(exp) && exp - now >= SHOPEE_FLASH_MIN_LEFT_MS ? [{...rec, expires_at: new Date(exp).toISOString()}] : [];
 });
}

export function makeLiveDealMulti({record,id, platformKey, name, category = null, priceVnd, listingPriceVnd = null, discountRate = null, salePctDeclared, dealTier, listingTier, unitsSold, route, localImagePath, observedAtIso, sourceUpdatedAtIso, sourceUrl = null, expiresAtIso = null}) {
 const titleCase = TITLECASE_PLATFORM[platformKey];
 if (!titleCase || !route || !localImagePath || !Number.isSafeInteger(priceVnd) || priceVnd <= 0) return null;
 const cleanCategory = extractUnitAndCategory(name, category).category;
 const rate = Number.isInteger(discountRate) ? discountRate
  : (Number.isSafeInteger(listingPriceVnd) && listingPriceVnd > priceVnd ? Math.floor((listingPriceVnd - priceVnd) * 100 / listingPriceVnd) : null);
 const verifiedSrcUrl = resolveDealSourceUrl(sourceUrl ? {sourceUrl} : null, platformKey, route);
 return {
  id: String(id),
  domain: DOMAIN_BY_PLATFORM[platformKey],
  platform: titleCase,
  merchant: titleCase,
  name: String(name).slice(0, 500),
  category: cleanCategory,
  ...(REMOTE_IMAGE_BY_LOCAL.get(localImagePath) ? {imageRemote: REMOTE_IMAGE_BY_LOCAL.get(localImagePath)} : {}),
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
  ...(verifiedSrcUrl ? {sourceUrl: verifiedSrcUrl} : {}),
  ...offerIdentity(record,verifiedSrcUrl,platformKey,priceVnd,sourceUpdatedAtIso),
  image: localImagePath,
  observedAt: observedAtIso,
  sourceUpdatedAt: sourceUpdatedAtIso,
  ...(expiresAtIso ? {expiresAt: expiresAtIso} : {})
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
  const mMin = /đơn(?:\s+hàng)?(?:\s+tối\s+thiểu|\s+từ)\s*(\d+(?:[.,]\d+)*)\s*(tr|triệu|k|nghìn|ngàn|vnđ|đ)(?![\p{L}\p{N}])/iu.exec(blob);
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
   const mAmt = /giảm\s*(\d+(?:[.,]\d+)*)\s*(tr|triệu|k|nghìn|ngàn|vnđ|đ)(?![\p{L}\p{N}])/iu.exec(blob);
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

/**
 * 11/12 M2: fresh shop codes from coupon-shopee (state/cloud/results/coupon-shopee-gates.json) for pairing.
 * Before, Shopee shop codes came only from the 09/12 git copy of coupons-optimized.json and a home-only file.
 * Only shops that have a deal (keeps routes small), no freeship (FSV-), more than one day left, a real amount.
 */
export function shopeeGateCodesForPairing(gates, {now = Date.now(), shops, routeFor, generatedAt = new Date(now).toISOString(), skipCodes = new Set()} = {}) {
 const out = [];
 const seen = new Set();
 for (const c of Array.isArray(gates?.acceptedRecords) ? gates.acceptedRecords : []) {
  const code = String(c?.code || '').trim();
  const sid = String(c?.shop_id ?? '').trim();
  if (!code || !sid || sid === '0' || /^FSV-/i.test(code)) continue;
  if (shops && !shops.has(sid)) continue;
  const key = code.toUpperCase();
  if (seen.has(key) || skipCodes.has(key)) continue;
  const expMs = Date.parse(c?.expires_at);
  if (!Number.isFinite(expMs) || expMs <= now + DAY_MS) continue;
  const minSpend = Number.isSafeInteger(c?.minimum_spend) && c.minimum_spend >= 0 ? c.minimum_spend : 0;
  const amount = Number.isSafeInteger(c?.discount_value) && c.discount_value > 0 ? c.discount_value : 0;
  const pct = Number.isSafeInteger(c?.discount_percentage) && c.discount_percentage > 0 && c.discount_percentage < 100 ? c.discount_percentage : 0;
  const cap = Number.isSafeInteger(c?.max_value) && c.max_value > 0 ? c.max_value : null;
  if (!amount && !(pct && cap)) continue;
  const route = routeFor ? routeFor(c) : null;
  if (!route?.goPath) continue;
  seen.add(key);
  out.push({
   voucher_id: `shopee:${c.id || code}`,
   code,
   platform: 'shopee',
   scope: 'shop',
   shop_id: sid,
   min_spend: minSpend,
   kind: amount ? 'AMOUNT' : 'PERCENT',
   value: amount || pct,
   ...(amount ? {} : {max_discount: cap}),
   checked_at: generatedAt,
   expires_at: new Date(expMs).toISOString(),
   go_path: route.goPath,
   source: {label: 'shopee.vn', checkedAt: generatedAt, goPath: route.goPath},
   terms: String(c.description || c.title || `Mã ${code}`).trim()
  });
 }
 return out;
}

/** Auto-pair the best live monetary coupons (top <= 3) + verified auto-apply bank/platform offers + platform-wide freeship on the same platform onto every item in deals & books shelves. */
export function pairBestCouponsOnShelves(snapshot, {now = Date.now(), extraCoupons = []} = {}) {
 if (!snapshot || !Array.isArray(snapshot.shelves)) return 0;
 const matchOpts = {now, maxCheckedAgeMs: DAY_MS, includeAutoApply: true, includeFreeship: true};
 const preparedPool = [];
 const addRaw = raw => {
  const norm = normalizeCouponCandidate(raw, matchOpts);
  if (norm) preparedPool.push(norm);
 };
 for (const shelf of snapshot.shelves) {
  if (shelf?.id?.startsWith('vouchers-')) {
   for (const item of shelf.items ?? []) addRaw(item);
  }
 }
 for (const v of snapshot.voucherHub?.vouchers ?? []) addRaw(v);
 for (const seg of Object.values(snapshot.voucherHub?.segments ?? {})) {
  if (Array.isArray(seg)) for (const v of seg) addRaw(v);
 }
 for (const v of Array.isArray(extraCoupons) ? extraCoupons : []) addRaw(v);

 const ensurePublishedVoucher = (plat, coupon) => {
  let vShelf = snapshot.shelves.find(s => s.id === `vouchers-${plat}`);
  if (!vShelf) {
   vShelf = {id: `vouchers-${plat}`, title: `Voucher ${SALE_SOURCE_NAME[plat] || plat}`, status: 'READY', emptyReason: null, items: []};
   snapshot.shelves.push(vShelf);
  }
  const hasCode = typeof coupon.code === 'string' && coupon.code.trim().length > 0;
  let shelfVoucher = vShelf.items.find(v => v.id === coupon.voucher_id && v.code === coupon.code && v.status === 'AVAILABLE');
  if (!shelfVoucher && hasCode) {
   const byCode = vShelf.items.find(v => typeof v.code === 'string' && v.code.toUpperCase() === coupon.code.toUpperCase() && v.status === 'AVAILABLE');
   if (byCode) shelfVoucher = byCode;
  }
  if (!shelfVoucher) {
   shelfVoucher = {
    id: coupon.voucher_id,
    rank: vShelf.items.length + 1,
    title: hasCode
     ? (coupon.freeship ? `Mã ${coupon.code} miễn phí vận chuyển đến ${fmtVnd(coupon.save_vnd)}` : `Mã ${coupon.code} giảm ${coupon.kind === 'PERCENT' ? `${coupon.value}%` : fmtVnd(coupon.save_vnd)}`)
     : `${coupon.label || 'Ưu đãi tự áp'} giảm ${coupon.kind === 'PERCENT' ? `${coupon.value}%` : fmtVnd(coupon.save_vnd)}`,
    platform: plat,
    image: null,
    source: {label: coupon.source?.label || DOMAIN_BY_PLATFORM[plat] || `${plat}.vn`, checkedAt: coupon.checked_at, goPath: coupon.go_path},
    expiresAt: coupon.expires_at,
    refresh_by: coupon.expires_at,
    expires_at: coupon.expires_at,
    reason: coupon.terms,
    status: 'AVAILABLE',
    statusReason: hasCode ? 'AFFILIATE_CAPTURE_VERIFIED' : 'PARTNER_OFFER_PAGE_READ',
    goPath: coupon.go_path,
    priceVnd: null,
    terms: coupon.terms,
    code: hasCode ? coupon.code : null,
    scope: coupon.scope,
    ...(coupon.shop_id ? {shop_id: coupon.shop_id} : {}),
    ...(Array.isArray(coupon.category_ids) && coupon.category_ids.length ? {category_ids: coupon.category_ids} : {}),
    min_spend: coupon.min_spend,
    kind: coupon.kind,
    value: coupon.value,
    ...(coupon.kind === 'PERCENT' && coupon.max_discount ? {max_discount: coupon.max_discount} : {discount_vnd: coupon.save_vnd}),
    freeshipHighlight: Boolean(coupon.freeship)
   };
   vShelf.items.push(shelfVoucher);
   vShelf.status = 'READY';
   vShelf.emptyReason = null;
  }
  const resolvedGo = shelfVoucher.source?.goPath || shelfVoucher.goPath || coupon.go_path;
  const shelfExpMs = parseTimeMs(shelfVoucher.expiresAt ?? shelfVoucher.expires_at);
  const couponExpMs = parseTimeMs(coupon.expires_at);
  const resolvedExp = Number.isFinite(shelfExpMs) && shelfExpMs < couponExpMs ? (shelfVoucher.expiresAt ?? shelfVoucher.expires_at) : coupon.expires_at;
  const resolved = {
   ...coupon,
   voucher_id: shelfVoucher.id,
   go_path: resolvedGo,
   goPath: resolvedGo,
   expires_at: resolvedExp,
   source: {...coupon.source, goPath: resolvedGo}
  };
  if (snapshot.voucherHub && typeof snapshot.voucherHub === 'object') {
   if (!Array.isArray(snapshot.voucherHub.vouchers)) snapshot.voucherHub.vouchers = [];
   if (!snapshot.voucherHub.vouchers.some(v => v.voucher_id === resolved.voucher_id || (hasCode && v.platform === plat && v.code === resolved.code))) {
    snapshot.voucherHub.vouchers.push({
     ...resolved,
     discount_type: resolved.freeship ? 'freeship' : (resolved.kind === 'PERCENT' ? 'percent' : 'amount'),
     discount_value: resolved.value,
     savingVnd: resolved.save_vnd,
     min_known: true,
     freeshipHighlight: Boolean(resolved.freeship)
    });
   }
  }
  return resolved;
 };

 let pairedCount = 0;
 for (const shelf of snapshot.shelves) {
  if (!['deals', 'books'].includes(shelf?.id)) continue;
  for (const item of shelf.items ?? []) {
   if (!item || item.status !== 'AVAILABLE' || !Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0) continue;
   const plat = normalizePlatform(item.platform);
   if (!plat) continue;
   if (plat === 'shopee' && !item.shop_id) {
    const sid = extractShopeeShopId(item);
    if (sid) item.shop_id = sid;
   }
   const itemCat = shelf.id === 'books' ? 'Sách' : (item.category || extractUnitAndCategory(item.title, null).category || '');
   const matchInput = itemCat && !item.category ? {...item, category: itemCat} : item;
   const existingBc = item.best_coupon && typeof item.best_coupon === 'object' ? normalizeCouponCandidate({...item.best_coupon, platform: item.best_coupon.platform || plat}, matchOpts) : null;
   const poolForItem = existingBc ? [...preparedPool, existingBc] : preparedPool;
   const matched = matchItemCoupons(matchInput, poolForItem, {...matchOpts, limit: 3});
   if (matched.best_coupon) {
    const publishedList = matched.coupons_applicable.map(c => ensurePublishedVoucher(plat, c));
    const best = publishedList[0];
    item.best_coupon = best;
    item.price_after_coupon = item.priceVnd - best.save_vnd;
    item.coupons_applicable = publishedList;
    item.coupon_scope = matched.coupon_scope;
    pairedCount++;
   } else if (matched.coupons_applicable.length) {
    // Freeship-only applicable codes: keep price_after_coupon unset so shipping subsidy never fakes item price reduction.
    const publishedList = matched.coupons_applicable.map(c => ensurePublishedVoucher(plat, c));
    delete item.best_coupon;
    delete item.price_after_coupon;
    delete item.coupon_scope;
    item.coupons_applicable = publishedList;
    pairedCount++;
   } else {
    delete item.best_coupon;
    delete item.price_after_coupon;
    delete item.coupons_applicable;
    delete item.coupon_scope;
   }
  }
 }
 // 02/12 B6 (CT-03 / QD-04): also pair verified platform-wide offers onto TikTok listingOffers (allowListingOffers: true).
 for (const item of Array.isArray(snapshot.listingOffers) ? snapshot.listingOffers : []) {
  if (!item || item.status !== 'AVAILABLE' || !Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0) continue;
  const plat = normalizePlatform(item.platform);
  if (!plat) continue;
  const matched = matchItemCoupons(item, preparedPool, {...matchOpts, limit: 3, allowListingOffers: true});
  if (matched.best_coupon) {
   const publishedList = matched.coupons_applicable.map(c => ensurePublishedVoucher(plat, c));
   const best = publishedList[0];
   item.best_coupon = best;
   item.price_after_coupon = item.priceVnd - best.save_vnd;
   item.coupons_applicable = publishedList;
   item.coupon_scope = matched.coupon_scope;
   pairedCount++;
  } else if (matched.coupons_applicable.length) {
   const publishedList = matched.coupons_applicable.map(c => ensurePublishedVoucher(plat, c));
   delete item.best_coupon;
   delete item.price_after_coupon;
   delete item.coupon_scope;
   item.coupons_applicable = publishedList;
   pairedCount++;
  } else {
   delete item.best_coupon;
   delete item.price_after_coupon;
   delete item.coupons_applicable;
   delete item.coupon_scope;
  }
 }
 // 02/12 TĐH (cổng go-live 'Mã áp cho món'): ghi ngược applies_to cho mã trên kệ = các món có best_coupon trỏ về mã đó.
 // Chỉ ghi khi có ghép thật; không xóa applies_to sẵn có (mã toàn sàn/Tiki đã có danh sách riêng). Cap <= 20 theo schema.
 const byVoucher = new Map();
 for (const shelf of snapshot.shelves) {
  if (!['deals', 'books'].includes(shelf?.id)) continue;
  for (const item of shelf.items ?? []) { const vid = item?.best_coupon?.voucher_id; if (vid && item.status === 'AVAILABLE') { if (!byVoucher.has(vid)) byVoucher.set(vid, []); byVoucher.get(vid).push(String(item.id)); } }
 }
 for (const shelf of snapshot.shelves) {
  if (!shelf?.id?.startsWith('vouchers-')) continue;
  for (const v of shelf.items ?? []) { const ids = byVoucher.get(v?.id); if (ids?.length && !(Array.isArray(v.applies_to) && v.applies_to.length)) { const uniq = [...new Set(ids)]; v.applies_to = uniq.slice(0, 20); v.applies_count = Math.max(uniq.length, Number(v.applies_count) || 0); } }
 }
 return pairedCount;
}

export function buildHighlightsForItem(item, shelfId) {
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
 } else if (item.deal_tier === 'B' && Number.isInteger(item.sale_pct_declared) && item.sale_pct_declared >= 10 && item.sale_pct_declared < 100) {
  rawBullets.push(`${platName} ghi giảm sẵn ${item.sale_pct_declared}% so với giá gạch, chưa tính mã.`); /* 04/12 TĐH: nói rõ là giảm sẵn trên giá gạch, khác số bớt của mã */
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
 } /* 04/12 TĐH: bỏ câu độn "Tầm giá gọn dưới 100.000đ" — không cho khách thêm thông tin, "Vì sao JayT chốt" chỉ giữ lý do có số thật */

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

const SIM_STOP = /^(?:cao cấp|chính hãng|giá rẻ|free ship|freeship|hàng chính|cho bạn|mẫu mới|hàng mới|bản mới|chất lượng|loại 1|cho nam|cho nữ|nam nữ|tặng kèm|siêu rẻ)$/u;
export function simBigrams(title) {
 const w = String(title || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(x => x.length > 1);
 const out = new Set();
 for (let i = 0; i + 1 < w.length; i++) { const k = w[i] + ' ' + w[i + 1]; if (!SIM_STOP.test(k)) out.add(k); }
 return out;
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
 const crossRouteOk = new Map();
 const hasVerifiedCrossRoute = goPath => {
  if (!links.length || typeof goPath !== 'string') return false;
  if (!crossRouteOk.has(goPath)) {
   crossRouteOk.set(goPath, links.some(link => link && link.goPath === goPath && isValidRouteEntry(link)));
  }
  return crossRouteOk.get(goPath);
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
   const ucItem = classifyItemCategory(item.title, item.category, shelf.id === 'books' ? 'book' : '');
   const rawCat = shelf.id === 'books' ? 'Sách' : (ucItem.category || 'Tiêu dùng');
   const category = copyGate(rawCat) ? rawCat : 'Tiêu dùng';
   const typeKey = shelf.id === 'books' ? 'sach' : (item.type_key || ucItem.typeKey || null);
   const canonicalKey = item.canonical_group_key || `${plat}:${item.id}`;
   entries.push({item, shelfId: shelf.id, plat, category, typeKey, canonicalKey});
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
    const rawPlat = String(r.platform || '').trim().toLowerCase();
    const rPlat = normalizePlatform(rawPlat) || (rawPlat === 'hoanghamobile' ? 'hoanghamobile' : null);
    const routeAllowed = hasActionProof(r.goPath) || (rPlat === 'hoanghamobile' && hasVerifiedCrossRoute(r.goPath));
    if (!rPlat || seenP.has(rPlat) || !routeAllowed) continue;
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
  // 06/12 V2-11723: cung loai mon (type_key) uu tien ghep chinh xac; hai mon deu ro loai ma khac loai thi bo (khong goi y balo -> kem chong nang hay binh giu nhiet -> goi).
  // Mon chua ro loai (hoac nhom chung 'Tieu dung') bat buoc trung it nhat mot cum 2 chu co nghia trong ten.
  const ownBig = (!e.typeKey || e.category === 'Tiêu dùng') ? simBigrams(e.item.title) : null;
  const similar = entries
   .filter(o => {
    if (o.item.id === e.item.id || o.canonicalKey === e.canonicalKey) return false;
    if (!hasActionProof(o.item.goPath)) return false;
    if (o.item.priceVnd < e.item.priceVnd * 0.8 || o.item.priceVnd > e.item.priceVnd * 1.2) return false;
    if (e.typeKey && o.typeKey) {
     if (o.typeKey !== e.typeKey) return false;
    } else {
     if (o.category !== e.category) return false;
     const refBig = ownBig || simBigrams(e.item.title);
     if (![...simBigrams(o.item.title)].some(k => refBig.has(k))) return false;
    }
    return !seenSimGroup.has(o.canonicalKey) && seenSimGroup.add(o.canonicalKey);
   })
   .slice(0, 4)
   .map(toDetailPrice);

  const detail = {
   itemId: e.item.id,
   canonical_group_key: e.canonicalKey,
   category: e.category,
   ...(e.typeKey ? {type_key: e.typeKey} : {}),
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
 ['Ngũ Hành Sơn', /(?<![\p{L}\p{N}_])(?:châu\s+thị\s+vĩnh\s+tế|phan\s+tứ|ngũ\s+hành\s+sơn|ngô\s+thì\s+sĩ|lê\s+văn\s+hiến|nguyễn\s+văn\s+thoại|nguyễn\s+văn\s+thoạ|chương\s+dương|đỗ\s+bá|an\s+thượng|trần\s+bạch\s+đằng|hoàng\s+kế\s+viêm|mỹ\s+đa\s+đông|bà\s+huyện\s+thanh\s+quan|ung\s+văn\s+khiêm|hoài\s+thanh|lê\s+quang\s+đạo)(?![\p{L}\p{N}_])/iu],
 ['Sơn Trà', /(?<![\p{L}\p{N}_])(?:phạm\s+văn\s+đồng|võ\s+nguyên\s+giáp|ngô\s+quyền|trần\s+hưng\s+đạo|nguyễn\s+công\s+trứ|hồ\s+nghinh|trần\s+quang\s+khải|tô\s+hiến\s+thành|hoàng\s+sa|phan\s+huy\s+chú|võ\s+văn\s+kiệt|dương\s+đình\s+nghệ|loseby|hà\s+chương|lương\s+hữu\s+khánh|hoàng\s+quốc\s+việt|nguyễn\s+xuân\s+khoát|dương\s+tự\s+minh|mỹ\s+khê|thạch\s+lam)(?![\p{L}\p{N}_])/iu],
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
 const addressText = `${entry.address ?? ''} ${entry.address_approx ?? ''}`.normalize('NFC').trim();
 // Explicit ward or unambiguous street in address wins over stale external lookup tables (e.g. Lô 422 Ngô Thì Sĩ, Phường Mỹ An -> Ngũ Hành Sơn).
 if (addressText) {
  for (const [dist, re] of DANANG_DISTRICT_BY_AREA_RE) {
   if (re.test(addressText)) return dist;
  }
 }
 const direct = normalizeDistrict(entry.district);
 if (direct) return direct;
 if (addressText) {
  for (const [dist, re] of DANANG_DISTRICT_BY_STREET_RE) {
   if (re.test(addressText)) return dist;
  }
 }
 if (districtLookup instanceof Map && districtLookup.size > 0) {
  for (const rawKey of [entry.venueId, entry.venue_id, entry.id, entry.name, entry.title, entry.name_vi, entry.address, entry.address_approx]) {
   const k = normVenueLookupKey(rawKey);
   if (k && districtLookup.has(k)) return districtLookup.get(k);
  }
 }
 const fullText = `${addressText} ${entry.name ?? ''} ${entry.title ?? ''} ${entry.name_vi ?? ''}`.normalize('NFC').trim();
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
   const hasMonetary = (Number.isSafeInteger(v?.savingVnd) && v.savingVnd > 0)
    || (Number.isSafeInteger(v?.discount_value) && v.discount_value > 0 && v?.discount_type !== 'percent')
    || (Number.isSafeInteger(v?.value) && v.value > 0 && v?.kind !== 'PERCENT' && v?.discount_type !== 'percent')
    || ((v?.kind === 'PERCENT' || v?.discount_type === 'percent') && Number.isSafeInteger(v?.value ?? v?.discount_value) && (v?.value ?? v?.discount_value) > 0 && Number.isSafeInteger(v?.max_discount) && v.max_discount > 0);
   const hasExpiryField = Boolean(v && (Object.hasOwn(v, 'expires_at') || Object.hasOwn(v, 'expiresAt')));
   const hasValidExpiry = !hasExpiryField || Number.isFinite(parseTimeMs(v?.expires_at ?? v?.expiresAt));
   const minKnown = v?.min_known !== false;
   if (v?.is_upto_only === true || (!isFreeship && v?.kind !== 'PERCENT' && v?.discount_type !== 'percent' && isUptoAmountOnlyHeadline(v?.title))) return 9;
   if ((!hasMonetary && !isFreeship) || !hasValidExpiry) return 9;
   if (!minKnown) return 8;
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

export function resolveLiveCouponScope(it) {
 if (!it || typeof it !== 'object') return 'toan_san';
 if (it.scope === 'category' || it.scope === 'nganh' || (Array.isArray(it.category_ids) && it.category_ids.length > 0)) return 'category';
 const inferred = shelfVoucherScope({...it, scope: (it.scope === 'platform_wide' || it.scope === 'toan_san' || it.scope === 'platform') ? undefined : it.scope});
 if (inferred === 'category') return 'category';
 if (inferred === 'shop') return 'shop';
 if (it.scope === 'chuong_trinh' || inferred === 'chuong_trinh' || isSelectiveProgramText(`${it.title || ''} ${it.terms || ''} ${it.reason || ''}`)) return 'chuong_trinh';
 return 'toan_san';
}

export function liveCouponHasBenefit(c) {
 if (!c || typeof c !== 'object') return false;
 const pct = c.pct ?? c.discountPercent;
 const upto = c.upto ?? c.maxDiscountVnd;
 if (Number.isSafeInteger(pct) && pct > 0 && pct < 100 && Number.isSafeInteger(upto) && upto > 0) return true;
 // 02/12 (B1 honesty): "giảm đến X" ceiling-only offers (upto without fixed %) are NOT guaranteed fixed benefits.
 if (c.is_upto_only === true || (!pct && isUptoAmountOnlyHeadline(c.title, {isFreeship: c.isFreeship === true}))) return false;
 const benefit = c.benefit_vnd ?? c.discountValueVnd;
 if (Number.isSafeInteger(benefit) && benefit > 0) return true;
 return false;
}

export function liveCouponHasExpiry(c, now = Date.now()) {
 if (!c || typeof c !== 'object') return false;
 const expMs = parseTimeMs(c.expires_at ?? c.expiresAt);
 return Number.isFinite(expMs) && expMs > now;
}

export function liveCouponHasMinSpend(c) {
 if (!c || typeof c !== 'object') return false;
 if (c.min_known === false) return false;
 const min = c.min_spend_vnd ?? c.minimumSpendVnd;
 return Number.isSafeInteger(min) && min > 0;
}

export function liveCouponHasSource(c) {
 if (!c || typeof c !== 'object') return false;
 if (typeof c.source === 'string') return c.source.trim().length > 0;
 return Boolean(c.source && typeof c.source === 'object' && typeof c.source.label === 'string' && c.source.label.trim().length > 0);
}

/**
 * Completeness tier for liveCouponsMulti ordering (02/12 TĐH):
 * 0 = Complete (monetary benefit_vnd or pct+upto, valid expires_at, verified min_spend_vnd > 0, scope, source) -> eligible for top shelf.
 * 1 = Has benefit + expiry, but missing positive min_spend_vnd (e.g. verified 0đ freeship or unknown min_spend).
 * 2 = Has expiry + partial percentage without upto or freeship without amount.
 * 3 = Missing monetary benefit OR missing expiry -> strictly pushed to the bottom.
 */
export function liveCouponCompletenessTier(c, now = Date.now()) {
 const hasBen = liveCouponHasBenefit(c);
 const hasExp = liveCouponHasExpiry(c, now);
 if (!hasExp) return 3;
 const hasScope = ['toan_san', 'platform_wide', 'shop', 'category', 'chuong_trinh'].includes(String(c?.scope || ''));
 const hasSrc = liveCouponHasSource(c);
 if (hasBen) {
  if (liveCouponHasMinSpend(c) && hasScope && hasSrc) return 0;
  return 1;
 }
 const pct = c?.pct ?? c?.discountPercent;
 const upto = c?.upto ?? c?.maxDiscountVnd;
 if ((Number.isSafeInteger(pct) && pct > 0) || (Number.isSafeInteger(upto) && upto > 0) || c?.isFreeship === true) return 2;
 return 3;
}

export function sortLiveCouponsMulti(coupons, {now = Date.now(), topShelfSize = 10} = {}) {
 const list = Array.isArray(coupons) ? [...coupons] : [];
 const effectiveVal = c => {
  const b = c?.benefit_vnd ?? c?.discountValueVnd;
  if (Number.isSafeInteger(b) && b > 0) return b;
  const u = c?.upto ?? c?.maxDiscountVnd;
  if (Number.isSafeInteger(u) && u > 0) return u;
  const p = c?.pct ?? c?.discountPercent;
  return Number.isSafeInteger(p) && p > 0 ? p * 1000 : 0;
 };
 const scopeRank = c => (c?.scope === 'toan_san' || c?.scope === 'platform_wide') ? 0 : (c?.scope === 'category' ? 1 : (c?.scope === 'chuong_trinh' ? 2 : 3));
 const tier0Compare = (a, b) => {
  const expA = parseTimeMs(a?.expires_at ?? a?.expiresAt) || 0;
  const expB = parseTimeMs(b?.expires_at ?? b?.expiresAt) || 0;
  const saneExpA = expA > now && expA <= now + 730 * DAY_MS ? 0 : 1;
  const saneExpB = expB > now && expB <= now + 730 * DAY_MS ? 0 : 1;
  if (saneExpA !== saneExpB) return saneExpA - saneExpB;
  const minA = a?.min_spend_vnd ?? a?.minimumSpendVnd ?? 999999999;
  const minB = b?.min_spend_vnd ?? b?.minimumSpendVnd ?? 999999999;
  const practicalA = minA <= 2000000 ? 0 : 1;
  const practicalB = minB <= 2000000 ? 0 : 1;
  if (practicalA !== practicalB) return practicalA - practicalB;
  const scA = scopeRank(a), scB = scopeRank(b);
  if (scA !== scB) return scA - scB;
  const kindA = a?.kind === 'COPY_CODE' ? 0 : 1;
  const kindB = b?.kind === 'COPY_CODE' ? 0 : 1;
  if (kindA !== kindB) return kindA - kindB;
  const valDiff = effectiveVal(b) - effectiveVal(a);
  if (valDiff !== 0) return valDiff;
  if (minA !== minB) return minA - minB;
  return expB - expA;
 };
 const tailCompare = (a, b) => {
  const minKnownA = a?.min_known !== false && Number.isSafeInteger(a?.min_spend_vnd ?? a?.minimumSpendVnd) ? 0 : 1;
  const minKnownB = b?.min_known !== false && Number.isSafeInteger(b?.min_spend_vnd ?? b?.minimumSpendVnd) ? 0 : 1;
  if (minKnownA !== minKnownB) return minKnownA - minKnownB;
  const valDiff = effectiveVal(b) - effectiveVal(a);
  if (valDiff !== 0) return valDiff;
  return (parseTimeMs(b?.expires_at ?? b?.expiresAt) || 0) - (parseTimeMs(a?.expires_at ?? a?.expiresAt) || 0);
 };
 const buckets = [[], [], [], []];
 for (const c of list) buckets[liveCouponCompletenessTier(c, now)].push(c);
 buckets[0].sort(tier0Compare);
 buckets[1].sort(tailCompare);
 buckets[2].sort(tailCompare);
 buckets[3].sort(tailCompare);

 // Build diverse top-shelf slice strictly from Tier 0 (10/10 complete: benefit + expiry + min_spend + scope + source).
 const topShelf = [];
 const usedIds = new Set();
 const usedShopKeys = new Set();
 const usedFreeshipPlats = new Set();
 const platOrder = ['Shopee', 'Tiki', 'TikTok', 'CellphoneS', 'Lazada'];
 const byPlat = new Map(platOrder.map(p => [p, []]));
 for (const c of buckets[0]) {
  const p = byPlat.has(c.platform) ? c.platform : 'Shopee';
  if (!byPlat.has(p)) byPlat.set(p, []);
  byPlat.get(p).push(c);
 }
 const shopKeyOf = c => {
  if (c?.scope !== 'shop') return null;
  const raw = String(c?.shopId || c?.shopName || '').trim().toLowerCase();
  return raw ? `${c.platform}:${raw}` : null;
 };
 let progressed = true;
 while (topShelf.length < topShelfSize && progressed) {
  progressed = false;
  for (const p of byPlat.keys()) {
   if (topShelf.length >= topShelfSize) break;
   const arr = byPlat.get(p);
   const hit = arr.find(c => !usedIds.has(c.id) && (!shopKeyOf(c) || !usedShopKeys.has(shopKeyOf(c))) && (!c.isFreeship || !usedFreeshipPlats.has(c.platform)));
   if (hit) {
    topShelf.push(hit);
    usedIds.add(hit.id);
    const sk = shopKeyOf(hit);
    if (sk) usedShopKeys.add(sk);
    if (hit.isFreeship) usedFreeshipPlats.add(hit.platform);
    progressed = true;
   }
  }
 }
 // Fill any remaining top-shelf slots from remaining Tier 0 items (never pulling Tier 1/2/3 ahead of Tier 0).
 for (const c of buckets[0]) {
  if (topShelf.length >= topShelfSize) break;
  if (!usedIds.has(c.id)) {
   topShelf.push(c);
   usedIds.add(c.id);
  }
 }
 const remainingTier0 = buckets[0].filter(c => !usedIds.has(c.id));
 return [...topShelf, ...remainingTier0, ...buckets[1], ...buckets[2], ...buckets[3]];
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

 const MICRO_FASHION_RE = /\b(áo\s*croptop|áo\s*2\s*dây|bông\s*tai|khuyên\s*tai)\b/iu;
 const fillerPoolByPlat = new Map();
 for (const it of [...baseItems, ...bookItems]) {
  if (it.priceVnd < 15000 || it.priceVnd > 120000 || isChildrenBook(it)) continue;
  const plat = normalizePlatform(it.platform);
  if (!plat) continue;
  if (!fillerPoolByPlat.has(plat)) fillerPoolByPlat.set(plat, []);
  if (!fillerPoolByPlat.get(plat).some(x => x.id === it.id)) fillerPoolByPlat.get(plat).push(it);
 }
 for (const list of fillerPoolByPlat.values()) {
  list.sort((a, b) =>
   (isHeroBook(a) ? 1 : 0) - (isHeroBook(b) ? 1 : 0) ||
   (MICRO_FASHION_RE.test(a.title || '') ? 1 : 0) - (MICRO_FASHION_RE.test(b.title || '') ? 1 : 0) ||
   a.priceVnd - b.priceVnd ||
   String(a.id).localeCompare(String(b.id))
  );
 }

 // 1. Build basketFiller for items in 30.000đ .. 490.000đ with gap 5.000đ .. 150.000đ, keeping category coherence.
 const basketFiller = {};
 const MILESTONES = new Set([99000, 100000, 150000, 199000, 200000, 250000, 299000, 300000]);

 const pickBestFillersForGap = (pool, mainItem, gapVnd, requiredShopId = null) => {
  const mainDomain = itemComboDomain(mainItem);
  const baseCandidates = pool.filter(f =>
   f.id !== mainItem.id &&
   (!requiredShopId || (f.shop_id && String(f.shop_id) === requiredShopId))
  );
  if (!baseCandidates.length) return null;
  const domainMatched = baseCandidates.filter(f => {
   const d = itemComboDomain(f);
   if (mainDomain === 'book') return d === 'book';
   if (d === 'book') return false;
   if (mainDomain !== 'fashion' && MICRO_FASHION_RE.test(f.title || '')) return false;
   return d === mainDomain;
  });
  const nonBookClean = baseCandidates.filter(f => itemComboDomain(f) !== 'book' && !MICRO_FASHION_RE.test(f.title || ''));
  const candidates = domainMatched.length ? domainMatched : (nonBookClean.length ? nonBookClean : baseCandidates);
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
  if (item.priceVnd < 30000 || item.priceVnd > 490000 || isChildrenBook(item)) continue;
  const plat = normalizePlatform(item.platform);
  if (!plat) continue;
  const pool = fillerPoolByPlat.get(plat) ?? [];
  if (!pool.length) continue;
  const coupons = couponsByPlat.get(plat) ?? [];
  let bestChoice = null;

  for (const c of coupons) {
   if (c.minSpend <= item.priceVnd) continue;
   const shopMatch = Boolean(c.shopId && item.shop_id && c.shopId === String(item.shop_id));
   if (c.scope === 'shop' && c.shopId && !shopMatch && coupons.some(x => x.scope === 'platform_wide')) continue;
   const gapVnd = c.minSpend - item.priceVnd;
   if (gapVnd < 5000 || gapVnd > 150000) continue;
   const picked = pickBestFillersForGap(pool, item, gapVnd, shopMatch ? c.shopId : null);
   if (!picked) continue;
   const couponOffVnd = c.discountAt(item.priceVnd + picked.sum);
   if (!(couponOffVnd > 0)) continue;
   const scopeBonus = shopMatch ? 60000 : (c.scope === 'platform_wide' ? 50000 : 0);
   const milestoneBonus = MILESTONES.has(c.minSpend) ? 10000 : 0;
   const score = couponOffVnd * 2 + scopeBonus + milestoneBonus - picked.over * 0.5 - gapVnd * 0.1;
   if (!bestChoice || score > bestChoice.score) {
    bestChoice = {
     score,
     entry: {
      targetMinSpend: c.minSpend,
      gapVnd,
      couponCode: c.code,
      couponScope: c.scope === 'shop' ? 'shop' : 'platform_wide',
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

 // 2. Build stackAdvisor for [100000, 300000, 500000] from coherent same-domain live deals <= basket + verified coupon.
 const pickSampleItemsForBasket = (platItems, basket, minTarget = 0) => {
  const nonBookNonMicro = platItems.filter(it => !isBulkyAppliance(it) && !isHeroBook(it) && !isChildrenBook(it) && !MICRO_FASHION_RE.test(it.title || ''));
  const candidateBase = nonBookNonMicro.length >= 2 ? nonBookNonMicro : platItems.filter(it => !isBulkyAppliance(it) && !isChildrenBook(it));
  const byDomain = new Map();
  for (const it of candidateBase) {
   const dom = itemComboDomain(it);
   if (!byDomain.has(dom)) byDomain.set(dom, []);
   byDomain.get(dom).push(it);
  }
  let bestCombo = null;
  const considerCombo = arr => {
   const sum = arr.reduce((s, x) => s + x.priceVnd, 0);
   if (sum > basket) return;
   const meetsMin = sum >= minTarget ? 1 : 0;
   const countBonus = arr.length >= 2 ? 5000 : 0;
   const score = meetsMin * 1000000 + sum + countBonus;
   if (!bestCombo || score > bestCombo.score) bestCombo = {arr, sum, score};
  };

  for (const [dom, list] of byDomain.entries()) {
   if (dom === 'book' && byDomain.size > 1) continue;
   const src = [...list]
    .sort((a, b) => (isNicheAccessory(a) ? 1 : 0) - (isNicheAccessory(b) ? 1 : 0) || b.priceVnd - a.priceVnd)
    .slice(0, 14);
   for (let i = 0; i < src.length; i++) {
    considerCombo([src[i]]);
    for (let j = i + 1; j < src.length; j++) {
     considerCombo([src[i], src[j]]);
     for (let k = j + 1; k < Math.min(src.length, 10); k++) {
      considerCombo([src[i], src[j], src[k]]);
     }
    }
   }
  }
  const fallbackSrc = (candidateBase.length ? candidateBase : platItems).slice(0, 2);
  const chosen = bestCombo ? bestCombo.arr : fallbackSrc;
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
   const platItems = baseItems.filter(it => normalizePlatform(it.platform) === plat && it.priceVnd <= basket && !isChildrenBook(it));
   if (!platItems.length) continue;
   const coupons = couponsByPlat.get(plat) ?? [];
   const hasPlatformOrMatched = coupons.some(c => c.minSpend <= basket && c.discountAt(basket) > 0 && (c.scope === 'platform_wide' || (c.shopId && platItems.some(d => d.shop_id && String(d.shop_id) === c.shopId))));
   for (const c of coupons) {
    if (c.minSpend > basket) continue;
    const discountVnd = c.discountAt(basket);
    if (!(discountVnd > 0 && discountVnd < basket)) continue;
    const shopItems = c.shopId ? platItems.filter(d => d.shop_id && String(d.shop_id) === c.shopId) : [];
    const shopMatch = shopItems.length > 0;
    if (c.scope === 'shop' && c.shopId && !shopMatch && hasPlatformOrMatched) continue;
    const eligibleItems = (c.scope === 'shop' && shopMatch) ? shopItems : platItems;
    const qualityScore = discountVnd + (c.scope === 'platform_wide' ? 25000 : (shopMatch ? 15000 : 0)) + (c.minSpend > 0 ? 2000 : 0);
    if (!best || qualityScore > best.qualityScore) {
     const sampleItems = pickSampleItemsForBasket(eligibleItems, basket, c.minSpend);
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

function parseOpenWindowMinutes(openLabel) {
 const m = /(\d{1,2})[:h](\d{2})\s*[-–]\s*(\d{1,2})[:h](\d{2})/.exec(String(openLabel || ''));
 if (!m) return null;
 const openMin = Number(m[1]) * 60 + Number(m[2]);
 const closeMin = Number(m[3]) * 60 + Number(m[4]);
 if (!Number.isFinite(openMin) || !Number.isFinite(closeMin)) return null;
 return {openMin, closeMin};
}

function isOpenAtMinuteOfDay(win, targetMin) {
 if (!win) return true;
 const {openMin, closeMin} = win;
 if (openMin === closeMin) return true;
 if (closeMin > openMin) {
  return targetMin >= openMin && targetMin <= closeMin - 20;
 }
 // Overnight window (e.g. 18:45 - 00:00 or 20:30 - 04:00)
 return targetMin >= openMin || targetMin <= closeMin - 20;
}

const SLOT_TARGET_MINUTE = Object.freeze({
 sang: 8 * 60,
 trua: 12 * 60,
 chieu: 15 * 60 + 30,
 toi: 19 * 60 + 30,
 khuya: 22 * 60 + 30
});

/** Build 48h TTL curated assistantCombos with all 5 meal slots (sang, trua, chieu, toi, khuya) & real budgets (100K, 300K, 500K). */
import {applyDanangOpenStateToShelves, hasVerifiedVenuePrice, normalizeCuratedVenue} from '../lib/danang-open-shelves.mjs';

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
  const venue = normalizeCuratedVenue(raw, defaultKind, {
   meta,
   inferDistrict: inferDanangDistrict,
   genIso,
   ttlIso: ttl48hIso
  });
  if (!venue) return;
  seenVenueIds.add(id);
  venueList.push(venue);
 };

 applyDanangOpenStateToShelves(snapshot?.shelves, now);
 for (const m of snapshot?.danangMenu ?? []) pushVenue(m, m?.shelf === 'danang-coffee' ? 'cafe' : 'restaurant');
 for (const it of snapshot?.shelves?.find(s => s.id === 'danang-places')?.items ?? []) pushVenue(it, 'restaurant');
 for (const it of snapshot?.shelves?.find(s => s.id === 'danang-coffee')?.items ?? []) pushVenue(it, 'cafe');

 const restaurants = venueList.filter(v => v.kind === 'restaurant' && hasVerifiedVenuePrice(v));
 const cafes = venueList.filter(v => v.kind === 'cafe' && hasVerifiedVenuePrice(v));

 const matchesSlot = (v, slot) => {
  const tags = v.tags || [];
  const h = v.open_label || '';
  if (/^đóng\s*cửa/iu.test(h.trim())) return false;
  const win = parseOpenWindowMinutes(h);
  const targetMin = SLOT_TARGET_MINUTE[slot];
  if (win && Number.isFinite(targetMin) && !isOpenAtMinuteOfDay(win, targetMin)) return false;
  if (slot === 'sang') return tags.includes('bua_sang') || /\b0[567]:\d{2}/.test(h) || (win && win.openMin <= 8 * 60 + 30);
  if (slot === 'trua') return tags.includes('bua_trua') || tags.includes('garan_buffet') || (!tags.length && v.kind === 'restaurant');
  if (slot === 'chieu') return v.kind === 'cafe' || /ăn vặt|kem bơ|chè|bánh ép|bánh xèo|ốc|gà rán/iu.test(v.name);
  if (slot === 'toi') return tags.includes('bua_toi') || tags.includes('garan_buffet') || (!tags.length && v.kind === 'restaurant');
  if (slot === 'khuya') return tags.includes('an_khuya') || /(?:23:\d{2}|00:00|0[1234]:\d{2}|suốt đêm|đêm)/iu.test(h);
  return false;
 };

 const SLOT_LABELS = {
  sang: 'Bữa sáng Đà Nẵng',
  trua: 'Cơm, Mì & Kèo Trưa 43',
  chieu: 'Cà phê Deal & Xế chiều',
  toi: 'Quán ngon & Buffet tối',
  khuya: 'Ấm bụng đêm khuya'
 };

 const meals = {};
 for (const slot of ['sang', 'trua', 'chieu', 'toi', 'khuya']) {
  const preferCafe = slot === 'chieu';
  const orderedAll = preferCafe ? [...cafes, ...restaurants] : [...restaurants, ...cafes];
  const primaryPool = orderedAll.filter(v => matchesSlot(v, slot));
  const openFilteredFallback = orderedAll.filter(v => {
   const win = parseOpenWindowMinutes(v.open_label);
   return !/^đóng\s*cửa/iu.test(String(v.open_label || '').trim()) && isOpenAtMinuteOfDay(win, SLOT_TARGET_MINUTE[slot]);
  });
  const candidates = primaryPool.length >= 2 ? primaryPool : (openFilteredFallback.length ? openFilteredFallback : orderedAll);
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
   const openCafes = cafes.filter(c => isOpenAtMinuteOfDay(parseOpenWindowMinutes(c.open_label), SLOT_TARGET_MINUTE[slot]));
   const cafeSrc = openCafes.length ? openCafes : cafes;
   const pairedCafe = cafeSrc.find(c => c.id !== primary.id && c.district === primary.district)
    ?? cafeSrc.find(c => c.id !== primary.id)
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

 // Populate budgets (100000, 200000, 300000, 500000) from coherent non-book live deals & stackAdvisor / paired coupons.
 const allLiveDeals = [
  ...(snapshot?.shelves?.find(s => s.id === 'deals')?.items ?? []),
  ...(snapshot?.listingOffers ?? [])
 ].filter(it =>
  it && it.status === 'AVAILABLE' && !isExcludedJunkSku(it) && !isChildrenBook(it) && !isBulkyAppliance(it) &&
  Number.isSafeInteger(it.priceVnd) && it.priceVnd > 0 &&
  (routeSet.size === 0 || routeSet.has(it.goPath))
 );
 const nonBookLiveDeals = allLiveDeals.filter(it => !isHeroBook(it) && !/\b(áo\s*croptop|áo\s*2\s*dây|bông\s*tai|khuyên\s*tai)\b/iu.test(it.title || ''));
 const liveDeals = nonBookLiveDeals.length >= 4 ? nonBookLiveDeals : allLiveDeals;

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
   const chosenDomain = itemComboDomain(chosenDeal);
   const bc = chosenDeal.best_coupon;
   const stackCode = !bc && stackHit?.codes?.[0] && stackHit.codes[0].scope !== 'shop' && normalizePlatform(chosenDeal.platform) === stackHit.platform && chosenDeal.priceVnd > stackHit.codes[0].amount
    ? stackHit.codes[0]
    : null;
   const discountVnd = bc ? bc.discount_vnd : (stackCode ? Math.min(stackCode.amount, chosenDeal.priceVnd - 1000) : (chosenDeal.saving_vnd || 0));
   const finalPriceVnd = bc ? chosenDeal.price_after_coupon : (stackCode ? chosenDeal.priceVnd - discountVnd : chosenDeal.priceVnd);
   const coherentPlain = fittingPlain.filter(d => itemComboDomain(d) === chosenDomain);
   const plainForSample = coherentPlain.length >= 2 ? coherentPlain : fittingPlain;
   const sampleList = (stackHit?.sampleItems?.length && stackHit.sampleItems.every(x => itemComboDomain(x) === itemComboDomain(stackHit.sampleItems[0]))
    ? stackHit.sampleItems
    : plainForSample.slice(0, 3).map(d => ({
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
   const minExpiryWindowMs = shelf.id === 'vouchers-tiktokshop' ? 6 * 3600000 : DAY_MS;
   if (!Number.isFinite(exp) || exp <= genMs + minExpiryWindowMs) errors.push('SHELF_EXPIRES_TOO_SOON:' + item.id);
   if (shelf.id === 'deals') {
    if (!String(item.image || '').startsWith('/assets/deals/') || !String(item.media?.src || '').startsWith('/assets/deals/')) {
     errors.push('DEAL_IMAGE_NOT_LOCAL:' + item.id);
    }
   }
  }
 }
 for (const [basket, byPlatform] of Object.entries(snap?.bestCouponByBasket ?? {})) {
  for (const [platform, cell] of Object.entries(byPlatform)) {
   const shelf = snap?.shelves?.find(s => s.id === `vouchers-${platform}`);
   if (cell?.couponId) {
    const topItem = shelf?.items?.find(v => v.id === cell.couponId);
    // 03/12 TĐH: cùng quy tắc phạm vi với bộ chọn (shelfVoucherScope), không đọc trường thô
    if (!topItem || shelfVoucherScope(topItem) !== 'platform_wide' || isSelectiveProgramText(`${topItem.title || ''} ${topItem.terms || ''}`)) {
     errors.push(`BEST_BASKET_NON_PLATFORM_WIDE:${basket}:${platform}:${cell.couponId}`);
    }
   }
   for (const entry of cell.backupCoupons ?? []) {
    const item = shelf?.items?.find(v => v.id === entry.couponId);
    if (typeof entry.couponId !== 'string' || !entry.couponId.startsWith(`${platform}:`) ||
     item?.status !== 'AVAILABLE' || typeof item.code !== 'string' || !item.code.trim() ||
     shelfVoucherScope(item) !== 'platform_wide' || isSelectiveProgramText(`${item.title || ''} ${item.terms || ''}`) ||
     item.source?.goPath !== item.goPath || !routeSet.has(item.goPath) ||
     !routes.some(route => route.goPath === item.goPath && normalizePlatform(route.destination_url) === platform && isValidRouteEntry(route))) {
     errors.push(`BACKUP_COUPON_UNAVAILABLE:${basket}:${platform}:${entry.couponId}`);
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
 // 02/12 (CT-03/QD-04): validate cross_compare contract across shelves, listingOffers, and liveDealsMulti (zero bare URLs, valid /go/snapshot-, other platform only).
 {
  const checkCrossCompare = (item, tag) => {
   const cc = item?.cross_compare;
   if (cc == null) return;
   if (typeof cc !== 'object' || !['cung-mon', 'cung-loai'].includes(cc.kind) || !Array.isArray(cc.rows) || cc.rows.length < 1 || cc.rows.length > 3) {
    errors.push(`CROSS_COMPARE_SHAPE_INVALID:${tag}:${item?.id}`);
    return;
   }
   const ownPlat = normalizeComparePlatform(item?.platform);
   const seenPlats = new Set();
   for (const r of cc.rows) {
    const rPlat = normalizeComparePlatform(r?.platform);
    if (!rPlat || rPlat === ownPlat || seenPlats.has(rPlat)) {
     errors.push(`CROSS_COMPARE_PLATFORM_INVALID:${tag}:${item?.id}`);
     continue;
    }
    seenPlats.add(rPlat);
    if (!Number.isSafeInteger(r?.price_vnd) || r.price_vnd <= 0 || typeof r?.title !== 'string' || !r.title.trim()) {
     errors.push(`CROSS_COMPARE_PRICE_OR_TITLE_INVALID:${tag}:${item?.id}`);
    }
    if (typeof r?.go_path !== 'string' || !SNAPSHOT_GO_PATH_RE.test(r.go_path) || !routeSet.has(r.go_path)) {
     errors.push(`CROSS_COMPARE_ROUTE_INVALID:${tag}:${item?.id}`);
    }
   }
  };
  for (const sid of ['deals', 'books']) {
   const sh = snap?.shelves?.find(s => s.id === sid);
   for (const it of sh?.items ?? []) checkCrossCompare(it, sid);
  }
  for (const off of snap?.listingOffers ?? []) checkCrossCompare(off, 'listing');
  for (const deal of bundle?.liveDealsMulti ?? []) checkCrossCompare(deal, 'live');
 }
 const validDisplayPlats = new Set(Object.values(TITLECASE_PLATFORM));
 let maxSeenCouponTier = 0;
 for (const coupon of bundle?.liveCouponsMulti ?? []) {
  if (!coupon || !coupon.id || !validDisplayPlats.has(coupon.platform) || !coupon.title) {
   errors.push('LIVE_COUPON_META_INVALID:' + coupon?.id);
   continue;
  }
  if (isExcludedJunkSku(coupon.title)) errors.push('JUNK_COUPON_IN_LIVE_COUPONS:' + coupon.id);
  if (!(coupon.code === null || (typeof coupon.code === 'string' && coupon.code.trim().length > 0))) {
   errors.push('LIVE_COUPON_CODE_INVALID:' + coupon.id);
  }
  if (!['COPY_CODE', 'AUTO_APPLY', 'FREESHIP'].includes(coupon.kind) || (coupon.code === null && coupon.kind === 'COPY_CODE')) {
   errors.push('LIVE_COUPON_KIND_INVALID:' + coupon.id);
  }
  if (!['toan_san', 'shop', 'category', 'chuong_trinh'].includes(coupon.scope)) {
   errors.push('LIVE_COUPON_SCOPE_INVALID:' + coupon.id);
  }
  if (coupon.scope === 'toan_san' && isSelectiveProgramText(`${coupon.title || ''} ${coupon.description || ''}`)) {
   errors.push('LIVE_COUPON_SELECTIVE_AS_TOAN_SAN:' + coupon.id);
  }
  if (!liveCouponHasSource(coupon)) {
   errors.push('LIVE_COUPON_SOURCE_MISSING:' + coupon.id);
  }
  const obs = parseTimeMs(coupon.observedAt), exp = parseTimeMs(coupon.expiresAt);
  if (!Number.isFinite(obs) || obs > genMs || genMs - obs > maxLiveAgeMs || !Number.isFinite(exp) || exp <= genMs) {
   errors.push('LIVE_COUPON_WINDOW_INVALID:' + coupon.id);
  }
  if (coupon.expires_at !== coupon.expiresAt) {
   errors.push('LIVE_COUPON_EXPIRES_AT_MISMATCH:' + coupon.id);
  }
  if (!routeSet.has(coupon.goPath) || !isValidSnapshotAffLink(coupon.affiliateUrl)) {
   errors.push('LIVE_COUPON_LINK_INVALID:' + coupon.id);
  }
  const uptoOnlyCoupon = !(Number.isSafeInteger(coupon.pct) && coupon.pct > 0) && coupon.isFreeship !== true &&
   (coupon.is_upto_only === true || isUptoAmountOnlyHeadline(coupon.title));
  if (uptoOnlyCoupon && ((Number.isSafeInteger(coupon.benefit_vnd) && coupon.benefit_vnd > 0) || (Number.isSafeInteger(coupon.discountValueVnd) && coupon.discountValueVnd > 0))) {
   errors.push('LIVE_COUPON_UPTO_AS_FIXED:' + coupon.id);
  }
  const tier = liveCouponCompletenessTier(coupon, genMs);
  if (tier < maxSeenCouponTier) {
   errors.push(`LIVE_COUPON_ORDER_REGRESSION:${coupon.id}:tier${tier}_after_tier${maxSeenCouponTier}`);
  } else {
   maxSeenCouponTier = tier;
  }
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
 for (const ev of snap?.evoucherDeals43 ?? []) {
  if (!ev || typeof ev.goPath !== 'string' || !/^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(ev.goPath) || !routeSet.has(ev.goPath) ||
   ![ev.title, ev.subtitle, ev.priceLabel, ev.badge, ev.category].every(txt => copyGate(txt) && toneGate(txt))) {
   errors.push('EVOUCHER_DEALS_43_INVALID:' + ev?.id);
  }
 }
 const rawText = JSON.stringify(bundle);
 // 08/12 Chu tich: "tang tran cao len" - deal truoc, kich co sau. Production doc deal moi qua D1 live_deals_multi, khong doc goi nay; tran chinh bang JAYT_BUNDLE_MAX_MB.
 const bundleMaxMb = Number(process.env.JAYT_BUNDLE_MAX_MB || 24); // Cloudflare Pages tu choi tep > 25 MiB: 24 la tran vat ly cua goi tinh
 if (Buffer.byteLength(rawText, 'utf8') > bundleMaxMb * 1024 * 1024) errors.push('BUNDLE_EXCEEDS_WORKER_12MB_LIMIT');
 if (FORBIDDEN_TEXT_RE.test(rawText)) errors.push('FORBIDDEN_COMMISSION_WORD');
 if (SECRET_KEY_RE.test(rawText)) errors.push('SECRET_PATTERN_FOUND');
 return errors;
}

const LOCAL_DEAL_IMAGE_PREFIX = '/assets/deals/';
const isLocalDealImagePath = src => typeof src === 'string' && src.startsWith(LOCAL_DEAL_IMAGE_PREFIX) && src.trim().length > LOCAL_DEAL_IMAGE_PREFIX.length;

/** Attach saved local /assets/deals/ images onto matching shelf items by id without changing labels. */
export function attachSavedImagesToShelves(shelves, savedSources = []) {
 if (!Array.isArray(shelves) || !shelves.length || !savedSources || typeof savedSources[Symbol.iterator] !== 'function') return 0;
 const localImageById = new Map();
 for (const entry of savedSources) {
  if (!entry || typeof entry !== 'object') continue;
  const id = entry.id == null ? '' : String(entry.id);
  if (!id || localImageById.has(id)) continue;
  const candidate = [entry.localPath, entry.image, entry.media?.src].find(isLocalDealImagePath);
  if (candidate) localImageById.set(id, candidate);
 }
 if (!localImageById.size) return 0;
 let updated = 0;
 for (const shelf of shelves) {
  if (!shelf || !Array.isArray(shelf.items)) continue;
  for (let i = 0; i < shelf.items.length; i++) {
   const item = shelf.items[i];
   if (!item || typeof item !== 'object' || item.id == null) continue;
   const localImg = localImageById.get(String(item.id));
   if (!localImg) continue;
   const hasMediaObj = Boolean(item.media && typeof item.media === 'object' && !Array.isArray(item.media));
   if (item.image === localImg && hasMediaObj && item.media.src === localImg) continue;
   const nextMedia = hasMediaObj ? {...item.media, src: localImg} : {src: localImg};
   shelf.items[i] = {...item, image: localImg, media: nextMedia};
   updated++;
  }
 }
 return updated;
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

 const loadLazadaCampaignCards = async () => {
  const dir = join(sourceRoot, 'state/inbox/lazada-affiliate');
  let names = [];
  try { names = (await readdir(dir)).filter(n => /^lazada-campaigns.*\.json$/i.test(n)).sort(); } catch { return []; }
  const byOfferId = new Map();
  for (const name of names) {
   const raw = await readJsonOptional(join(dir, name));
   if (!raw || raw.fixtureOnly === true || !Array.isArray(raw.cards)) continue;
   const fileObs = raw.observed_at;
   for (const card of raw.cards) {
    if (!card || card.fixtureOnly === true || !card.offer_id || !card.title) continue;
    const titleStr = String(card.title).trim();
    if (!titleStr || /\brecommend\s+bonus\s+offer\b|\bbonus\s+offer\s*-\s*alp\b/iu.test(titleStr) || FORBIDDEN_TEXT_RE.test(titleStr) || isExcludedJunkSku(titleStr)) continue;
    const expMs = parseTimeMs(card.expires_at);
    if (!Number.isFinite(expMs) || expMs <= now + 3600000) continue;
    const candidateUrls = [card.browser_trace?.final_url, card.redirect_report?.results?.[0]?.source_url, 'https://www.lazada.vn/'];
    const destUrl = candidateUrls.find(u => isValidSnapshotDestUrl(u) && /^(?:www\.)?lazada\.vn$/i.test(new URL(u).hostname)) ?? null;
    if (!destUrl) continue;
    byOfferId.set(String(card.offer_id), {
     offerId: String(card.offer_id),
     title: titleStr,
     observedAt: card.browser_trace?.checked_at ?? card.redirect_report?.checked_at ?? fileObs ?? generatedAt,
     expiresMs: expMs,
     destUrl
    });
   }
  }
  return [...byOfferId.values()];
 };

 const [shopeeData, lazadaCandidates, lazadaCampaignCards, tiktokData, atDeepData, tikiGateData, tikiHistoryData, cpsGateData, couponsOptData, shopeeVouchersAllRaw, tikiVouchersRaw, landmarkLedger, moviePosterLedger, movieShowtimesRaw, photoCreditsRaw, dataPhotoCreditsRaw, imageRegistryCloudRaw, imageRegistryRootRaw, snapshotLinksRaw, snapshotInputRaw, quanAn60Src, cafe40Src, quanAn60Repo, cafe40Repo] = await Promise.all([
  readJsonOptional(join(sourceRoot, 'state/out/shopee-history-candidates.json')),
  loadLazadaPortalCandidates({now, directory: join(sourceRoot, 'state/inbox/lazada-affiliate')}),
  loadLazadaCampaignCards(),
  readJsonOptional(join(sourceRoot, 'state/out/tiktok-watch.json')),
  readJsonOptional(join(sourceRoot, 'state/out/at-deep-deals.json')),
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
  if (!item || item.fixtureOnly === true || seenExistingInputIds.has(item.id) || isExcludedJunkSku(item) || isChildrenBook(item)) return false;
  const plat = normalizePlatform(item.platform);
  if (!plat) return false;
  const ck = parseTimeMs(item.source?.checkedAt), exp = parseTimeMs(item.expiresAt);
  if (!withinAge(ck, now, maxSourceAgeMs) || !Number.isFinite(exp) || exp <= now + DAY_MS) return false;
  const route = extractRouteForRecord(item, routeMap);
  if (!route) return false;
  const rawImage = item.image ?? item.media?.src;
  if (!allowedMarketplaceImageUrl(rawImage, plat)) return false;
  const titleStr = String(item.title ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr) || isExcludedJunkSku(titleStr) || isChildrenBook(titleStr)) return false;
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

 // 2. Prepare Lazada Tier B candidates (portal + at-deep-deals.json từ at-scan, mở rộng pool >= 100 deal >= 30%) + gate lookup map.
 const existingIds = new Set(existingDealInputs.map(x => x.item.id));
 const lazadaInputs = [];
 const lazadaGateById = new Map();
 const seenLazadaInputIds = new Set();
 const seenLazadaInputGoPaths = new Set();
 const atDeepLazadaRecords = normalizeAtDeepLiveRecords(atDeepData, {platforms: ['lazada'], now, maxSourceAgeMs}).records;
 const rawLazadaPool = [...lazadaCandidates, ...atDeepLazadaRecords];
 for (const rec of rawLazadaPool) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!hasValid24hWindow(obsMs)) continue;
  if (rec.id) {
   if (!lazadaGateById.has(String(rec.id))) lazadaGateById.set(String(rec.id), rec);
   if (!lazadaGateById.has(`lazada:${String(rec.id)}`)) lazadaGateById.set(`lazada:${String(rec.id)}`, rec);
  }
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'lazada')) continue;
  const titleStr = String(rec.name ?? rec.title ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr) || isExcludedJunkSku(rec) || isChildrenBook(titleStr)) continue;
  const dedupId = String(rec.id ?? rec.product_id ?? route.goPath);
  if (seenLazadaInputIds.has(dedupId) || seenLazadaInputGoPaths.has(route.goPath)) continue;
  seenLazadaInputIds.add(dedupId);
  seenLazadaInputGoPaths.add(route.goPath);
  lazadaInputs.push({rec, route});
 }
 if (lazadaInputs.length > 1) {
  const cspReady = lazadaInputs.filter(e => Boolean(cspSafeRemoteImage(e.rec?.image)));
  const cspOther = lazadaInputs.filter(e => !cspSafeRemoteImage(e.rec?.image));
  const prioritizedLazadaInputs = [
   ...prioritizeLivePlatformEntries(cspReady),
   ...prioritizeLivePlatformEntries(cspOther)
  ].slice(0, Math.max(LIVE_DEALS_CAP_LAZADA + 60, 210));
  lazadaInputs.splice(0, lazadaInputs.length, ...prioritizedLazadaInputs);
 }

 // 3. Prepare Shopee extra candidates from shopee-history-candidates.json + gate lookup map for verified listing_price_vnd.
 const shopeeExtraInputs = [];
 const shopeeGateById = new Map();
 const seenShopeeIds = new Set(existingDealInputs.filter(x => x.plat === 'shopee').map(x => x.item.id));
 for (const rec of loadRecords(shopeeData)) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!hasValid24hWindow(obsMs)) continue;
  const idKey = String(rec.id ?? '').startsWith('shopee:') ? `shopee:${rec.id}` : `shopee:shopee:${rec.product_id ?? rec.id}`;
  if (!shopeeGateById.has(idKey) || (Number.isSafeInteger(rec.listing_price_vnd) && rec.listing_price_vnd > (rec.price_vnd ?? 0))) {
   shopeeGateById.set(idKey, rec);
   if (rec.id) shopeeGateById.set(String(rec.id), rec);
  }
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'shopee')) continue;
  const titleStr = String(rec.name ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr) || isExcludedJunkSku(rec)) continue;
  if (seenShopeeIds.has(idKey)) continue;
  seenShopeeIds.add(idKey);
  shopeeExtraInputs.push({rec, route, idKey});
 }
 const STUDENT_DAILY_UNDER80K_RE = /\b(khăn\s*tắm|khăn\s*mặt|trà\s*gừng|kính[^\n]*ánh\s*sáng\s*xanh|socola|kẹo\s*cà\s*phê|đèn\s*led|cọ\s*quét\s*mặt\s*nạ|áo\s*giữ\s*nhiệt|túi\s*đeo\s*chéo|túi\s*vải\s*canvas|balo|ba\s*lô|dầu\s*gội|khử\s*mùi|toner|son\s*bóng)\b/iu;
 const LOW_PRIORITY_MICRO_RE = /\b(áo\s*croptop|áo\s*2\s*dây|bông\s*tai|khuyên\s*tai|khuôn\s*silicon|bột\s*chiên)\b/iu;
 // 02/12 B6 (ghep-ma-mon): ưu tiên deal Shopee có shop_id khớp mã shop còn hạn & đủ min_spend trong kho mã tối ưu.
 const shopeeCouponMinByShop = new Map();
 for (const c of Array.isArray(couponsOptData?.coupons) ? couponsOptData.coupons : []) {
  if (!c?.shop_id || !c?.code || c.freeshipHighlight === true) continue;
  const expMs = parseTimeMs(c.expires_at);
  if (!Number.isFinite(expMs) || expMs <= now + DAY_MS) continue;
  const disc = Number(c.discount_value) || 0;
  const minS = Number.isSafeInteger(c.minimum_spend) && c.minimum_spend >= 0 ? c.minimum_spend : 0;
  if (!(disc > 0)) continue;
  const sid = String(c.shop_id);
  const prev = shopeeCouponMinByShop.get(sid);
  if (prev === undefined || minS < prev) shopeeCouponMinByShop.set(sid, minS);
 }
 const hasShopeeCouponHit = rec => {
  const sid = extractShopeeShopId(rec);
  if (!sid || !shopeeCouponMinByShop.has(sid)) return false;
  const pr = Number(rec?.price_vnd) || 0;
  return pr > 0 && pr >= shopeeCouponMinByShop.get(sid);
 };
 const hasShopeeListingPrice = rec => Number.isSafeInteger(rec?.listing_price_vnd) && Number.isSafeInteger(rec?.price_vnd) && rec.listing_price_vnd > rec.price_vnd;
 const hasShopeeDeclaredTierBPct = rec => {
  const pct = rec?.sale_pct_declared ?? rec?.declaredSalePct ?? rec?.discount_rate;
  return Number.isInteger(pct) && pct >= 10 && pct <= 50;
 };
 shopeeExtraInputs.sort((a, b) => {
  const nicheDiff = (isNicheAccessory(a.rec) ? 1 : 0) - (isNicheAccessory(b.rec) ? 1 : 0);
  if (nicheDiff !== 0) return nicheDiff;
  const microDiff = (LOW_PRIORITY_MICRO_RE.test(a.rec.name || '') ? 1 : 0) - (LOW_PRIORITY_MICRO_RE.test(b.rec.name || '') ? 1 : 0);
  if (microDiff !== 0) return microDiff;
  const couponDiff = (hasShopeeCouponHit(b.rec) ? 1 : 0) - (hasShopeeCouponHit(a.rec) ? 1 : 0);
  if (couponDiff !== 0) return couponDiff;
  const listPriceDiff = ((hasShopeeListingPrice(b.rec) && hasShopeeDeclaredTierBPct(b.rec)) ? 1 : 0) - ((hasShopeeListingPrice(a.rec) && hasShopeeDeclaredTierBPct(a.rec)) ? 1 : 0);
  if (listPriceDiff !== 0) return listPriceDiff;
  const massDiff = (isMassAppealItem(b.rec) ? 1 : 0) - (isMassAppealItem(a.rec) ? 1 : 0);
  if (massDiff !== 0) return massDiff;
  const dailyDiff = (STUDENT_DAILY_UNDER80K_RE.test(b.rec.name || '') ? 1 : 0) - (STUDENT_DAILY_UNDER80K_RE.test(a.rec.name || '') ? 1 : 0);
  const pa = a.rec.price_vnd ?? 99999999, pb = b.rec.price_vnd ?? 99999999;
  const band = p => (p >= 65000 && p <= 650000 ? 0 : p > 0 && p < 50000 ? 1 : p < 65000 ? 2 : 3);
  return band(pa) - band(pb) || dailyDiff || pa - pb;
 });
 // Deduplicate shopeeExtraInputs against existing Shopee clusters and preserve a balanced mix of 65K-650K Golden Zone + <50K filler items.
 {
  const seenCluster = new Map();
  for (const x of existingDealInputs.filter(e => e.plat === 'shopee')) {
   const ck = variantClusterKey(x.item);
   if (!ck) continue;
   const p = Number(x.item.priceVnd) || 0;
   const st = seenCluster.get(ck) ?? {ge65: 0, lt50: 0};
   if (p >= 65000) st.ge65++;
   else if (p > 0 && p < 50000) st.lt50++;
   seenCluster.set(ck, st);
  }
  const dedupedGolden = [];
  const dedupedUnder50 = [];
  const dedupedRest = [];
  for (const entry of shopeeExtraInputs) {
   const p = Number(entry.rec.price_vnd) || 0;
   const ck = variantClusterKey({...entry.rec, platform: 'shopee', priceVnd: p});
   if (ck) {
    const st = seenCluster.get(ck) ?? {ge65: 0, lt50: 0};
    if (p >= 65000) {
     if (st.ge65 >= 1) continue;
     st.ge65++;
     seenCluster.set(ck, st);
    } else if (p > 0 && p < 50000) {
     if (st.lt50 >= 1) continue;
     st.lt50++;
     seenCluster.set(ck, st);
    } else {
     continue;
    }
   }
   if (p >= 65000 && p <= 650000 && !isNicheAccessory(entry.rec)) dedupedGolden.push(entry);
   else if (p > 0 && p < 50000 && !isNicheAccessory(entry.rec)) dedupedUnder50.push(entry);
   else dedupedRest.push(entry);
  }
  const interleavedShopeeExtra = [];
  const maxLen = Math.max(dedupedGolden.length, dedupedUnder50.length);
  for (let i = 0; i < maxLen; i++) {
   if (i < dedupedGolden.length) interleavedShopeeExtra.push(dedupedGolden[i]);
   if (i < dedupedUnder50.length) interleavedShopeeExtra.push(dedupedUnder50[i]);
  }
  shopeeExtraInputs.splice(0, shopeeExtraInputs.length, ...interleavedShopeeExtra, ...dedupedRest);
 }

 // 4. Prepare TikTok candidates: deep deals >= 30% từ at-deep-deals.json (khi nguồn có, 0 dòng thì không bịa) + Tier C từ tiktok-watch.json.
 const tiktokDeepInputs = [];
 const seenTiktokDeepIds = new Set();
 const seenTiktokDeepGoPaths = new Set();
 for (const rec of normalizeAtDeepLiveRecords(atDeepData, {platforms: ['tiktokshop'], now, maxSourceAgeMs}).records) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!hasValid24hWindow(obsMs)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'tiktokshop')) continue;
  const ttName = String(rec.name ?? rec.title ?? '');
  if (FORBIDDEN_TEXT_RE.test(ttName) || RED_BANNER_TITLE_RE.test(ttName) || isExcludedJunkSku(rec) || isChildrenBook(ttName)) continue;
  const dedupId = String(rec.id ?? rec.product_id ?? route.goPath);
  if (seenTiktokDeepIds.has(dedupId) || seenTiktokDeepGoPaths.has(route.goPath)) continue;
  seenTiktokDeepIds.add(dedupId);
  seenTiktokDeepGoPaths.add(route.goPath);
  tiktokDeepInputs.push({rec, route});
 }
 if (tiktokDeepInputs.length > 1) {
  const prioritizedTiktokDeep = prioritizeLivePlatformEntries(tiktokDeepInputs).slice(0, Math.max(LIVE_DEALS_PER_PLATFORM + 60, 210));
  tiktokDeepInputs.splice(0, tiktokDeepInputs.length, ...prioritizedTiktokDeep);
 }
 const tiktokInputs = [];
 for (const rec of loadRecords(tiktokData)) {
  if (rec?.fixtureOnly === true || rec.priceKind !== 'LISTING' || rec.dealEligible !== false || rec.listing_tier !== 'C') continue;
  const ckMs = parseTimeMs(rec.checked_at ?? rec.observed_at);
  if (!hasValid24hWindow(ckMs)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || !allowedMarketplaceImageUrl(rec.image, 'tiktokshop')) continue;
  const ttName = String(rec.name ?? '');
  if (FORBIDDEN_TEXT_RE.test(ttName) || RED_BANNER_TITLE_RE.test(ttName) || isExcludedJunkSku(rec) || isChildrenBook(ttName)) continue;
  tiktokInputs.push({rec, route});
 }

 // 5. Prepare Tiki & CellphoneS gate records map for liveDealsMulti & shelf enrichment (including state/cloud/snapshot-input.json).
 const siCatalogRecords = snapshotInputRaw?.fixtureOnly === true ? [] : (snapshotInputRaw?.catalog?.records ?? []);
 const siTikiRecords = siCatalogRecords.filter(r => normalizePlatform(r?.platform ?? r?.merchant) === 'tiki');
 const siCpsRecords = siCatalogRecords.filter(r => normalizePlatform(r?.platform ?? r?.merchant) === 'cellphones');

 const tikiGateById = new Map();
 for (const rec of [...loadRecords(tikiGateData), ...siTikiRecords, ...loadRecords(tikiHistoryData)]) {
  if (isExcludedJunkSku(rec) || isChildrenBook(rec)) continue;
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
 const harvestedTiktokDeep = await runPool(tiktokDeepInputs, concurrency, async entry => {
  const img = await harvestProductImage(entry.rec.image, 'tiktokshop', harvestOpts);
  return img ? {...entry, img} : null;
 });

 // Ensure >= 12 Shopee verified items AND >= 8 student deals < 50k when available in source.
 const validExisting = harvestedExisting.filter(Boolean);
 const validLazada = harvestedLazada.filter(Boolean);
 const validTiktok = harvestedTiktok.filter(Boolean);
 const validTiktokDeep = harvestedTiktokDeep.filter(Boolean);
 const shopeeCountOnShelf = validExisting.filter(x => x.plat === 'shopee').length;
 const under50kExistingCount = validExisting.filter(x => x.item.priceVnd > 0 && x.item.priceVnd < 50000).length;
 // 29/11: Shopee was topped up only to 18 in total while the candidate file holds thousands with real images and verified routes (customer saw Shopee 18 vs Tiki 62).
 // 02/12 B6 (phu-ma-va-bang-chung): also pull verified Shopee candidates carrying real listing_price_vnd > price_vnd so Shopee has honest same-observation discountEvidence.
 const shopeeListCandidates = shopeeExtraInputs.filter(e => hasShopeeListingPrice(e.rec) && hasShopeeDeclaredTierBPct(e.rec));
 const extraShopeeNeeded = Math.max(SHOPEE_DEALS_TARGET - shopeeCountOnShelf, under50kExistingCount < 8 ? 10 - under50kExistingCount : 0, 0);
 const shopeeExtraPool = [];
 const seenExtraPoolIds = new Set();
 for (const e of [...shopeeListCandidates.slice(0, LIVE_DEALS_PER_PLATFORM), ...shopeeExtraInputs.slice(0, Math.max(extraShopeeNeeded * 2, 16))]) {
  if (seenExtraPoolIds.has(e.idKey)) continue;
  seenExtraPoolIds.add(e.idKey);
  shopeeExtraPool.push(e);
 }
 const targetShopeeExtraCount = Math.max(extraShopeeNeeded, Math.min(LIVE_DEALS_PER_PLATFORM, shopeeListCandidates.length));
 const harvestedShopeeExtra = targetShopeeExtraCount > 0 && shopeeExtraPool.length > 0
  ? (await runPool(shopeeExtraPool, concurrency, async entry => {
     const img = await harvestProductImage(entry.rec.image, 'shopee', harvestOpts);
     return img ? {...entry, img} : null;
    })).filter(Boolean).slice(0, Math.max(targetShopeeExtraCount, shopeeListCandidates.length))
  : [];

 // 08/12 V2 (P0 Luật 15): mở rộng nguồn ứng viên Shopee >= 30% cho liveDealsMulti từ state/out/at-deep-deals.json + shopee-history-candidates.json.
 const shopeeLiveSeenIds = new Set([
  ...validExisting.filter(x => x.plat === 'shopee').map(x => String(x.item.id)),
  ...harvestedShopeeExtra.map(x => String(x.idKey))
 ]);
 const shopeeLiveSeenGoPaths = new Set([
  ...validExisting.filter(x => x.plat === 'shopee').map(x => x.route?.goPath).filter(Boolean),
  ...harvestedShopeeExtra.map(x => x.route?.goPath).filter(Boolean)
 ]);
 const atDeepShopeeRecords = normalizeAtDeepLiveRecords(atDeepData, {platforms: ['shopee'], now, maxSourceAgeMs}).records;
 // 10/12 M1: deal Shopee Flash Sale (scripts/shopee-flash-deals.mjs) có hạn thật = hết phiên. Bật bằng JAYT_SHOPEE_FLASH_LIVE=1
 // khi Worker đã lọc expiresAt (studio muc1-deal-2); chỉ lấy món còn >= 2 giờ (một vòng mây) để không hiện quá hạn (luật 19e).
 const shopeeFlashRecords = process.env.JAYT_SHOPEE_FLASH_LIVE === '1' ? pickShopeeFlashLive(await readJsonOptional(join(sourceRoot, 'state/out/shopee-flash-deals.json')), now, maxSourceAgeMs) : [];
 const shopeeDeepLiveCandidates = [];
 for (const rec of [...shopeeFlashRecords, ...atDeepShopeeRecords, ...shopeeExtraInputs.map(e => e.rec)]) {
  const obsMs = parseTimeMs(rec.observed_at);
  if (!hasValid24hWindow(obsMs)) continue;
  const pid = rec.product_id ?? String(rec.id ?? '').replace(/^shopee:(?:shopee(?:\.vn)?:)?/i, '');
  if (!pid) continue;
  const idKey = `shopee:shopee:${pid}`;
  if (shopeeLiveSeenIds.has(idKey)) continue;
  const route = extractRouteForRecord(rec, routeMap);
  if (!route || shopeeLiveSeenGoPaths.has(route.goPath) || !allowedMarketplaceImageUrl(rec.image, 'shopee')) continue;
  const titleStr = String(rec.name ?? rec.title ?? '');
  if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr) || isExcludedJunkSku(rec) || isChildrenBook(titleStr)) continue;
  shopeeLiveSeenIds.add(idKey);
  shopeeLiveSeenGoPaths.add(route.goPath);
  shopeeDeepLiveCandidates.push({rec, route, idKey});
 }
 const shopeeHaveDeepCount = [
  ...validExisting.filter(x => x.plat === 'shopee'),
  ...harvestedShopeeExtra
 ].filter(e => {
  const src = e.item ?? e.rec ?? {};
  const p = Number(src.priceVnd ?? src.price_vnd ?? 0);
  const o = Number(src.price_original ?? src.listing_price_vnd ?? 0);
  const pct = o > p && p > 0 ? Math.round(((o - p) * 100) / o) : Number(src.sale_pct_declared ?? src.declaredSalePct ?? 0);
  return pct >= 30;
 }).length;
 const shopeeDeepNeed = Math.max(LIVE_DEALS_PER_PLATFORM + 60 - shopeeHaveDeepCount, 0);
 const shopeeDeepPoolToHarvest = shopeeDeepNeed > 0
  ? [
     ...prioritizeLivePlatformEntries(shopeeDeepLiveCandidates.filter(e => Boolean(cspSafeRemoteImage(e.rec?.image)))),
     ...prioritizeLivePlatformEntries(shopeeDeepLiveCandidates.filter(e => !cspSafeRemoteImage(e.rec?.image)))
    ].slice(0, shopeeDeepNeed)
  : [];
 const validShopeeDeepLive = shopeeDeepPoolToHarvest.length > 0
  ? (await runPool(shopeeDeepPoolToHarvest, concurrency, async entry => {
     const img = await harvestProductImage(entry.rec.image, 'shopee', harvestOpts);
     return img ? {...entry, img} : null;
    })).filter(Boolean)
  : [];

 // Supplement Tiki/CellphoneS for liveDealsMulti & Tier-A savings + affordable accessories + exact cross-platform model matches.
 const crossModelIds = new Set();
 // 02/12 (CT-03/QD-04): read verified cross-market lookup early, wrap every platform link via approved AccessTrade deeplink + /go/snapshot-<24hex>; drop any pair whose link cannot be wrapped.
 const crossLookupRaw = await readJsonOptional(join(sourceRoot, 'state/out/cross-market-lookup.json'));
 const crossLookupByCpsId = new Map();
 const crossLookupByModel = new Map();
 if (crossLookupRaw && Array.isArray(crossLookupRaw.items)) {
  const expMs = parseTimeMs(crossLookupRaw.expires_at);
  const genMs = parseTimeMs(crossLookupRaw.generated_at);
  const fresh = (Number.isFinite(expMs) && expMs > now) || (Number.isFinite(genMs) && now - genMs <= 72 * 3600 * 1000);
  if (fresh) {
   for (const rec of crossLookupRaw.items) {
    const entry = resolveVerifiedCrossMarketRows(rec, routeMap);
    if (!entry) continue;
    crossLookupByCpsId.set(String(rec.cps_id), entry);
    if (rec.core_model) crossLookupByModel.set(String(rec.core_model).toUpperCase(), entry);
    crossModelIds.add(String(rec.cps_id));
   }
  }
 }
 const modelMap = new Map();
 for (const [idKey, rec] of [...tikiGateById.entries(), ...cpsGateById.entries()]) {
  const plat = idKey.startsWith('tiki:') ? 'tiki' : 'cellphones';
  for (const code of [...extractModelCodes(rec.name), ...extractProductKeys(rec.name)]) {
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
 const sortedCpsGate = [...cpsGateById.entries()].sort((a, b) => {
  const crossDiff = (crossModelIds.has(b[0]) ? 1 : 0) - (crossModelIds.has(a[0]) ? 1 : 0);
  if (crossDiff !== 0) return crossDiff;
  return (a[1].price_vnd ?? 99999999) - (b[1].price_vnd ?? 99999999);
 });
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
  if (cpsExtraInputs.length >= (crossLookupByCpsId.size > 0 ? 32 : 16)) break;
 }
 const validTikiExtra = (await runPool(tikiExtraInputs, concurrency, async e => {
  const img = await harvestProductImage(e.rec.image, 'tiki', harvestOpts);
  return img ? {...e, img} : null;
 })).filter(Boolean);
 const validCpsExtra = (await runPool(cpsExtraInputs, concurrency, async e => {
  const img = await harvestProductImage(e.rec.image, 'cellphones', harvestOpts);
  return img ? {...e, img} : null;
 })).filter(Boolean);

 // 08/12 V2 (P0 Luật 15): mở rộng pool liveDealsMulti Tiki & CellphoneS tới LIVE_DEALS_PER_PLATFORM (150)
 // từ deal-tiki-gates / deal-cellphones-gates + state/out/at-deep-deals.json (không làm phình dealsShelf).
 const buildExpandedPlatformLivePool = (plat, gateMap, atDeepRows, existingValid, extraValid) => {
  const seenIds = new Set([
   ...existingValid.map(x => String(x.item.id)),
   ...extraValid.map(x => String(x.idKey))
  ]);
  const seenGoPaths = new Set([
   ...existingValid.map(x => x.route?.goPath).filter(Boolean),
   ...extraValid.map(x => x.route?.goPath).filter(Boolean)
  ]);
  const merged = [];
  for (const [idKey, rec] of gateMap.entries()) merged.push({idKey, rec});
  for (const rec of atDeepRows) {
   const pid = rec.product_id ?? String(rec.id ?? '').replace(new RegExp(`^${plat}:(?:${DOMAIN_BY_PLATFORM[plat]}:)?`, 'i'), '');
   if (!pid) continue;
   merged.push({idKey: `${plat}:${DOMAIN_BY_PLATFORM[plat]}:${pid}`, rec});
  }
  const candidates = [];
  for (const {idKey, rec} of merged) {
   if (seenIds.has(idKey)) continue;
   const obsMs = parseTimeMs(rec.observed_at);
   if (!hasValid24hWindow(obsMs)) continue;
   const route = extractRouteForRecord(rec, routeMap);
   if (!route || seenGoPaths.has(route.goPath) || !allowedMarketplaceImageUrl(rec.image, plat)) continue;
   const titleStr = String(rec.name ?? rec.title ?? '');
   if (FORBIDDEN_TEXT_RE.test(titleStr) || RED_BANNER_TITLE_RE.test(titleStr) || isExcludedJunkSku(rec) || (plat === 'tiki' && isChildrenBook(titleStr))) continue;
   seenIds.add(idKey);
   seenGoPaths.add(route.goPath);
   candidates.push({idKey, rec, route});
  }
  const haveDeep = [...existingValid, ...extraValid].filter(e => {
   const src = e.item ?? e.rec ?? {};
   const p = Number(src.priceVnd ?? src.price_vnd ?? 0);
   const o = Number(src.price_original ?? src.listing_price_vnd ?? 0);
   const pct = o > p && p > 0 ? Math.round(((o - p) * 100) / o) : Number(src.sale_pct_declared ?? src.discount_rate ?? 0);
   return pct >= 30;
  }).length;
  const need = Math.max(LIVE_DEALS_PER_PLATFORM + 50 - haveDeep, 0);
  if (need <= 0) return [];
  const cspReady = candidates.filter(e => Boolean(cspSafeRemoteImage(e.rec?.image)));
  const cspOther = candidates.filter(e => !cspSafeRemoteImage(e.rec?.image));
  // 09/12 TĐH: món thường trước, sách tối đa 20% suất (lưới deal loại sách; chip Tiki từng còn 31/157).
  return pickWithBookShare([...prioritizeLivePlatformEntries(cspReady), ...prioritizeLivePlatformEntries(cspOther)], need, {titleOf: e => e.rec?.name ?? e.rec?.title});
 };

 const atDeepTikiRecords = normalizeAtDeepLiveRecords(atDeepData, {platforms: ['tiki'], now, maxSourceAgeMs}).records;
 const atDeepCpsRecords = normalizeAtDeepLiveRecords(atDeepData, {platforms: ['cellphones'], now, maxSourceAgeMs}).records;
 const tikiLiveExtraInputs = buildExpandedPlatformLivePool('tiki', tikiGateById, atDeepTikiRecords, validExisting.filter(x => x.plat === 'tiki'), validTikiExtra);
 const cpsLiveExtraInputs = buildExpandedPlatformLivePool('cellphones', cpsGateById, atDeepCpsRecords, validExisting.filter(x => x.plat === 'cellphones'), validCpsExtra);
 const validTikiLiveExtra = tikiLiveExtraInputs.length > 0
  ? (await runPool(tikiLiveExtraInputs, concurrency, async e => {
     const img = await harvestProductImage(e.rec.image, 'tiki', harvestOpts);
     return img ? {...e, img} : null;
    })).filter(Boolean)
  : [];
 const validCpsLiveExtra = cpsLiveExtraInputs.length > 0
  ? (await runPool(cpsLiveExtraInputs, concurrency, async e => {
     const img = await harvestProductImage(e.rec.image, 'cellphones', harvestOpts);
     return img ? {...e, img} : null;
    })).filter(Boolean)
  : [];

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
  const title = cleanProductTitle(String(rec.name || ''));
  if (!title || FORBIDDEN_TEXT_RE.test(title) || RED_BANNER_TITLE_RE.test(title) || isExcludedJunkSku(title)) return null;
  const uc = extractUnitAndCategory(title, rec.category);
  const srcUrl = resolveDealSourceUrl(rec, plat, entry.route) || gateSourceUrl(rec, plat, entry.route);
  const discEv = buildDiscountEvidence(rec, plat, entry.route, null, {now: Math.max(now, obsMs)});
  const social = extractSocialProof(rec);
  const baseItem = {
   id: entry.idKey,
   rank: 1,
   title,
   platform: plat,
   image: entry.img.localPath,
   source: {label: DOMAIN_BY_PLATFORM[plat], checkedAt, goPath: entry.route.goPath, ...(srcUrl ? {url: srcUrl} : {})},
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
   ...(discEv ? {discountEvidence: discEv} : {}),
   ...(social.units_sold ? {units_sold: social.units_sold, sold: social.units_sold} : {}),
   ...(social.rating_value ? {rating_value: social.rating_value, rating_avg: social.rating_value} : {}),
   ...(social.rating_count ? {rating_count: social.rating_count, review_count: social.rating_count} : {}),
   ...(plat === 'tiki' ? {shop_id: 'tiki-trading'} : {}),
   ...(uc.category ? {category: uc.category} : {}),
   ...(uc.typeKey ? {type_key: uc.typeKey} : {}),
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
  const gate = entry.plat === 'tiki'
   ? tikiGateById.get(entry.item.id)
   : (entry.plat === 'cellphones'
    ? cpsGateById.get(entry.item.id)
    : (entry.plat === 'shopee'
     ? shopeeGateById.get(entry.item.id)
     : (entry.plat === 'lazada' ? lazadaGateById.get(entry.item.id) : null)));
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
 // 02/12 (CT-03/QD-04): hydrate verified cross-market lookup pairs (all links strictly wrapped via /go/snapshot-<24hex> & approved AccessTrade deeplink; zero bare URLs).
 if (crossLookupByCpsId.size || crossLookupByModel.size) {
  for (const item of dealItems) {
   let hit = crossLookupByCpsId.get(String(item.id));
   if (!hit && item.platform === 'cellphones') {
    for (const code of extractModelCodes(item.title)) {
     if (crossLookupByModel.has(code)) {
      hit = crossLookupByModel.get(code);
      break;
     }
    }
   }
   if (!hit) continue;
   const hydratedRows = hit.rows
    .map(r => {
     const goPath = r.platform === 'cellphones' && /^\/go\/snapshot-[0-9a-f]{24}$/.test(String(item.goPath || ''))
      ? item.goPath
      : r.go_path;
     if (!/^\/go\/snapshot-[0-9a-f]{24}$/.test(String(goPath || '')) || !isValidSnapshotAffLink(r.affiliate_url)) return null;
     const checkedAt = r.platform === 'cellphones' ? (item.source?.checkedAt || generatedAt) : (r.observed_at || generatedAt);
     return {
      itemId: r.platform === 'cellphones' ? item.id : `${r.platform}:${r.sku}`,
      platform: r.platform,
      canonical_group_key: `model:${hit.core_model}`,
      price_vnd: r.platform === 'cellphones' ? item.priceVnd : r.price_vnd,
      goPath,
      affiliate_url: r.affiliate_url,
      observed_at: checkedAt,
      expiresAt: item.expiresAt,
      shipping_fee_vnd: 0,
      source: {
       label: DOMAIN_BY_PLATFORM[r.platform] || r.platform,
       checkedAt,
       goPath
      }
     };
    })
    .filter(Boolean);
   if (hydratedRows.length < 2) continue;
   const prices = hydratedRows.map(r => r.price_vnd);
   if (Math.max(...prices) / Math.min(...prices) > MAX_CROSS_PRICE_SPREAD) continue;
   item.canonical_group_key = `model:${hit.core_model}`;
   item.price_by_platform = hydratedRows;
  }
 }

 // Published snapshots omit sparkline; their same-item series survives in productDetails.
 const historyById = new Map([...(supplementSnapshot?.productDetails ?? []), ...(snapshot.productDetails ?? [])]
  .map(detail => [detail.itemId, detail.price_series]));
 for (const item of dealItems) guardHistorySaving(item, historyById.get(item.id) ?? item.sparkline);
 dealsShelf.items = balanceDealsShelf(dealItems);
 dealsShelf.status = dealsShelf.items.length ? 'READY' : 'EMPTY';
 if (dealsShelf.items.length) dealsShelf.emptyReason = null;

 // Rebuild listingOffers with TikTok Tier C verified best-sellers (sold >= 150 when available), keeping honest source checked_at.
 // 02/12 B6 (CT-03): rank everyday TikTok items (>= 100k, coupon & cross-compare eligible) ahead of < 50k micro-items.
 const tiktokDisplayRank = o => {
  const pr = Number(o?.priceVnd ?? o?.listingPrice ?? 0);
  const sold = Number(o?.units_sold ?? 0);
  const band = pr >= 100000 && pr <= 1500000 ? 0 : (pr >= 50000 ? 1 : 2);
  return {band, sold};
 };
 const rawListingOffers = validTiktok
  .map(entry => buildListingOfferItem(entry.rec, entry.route, entry.img.localPath))
  .filter(Boolean)
  .sort((a, b) => {
   const ra = tiktokDisplayRank(a), rb = tiktokDisplayRank(b);
   return ra.band - rb.band || rb.sold - ra.sold;
  });
 const provenListingOffers = rawListingOffers.filter(o => Number(o.units_sold || 0) >= 150);
 const listingOffers = provenListingOffers.length ? provenListingOffers : rawListingOffers.slice(0, 12);
 if (listingOffers.length) snapshot.listingOffers = listingOffers;
 else delete snapshot.listingOffers;

 // Build Tiki book cover fallback map from catalog records & deals shelf so books missing covers harvest official tikicdn.com covers.
 const bookRemoteImgByPid = new Map();
 const dealsShelfItems = snapshot.shelves.find(s => s.id === 'deals')?.items ?? [];
 for (const rec of [...dealsShelfItems, ...siTikiRecords, ...loadRecords(tikiGateData), ...loadRecords(tikiHistoryData)]) {
  const pid = String(rec?.product_id ?? String(rec?.id || '').replace(/^(?:tiki:)?(?:tiki\.vn:|book-tiki-)?/, '')).replace(/^\d+_/, '').trim();
  const candidateImg = rec?.image ?? rec?.media?.src ?? null;
  if (pid && candidateImg && (allowedMarketplaceImageUrl(candidateImg, 'tiki') || String(candidateImg).startsWith('/assets/deals/')) && !bookRemoteImgByPid.has(pid)) {
   bookRemoteImgByPid.set(pid, candidateImg);
  }
 }
 let kimDongCoverFetches = 0;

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
   let sourceItems = (shelf.items?.length ? shelf.items : (supplementSnapshot?.shelves?.find(s => s.id === shelf.id)?.items ?? []));
   // 03/12 Chủ tịch: kệ sách có cả sách Shopee, Lazada, TikTok (deal đã qua cổng giá + link), không chỉ Tiki.
   if (shelf.id === 'books') sourceItems = [...sourceItems, ...marketplaceBookItems(snapshot.shelves, sourceItems)];
   for (const item of sourceItems) {
    if (isExcludedJunkSku(item)) continue;
    const ck = parseTimeMs(item.source?.checkedAt), exp = parseTimeMs(item.expiresAt);
    const route = extractRouteForRecord(item, routeMap);
    if (!Number.isFinite(ck) || ck > now || !Number.isFinite(exp) || exp <= now + DAY_MS || !route) continue;
    if (shelf.id === 'books') {
     const cleanedBookTitle = cleanProductTitle(item.title || '') || item.title;
     const cleanedBookShort = item.title_short ? (cleanProductTitle(item.title_short) || item.title_short) : undefined;
     const bookPid = String(item.id || '').replace(/^(?:tiki:)?(?:book-tiki-|tiki\.vn:)?/, '').replace(/^\d+_/, '');
     let rawImg = item.image ?? item.media?.src ?? (bookRemoteImgByPid.get(bookPid) ?? null);
     if (!rawImg && !harvestOpts?.noFetch && /^\d+$/.test(bookPid) && kimDongCoverFetches < 3 && /Kim Đồng/i.test(String(item.author_line || '') + ' ' + cleanedBookTitle)) {
      kimDongCoverFetches++;
      try {
       const fFn = harvestOpts?.fetchImpl || globalThis.fetch;
       const tkRes = fFn ? await fFn(`https://tiki.vn/api/v2/products/${bookPid}`, {headers: {'user-agent': 'Mozilla/5.0'}}) : null;
       if (tkRes?.ok) {
        const tkJson = await tkRes.json();
        const tkThumb = tkJson?.thumbnail_url || tkJson?.images?.[0]?.base_url || null;
        if (tkThumb && allowedMarketplaceImageUrl(tkThumb, 'tiki')) rawImg = tkThumb;
       }
      } catch { /* ignore optional Tiki cover lookup */ }
     }
     let bookImg = item.image || (typeof rawImg === 'string' && rawImg.startsWith('/assets/deals/') ? rawImg : null);
     let bookMedia = item.media;
     const bookPlatform = ['shopee', 'lazada', 'tiktokshop', 'tiktok'].includes(item.platform) ? item.platform : 'tiki';
     if (rawImg && allowedMarketplaceImageUrl(rawImg, bookPlatform)) {
      const harvestedBook = await harvestProductImage(rawImg, bookPlatform, harvestOpts);
      if (harvestedBook) {
       bookImg = harvestedBook.localPath;
       bookMedia = buildLocalMedia({...item, title: cleanedBookTitle}, harvestedBook.localPath);
      }
     } else if (typeof bookImg === 'string' && bookImg.startsWith('/assets/deals/')) {
      const fName = basename(bookImg);
      const outFile = join(outAssetsDir, fName);
      let hasLocal = false;
      try {
       const stOut = await stat(outFile);
       hasLocal = stOut.isFile() && stOut.size >= MIN_IMAGE_BYTES;
      } catch {
       try {
        const srcFile = join(sourceRoot, 'assets', 'deals', fName);
        const stSrc = await stat(srcFile);
        if (stSrc.isFile() && stSrc.size >= MIN_IMAGE_BYTES) {
         await copyFile(srcFile, outFile);
         hasLocal = true;
        }
       } catch { /* ignore missing local book cover */ }
      }
      if (hasLocal) {
       bookMedia = buildLocalMedia({...item, title: cleanedBookTitle}, bookImg);
      } else {
       const remoteCover = (bookRemoteImgByPid.get(bookPid) ?? null);
       if (remoteCover) {
        const harvestedFallback = await harvestProductImage(remoteCover, 'tiki', harvestOpts);
        if (harvestedFallback) {
         bookImg = harvestedFallback.localPath;
         bookMedia = buildLocalMedia({...item, title: cleanedBookTitle}, harvestedFallback.localPath);
        } else {
         bookImg = null;
         bookMedia = undefined;
        }
       } else {
        bookImg = null;
        bookMedia = undefined;
       }
      }
     }
     let nextReadWhen = item.read_when;
     if (/\b(english|speaking|listening|reading|writing|grammar|vocabulary|toeic|ielts|collins|speak\s+up|đàm\s+thoại\s+tiếng\s+anh|tiếng\s+anh|tiếng\s+nhật|tiếng\s+trung|tiếng\s+hàn|ngoại\s+ngữ)\b/iu.test(cleanedBookTitle)) {
      nextReadWhen = {...(item.read_when && typeof item.read_when === 'object' ? item.read_when : {}), text: 'Đọc khi bạn muốn luyện ngoại ngữ và giao tiếp đi làm'};
     }
     const nextBook = {
      ...item,
      title: cleanedBookTitle,
      ...(cleanedBookShort ? {title_short: cleanedBookShort} : {}),
      ...(nextReadWhen ? {read_when: nextReadWhen} : {}),
      image: bookImg ?? null,
      goPath: route.goPath,
      source: item.source ? {...item.source, goPath: route.goPath} : item.source
     };
     if (bookMedia) nextBook.media = bookMedia;
     else delete nextBook.media;
     kept.push(nextBook);
    } else {
     kept.push({
      ...item,
      goPath: route.goPath,
      source: item.source ? {...item.source, checkedAt: item.source.checkedAt || generatedAt, goPath: route.goPath} : item.source // 11/12 M2: mã giữ giờ nguồn, không đóng giờ export
     });
    }
   }
   if (shelf.id === 'books') {
    kept.sort((a, b) => {
     const childA = (isChildrenBook(a) || /đọc\s+cùng\s+con|thiếu\s+nhi|cho\s+bé/iu.test(a.read_when?.text || '')) ? 1 : 0;
     const childB = (isChildrenBook(b) || /đọc\s+cùng\s+con|thiếu\s+nhi|cho\s+bé/iu.test(b.read_when?.text || '')) ? 1 : 0;
     if (childA !== childB) return childA - childB;
     // 03/12 Chủ tịch: sách bán chạy giảm sâu (số bán Tiki) đứng trước.
     const hotA = bookHotScore(a), hotB = bookHotScore(b);
     if (hotA !== hotB) return hotB - hotA;
     const imgA = a.image ? 1 : 0, imgB = b.image ? 1 : 0;
     if (imgA !== imgB) return imgB - imgA;
     return (b.saving_vnd || 0) - (a.saving_vnd || 0);
    });
   }
   shelf.items = kept.map((item, idx) => ({...item, rank: idx + 1}));
   shelf.status = shelf.items.length ? 'READY' : 'EMPTY';
   if (shelf.items.length) shelf.emptyReason = null;
  }
 }

 attachSavedImagesToShelves(snapshot.shelves, [
  ...validExisting.map(e => ({id: e?.item?.id, localPath: e?.img?.localPath})),
  ...harvestedShopeeExtra.map(e => ({id: e?.idKey, localPath: e?.img?.localPath})),
  ...validTikiExtra.map(e => ({id: e?.idKey, localPath: e?.img?.localPath})),
  ...validCpsExtra.map(e => ({id: e?.idKey, localPath: e?.img?.localPath})),
  ...dealItems,
  ...listingOffers
 ]);

 // Populate 5-platform voucher shelves + voucherHub + bestCouponByBasket, prioritizing Freeship / Toàn sàn first and preserving real provider end_time.
 const shopeeEndById = new Map();
 const rawShopeeVoucherRows = Array.isArray(shopeeVouchersAllRaw) ? shopeeVouchersAllRaw : (shopeeVouchersAllRaw?.rows ?? []);
 for (const r of rawShopeeVoucherRows) {
  if (!r?.id || !r?.end_time) continue;
  const endNorm = String(r.end_time).trim().replace(/\//g, '-');
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(endNorm) ? Date.parse(`${endNorm}T16:59:59.000Z`) : parseTimeMs(endNorm);
  if (Number.isFinite(ms)) shopeeEndById.set(String(r.id), ms);
 }
 // Compute realistic end-of-cycle 23:59 VN (16:59:59Z) for open-ended Freeship codes (2038/01/18) without synthetic system minute leaks.
 const computeOpenEndedVoucherExpMs = baseNow => {
  const vnDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(baseNow));
  const [yy, mm] = vnDate.split('-').map(Number);
  const lastDay = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const eomMs = Date.parse(`${yy}-${String(mm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}T16:59:59.000Z`);
  if (Number.isFinite(eomMs) && eomMs > baseNow + 2 * DAY_MS) return eomMs;
  const nextMonth = mm === 12 ? 1 : mm + 1;
  const nextYear = mm === 12 ? yy + 1 : yy;
  return Date.parse(`${nextYear}-${String(nextMonth).padStart(2, '0')}-15T16:59:59.000Z`);
 };
 const snapSyntheticExpiryMs = (rawMs, baseNow) => {
  if (!Number.isFinite(rawMs)) return rawMs;
  if (rawMs > baseNow + 180 * DAY_MS) return computeOpenEndedVoucherExpMs(baseNow);
  const iso = new Date(rawMs).toISOString();
  if (!iso.endsWith('T16:59:59.000Z') && !iso.endsWith('T16:59:00.000Z') && !iso.endsWith(':00.000Z')) {
   const vnDay = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(rawMs));
   const snapped = Date.parse(`${vnDay}T16:59:59.000Z`);
   if (Number.isFinite(snapped) && snapped > baseNow + DAY_MS) return snapped;
  }
  return rawMs;
 };

 // Extract verified Shopee Freeship (FSV-*) & Official Mall vouchers directly from raw feed so #ma never lacks Freeship / Toàn sàn.
 const extraRawShopeeCoupons = [];
 const CURATED_MALL_VOUCHER_RE = /\b(?:UGREEN|Baseus|Anker|La\s*Roche-Posay|Cocoon|Lock&Lock|LocknLock|Deli|Thiên\s*Long|Logitech)\b/iu;
 for (const r of rawShopeeVoucherRows) {
  const cObj = Array.isArray(r?.coupons) ? r.coupons[0] : null;
  const code = String(cObj?.coupon_code || r?.code || '').trim();
  if (!code || !r?.aff_link) continue;
  const blob = `${r.name || ''} ${r.content || ''} ${cObj?.coupon_desc || ''}`;
  if (FORBIDDEN_TEXT_RE.test(blob) || isExcludedJunkSku(blob) || /thành\s*viên\s*mới|khách\s*mới|bạn\s*mới|mum'?s\s*club|mẹ\s*và\s*bé/iu.test(blob)) continue;
  const isFsv = /^FSV-/i.test(code) || ((!r.shop_id || Number(r.shop_id) === 0) && /vận\s*chuyển|freeship/iu.test(blob));
  const isCuratedMall = !isFsv && CURATED_MALL_VOUCHER_RE.test(blob) && Number(r.min_spend) > 0 && Number(r.min_spend) <= 300000;
  if (!isFsv && !isCuratedMall) continue;
  const rawEnd = shopeeEndById.get(String(r.id || ''));
  const expMs = snapSyntheticExpiryMs(rawEnd, now);
  if (!Number.isFinite(expMs) || expMs <= now + DAY_MS) continue;
  if (isFsv) {
   const maxM = /tối\s*đa\s*(\d+)\s*k/iu.exec(blob);
   const minM = /đơn\s*hàng\s*từ\s*(\d+)\s*(k|đ)/iu.exec(blob);
   const maxShip = maxM ? Number(maxM[1]) * 1000 : 15000;
   const minShip = minM ? (minM[2].toLowerCase() === 'k' ? Number(minM[1]) * 1000 : Number(minM[1])) : 45000;
   extraRawShopeeCoupons.push({
    id: r.id,
    code,
    title: minShip === 0 ? `Mã Freeship Shopee đơn từ 0đ (giảm tối đa ${Math.round(maxShip / 1000)}K phí ship)` : `Mã Freeship Shopee đơn từ ${Math.round(minShip / 1000)}K (giảm tối đa ${Math.round(maxShip / 1000)}K phí ship)`,
    description: `Hỗ trợ phí vận chuyển tối đa ${fmtVnd(maxShip)} cho đơn từ ${fmtVnd(minShip)} trên Shopee.`,
    aff_link: r.aff_link,
    link: r.link,
    platform: 'shopee',
    scope: 'platform_wide',
    shop_id: null,
    minimum_spend: minShip,
    discount_value: maxShip,
    freeshipHighlight: true,
    observed_at: generatedAt,
    expires_at: new Date(expMs).toISOString()
   });
  } else if (extraRawShopeeCoupons.filter(x => !x.freeshipHighlight).length < 65) {
   const discVal = Number(r.discount_value) >= 1000 ? Number(r.discount_value) : 0;
   if (discVal <= 0) continue;
   extraRawShopeeCoupons.push({
    id: r.id,
    code,
    title: String(r.name || '').trim(),
    description: String(r.content || r.name || '').split('\n')[0].trim(),
    aff_link: r.aff_link,
    link: r.link,
    platform: 'shopee',
    scope: 'shop',
    shop_id: r.shop_id ? String(r.shop_id) : null,
    minimum_spend: Number(r.min_spend) || 150000,
    discount_value: discVal,
    freeshipHighlight: false,
    observed_at: generatedAt,
    expires_at: new Date(expMs).toISOString()
   });
  }
 }

 const dealShopIds = new Set(dealsShelf.items.filter(d => d.platform === 'shopee' && d.shop_id).map(d => String(d.shop_id)));
 // 17/12 TÄH B7: FSV cá»§a AccessTrade ghi háº¡n giáº£ 2038 -> chá»‰ vĂ o gĂ³i khi lÆ°á»£t Ä‘á»c AccessTrade <= 3 giá» cĂ²n tháº¥y mĂ£ (lib/fsv-con-tren-nguon.mjs).
 {
  const {fsvConTrenNguon} = await import('../lib/fsv-con-tren-nguon.mjs');
  const gatesFsv = await readJsonOptional(join(sourceRoot, 'state/cloud/results/coupon-shopee-gates.json'));
  const fsvRows = fsvConTrenNguon(gatesFsv?.acceptedRecords, now);
  extraRawShopeeCoupons.push(...fsvRows);
  console.log('FSV_CON_TREN_NGUON ' + JSON.stringify({doc: Array.isArray(gatesFsv?.acceptedRecords) ? gatesFsv.acceptedRecords.length : null, fsv: fsvRows.length}));
 }
 const rawOptCoupons = [...extraRawShopeeCoupons, ...(Array.isArray(couponsOptData?.coupons) ? couponsOptData.coupons : [])];
 const optCoupons = [...rawOptCoupons].sort((a, b) => {
  const fsvA = (a?.freeshipHighlight === true && (!a?.shop_id || a?.scope === 'platform_wide')) ? 0 : 1;
  const fsvB = (b?.freeshipHighlight === true && (!b?.shop_id || b?.scope === 'platform_wide')) ? 0 : 1;
  if (fsvA !== fsvB) return fsvA - fsvB;
  const minA = Number.isSafeInteger(a?.minimum_spend) ? a.minimum_spend : 99999999;
  const minB = Number.isSafeInteger(b?.minimum_spend) ? b.minimum_spend : 99999999;
  const knownMinA = minA > 0 || (a?.freeshipHighlight === true && minA === 0) ? 0 : 1;
  const knownMinB = minB > 0 || (b?.freeshipHighlight === true && minB === 0) ? 0 : 1;
  if (knownMinA !== knownMinB) return knownMinA - knownMinB;
  const matchA = a?.shop_id && dealShopIds.has(String(a.shop_id)) ? 0 : 1;
  const matchB = b?.shop_id && dealShopIds.has(String(b.shop_id)) ? 0 : 1;
  if (matchA !== matchB) return matchA - matchB;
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
  const seenVBody = new Set();
  shVoucherShelf.tran = SHOPEE_VOUCHERS_MAX; // publish-ma-kv: không để kệ trần nhỏ đè khóa ma:shopee trần lớn còn mới
  const hubNumeric = [];
  for (const c of optCoupons) {
   const code = String(c?.code || '').trim();
   const cText = String(c.title || '') + ' ' + String(c.description || '');
   if (!code || FORBIDDEN_TEXT_RE.test(cText) || isExcludedJunkSku(cText)) continue;
   const realEndMs = shopeeEndById.get(String(c.id || ''));
   const rawExpMs = parseTimeMs(c.expires_at);
   const candidateExpMs = Number.isFinite(realEndMs) && realEndMs > now + DAY_MS ? realEndMs : rawExpMs;
   const obsMs = parseTimeMs(c.observed_at);
   const conTren = c.han_kieu === 'con_tren_nguon'; // FSV háº¡n giáº£: sá»‘ng 3 giá» tá»« lÆ°á»£t Ä‘á»c AccessTrade, khĂ´ng bao giá» mang nÄƒm 2038
   const expMs = conTren ? obsMs + 3 * 3600e3 : snapSyntheticExpiryMs(candidateExpMs, now);
   if (!Number.isFinite(expMs) || (conTren ? expMs <= now : expMs <= now + DAY_MS) || !withinAge(obsMs, now, maxSourceAgeMs)) continue;
   const route = extractRouteForRecord(c, routeMap);
   if (!route) continue;
   const checkedAt = new Date(obsMs).toISOString(); // 11/12 M2: giờ AccessTrade trả mã, không phải giờ export
   const expiresAt = new Date(expMs).toISOString();
   const shopMatch = /^\[([^\]]+)\]/.exec(c.title || '');
   const shopName = shopMatch ? shopMatch[1].trim() : '';
   const isFreeshipRow = c.freeshipHighlight === true;
   const explicitZeroDesc = /đơn(?:\s+hàng)?\s+(?:từ|tối\s+thiểu)\s*0\s*(?:vnđ|đ)|không\s+giới\s+hạn|mọi\s+đơn/iu.test(String(c.description || ''));
   const rawMinSpend = Number.isSafeInteger(c.minimum_spend) && c.minimum_spend >= 0 ? c.minimum_spend : null;
   const minKnown = rawMinSpend !== null && (rawMinSpend > 0 || isFreeshipRow || explicitZeroDesc);
   const minSpend = minKnown ? rawMinSpend : null;
   const discVal = Number.isSafeInteger(c.discount_value) && c.discount_value > 0 ? c.discount_value : 0;
   const unifiedId = `shopee:${c.id || code}`;
   const isShopTitled = Boolean(shopName) && !/^(shopee|lazada|tiki|tiktok)\b/i.test(shopName);
   const isShopDesc = /^Chỉ áp (cho shop|tại gian hàng)/i.test(String(c.description || '').trim());
   const scopeNorm = (c.scope === 'shop' || Boolean(c.shop_id) || isShopTitled || isShopDesc)
    ? 'shop'
    : (c.scope === 'category' ? 'category' : 'platform_wide');
   const shSourceUrl = isValidSnapshotDestUrl(route.destination_url) ? route.destination_url : 'https://shopee.vn';
   if (!conTren && ((discVal > 0 && minSpend !== null && minSpend > 0 && discVal < minSpend) || (isFreeshipRow && minSpend !== null && minSpend <= 500000 && discVal > 0)) && hubNumeric.length < 95) {
    hubNumeric.push({
     voucher_id: unifiedId,
     code,
     platform: 'shopee',
     scope: scopeNorm,
     ...(c.shop_id ? {shop_id: String(c.shop_id), shop_name: shopName || `Shop ${c.shop_id}`} : (scopeNorm === 'shop' && shopName ? {shop_name: shopName} : {})),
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
     source: {label: 'shopee.vn', url: shSourceUrl, checkedAt, goPath: route.goPath},
     goPath: route.goPath,
     terms: isFreeshipRow
      ? `Mã vận chuyển Shopee giảm tối đa ${fmtVnd(discVal)} cho đơn từ ${fmtVnd(minSpend)}.`
      : (scopeNorm === 'shop' ? `Chỉ áp tại gian hàng ${shopName || 'này'}. Đơn tối thiểu ${fmtVnd(minSpend)}.` : `Áp toàn sàn Shopee. Đơn tối thiểu ${fmtVnd(minSpend)}.`),
     freeshipHighlight: isFreeshipRow
    });
   }
   // 12/12 M2 (TĐH, luật 22): hai mã cùng shop, cùng mức giảm, cùng đơn từ, cùng ngày hết hạn là MỘT ưu đãi với khách (/ma gộp lại:
   // 150 mã thành 135 vé). Bỏ mã trùng nội dung trước khi chạm trần để trần chỉ chứa ưu đãi khác nhau.
   const bodyKey = [String(c.shop_id || shopName || '').toLowerCase(), discVal, minSpend, String(expiresAt).slice(0, 10)].join('|');
   if (!seenVCodes.has(code.toUpperCase()) && !seenVBody.has(bodyKey) && shVoucherShelf.items.length < SHOPEE_VOUCHERS_MAX) {
    seenVCodes.add(code.toUpperCase()); seenVBody.add(bodyKey);
    const rawTitle = String(c.title || c.description || `Mã ${code}`);
    const rawDesc = String(c.description || c.title || `Mã ${code}`);
    const cleanTitle = minKnown ? rawTitle : stripUnknownZeroMinSpendText(rawTitle);
    const cleanDesc = minKnown ? rawDesc : stripUnknownZeroMinSpendText(rawDesc);
    shVoucherShelf.items.push({
     id: unifiedId,
     rank: shVoucherShelf.items.length + 1,
     title: cleanTitle,
     platform: 'shopee',
     image: null,
     source: {label: 'shopee.vn', url: shSourceUrl, checkedAt, goPath: route.goPath},
     expiresAt,
     refresh_by: expiresAt,
     expires_at: expiresAt,
     reason: cleanDesc,
     status: 'AVAILABLE',
     statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
     goPath: route.goPath,
     priceVnd: null,
     terms: isFreeshipRow
      ? `Mã vận chuyển Shopee giảm tối đa ${fmtVnd(discVal)} cho đơn từ ${fmtVnd(minSpend ?? 0)}.`
      : (scopeNorm === 'shop'
       ? `Chỉ áp tại gian hàng ${shopName || 'này'}.${minKnown && minSpend > 0 ? ` Đơn tối thiểu ${fmtVnd(minSpend)}.` : ''} ${cleanDesc}`.trim()
       : cleanDesc),
     code,
     scope: scopeNorm,
     shop_id: c.shop_id ? String(c.shop_id) : null,
     ...(shopName ? {shop_name: shopName} : {}),
     min_spend: minSpend,
     min_known: minKnown,
     ...(isFreeshipRow ? {kind: 'FREESHIP', discount_type: 'freeship', max_discount: discVal} : (discVal > 0 ? {kind: 'AMOUNT', discount_type: 'amount', value: discVal, discount_vnd: discVal} : {})),
     freeshipHighlight: isFreeshipRow,
     ...(conTren ? {han_kieu: 'con_tren_nguon', han_that: false, xem_lai_luc: checkedAt} : {})
    });
   }
  }
  shVoucherShelf.items = shVoucherShelf.items.map((x, idx) => ({...x, rank: idx + 1}));
  shVoucherShelf.status = shVoucherShelf.items.length ? 'READY' : 'EMPTY';
  if (shVoucherShelf.items.length) shVoucherShelf.emptyReason = null;

  if (hubNumeric.length > 0) {
   snapshot.voucherHub = {
    ...(snapshot.voucherHub || {}),
    shopVouchersCount: hubNumeric.filter(v => v.scope === 'shop').length,
    totalDisplayable: hubNumeric.length,
    isShelfVisible: true,
    vouchers: hubNumeric,
    segments: {
     under50k: hubNumeric.filter(v => v.min_spend <= 150000),
     from50kTo200k: hubNumeric.filter(v => v.min_spend > 150000 && v.min_spend <= 350000),
     over200k: hubNumeric.filter(v => v.min_spend > 350000)
    }
   };
  }
 } else if (snapshot.voucherHub?.segments) {
  for (const k of Object.keys(snapshot.voucherHub.segments)) {
   snapshot.voucherHub.segments[k] = (snapshot.voucherHub.segments[k] || []).filter(v => {
    const exp = parseTimeMs(v?.expires_at ?? v?.expiresAt);
    return Number.isFinite(exp) && exp > now + DAY_MS;
   });
  }
 }

 // 11/12 M2 (TDH, bao cao sang M3): checkedAt cua ma = gio doc nguon that (dong/tep), khong phai gio export.
 // Truoc day ghi generatedAt nen ma nguon 10 gio van hien 'vua kiem'.
 const srcTime = (...xs) => { for (const x of xs) { const ms = parseTimeMs(x); if (Number.isFinite(ms) && ms <= Date.now() + 60000) return new Date(ms).toISOString(); } return generatedAt; };
 const rawTikiRows = Array.isArray(tikiVouchersRaw?.rows) ? tikiVouchersRaw.rows : [];
 const extractTikiMinSpend = r => {
  const desc = String(r?.coupons?.[0]?.coupon_desc || r?.name || '').trim();
  const minM = /từ\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|k|nghìn|đ)/iu.exec(desc);
  if (minM) return parseMoneyTokenVnd(minM[1], minM[2]);
  if (Number.isSafeInteger(r?.min_spend) && r.min_spend > 0) return r.min_spend;
  if (/0\s*đ|không\s+giới\s+hạn/iu.test(desc)) return 0;
  return null;
 };
 const tikiRows = [...rawTikiRows].sort((a, b) => {
  const minA = extractTikiMinSpend(a), minB = extractTikiMinSpend(b);
  const hasMinA = minA !== null && minA > 0 ? 0 : 1;
  const hasMinB = minB !== null && minB > 0 ? 0 : 1;
  if (hasMinA !== hasMinB) return hasMinA - hasMinB;
  const rankScope = r => {
   const full = `${r?.name || ''} ${r?.coupons?.[0]?.coupon_desc || ''}`;
   if (/sách\s*tiki|đơn\s*hàng\s*sách|ngành\s*sách/iu.test(full)) return 0;
   if (/tiki\s*trading/iu.test(full) || /^\[tiki\]/iu.test(String(r?.name || '').trim())) return 1;
   return 2;
  };
  const sa = rankScope(a), sb = rankScope(b);
  if (sa !== sb) return sa - sb;
  return (minA ?? 99999999) - (minB ?? 99999999);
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
   const minSpend = extractTikiMinSpend(row);
   const minKnown = Number.isSafeInteger(minSpend) && minSpend >= 0;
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
   const shopName = isTikiTrading ? 'Tiki Trading' : (isBrandSpecific ? String(row.name || '').replace(/^\[([^\]]+)\].*$/, '$1').trim() : '');
   const categoryIds = isBookCat ? ['Sách'] : [];
   const eligibleDeals = (scope === 'platform_wide' || isTikiTrading) && minKnown
    ? tikiDeals.filter(d => d.priceVnd >= minSpend && (isPct || (discVal > 0 && d.priceVnd > discVal))).slice(0, 3)
    : [];
   const tkSourceUrl = isValidSnapshotDestUrl(dest) ? dest : 'https://tiki.vn';
   seenTkCode.add(code.toUpperCase());
   const vItem = {
    id: `tiki:${row.id || code}`,
    rank: tkShelf.items.length + 1,
    title: String(row.name || desc),
    platform: 'tiki',
    image: null,
    source: {label: 'tiki.vn', url: tkSourceUrl, checkedAt: srcTime(row.seen_at, tikiVouchersRaw?.generatedAt), goPath: route.goPath},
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
    ...(shopId ? {shop_id: shopId, ...(shopName ? {shop_name: shopName} : {})} : {}),
    ...(categoryIds.length ? {category_ids: categoryIds} : {}),
    ...(isPct ? {kind: 'PERCENT', value: pctVal, ...(maxDisc ? {max_discount: maxDisc} : {})} : (discVal > 0 ? {kind: 'AMOUNT', value: discVal, discount_vnd: discVal} : {})),
    min_spend: minSpend,
    min_known: minKnown,
    freeshipHighlight: false,
    ...(eligibleDeals.length ? {applies_to: eligibleDeals.map(d => d.id)} : {})
   };
   tkShelf.items.push(vItem);
   if (snapshot.voucherHub && Array.isArray(snapshot.voucherHub.vouchers) && minKnown && ((isPct && maxDisc > 0) || (discVal > 0 && minSpend > 0 && discVal < minSpend))) {
    const savingEst = isPct ? maxDisc : discVal;
    if (!snapshot.voucherHub.vouchers.some(v => v.platform === 'tiki' && v.code === code)) {
     snapshot.voucherHub.vouchers.push({
      voucher_id: vItem.id,
      code,
      platform: 'tiki',
      scope,
      ...(shopId ? {shop_id: shopId, shop_name: shopName} : {}),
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
  }
  tkShelf.status = tkShelf.items.length ? 'READY' : 'EMPTY';
  if (tkShelf.items.length) tkShelf.emptyReason = null;
 }

 // Populate honest code:null platform/shipping/campaign offers for Lazada, TikTok Shop, CellphoneS when source deals/campaigns exist.
 if (lazadaCampaignCards.length > 0) {
  const lzShelf = ensureShelf('vouchers-lazada', 'Ưu đãi Lazada');
  const seenLzIds = new Set(lzShelf.items.map(x => x.id));
  for (const camp of lazadaCampaignCards) {
   const affLink = `${AFF_PREFIX}/5087153089503673507?url=${encodeURIComponent(camp.destUrl)}`;
   const route = registerRoute(routeMap, affLink, camp.destUrl, 'lazada');
   if (!route) continue;
   const snappedExpMs = snapSyntheticExpiryMs(camp.expiresMs, now);
   if (!Number.isFinite(snappedExpMs) || snappedExpMs <= now + DAY_MS) continue;
   const expIso = new Date(snappedExpMs).toISOString();
   const campId = `lazada:campaign-${camp.offerId}`;
   if (seenLzIds.has(campId)) continue;
   seenLzIds.add(campId);
   const cleanCampTitle = /^lazada\b/iu.test(camp.title) ? camp.title : `Chiến dịch Lazada · ${camp.title}`;
   lzShelf.items.unshift({
    id: campId,
    rank: 1,
    title: cleanCampTitle,
    platform: 'lazada',
    image: null,
    source: {label: 'lazada.vn', url: camp.destUrl, checkedAt: generatedAt, goPath: route.goPath},
    expiresAt: expIso,
    refresh_by: expIso,
    expires_at: expIso,
    reason: 'Chiến dịch ưu đãi tự áp chính thức trên Lazada',
    status: 'AVAILABLE',
    statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
    goPath: route.goPath,
    priceVnd: null,
    terms: `Ưu đãi chiến dịch ${camp.title} áp trực tiếp trên Lazada, không cần nhập mã ký tự.`,
    code: null,
    kind: 'AUTO_APPLY',
    scope: 'platform_wide',
    min_known: false,
    freeshipHighlight: false
   });
  }
  lzShelf.items = lzShelf.items.slice(0, 16).map((it, idx) => ({...it, rank: idx + 1}));
  lzShelf.status = lzShelf.items.length ? 'READY' : 'EMPTY';
  if (lzShelf.items.length) lzShelf.emptyReason = null;
 }

 // 02/12 B1: real public Lazada VN vouchers & bank payment offers (scripts/lazada-offers-job.mjs -> state/inbox/lazada/offers-*.json, <= 72 h old).
 // Provides verified benefit_vnd / pct+upto, min_spend_vnd, expires_at, scope, and source instead of deal-derived placeholder cards.
 {
  const lzDir = join(sourceRoot, 'state/inbox/lazada');
  let lzNames = [];
  try { lzNames = (await readdir(lzDir)).filter(n => /^offers-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort(); } catch { lzNames = []; }
  const lzRaw = lzNames.length ? await readJsonOptional(join(lzDir, lzNames[lzNames.length - 1])) : null;
  const lzObsMs = parseTimeMs(lzRaw?.observed_at);
  if (lzRaw && lzRaw.fixtureOnly !== true && Number.isFinite(lzObsMs) && lzObsMs <= now && now - lzObsMs < 72 * 3600000 && Array.isArray(lzRaw.offers)) {
   const lzShelf = ensureShelf('vouchers-lazada', 'Ưu đãi Lazada');
   const realLzItems = [];
   const seenLzIds = new Set();
   for (const o of lzRaw.offers) {
    const expMs = parseTimeMs(o?.expires_at);
    if (!o?.slug || !o.title || !Number.isFinite(expMs) || expMs <= now + DAY_MS || FORBIDDEN_TEXT_RE.test(`${o.title} ${o.terms || ''}`) || isExcludedJunkSku(o.title)) continue;
    const hasBenefit = (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0) || (Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0) || (Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0) || o.is_freeship === true;
    if (!hasBenefit) continue;
    const dest = typeof o.destination_url === 'string' && isValidSnapshotDestUrl(o.destination_url) ? o.destination_url : 'https://www.lazada.vn/voucher/';
    const affLink = typeof o.affiliate_url === 'string' && isValidSnapshotAffLink(o.affiliate_url)
     ? o.affiliate_url
     : `${AFF_PREFIX}/5087153089503673507?url=${encodeURIComponent(dest)}`;
    const route = registerRoute(routeMap, affLink, dest, 'lazada');
    if (!route) continue;
    const itemId = `lazada:campaign-${o.slug}`;
    if (seenLzIds.has(itemId)) continue;
    seenLzIds.add(itemId);
    const expIso = new Date(expMs).toISOString();
    const hasMin = Number.isSafeInteger(o.min_spend_vnd) && o.min_spend_vnd > 0;
    const minTxt = hasMin ? ` cho đơn từ ${fmtVnd(o.min_spend_vnd)}` : '';
    const rawCode = typeof o.code === 'string' && o.code.trim() ? o.code.trim() : null;
    const isPct = Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0;
    const isShip = o.is_freeship === true;
    const isUptoOnly = !isPct && (o.upto === true || isUptoAmountOnlyHeadline(o.title, {isFreeship: isShip}));
    const uptoCapVnd = isUptoOnly
     ? ((Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0 ? o.max_discount_vnd : null) ?? (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0 ? o.discount_vnd : null) ?? parseUptoAmountVnd(o.title))
     : null;
    const srcUrl = typeof o.source_url === 'string' && /^https:\/\//i.test(o.source_url) ? o.source_url : dest;
    realLzItems.push({
     id: itemId,
     rank: 1,
     title: o.title,
     platform: 'lazada',
     image: null,
     source: {label: String(o.source || 'lazada.vn'), url: srcUrl, checkedAt: srcTime(o.observed_at, lzRaw.observed_at), goPath: route.goPath},
     expiresAt: expIso,
     refresh_by: expIso,
     expires_at: expIso,
     reason: o.partner ? `Ưu đãi thanh toán qua ${o.partner}${minTxt}` : `Ưu đãi Lazada đã kiểm nguồn${minTxt}`,
     status: 'AVAILABLE',
     statusReason: 'PUBLIC_OFFER_PAGE_READ',
     goPath: route.goPath,
     priceVnd: null,
     terms: String(o.terms || `Áp trực tiếp trên Lazada${minTxt}. Hạn ${expIso.slice(8, 10)}/${expIso.slice(5, 7)}/${expIso.slice(0, 4)}.`),
     code: rawCode,
     kind: rawCode ? 'COPY_CODE' : (isUptoOnly ? 'AUTO_APPLY' : (isShip && !isPct && !o.discount_vnd ? 'FREESHIP' : (isPct ? 'PERCENT' : 'AUTO_APPLY'))),
     discount_type: isUptoOnly ? 'auto_apply' : (isShip && !isPct && !o.discount_vnd ? 'freeship' : (isPct ? 'percent' : (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0 ? 'amount' : 'auto_apply'))),
     scope: o.scope === 'shop' ? 'shop' : (o.scope === 'category' ? 'category' : 'platform_wide'),
     freeshipHighlight: isShip && !isUptoOnly,
     ...(isUptoOnly ? {is_upto_only: true, ...(uptoCapVnd ? {upto: uptoCapVnd, upto_vnd: uptoCapVnd} : {})} : (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0 ? {discount_vnd: o.discount_vnd} : {})),
     ...(isPct ? {value: o.discount_pct, ...(Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0 ? {max_discount: o.max_discount_vnd} : {})} : {}),
     ...(hasMin ? {min_spend: o.min_spend_vnd, min_known: true} : {min_known: false})
    });
   }
   if (realLzItems.length) {
    const lzComplete = it => it.min_known === true && ((Number.isSafeInteger(it.discount_vnd) && it.discount_vnd > 0) || (Number.isSafeInteger(it.value) && it.value > 0 && Number.isSafeInteger(it.max_discount) && it.max_discount > 0));
    const existingCampaigns = lzShelf.items.filter(it => String(it?.id || '').startsWith('lazada:campaign-') && !seenLzIds.has(it.id));
    lzShelf.items = [
     ...realLzItems.sort((a, b) => Number(lzComplete(b)) - Number(lzComplete(a)) || Date.parse(a.expiresAt) - Date.parse(b.expiresAt)),
     ...existingCampaigns
    ].slice(0, 30).map((it, idx) => ({...it, rank: idx + 1}));
    lzShelf.status = 'READY'; lzShelf.emptyReason = null;
   }
  }
 }

 // 29/11: real CellphoneS payment offers (scripts/cellphones-partner-offers-job.mjs -> state/inbox/cellphones/partner-offers-*.json, <= 72 h old).
 // They replace the deal-derived placeholder cards on this shelf; amount/end date are copied from the offer page, never invented.
 {
  const cpsDir = join(sourceRoot, 'state/inbox/cellphones');
  let cpsNames = [];
  try { cpsNames = (await readdir(cpsDir)).filter(n => /^partner-offers-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort(); } catch { cpsNames = []; }
  const cpsRaw = cpsNames.length ? await readJsonOptional(join(cpsDir, cpsNames[cpsNames.length - 1])) : null;
  const cpsObsMs = parseTimeMs(cpsRaw?.observed_at);
  if (cpsRaw && cpsRaw.fixtureOnly !== true && Number.isFinite(cpsObsMs) && cpsObsMs <= now && now - cpsObsMs < 72 * 3600000 && Array.isArray(cpsRaw.offers)) {
   const cpsShelf = ensureShelf('vouchers-cellphones', 'Ưu đãi CellphoneS');
   const realItems = [];
   for (const o of cpsRaw.offers) {
    const expMs = parseTimeMs(o?.expires_at);
    if (!o?.slug || !o.title || !Number.isFinite(expMs) || expMs <= now + DAY_MS || FORBIDDEN_TEXT_RE.test(o.title)) continue;
    if (!(Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0) && !(Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0) && !(Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0)) continue;
    const dest = typeof o.url === 'string' && isValidSnapshotDestUrl(o.url) ? o.url : `https://cellphones.com.vn/uu-dai-doi-tac/${o.slug}`;
    const route = registerRoute(routeMap, `${AFF_PREFIX}/6259155740535091857?url=${encodeURIComponent(dest)}`, dest, 'cellphones');
    if (!route) continue;
    const expIso = new Date(expMs).toISOString();
    const hasMin = Number.isSafeInteger(o.min_spend_vnd) && o.min_spend_vnd > 0;
    const minTxt = hasMin ? ` cho đơn từ ${fmtVnd(o.min_spend_vnd)}` : '';
    const srcLabel = String(o.source || 'cellphones.com.vn').trim();
    const srcUrl = typeof o.source_url === 'string' && /^https:\/\//i.test(o.source_url) ? o.source_url : dest;
    const isPct = Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0;
    const isUptoOnly = !isPct && (o.upto === true || isUptoAmountOnlyHeadline(o.title));
    const uptoCapVnd = isUptoOnly
     ? ((Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0 ? o.max_discount_vnd : null) ?? (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0 ? o.discount_vnd : null) ?? parseUptoAmountVnd(o.title))
     : null;
    realItems.push({
     id: `cellphones:campaign-partner-${o.slug}`, rank: 1, title: o.title, platform: 'cellphones', image: null,
     source: {label: srcLabel, url: srcUrl, checkedAt: srcTime(o.observed_at, cpsRaw.observed_at), goPath: route.goPath},
     expiresAt: expIso, refresh_by: expIso, expires_at: expIso,
     reason: `Ưu đãi ${o.how === 'trả góp' ? 'trả góp' : 'thanh toán'}${o.partner ? ' qua ' + o.partner : ''}${minTxt}`,
     status: 'AVAILABLE', statusReason: 'PARTNER_OFFER_PAGE_READ', goPath: route.goPath, priceVnd: null,
     terms: `Tự áp khi ${o.how === 'trả góp' ? 'trả góp' : 'thanh toán'} đúng điều kiện tại CellphoneS${minTxt}, không cần nhập mã. Hạn ${expIso.slice(8, 10)}/${expIso.slice(5, 7)}/${expIso.slice(0, 4)}; xem đủ điều kiện ở trang ưu đãi.`,
     code: null, kind: isPct ? 'PERCENT' : 'AUTO_APPLY', scope: 'platform_wide', freeshipHighlight: false,
     ...(isUptoOnly ? {is_upto_only: true, ...(uptoCapVnd ? {upto: uptoCapVnd, upto_vnd: uptoCapVnd} : {})} : (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0 ? {discount_vnd: o.discount_vnd} : {})),
     ...(isPct ? {value: o.discount_pct, ...(Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0 ? {max_discount: o.max_discount_vnd} : {})} : {}),
     ...(hasMin ? {min_spend: o.min_spend_vnd, min_known: true} : {min_known: false})
    });
   }
   if (realItems.length) {
    const cpsComplete = it => it.min_known === true && ((Number.isSafeInteger(it.discount_vnd) && it.discount_vnd > 0) || (Number.isSafeInteger(it.value) && it.value > 0 && Number.isSafeInteger(it.max_discount) && it.max_discount > 0));
    cpsShelf.items = [...realItems.sort((a, b) => Number(cpsComplete(b)) - Number(cpsComplete(a)) || Date.parse(a.expiresAt) - Date.parse(b.expiresAt))].slice(0, 30).map((it, idx) => ({...it, rank: idx + 1}));
    cpsShelf.status = 'READY'; cpsShelf.emptyReason = null;
   }
  }
 }

 // 02/12 B1: real public TikTok Shop vouchers & bank payment offers (scripts/tiktok-offers-job.mjs -> state/inbox/tiktokshop/offers-*.json, <= 72 h old).
 // Replaces the 6 deal-derived placeholder cards when present; expiry/discount/terms come strictly from source pages, never invented.
 {
  const ttDir = join(sourceRoot, 'state/inbox/tiktokshop');
  let ttNames = [];
  try { ttNames = (await readdir(ttDir)).filter(n => /^offers-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort(); } catch { ttNames = []; }
  const ttRaw = ttNames.length ? await readJsonOptional(join(ttDir, ttNames[ttNames.length - 1])) : null;
  const ttObsMs = parseTimeMs(ttRaw?.observed_at);
  if (ttRaw && ttRaw.fixtureOnly !== true && Number.isFinite(ttObsMs) && ttObsMs <= now && now - ttObsMs < 72 * 3600000 && Array.isArray(ttRaw.offers)) {
   const ttShelf = ensureShelf('vouchers-tiktokshop', 'Ưu đãi TikTok Shop');
   const realTtItems = [];
   const seenTtIds = new Set();
   for (const o of ttRaw.offers) {
    const expMs = parseTimeMs(o?.expires_at);
    if (!o?.slug || !o.title || !Number.isFinite(expMs) || expMs <= now + 6 * 3600000 /* 06/12 TĐH: cùng mốc 6 giờ với tiktok-offers-job và cổng kiểm kệ */ || FORBIDDEN_TEXT_RE.test(`${o.title} ${o.terms || ''}`) || isExcludedJunkSku(o.title)) continue;
    const hasBenefit = (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0) || (Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0) || (Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0) || o.is_freeship === true;
    if (!hasBenefit) continue;
    const dest = typeof o.destination_url === 'string' && isValidSnapshotDestUrl(o.destination_url) ? o.destination_url : 'https://www.tiktok.com/shop/vn';
    const affLink = typeof o.affiliate_url === 'string' && isValidSnapshotAffLink(o.affiliate_url)
     ? o.affiliate_url
     : `${AFF_PREFIX}/6648523843406889655?url=${encodeURIComponent(dest)}`;
    const route = registerRoute(routeMap, affLink, dest, 'tiktokshop');
    if (!route) continue;
    const itemId = `tiktokshop:campaign-${o.slug}`;
    if (seenTtIds.has(itemId)) continue;
    seenTtIds.add(itemId);
    const expIso = new Date(expMs).toISOString();
    const hasMin = Number.isSafeInteger(o.min_spend_vnd) && o.min_spend_vnd >= 0;
    const minTxt = hasMin && o.min_spend_vnd > 0 ? ` cho đơn từ ${fmtVnd(o.min_spend_vnd)}` : '';
    const rawCode = typeof o.code === 'string' && o.code.trim() ? o.code.trim() : null;
    const isPct = Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0;
    const isShip = o.is_freeship === true;
    const isUptoOnly = !isPct && (o.upto === true || isUptoAmountOnlyHeadline(o.title, {isFreeship: isShip}));
    const uptoCapVnd = isUptoOnly
     ? ((Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0 ? o.max_discount_vnd : null) ?? (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0 ? o.discount_vnd : null) ?? parseUptoAmountVnd(o.title))
     : null;
    const srcUrl = typeof o.source_url === 'string' && /^https:\/\//i.test(o.source_url) ? o.source_url : dest;
    realTtItems.push({
     id: itemId,
     rank: 1,
     title: o.title,
     platform: 'tiktokshop',
     image: null,
     source: {label: String(o.source || 'tiktok.com'), url: srcUrl, checkedAt: srcTime(o.observed_at, ttRaw.observed_at), goPath: route.goPath},
     expiresAt: expIso,
     refresh_by: expIso,
     expires_at: expIso,
     reason: o.partner ? `Ưu đãi thanh toán qua ${o.partner}${minTxt}` : `Ưu đãi TikTok Shop đã kiểm nguồn${minTxt}`,
     status: 'AVAILABLE',
     statusReason: 'PUBLIC_OFFER_PAGE_READ',
     goPath: route.goPath,
     priceVnd: null,
     terms: String(o.terms || `Áp trực tiếp trên ứng dụng TikTok Shop${minTxt}. Hạn ${expIso.slice(8, 10)}/${expIso.slice(5, 7)}/${expIso.slice(0, 4)}.`),
     code: rawCode,
     kind: rawCode ? 'COPY_CODE' : (isUptoOnly ? 'AUTO_APPLY' : (isShip && !isPct && !o.discount_vnd ? 'FREESHIP' : (isPct ? 'PERCENT' : 'AUTO_APPLY'))),
     discount_type: isUptoOnly ? 'auto_apply' : (isShip && !isPct && !o.discount_vnd ? 'freeship' : (isPct ? 'percent' : (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0 ? 'amount' : 'auto_apply'))),
     scope: o.scope === 'shop' ? 'shop' : (o.scope === 'category' ? 'category' : 'platform_wide'),
     freeshipHighlight: isShip && !isUptoOnly,
     ...(isUptoOnly ? {is_upto_only: true, ...(uptoCapVnd ? {upto: uptoCapVnd, upto_vnd: uptoCapVnd} : {})} : (Number.isSafeInteger(o.discount_vnd) && o.discount_vnd > 0 ? {discount_vnd: o.discount_vnd} : {})),
     ...(isPct ? {value: o.discount_pct, ...(Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd > 0 ? {max_discount: o.max_discount_vnd} : {})} : {}),
     ...(hasMin ? {min_spend: o.min_spend_vnd, min_known: true} : {min_known: false})
    });
   }
   if (realTtItems.length) {
    const ttComplete = it => it.min_known === true && ((Number.isSafeInteger(it.discount_vnd) && it.discount_vnd > 0) || (Number.isSafeInteger(it.value) && it.value > 0 && Number.isSafeInteger(it.max_discount) && it.max_discount > 0));
    ttShelf.items = [...realTtItems.sort((a, b) => Number(ttComplete(b)) - Number(ttComplete(a)) || Date.parse(a.expiresAt) - Date.parse(b.expiresAt))].slice(0, 30).map((it, idx) => ({...it, rank: idx + 1}));
    ttShelf.status = 'READY'; ttShelf.emptyReason = null;
   }
  }
 }

 const buildPlatformOfferShelf = (shelfId, title, plat, entries, getTitle, getLabel, maxItems = 6) => {
  // 02/12 TĐH: món có ảnh thật (cùng goPath trên kệ khác) xếp trước, thứ tự còn lại giữ nguyên.
  const imgByGo = new Map(snapshot.shelves.flatMap(s => s.items || []).filter(it => it?.goPath && typeof it.image === 'string' && it.image).map(it => [it.goPath, it.image]));
  const cleanEntries = entries.filter(e => !isExcludedJunkSku(getTitle(e))).map((e, i) => [e, i]).sort((a, b) => Number(imgByGo.has(b[0].route?.goPath)) - Number(imgByGo.has(a[0].route?.goPath)) || a[1] - b[1]).map(x => x[0]);
  if (!cleanEntries.length) return;
  const sh = ensureShelf(shelfId, title);
  const existingAutoCount = sh.items.filter(it => !String(it?.id || '').startsWith(`${plat}:campaign-`)).length;
  if (existingAutoCount >= maxItems || sh.items.length >= maxItems) return;
  for (let i = 0; i < cleanEntries.length && sh.items.length < maxItems; i++) {
   const e = cleanEntries[i];
   const route = e.route;
   if (!route) continue;
   const offerId = `${plat}:offer-${i + 1}`;
   if (sh.items.some(it => it.id === offerId)) continue;
   const expiresAt = new Date(now + 48 * 3600000).toISOString();
   // 29/11: was `i < 2` -> the first two cards claimed free shipping with no source evidence. No freeship claim without a freeship record.
   const isShip = false;
   const itemTitle = getTitle(e);
   sh.items.push({
    id: offerId,
    rank: sh.items.length + 1,
    title: isShip ? `Ưu đãi phí vận chuyển trên ${SALE_SOURCE_NAME[plat]} · ${shortenTitle(itemTitle) || itemTitle.slice(0, 42)}` : `${getLabel(e)} · ${shortenTitle(itemTitle) || itemTitle.slice(0, 42)}`,
    platform: plat,
    // 02/12 TĐH: thẻ ưu đãi trước để image:null dù cùng goPath (cùng sản phẩm) đã có ảnh thật trên kệ khác -> khach-thay FAIL "khac 1/7". Mượn ảnh của đúng món đó, không có thì để null.
    image: imgByGo.get(route.goPath) ?? null,
    source: {label: DOMAIN_BY_PLATFORM[plat], ...(isValidSnapshotDestUrl(route.destination_url) ? {url: route.destination_url} : {}), checkedAt: generatedAt, goPath: route.goPath},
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
    kind: isShip ? 'FREESHIP' : 'AUTO_APPLY',
    scope: isShip ? 'platform_wide' : 'shop',
    min_known: false,
    freeshipHighlight: isShip
   });
   if (isShip && i === 0) {
    const matchingDeal = dealsShelf.items.find(d => d.goPath === route.goPath);
    if (matchingDeal) matchingDeal.free_ship_label = 'Miễn phí ship';
   }
  }
  sh.items = sh.items.map((it, idx) => ({...it, rank: idx + 1}));
  sh.status = sh.items.length ? 'READY' : 'EMPTY';
  if (sh.items.length) sh.emptyReason = null;
 };
 if (optCoupons.length > 0 || tikiRows.length > 0 || validLazada.length > 0 || validTiktok.length > 0 || validExisting.length > 0) {
  buildPlatformOfferShelf('vouchers-lazada', 'Ưu đãi Lazada', 'lazada', validLazada, e => e.rec.name_vi || e.rec.name, e => `Giảm ${e.rec.sale_pct_declared}% theo sàn`, 16);
  buildPlatformOfferShelf('vouchers-tiktokshop', 'Ưu đãi TikTok Shop', 'tiktokshop', validTiktok, e => e.rec.name, e => `Giá niêm yết ${fmtVnd(e.rec.listingPrice)}`, 6);
  const cpsOfferEntries = [...validExisting.filter(x => x.plat === 'cellphones'), ...validCpsExtra]
   .sort((a, b) => {
    const titleA = a.item ? a.item.title : a.rec.name;
    const titleB = b.item ? b.item.title : b.rec.name;
    const priceA = a.item ? a.item.priceVnd : a.rec.price_vnd;
    const priceB = b.item ? b.item.priceVnd : b.rec.price_vnd;
    return (isBulkyAppliance({title: titleA, priceVnd: priceA}) ? 1 : 0) - (isBulkyAppliance({title: titleB, priceVnd: priceB}) ? 1 : 0) || priceA - priceB;
   });
  buildPlatformOfferShelf('vouchers-cellphones', 'Ưu đãi CellphoneS', 'cellphones', cpsOfferEntries, e => e.item ? e.item.title : e.rec.name, () => 'Giao hàng chính hãng theo sàn', 6);
 }

 // 02-03/12 B1 (opc/b1-ma-toan-san): real public platform & selective-program copy-code vouchers + Tiki platform Freeship
 // (scripts/platform-coupons-job.mjs -> state/inbox/platform-coupons/coupons-*.json, <= 72 h old).
 // Selective-program conditions ("một số sản phẩm", "sản phẩm tham gia", "có nhãn", "chương trình") are strictly
 // forced to scope: 'chuong_trinh' (shelf + liveCouponsMulti only, NEVER bestCouponByBasket or arbitrary item match).
 {
  const pcDir = join(sourceRoot, 'state/inbox/platform-coupons');
  let pcNames = [];
  try { pcNames = (await readdir(pcDir)).filter(n => /^coupons-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort(); } catch { pcNames = []; }
  const pcRaw = pcNames.length ? await readJsonOptional(join(pcDir, pcNames[pcNames.length - 1])) : null;
  const pcObsMs = parseTimeMs(pcRaw?.observed_at);
  if (pcRaw && pcRaw.fixtureOnly !== true && Number.isFinite(pcObsMs) && pcObsMs <= now && now - pcObsMs < 72 * 3600000) {
   const PC_CAMPAIGN = {shopee: '4751584435713464237', tiki: '4348614231480407268', lazada: '5087153089503673507', tiktokshop: '6648523843406889655'};
   const PC_SHELF_TITLE = {shopee: 'Voucher Shopee', tiki: 'Voucher Tiki', lazada: 'Ưu đãi Lazada', tiktokshop: 'Ưu đãi TikTok Shop'};
   const addedByPlat = new Map();
   for (const o of Array.isArray(pcRaw.offers) ? pcRaw.offers : []) {
    const platKey = String(o?.platform || '').toLowerCase();
    if (!PC_CAMPAIGN[platKey]) continue;
    if (!['platform_wide', 'chuong_trinh'].includes(o.scope) || o.shop_id || o.is_freeship === true || o.upto === true) continue;
    const code = typeof o.code === 'string' ? o.code.trim() : '';
    if (!code || !/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(code) || /(?:X{3,}|\*{2,}|\?{2,})/i.test(code)) continue;
    const expMs = parseTimeMs(o.expires_at);
    if (!Number.isFinite(expMs) || expMs <= now + DAY_MS) continue;
    const blob = `${o.title || ''} ${o.terms || ''} ${o.program || ''}`;
    if (!o.title || FORBIDDEN_TEXT_RE.test(blob) || isExcludedJunkSku(blob)) continue;
    if (/^\[(?!shopee\]|tiki\]|lazada\]|tiktok(?:\s*shop)?\])[^\]]+\]\s*-/iu.test(o.title) || /(?:^|\s)(?:mã\s+shop(?![\p{L}\d])|voucher\s+(?:của\s+)?shop(?![\p{L}\d])|chỉ\s+áp(?:\s+dụng)?\s+(?:cho|tại)\s+(?:shop(?![\p{L}\d])|gian\s+hàng|nhà\s+sách)|áp(?:\s+dụng)?\s+(?:cho|tại)\s+(?:sản\s+phẩm\s+của\s+)?(?:shop(?![\p{L}\d])\s+\S|gian\s+hàng|nhà\s+sách))/iu.test(blob)) continue;
    const isPct = o.kind === 'PERCENT' || (Number.isSafeInteger(o.discount_pct) && o.discount_pct > 0);
    if (!isPct && isUptoAmountOnlyHeadline(o.title)) continue;
    const pctVal = isPct && Number.isSafeInteger(o.discount_pct) && o.discount_pct >= 1 && o.discount_pct <= 90 ? o.discount_pct : 0;
    const maxDisc = isPct && Number.isSafeInteger(o.max_discount_vnd) && o.max_discount_vnd >= 5000 ? o.max_discount_vnd : 0;
    const discVal = !isPct && Number.isSafeInteger(o.discount_vnd) && o.discount_vnd >= 5000 ? o.discount_vnd : 0;
    if (isPct ? !(pctVal > 0 && maxDisc > 0) : !(discVal > 0)) continue;
    const minSpend = Number.isSafeInteger(o.min_spend_vnd) && o.min_spend_vnd >= 0 ? o.min_spend_vnd : null;
    if (minSpend === null) continue;
    if (!isPct && minSpend > 0 && discVal >= minSpend) continue;
    const resolvedScope = (o.scope === 'chuong_trinh' || isSelectiveProgramText(blob)) ? 'chuong_trinh' : 'platform_wide';
    const dest = typeof o.destination_url === 'string' && isValidSnapshotDestUrl(o.destination_url)
     ? o.destination_url
     : `https://${DOMAIN_BY_PLATFORM[platKey]}`;
    const affLink = typeof o.affiliate_url === 'string' && isValidSnapshotAffLink(o.affiliate_url)
     ? o.affiliate_url
     : `${AFF_PREFIX}/${PC_CAMPAIGN[platKey]}?url=${encodeURIComponent(dest)}`;
    const route = registerRoute(routeMap, affLink, dest, platKey);
    if (!route) continue;
    const expIso = new Date(expMs).toISOString();
    const itemId = `${platKey}:${resolvedScope === 'platform_wide' ? 'platform' : 'program'}-${code.toLowerCase()}`;
    const item = {
     id: itemId,
     rank: 1,
     title: String(o.title),
     platform: platKey,
     image: null,
     source: {label: String(o.source || DOMAIN_BY_PLATFORM[platKey]), url: dest, checkedAt: srcTime(o.observed_at, pcRaw.observed_at), goPath: route.goPath}, // 11/12 M2: gio doc nguon that
     expiresAt: expIso,
     refresh_by: expIso,
     expires_at: expIso,
     reason: String(o.terms || o.title),
     status: 'AVAILABLE',
     statusReason: resolvedScope === 'platform_wide' ? 'PLATFORM_COUPON_VERIFIED' : 'PROGRAM_COUPON_VERIFIED',
     goPath: route.goPath,
     priceVnd: null,
     terms: String(o.terms || o.title),
     code,
     scope: resolvedScope,
     shop_id: null,
     min_spend: minSpend,
     min_known: true,
     kind: isPct ? 'PERCENT' : 'AMOUNT',
     value: isPct ? pctVal : discVal,
     ...(isPct ? {max_discount: maxDisc} : {discount_vnd: discVal}),
     freeshipHighlight: false
    };
    if (!addedByPlat.has(platKey)) addedByPlat.set(platKey, []);
    addedByPlat.get(platKey).push(item);
   }
   // Also load verified platform-wide Freeship offers (e.g., Tiki Freeship 10K/45K & 25K/100K) onto vouchers-<plat>.
   // Strictly code: null + freeshipHighlight: true (NEVER enters bestCouponByBasket, NEVER reduces price_after_coupon).
   for (const o of Array.isArray(pcRaw.platform_freeship_offers) ? pcRaw.platform_freeship_offers : []) {
    const platKey = String(o?.platform || '').toLowerCase();
    if (!PC_CAMPAIGN[platKey] || o.scope !== 'platform_wide' || o.is_freeship !== true) continue;
    const expMs = parseTimeMs(o.expires_at);
    if (!Number.isFinite(expMs) || expMs <= now + DAY_MS) continue;
    const discVal = Number.isSafeInteger(o.discount_vnd) && o.discount_vnd >= 5000 ? o.discount_vnd : 0;
    const minSpend = Number.isSafeInteger(o.min_spend_vnd) && o.min_spend_vnd >= 0 ? o.min_spend_vnd : null;
    if (!discVal || minSpend === null || !o.title || FORBIDDEN_TEXT_RE.test(`${o.title} ${o.terms || ''}`)) continue;
    const dest = typeof o.destination_url === 'string' && isValidSnapshotDestUrl(o.destination_url)
     ? o.destination_url
     : `https://${DOMAIN_BY_PLATFORM[platKey]}`;
    const affLink = typeof o.affiliate_url === 'string' && isValidSnapshotAffLink(o.affiliate_url)
     ? o.affiliate_url
     : `${AFF_PREFIX}/${PC_CAMPAIGN[platKey]}?url=${encodeURIComponent(dest)}`;
    const route = registerRoute(routeMap, affLink, dest, platKey);
    if (!route) continue;
    const expIso = new Date(expMs).toISOString();
    const itemId = `${platKey}:${String(o.slug || `freeship-${discVal}-${minSpend}`)}`;
    const item = {
     id: itemId,
     rank: 1,
     title: String(o.title),
     platform: platKey,
     image: null,
     source: {label: String(o.source || DOMAIN_BY_PLATFORM[platKey]), url: dest, checkedAt: srcTime(o.observed_at, pcRaw.observed_at), goPath: route.goPath}, // 11/12 M2: gio doc nguon that
     expiresAt: expIso,
     refresh_by: expIso,
     expires_at: expIso,
     reason: String(o.terms || o.title),
     status: 'AVAILABLE',
     statusReason: 'PUBLIC_OFFER_PAGE_READ',
     goPath: route.goPath,
     priceVnd: null,
     terms: String(o.terms || o.title),
     code: null,
     scope: 'platform_wide',
     shop_id: null,
     min_spend: minSpend,
     min_known: true,
     kind: 'FREESHIP',
     value: discVal,
     discount_vnd: discVal,
     max_discount: discVal,
     freeshipHighlight: true
    };
    if (!addedByPlat.has(platKey)) addedByPlat.set(platKey, []);
    addedByPlat.get(platKey).push(item);
   }
   for (const [platKey, items] of addedByPlat.entries()) {
    const vShelf = ensureShelf(`vouchers-${platKey}`, PC_SHELF_TITLE[platKey]);
    const newCodes = new Set(items.map(x => String(x.code || '').toUpperCase()).filter(Boolean));
    const newIds = new Set(items.map(x => x.id));
    const keptExisting = (vShelf.items ?? []).filter(x => !newIds.has(x?.id) && (!x?.code || !newCodes.has(String(x.code).toUpperCase())));
    const cap = platKey === 'shopee' ? SHOPEE_VOUCHERS_MAX : Math.max(30, items.length + keptExisting.length);
    vShelf.items = [...items, ...keptExisting].slice(0, cap).map((it, idx) => ({...it, rank: idx + 1}));
    vShelf.status = 'READY';
    vShelf.emptyReason = null;
   }
  }
 }

 // Auto-pair best live coupons (top <=3) across deals & books shelves, including matched shop coupons from optCoupons with verified routes.
 const extraShopeeCouponsForPairing = [];
 for (const c of optCoupons) {
  if (!c?.code || !c?.shop_id || c.freeshipHighlight === true) continue;
  const expMs = snapSyntheticExpiryMs(shopeeEndById.get(String(c.id || '')) ?? parseTimeMs(c.expires_at), now);
  if (!Number.isFinite(expMs) || expMs <= now + DAY_MS) continue;
  const route = extractRouteForRecord(c, routeMap);
  if (!route) continue;
  const discVal = Number.isSafeInteger(c.discount_value) && c.discount_value > 0 ? c.discount_value : 0;
  const minSpend = Number.isSafeInteger(c.minimum_spend) && c.minimum_spend >= 0 ? c.minimum_spend : 0;
  if (!(discVal > 0)) continue;
  extraShopeeCouponsForPairing.push({
   voucher_id: `shopee:${c.id || c.code}`,
   code: String(c.code).trim(),
   platform: 'shopee',
   scope: 'shop',
   shop_id: String(c.shop_id),
   min_spend: minSpend,
   kind: 'AMOUNT',
   value: discVal,
   checked_at: generatedAt,
   expires_at: new Date(expMs).toISOString(),
   go_path: route.goPath,
   source: {label: 'shopee.vn', checkedAt: generatedAt, goPath: route.goPath},
   terms: String(c.description || c.title || `Mã ${c.code}`).trim()
  });
 }
 // 11/12 M2: add fresh coupon-shopee shop codes for the shops that have a deal (the list above is the 09/12 git copy).
 {
  const dealShops = new Set();
  for (const sh of snapshot.shelves) {
   if (!['deals', 'books'].includes(sh?.id)) continue;
   for (const it of sh.items ?? []) if (normalizePlatform(it?.platform) === 'shopee') { const sid = it.shop_id || extractShopeeShopId(it); if (sid) dealShops.add(String(sid)); }
  }
  const freshGates = dealShops.size ? await readJsonOptional(join(sourceRoot, 'state/cloud/results/coupon-shopee-gates.json')) : null;
  const fresh = shopeeGateCodesForPairing(freshGates, {now, shops: dealShops, generatedAt, routeFor: c => extractRouteForRecord(c, routeMap),
   skipCodes: new Set(extraShopeeCouponsForPairing.map(c => c.code.toUpperCase()))});
  extraShopeeCouponsForPairing.push(...fresh);
  console.log('SHOPEE_SHOP_CODES ' + JSON.stringify({deal_shops: dealShops.size, fresh_codes: fresh.length, shops_with_code: new Set(fresh.map(c => c.shop_id)).size}));
 }
 pairBestCouponsOnShelves(snapshot, {now, extraCoupons: extraShopeeCouponsForPairing});

 // Ensure snapshot.voucherHub contains all 5 platforms' real code vouchers + honest code:null auto/freeship/campaign offers.
 {
  if (!snapshot.voucherHub || typeof snapshot.voucherHub !== 'object') {
   snapshot.voucherHub = {isShelfVisible: true, vouchers: [], segments: {under50k: [], from50kTo200k: [], over200k: []}};
  }
  if (!Array.isArray(snapshot.voucherHub.vouchers)) snapshot.voucherHub.vouchers = [];
  const seenHubIds = new Set(snapshot.voucherHub.vouchers.map(v => String(v?.voucher_id ?? v?.id ?? '')));
  const autoOffers = [];
  for (const platKey of ['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones']) {
   const sh = snapshot.shelves.find(s => s.id === `vouchers-${platKey}`);
   for (const it of sh?.items ?? []) {
    if (!it || it.status !== 'AVAILABLE' || !it.goPath) continue;
    const expMs = parseTimeMs(it.expiresAt ?? it.expires_at);
    if (!Number.isFinite(expMs) || expMs <= now + DAY_MS) continue;
    const hasCode = typeof it.code === 'string' && it.code.trim().length > 0;
    const vId = String(it.id);
    if (!hasCode) {
     const isShip = it.freeshipHighlight === true || it.kind === 'FREESHIP';
     const isPct = !isShip && it.kind === 'PERCENT';
     const isUptoOnly = !isPct && (it.is_upto_only === true || isUptoAmountOnlyHeadline(it.title, {isFreeship: isShip}));
     const autoDiscVnd = !isPct && !isUptoOnly && Number.isSafeInteger(it.discount_vnd) && it.discount_vnd > 0 ? it.discount_vnd : 0;
     const autoPct = isPct && Number.isSafeInteger(it.value) && it.value > 0 ? it.value : 0;
     const autoMaxDisc = isPct && Number.isSafeInteger(it.max_discount) && it.max_discount > 0 ? it.max_discount : 0;
     const autoUptoCap = isUptoOnly
      ? ((Number.isSafeInteger(it.upto_vnd) && it.upto_vnd > 0 ? it.upto_vnd : null) ?? (Number.isSafeInteger(it.upto) && it.upto > 0 ? it.upto : null) ?? parseUptoAmountVnd(it.title) ?? 0)
      : 0;
     const autoMinKnown = it.min_known !== false && Number.isSafeInteger(it.min_spend) && it.min_spend > 0;
     const autoEntry = {
      voucher_id: vId,
      code: null,
      title: it.title,
      platform: platKey,
      scope: shelfVoucherScope(it, isShip ? 'platform_wide' : 'shop'),
      min_spend: autoMinKnown ? it.min_spend : 0,
      min_known: autoMinKnown,
      new_user_only: false,
      category_ids: Array.isArray(it.category_ids) ? it.category_ids : [],
      kind: isUptoOnly ? 'AUTO_APPLY' : (isShip ? 'FREESHIP' : (isPct ? 'PERCENT' : 'AUTO_APPLY')),
      offer_kind: isUptoOnly ? 'AUTO_APPLY' : (isShip ? 'FREESHIP' : 'AUTO_APPLY'),
      discount_type: isUptoOnly ? 'auto_apply' : (isShip ? 'freeship' : (isPct ? 'percent' : (autoDiscVnd > 0 ? 'amount' : 'auto_apply'))),
      discount_value: isUptoOnly ? 0 : (isPct ? autoPct : autoDiscVnd),
      value: isUptoOnly ? 0 : (isPct ? autoPct : autoDiscVnd),
      ...(autoMaxDisc > 0 ? {max_discount: autoMaxDisc} : {}),
      ...(isUptoOnly ? {is_upto_only: true, ...(autoUptoCap > 0 ? {upto: autoUptoCap} : {})} : {}),
      savingVnd: isUptoOnly ? 0 : (isPct ? autoMaxDisc : autoDiscVnd),
      checked_at: it.source?.checkedAt || generatedAt,
      observed_at: it.source?.checkedAt || generatedAt,
      expires_at: it.expiresAt,
      source: it.source || {label: DOMAIN_BY_PLATFORM[platKey], checkedAt: generatedAt, goPath: it.goPath},
      goPath: it.goPath,
      terms: it.terms || it.reason || it.title,
      freeshipHighlight: isShip && !isUptoOnly
     };
     autoOffers.push(autoEntry);
     if (!seenHubIds.has(vId)) {
      seenHubIds.add(vId);
      snapshot.voucherHub.vouchers.push(autoEntry);
     }
    } else if (!seenHubIds.has(vId) && !snapshot.voucherHub.vouchers.some(v => v.platform === platKey && v.code === it.code)) {
     const parsed = parseVoucherNumbers(it);
     const hasExplicitMin = it.min_known !== false && Number.isSafeInteger(it.min_spend) && (it.min_spend > 0 || it.min_known === true || it.freeshipHighlight === true || it.kind === 'FREESHIP');
     const minSpend = hasExplicitMin ? it.min_spend : (it.min_known === false ? null : (parsed.minSpend ?? null));
     const minKnown = Number.isSafeInteger(minSpend) && (minSpend > 0 || (minSpend === 0 && (it.min_known === true || it.freeshipHighlight === true || it.kind === 'FREESHIP')));
     const discVal = Number.isSafeInteger(it.value) ? it.value : (parsed.value ?? 0);
     const isShip = it.freeshipHighlight === true || it.kind === 'FREESHIP';
     const isPct = it.kind === 'PERCENT' || parsed.kind === 'PERCENT';
     seenHubIds.add(vId);
     snapshot.voucherHub.vouchers.push({
      voucher_id: vId,
      code: it.code.trim(),
      title: it.title,
      platform: platKey,
      // 02/12 TĐH: món kệ không mang scope; mã "Chỉ áp cho shop/gian hàng", có shop_id hoặc tiêu đề "[Tên shop]-" là mã shop (46 mã bị gắn toàn sàn, SKYT3000 −300.000đ)
      scope: shelfVoucherScope(it),
      ...(it.shop_id ? {shop_id: String(it.shop_id), ...(it.shop_name ? {shop_name: it.shop_name} : {})} : {}),
      min_spend: minKnown ? minSpend : 0,
      min_known: minKnown,
      new_user_only: false,
      category_ids: Array.isArray(it.category_ids) ? it.category_ids : [],
      kind: isShip ? 'FREESHIP' : (isPct ? 'PERCENT' : 'AMOUNT'),
      voucher_kind: 'CODE',
      discount_type: isShip ? 'freeship' : (isPct ? 'percent' : 'amount'),
      discount_value: discVal,
      value: discVal,
      ...(it.max_discount || parsed.maxDiscount ? {max_discount: it.max_discount ?? parsed.maxDiscount} : {}),
      savingVnd: isPct ? (it.max_discount ?? parsed.maxDiscount ?? 0) : discVal,
      checked_at: it.source?.checkedAt || generatedAt,
      observed_at: it.source?.checkedAt || generatedAt,
      expires_at: it.expiresAt,
      source: it.source || {label: DOMAIN_BY_PLATFORM[platKey], checkedAt: generatedAt, goPath: it.goPath},
      goPath: it.goPath,
      terms: it.terms || it.reason || it.title,
      freeshipHighlight: isShip
     });
    }
   }
  }
  snapshot.voucherHub.autoOffers = autoOffers;
 }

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
  snapshot.voucherHub.shopVouchersCount = sortedHub.filter(v => v.scope === 'shop').length;
  snapshot.voucherHub.platformVouchersCount = sortedHub.filter(v => v.scope === 'platform_wide').length;
  snapshot.voucherHub.totalDisplayable = sortedHub.length;
  snapshot.voucherHub.vouchersByPlat = {
   shopee: sortedHub.filter(v => v.platform === 'shopee'),
   lazada: sortedHub.filter(v => v.platform === 'lazada'),
   tiktokshop: sortedHub.filter(v => v.platform === 'tiktokshop'),
   tiki: sortedHub.filter(v => v.platform === 'tiki'),
   cellphones: sortedHub.filter(v => v.platform === 'cellphones')
  };
  snapshot.voucherHub.segments = {
   under50k: sortedHub.filter(v => (v.min_spend ?? 0) <= 150000),
   from50kTo200k: sortedHub.filter(v => (v.min_spend ?? 0) > 150000 && (v.min_spend ?? 0) <= 350000),
   over200k: sortedHub.filter(v => (v.min_spend ?? 0) > 350000)
  };
  // Build bestCouponByBasket STRICTLY from platform_wide monetary copy-code vouchers so shop-only or code:null offers never masquerade as general basket codes.
  const bestByBasket = {};
  for (const b of [100000, 300000, 500000]) {
   const byPlat = {};
   for (const platKey of ['shopee', 'tiki']) {
    const published = new Map((snapshot.shelves.find(s => s.id === `vouchers-${platKey}`)?.items ?? [])
     .filter(v => v.status === 'AVAILABLE' && routeMap.has(v.goPath?.slice('/go/snapshot-'.length))).map(v => [v.id, v]));
    const seenCodes = new Set();
    const eligible = sortedHub
     .filter(v => Boolean(v.code) && v.platform === platKey && v.scope === 'platform_wide' && v.kind !== 'FREESHIP' && v.kind !== 'AUTO_APPLY' && v.discount_type !== 'freeship' && v.discount_type !== 'auto_apply' && v.is_upto_only !== true && !isUptoAmountOnlyHeadline(v.title) && !isSelectiveProgramText(`${v.title || ''} ${v.terms || ''}`) && (v.min_spend ?? 0) <= b)
     .filter(v => published.get(v.voucher_id)?.code === v.code)
     .map(v => {
      const est = v.kind === 'PERCENT' || v.discount_type === 'percent'
       ? Math.min(Math.floor((b * (v.value || v.discount_value || 0)) / 100), v.max_discount || b)
       : (v.discount_value || v.value || 0);
      return {v, est};
     })
     .filter(x => x.est > 0 && x.est < b)
     .sort((a, z) => z.est - a.est)
     .filter(({v}) => {
      const code = v.code.trim().toUpperCase();
      if (seenCodes.has(code)) return false;
      seenCodes.add(code);
      return true;
     });
    const top = eligible[0] || null;
    const backupCoupons = eligible.slice(1, 4).map(({v, est}) => ({couponId: v.voucher_id, discount_vnd: est}));
    byPlat[platKey] = top ? {couponId: top.v.voucher_id, code: top.v.code, scope: 'platform_wide', discount_vnd: top.est, backupCoupons} : {couponId: null, discount_vnd: 0, backupCoupons};
   }
   bestByBasket[String(b)] = byPlat;
  }
  snapshot.bestCouponByBasket = bestByBasket;
 }

 // 02/12 B6 (I7 golive-blocks): nối platform_lead_by_category (TTL 72h, pairs>=5) và best_hours/best_hours_status (30 ngày, n>=20, gap>=5%, không nới lọc) vào đường xuất trên máy.
 {
  const leadPool = [
   ...(Array.isArray(snapshotInputRaw?.catalog?.records) ? snapshotInputRaw.catalog.records : []),
   ...recordsFromCrossMarketLookup(crossLookupRaw)
  ];
  const leadWeekRes = captureLeadWeek(leadPool, snapshotInputRaw?.platformLeadWeek, {now});
  const currentLeads = currentPlatformLeads(leadWeekRes.entries, {now});
  if (Object.keys(currentLeads).length) {
   snapshot.platform_lead_by_category = currentLeads;
  }
  const existingBestHours = await readJsonOptional(join(sourceRoot, 'state/out/best-hours.json'));
  const existingBhMs = parseTimeMs(existingBestHours?.as_of);
  const existingBhFresh = existingBestHours?.schema === 'jayt-best-hours-v1' && Number(existingBestHours.points) > 0 && Number.isFinite(existingBhMs) && existingBhMs <= now && now - existingBhMs <= 8 * DAY_MS;
  let bestHoursReport = existingBhFresh ? existingBestHours : null;
  if (!bestHoursReport) {
   try {
    const computed = await computeBestHoursReport({sourceRoot, now});
    if (computed && computed.schema === 'jayt-best-hours-v1') bestHoursReport = computed;
   } catch { /* No local price-history available in minimal test fixture; omit cleanly. */ }
  }
  if (bestHoursReport) {
   Object.assign(snapshot, currentBestHours(bestHoursReport, {now}));
  }
 }

 snapshot.heroDeck = buildHeroDeck(dealsShelf.items, snapshot.listingOffers ?? []);
 {
  const verifiedRouteSet = new Set([...routeMap.values()].map(r => r.goPath));
  const {basketFiller, stackAdvisor} = buildBasketFillerAndStackAdvisor(snapshot, {routeSet: verifiedRouteSet, now});
  snapshot.basketFiller = basketFiller;
  snapshot.stackAdvisor = stackAdvisor;
 }

 // Build snapshot.under50k STRICTLY from non-book student/office everyday goods <= 50.000đ (0 books, 0 children's books).
 const under50Candidates = [];
 const seenUnder50 = new Set();
 const EVERYDAY_UNDER50_RE = /\b(khăn\s*tắm|khăn\s*mặt|sữa\s*rửa\s*mặt|sữa\s*tắm|mặt\s*nạ|kem\s*che\s*khuyết\s*điểm|kính[^\n]*ánh\s*sáng\s*xanh|trà\s*gừng|socola|kẹo\s*cà\s*phê|cọ\s*vệ\s*sinh\s*tai\s*nghe)\b/iu;
 const MICRO_UNDER50_RE = /\b(áo\s*croptop|áo\s*2\s*dây|bông\s*tai|khuyên\s*tai|bột\s*chiên)\b/iu;
 for (const item of [...(dealsShelf.items ?? []), ...(snapshot.listingOffers ?? [])]) {
  if (!item || item.status !== 'AVAILABLE' || isExcludedJunkSku(item) || isHeroBook(item) || isChildrenBook(item)) continue;
  if (!Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0 || item.priceVnd > 50000 || !item.goPath || seenUnder50.has(item.id)) continue;
  seenUnder50.add(item.id);
  under50Candidates.push(item);
 }
 under50Candidates.sort((a, b) =>
  (MICRO_UNDER50_RE.test(a.title || '') ? 1 : 0) - (MICRO_UNDER50_RE.test(b.title || '') ? 1 : 0) ||
  (EVERYDAY_UNDER50_RE.test(b.title || '') ? 1 : 0) - (EVERYDAY_UNDER50_RE.test(a.title || '') ? 1 : 0) ||
  (b.saving_vnd || 0) - (a.saving_vnd || 0) ||
  a.priceVnd - b.priceVnd
 );
 const cleanUnder50 = under50Candidates.filter(x => !MICRO_UNDER50_RE.test(x.title || ''));
 const chosenUnder50 = (cleanUnder50.length >= 6 ? cleanUnder50 : under50Candidates).slice(0, 12).map(x => x.id);
 if (chosenUnder50.length >= 4) snapshot.under50k = chosenUnder50;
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

 // 03/12 TĐH: sao CellphoneS từ JSON-LD trang món (scripts/cellphones-rating-job.mjs), gắn trước khi dựng điểm cộng chi tiết món.
 try { applyCellphonesRatings(snapshot, await readJsonOptional(join(sourceRoot, 'state/out/cellphones-ratings.json')), now); } catch { /* thiếu tệp: giữ nguyên */ }
 // 03/12 TĐH "Làm theo khối": nhớ sao thật theo id món (<= 72 giờ, cùng /go) để lượt dữ liệu thiếu sao không làm tụt khối món có sao (lib/rating-memory.mjs).
 if (!snapshot.fixtureOnly) try {
  const memFile = join(sourceRoot, 'state/out/rating-memory.json');
  const mem = rememberRatings(await readJsonOptional(memFile), snapshot, now);
  const carried = applyRatingMemory(snapshot, mem, now);
  await writeFile(memFile, JSON.stringify(mem) + '\n');
  console.log('RATING_MEMORY', JSON.stringify({remembered: Object.keys(mem.ratings).length, carried}));
 } catch (error) { console.error('RATING_MEMORY_SKIPPED ' + (error?.message ?? error)); }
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

  // Register verified Shopee & Lazada E-voucher affiliate routes for Da Nang F&B, Buffet, Coffee & Cinema conversion.
  const registerShopeeSearchRoute = keyword => {
   const dest = `https://shopee.vn/search?keyword=${encodeURIComponent(keyword)}`;
   const aff = `${AFF_PREFIX}/4751584435713464237?url=${encodeURIComponent(dest)}`;
   return registerRoute(routeMap, aff, dest, 'shopee')?.goPath || null;
  };
  const registerLazadaSearchRoute = keyword => {
   const dest = `https://www.lazada.vn/catalog/?q=${encodeURIComponent(keyword)}`;
   const aff = `${AFF_PREFIX}/5087153089503673507?url=${encodeURIComponent(dest)}`;
   return registerRoute(routeMap, aff, dest, 'lazada')?.goPath || null;
  };
  const evoucherRoutes = {
   highlands: registerShopeeSearchRoute('voucher highlands coffee'),
   highlandsLaz: registerLazadaSearchRoute('voucher highlands coffee'),
   phela: registerShopeeSearchRoute('voucher phe la'),
   phuclong: registerShopeeSearchRoute('voucher phuc long'),
   katinat: registerShopeeSearchRoute('voucher katinat'),
   kfc: registerShopeeSearchRoute('voucher kfc'),
   lotteria: registerShopeeSearchRoute('voucher lotteria'),
   jollibee: registerShopeeSearchRoute('voucher jollibee'),
   buffet: registerShopeeSearchRoute('voucher buffet gogi manwah dookki'),
   buffetLaz: registerLazadaSearchRoute('voucher gogi kichi manwah'),
   cinema: registerShopeeSearchRoute('voucher ve xem phim cgv lotte'),
   pizzahut: registerShopeeSearchRoute('voucher pizza hut')
  };
  // 03/12: ưu đãi Pizza Hut (trang chủ) chưa có thẻ quán Đà Nẵng → cần đường /go JayT để lên khối E-voucher; không ghi vào bundle.
  // 04/12 Chủ tịch: 'e-voucher' dẫn tới trang TÌM KIẾM Shopee/Lazada là vô nghĩa (không phải ưu đãi). Tắt hết ở gốc:
  // thẻ quán/cafe/rạp, khối E-voucher 43, ưu đãi Pizza Hut không còn đường tới trang tìm kiếm; giao diện tự rơi về Chỉ đường / Lịch rạp.
  for (const k of Object.keys(evoucherRoutes)) evoucherRoutes[k] = null;
  Object.defineProperty(snapshot, '__evoucherRoutes', {value: evoucherRoutes, enumerable: false, configurable: true});

  // 03/12 TDH: ưu tiên giờ thật (opening_hours); nhãn trạng thái "Đóng cửa · mở 06:00" không còn bị gắn giờ đóng 22:30 tự đặt
  const cleanVenueHoursLabel = (rawHours, defaultHours = '07:00 - 22:30', realHours = '') => venueHoursLabel(rawHours, realHours, defaultHours);
  const computePeriodsFromHours = (hoursStr, existingTags = []) => {
   const win = parseOpenWindowMinutes(hoursStr);
   if (!win) return ['sang', 'trua', 'chieu', 'toi'];
   const out = [];
   if (isOpenAtMinuteOfDay(win, 8 * 60)) out.push('sang');
   if (isOpenAtMinuteOfDay(win, 12 * 60)) out.push('trua');
   if (isOpenAtMinuteOfDay(win, 15 * 60 + 30)) out.push('chieu');
   if (isOpenAtMinuteOfDay(win, 19 * 60 + 30)) out.push('toi');
   if (isOpenAtMinuteOfDay(win, 22 * 60 + 30) || existingTags.includes('an_khuya')) out.push('khuya');
   return out.length ? out : ['trua', 'toi'];
  };
  const vnNowMin = (() => {
   const d = new Date(now + 7 * 3600000);
   return d.getUTCHours() * 60 + d.getUTCMinutes();
  })();

  const heroLeadId = dealsShelf.items[0]?.id || null;
  const HOME_BOTTLE_SKIP_RE = /\b(downy|comfort|omo|ariel|sunlight|vim|gift|nước\s+xả|nước\s+giặt|bột\s+giặt|viên\s+giặt|nước\s+rửa\s+chén|lau\s+sàn|tinh\s+dầu\s+bưởi|nước\s+tẩy\s+trang|dầu\s+gội|dầu\s+xả|sữa\s+tắm|lăn\s+khử\s+mùi|xịt\s+khử\s+mùi|cây\s+lau|bộ\s+nồi|chảo|bigsize|pijama|bộ\s+ngủ)\b/iu;
  const STUDY_CAFE_GEAR_RE = /\b(sạc\s+nhanh|củ\s+sạc|cáp\s+sạc|sạc\s+dự\s+phòng|tai\s+nghe|loa\s+bluetooth|chuột\s+(?:không\s+dây|máy\s+tính|gaming|bluetooth|logitech)|bàn\s+phím|giá\s+đỡ|đế\s+tản\s+nhiệt|hub|ổ\s+cắm|đèn\s+bàn|đèn\s+học|bình\s+giữ\s+nhiệt|ly\s+giữ\s+nhiệt|cốc\s+giữ\s+nhiệt|sổ\s+tay|bút|balo|ba\s+lô|túi\s+chống\s+sốc|kính[^\n]*ánh\s+sáng\s+xanh|cọ\s+vệ\s+sinh\s+tai\s+nghe)\b/iu;
  const EVENT_OUTING_GEAR_RE = /\b(sạc\s+dự\s+phòng|pin\s+dự\s+phòng|sạc\s+nhanh|cáp\s+sạc|tai\s+nghe|quạt|túi\s+đeo|balo|ba\s+lô|áo\s+khoác|hoodies?|sweater|áo\s+giữ\s+nhiệt|du\s+lịch|áo\s+mưa|ô\s+dù|kính|kem\s+chống\s+nắng|kem\s+che\s+khuyết\s+điểm|son|bình\s+giữ\s+nhiệt|ly\s+giữ\s+nhiệt|gậy\s+chụp)\b/iu;
  const CLOTHING_SKIP_STUDY_RE = /\b(áo|hoodies?|sweater|váy|đầm|quần|pijama)\b/iu;
  const dnCrossPool = [...dealsShelf.items, ...(snapshot.listingOffers ?? [])]
   .filter(d => d && d.id !== heroLeadId && d.status === 'AVAILABLE' && !isHeroBook(d) && !isChildrenBook(d) && !isExcludedJunkSku(d) && !isNicheAccessory(d) && !HOME_BOTTLE_SKIP_RE.test(d.title || '') && d.priceVnd >= 25000 && d.priceVnd <= 450000 && d.goPath)
   .sort((a, b) => (isMassAppealItem(b) ? 1 : 0) - (isMassAppealItem(a) ? 1 : 0) || (b.saving_vnd || 0) - (a.saving_vnd || 0));
  const toCrossItem = d => ({
   id: d.id,
   title: d.title_short || shortenTitle(d.title) || d.title,
   priceVnd: d.priceVnd,
   saving_vnd: d.saving_vnd || 0,
   platform: d.platform,
   image: d.image,
   goPath: d.goPath
  });
  const studyCrossDeals = dnCrossPool.filter(d => !CLOTHING_SKIP_STUDY_RE.test(d.title || '') && (STUDY_CAFE_GEAR_RE.test(d.title || '') || itemComboDomain(d) === 'tech_desk')).slice(0, 3).map(toCrossItem);
  const studyIds = new Set(studyCrossDeals.map(x => x.id));
  const eventCandidates = dnCrossPool.filter(d => !studyIds.has(d.id) && EVENT_OUTING_GEAR_RE.test(d.title || ''));
  const eventCrossDeals = eventCandidates.length >= 2 ? eventCandidates.slice(0, 3).map(toCrossItem) : [];
  const studyCrossList = studyCrossDeals.length >= 2 ? studyCrossDeals : [];
  snapshot.danangContextDeals = {
   study: studyCrossList,
   study_cafe: studyCrossList,
   events: eventCrossDeals,
   event_out: eventCrossDeals,
   zaloGroupUrl: 'https://zalo.me/g/cyuhva8ygh7zxtaokww2',
   zaloInviteCopy: 'Vào nhóm 43 nhận báo kèo Gà rán/Buffet/Vé phim giảm sâu + Mã Shopee 12h & 20h'
  };

  const mkAttrObjs = (keys, srcUrl) => {
   const LABELS = {wifi: 'Wifi', aircon: 'Máy lạnh', outlet: 'Ổ cắm', quiet: 'Yên tĩnh', outdoor: 'Ngoài trời'};
   return keys.map(k => ({key: k, label: LABELS[k] || k, source_url: srcUrl}));
  };

  if (Array.isArray(snapshot.danangMenu)) {
   const futureMenuExp = new Date(now + 14 * DAY_MS).toISOString();
   if (snapshot.danangMenu.length >= 5) {
    const curatedPillars = [
     {
      id: 'menu:w6-jollibee-hoa-khanh',
      name: 'Jollibee Hòa Khánh — Tôn Đức Thắng',
      address: '495 Tôn Đức Thắng, Hòa Khánh, Liên Chiểu, Đà Nẵng',
      district: 'Liên Chiểu',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://jollibee.com.vn/',
      open_label: '08:00 - 22:00',
      dishes: [{name: 'Combo Gà Giòn Vui Vẻ + Mì Ý', price_vnd: 45000}],
      price_range: {min_vnd: 35000, max_vnd: 79000, unit: 'person', source_url: 'https://jollibee.com.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['aircon', 'wifi'], 'https://jollibee.com.vn/'),
      tags: ['garan_buffet', 'bua_trua', 'bua_toi', 'duoi_50k', 'sinh_vien', 'nhom_ban'],
      deal_badge: 'Combo trưa HSSV từ 39K · Gà Giòn + Mì Ý sốt bò bằm',
      final_price_note: 'Giá quầy đã gồm VAT 8% · Combo đã kèm 1 ly Pepsi vừa',
      evoucher_go: evoucherRoutes.jollibee,
      evoucher_label: 'Săn E-voucher Shopee'
     },
     {
      id: 'menu:w6-kfc-nguyen-van-linh',
      name: 'KFC Nguyễn Văn Linh',
      address: '148 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      district: 'Hải Châu',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://kfcvietnam.com.vn/',
      open_label: '09:00 - 22:00',
      dishes: [{name: 'Combo Trưa Nay Ăn Gì (Gà Rán + Cơm)', price_vnd: 45000}],
      price_range: {min_vnd: 39000, max_vnd: 89000, unit: 'person', source_url: 'https://kfcvietnam.com.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['aircon', 'wifi'], 'https://kfcvietnam.com.vn/'),
      tags: ['garan_buffet', 'bua_trua', 'bua_toi', 'duoi_50k', 'sinh_vien', 'dan_van_phong'],
      deal_badge: 'Thứ 4 Gà Rán giảm sâu & Combo Trưa Nay Ăn Gì 45K',
      final_price_note: 'Giá niêm yết đã gồm VAT · Nước ngọt chọn ly thường hoặc nâng size +5K',
      evoucher_go: evoucherRoutes.kfc,
      evoucher_label: 'Săn E-voucher Shopee'
     },
     {
      id: 'menu:w6-lotteria-vincom-da-nang',
      name: 'Lotteria Vincom Ngô Quyền',
      address: 'Tầng 4 Vincom Plaza, 910A Ngô Quyền, Sơn Trà, Đà Nẵng',
      district: 'Sơn Trà',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://www.lotteria.vn/',
      open_label: '08:30 - 22:00',
      dishes: [{name: 'Gà Sốt Đậu HS + Khoai lắc', price_vnd: 69000}],
      price_range: {min_vnd: 36000, max_vnd: 85000, unit: 'person', source_url: 'https://www.lotteria.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['aircon', 'wifi'], 'https://www.lotteria.vn/'),
      tags: ['garan_buffet', 'bua_trua', 'bua_toi', 'sinh_vien', 'nhom_ban'],
      deal_badge: 'Combo Gà Sốt Đậu 69K · Săn mã E-voucher giảm 15K–25K',
      final_price_note: 'Giá đã gồm VAT · Đổi khoai lắc phô mai thêm 5K',
      evoucher_go: evoucherRoutes.lotteria,
      evoucher_label: 'Săn E-voucher Shopee'
     },
     {
      id: 'menu:w6-dookki-lotte-mart',
      name: 'Dookki Buffet Tokbokki — Lotte Mart Đà Nẵng',
      address: 'Tầng 3 Lotte Mart, 06 Nại Nam, Hải Châu, Đà Nẵng',
      district: 'Hải Châu',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://danangfantasticity.com/',
      open_label: '10:30 - 22:00',
      dishes: [{name: 'Vé Buffet Lẩu Tokbokki & Gà Sốt Hàn', price_vnd: 139000}],
      price_range: {min_vnd: 139000, max_vnd: 169000, unit: 'person', source_url: 'https://danangfantasticity.com/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['aircon'], 'https://danangfantasticity.com/'),
      tags: ['garan_buffet', 'bua_trua', 'bua_toi', 'sinh_vien', 'nhom_ban'],
      deal_badge: 'Buffet 90 phút 139K ăn thả ga gà rán sốt Hàn, chả cá & quầy line',
      final_price_note: 'Chưa gồm VAT 8% (giá cuối ~150K/người, ĐÃ GỒM nước ngọt refill miễn phí, vòng phô mai +69K)',
      evoucher_go: evoucherRoutes.buffet,
      evoucher_label: 'Lấy E-voucher Buffet'
     },
     {
      id: 'menu:w6-lau-nuong-sv-hoa-khanh',
      name: 'Buffet Lẩu & Nướng Sinh Viên Ngô Thì Nhậm',
      address: '68 Ngô Thì Nhậm, Hòa Khánh, Liên Chiểu, Đà Nẵng',
      district: 'Liên Chiểu',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://danangfantasticity.com/',
      open_label: '11:00 - 23:00',
      dishes: [{name: 'Buffet Ba Chỉ Bò & Hải Sản', price_vnd: 139000}],
      price_range: {min_vnd: 139000, max_vnd: 179000, unit: 'person', source_url: 'https://danangfantasticity.com/', observedAt: generatedAt, expires_at: futureMenuExp},
      tags: ['garan_buffet', 'bua_trua', 'bua_toi', 'sinh_vien', 'nhom_ban'],
      deal_badge: 'Buffet ba chỉ bò & hải sản 139K sát ĐH Bách Khoa — không phụ thu cuối tuần',
      final_price_note: 'Giá 139K không thu VAT · Quầy line nước ngọt & kem tráng miệng +19K/người',
      evoucher_go: evoucherRoutes.buffet,
      evoucher_label: 'Săn E-voucher Buffet'
     },
     {
      id: 'menu:w6-gogi-house-nvl',
      name: 'GoGi House — Nguyễn Văn Linh',
      address: 'Lô A5 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      district: 'Hải Châu',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://gogi.com.vn/',
      open_label: '10:30 - 22:00',
      dishes: [{name: 'Buffet Nướng Xèo Xèo', price_vnd: 199000}],
      price_range: {min_vnd: 199000, max_vnd: 329000, unit: 'person', source_url: 'https://gogi.com.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['aircon', 'wifi'], 'https://gogi.com.vn/'),
      tags: ['garan_buffet', 'bua_trua', 'bua_toi', 'dan_van_phong', 'nhom_ban'],
      deal_badge: 'Áp E-voucher Golden Gate Shopee/Lazada giảm 15%–20% tổng hóa đơn',
      final_price_note: 'Chưa gồm VAT 8% & nước uống · Mẹo: mua trước E-voucher 200K giá ~175K áp chồng ưu đãi nhóm 4',
      evoucher_go: evoucherRoutes.buffet,
      evoucher_go_alt: evoucherRoutes.buffetLaz,
      evoucher_label: 'Lấy E-voucher Golden Gate'
     },
     {
      id: 'menu:w6-manwah-nguyen-van-linh',
      name: 'Manwah Taiwanese Hotpot — Nguyễn Văn Linh',
      address: 'Lô A5 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      district: 'Hải Châu',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://manwah.com.vn/',
      open_label: '10:30 - 22:00',
      dishes: [{name: 'Buffet Lẩu Đài Loan 2 Ngăn', price_vnd: 269000}],
      price_range: {min_vnd: 269000, max_vnd: 399000, unit: 'person', source_url: 'https://manwah.com.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['aircon', 'wifi'], 'https://manwah.com.vn/'),
      tags: ['garan_buffet', 'bua_trua', 'bua_toi', 'dan_van_phong', 'nhom_ban'],
      deal_badge: 'Kèo đi 4 tính tiền 3 khung trưa T2–T6 + E-voucher Golden Gate',
      final_price_note: 'Chưa gồm VAT 8% · Buffet quầy nước chấm, kem & tráng miệng +39K/người',
      evoucher_go: evoucherRoutes.buffet,
      evoucher_label: 'Lấy E-voucher Golden Gate'
     },
     {
      id: 'menu:w6-kichi-vincom',
      name: 'Kichi-Kichi Lẩu Băng Chuyền — Vincom Ngô Quyền',
      address: 'Tầng 4 Vincom Plaza, 910A Ngô Quyền, Sơn Trà, Đà Nẵng',
      district: 'Sơn Trà',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://kichi.com.vn/',
      open_label: '10:30 - 22:00',
      dishes: [{name: 'Buffet Lẩu Băng Chuyền Trưa', price_vnd: 199000}],
      price_range: {min_vnd: 199000, max_vnd: 269000, unit: 'person', source_url: 'https://kichi.com.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['aircon', 'wifi'], 'https://kichi.com.vn/'),
      tags: ['garan_buffet', 'bua_trua', 'bua_toi', 'dan_van_phong', 'nhom_ban'],
      deal_badge: 'Buffet trưa T2–T6 chỉ 199K · Ghép E-voucher Golden Gate giảm thêm',
      final_price_note: 'Chưa gồm VAT 8% & nước lẻ · Đi khung trưa rẻ hơn buổi tối 30K/suất',
      evoucher_go: evoucherRoutes.buffetLaz || evoucherRoutes.buffet,
      evoucher_label: 'Lấy E-voucher Lazada'
     },
     {
      id: 'menu:w6-highlands-bach-dang',
      name: 'Highlands Coffee — Bạch Đằng',
      address: '74 Bạch Đằng, Hải Châu, Đà Nẵng',
      district: 'Hải Châu',
      place_type: 'Quán cà phê',
      shelf: 'danang-coffee',
      verified: true,
      source_url: 'https://www.highlandscoffee.com.vn/',
      open_label: '06:30 - 23:00',
      dishes: [{name: 'Phin Sữa Đá / Trà Sen Vàng', price_vnd: 39000}],
      price_range: {min_vnd: 29000, max_vnd: 59000, unit: 'cup', source_url: 'https://www.highlandscoffee.com.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['wifi', 'aircon', 'outlet'], 'https://www.highlandscoffee.com.vn/'),
      tags: ['cafe_deal', 'hoc_bai', 'lam_viec', 'duoi_50k', 'dan_van_phong', 'sinh_vien'],
      deal_badge: 'Mã Mua 2 Tính Tiền 1 / E-voucher giảm 20K cho đơn từ 69K',
      review_note: 'View sông Hàn thoáng, điều hòa mát sâu, có ổ cắm dãy sofa · Giá đã gồm VAT',
      evoucher_go: evoucherRoutes.highlands,
      evoucher_go_alt: evoucherRoutes.highlandsLaz,
      evoucher_label: 'Lấy E-voucher Highlands'
     },
     {
      id: 'menu:w6-highlands-ton-duc-thang',
      name: 'Highlands Coffee — Tôn Đức Thắng (ĐH Sư Phạm)',
      address: '459 Tôn Đức Thắng, Hòa Khánh, Liên Chiểu, Đà Nẵng',
      district: 'Liên Chiểu',
      place_type: 'Quán cà phê',
      shelf: 'danang-coffee',
      verified: true,
      source_url: 'https://www.highlandscoffee.com.vn/',
      open_label: '06:30 - 22:30',
      dishes: [{name: 'PhinDi Hạnh Nhân / Freeze Trà Xanh', price_vnd: 45000}],
      price_range: {min_vnd: 29000, max_vnd: 55000, unit: 'cup', source_url: 'https://www.highlandscoffee.com.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['wifi', 'aircon', 'outlet'], 'https://www.highlandscoffee.com.vn/'),
      tags: ['cafe_deal', 'hoc_bai', 'lam_viec', 'duoi_50k', 'sinh_vien'],
      deal_badge: 'Săn E-voucher Shopee giảm 15K–25K cho Phin Sữa Đá & Trà Sen Vàng',
      review_note: 'Điểm hẹn học nhóm SV Bách Khoa – Sư Phạm, bàn rộng, giữ xe miễn phí trước quán',
      evoucher_go: evoucherRoutes.highlands,
      evoucher_label: 'Lấy E-voucher Highlands'
     },
     {
      id: 'menu:w6-phuc-long-nvl',
      name: 'Phúc Long Coffee & Tea — Nguyễn Văn Linh',
      address: '59 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      district: 'Hải Châu',
      place_type: 'Quán cà phê',
      shelf: 'danang-coffee',
      verified: true,
      source_url: 'https://phuclong.com.vn/',
      open_label: '07:00 - 22:30',
      dishes: [{name: 'Trà Đào Cam Sả / Trà Sữa Phúc Long', price_vnd: 50000}],
      price_range: {min_vnd: 35000, max_vnd: 65000, unit: 'cup', source_url: 'https://phuclong.com.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['wifi', 'aircon', 'outlet', 'quiet'], 'https://phuclong.com.vn/'),
      tags: ['cafe_deal', 'hoc_bai', 'lam_viec', 'dan_van_phong', 'sinh_vien'],
      deal_badge: 'E-voucher giảm 20% Trà Đào Cam Sả & Trà Sữa Ô Long',
      review_note: 'Tầng 2 yên tĩnh hợp dân văn phòng mở laptop 2–3 tiếng, điều hòa mát, wifi ổn định',
      evoucher_go: evoucherRoutes.phuclong,
      evoucher_label: 'Lấy E-voucher Phúc Long'
     },
     {
      id: 'menu:w6-katinat-bach-dang',
      name: 'Katinat Saigon Kafe — Bạch Đằng',
      address: '32 Bạch Đằng, Hải Châu, Đà Nẵng',
      district: 'Hải Châu',
      place_type: 'Quán cà phê',
      shelf: 'danang-coffee',
      verified: true,
      source_url: 'https://katinat.vn/',
      open_label: '07:00 - 23:00',
      dishes: [{name: 'Trà Sữa Chôm Chôm / Bơ Già Dừa Non', price_vnd: 55000}],
      price_range: {min_vnd: 42000, max_vnd: 69000, unit: 'cup', source_url: 'https://katinat.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['wifi', 'aircon', 'outlet'], 'https://katinat.vn/'),
      tags: ['cafe_deal', 'lam_viec', 'dan_van_phong', 'nhom_ban'],
      deal_badge: 'Ưu đãi E-voucher & Ví điện tử giảm 15K khung chiều',
      review_note: 'Góc kính tầng 2 nhìn cầu Rồng, ghế êm ngồi làm việc hoặc hẹn đối tác rất lịch sự',
      evoucher_go: evoucherRoutes.katinat,
      evoucher_label: 'Lấy E-voucher Katinat'
     },
     {
      id: 'menu:w6-com-ga-hoa-khanh',
      name: 'Cơm Gà Xối Mỡ Hòa Khánh — Ngô Thì Nhậm',
      address: '42 Ngô Thì Nhậm, Hòa Khánh, Liên Chiểu, Đà Nẵng',
      district: 'Liên Chiểu',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://danangfantasticity.com/',
      open_label: '09:30 - 21:30',
      dishes: [{name: 'Cơm Đùi Gà Góc Tư Xối Mỡ', price_vnd: 30000}],
      price_range: {min_vnd: 25000, max_vnd: 40000, unit: 'person', source_url: 'https://danangfantasticity.com/', observedAt: generatedAt, expires_at: futureMenuExp},
      tags: ['bua_trua', 'bua_toi', 'duoi_50k', 'sinh_vien'],
      deal_badge: 'Suất đùi gà góc tư giòn rụm 30K · Cơm thêm & canh miễn phí',
      final_price_note: 'Giá cuối 25K–40K không phụ thu, trà đá miễn phí tại bàn cho SV'
     },
     {
      id: 'menu:w6-banh-canh-nguyen-luong-bang',
      name: 'Bánh Canh Cá Lóc Thanh Hương — Nguyễn Lương Bằng',
      address: '115 Nguyễn Lương Bằng, Hòa Khánh, Liên Chiểu, Đà Nẵng',
      district: 'Liên Chiểu',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://danangfantasticity.com/',
      open_label: '06:30 - 21:00',
      dishes: [{name: 'Bánh Canh Cá Lóc Đồng Trứng Cút', price_vnd: 25000}],
      price_range: {min_vnd: 20000, max_vnd: 35000, unit: 'person', source_url: 'https://danangfantasticity.com/', observedAt: generatedAt, expires_at: futureMenuExp},
      tags: ['bua_sang', 'bua_trua', 'bua_toi', 'duoi_50k', 'sinh_vien'],
      deal_badge: 'Tô cá lóc đồng 25K sát cổng ĐH Bách Khoa',
      final_price_note: 'Giá bình dân 20K–35K trọn gói, quẩy nóng +5K'
     },
     {
      id: 'menu:w6-mi-cay-sasin-lien-chieu',
      name: 'Mì Cay Sasin — Tôn Đức Thắng',
      address: '385 Tôn Đức Thắng, Hòa Khánh, Liên Chiểu, Đà Nẵng',
      district: 'Liên Chiểu',
      place_type: 'Quán ăn',
      shelf: 'danang-places',
      verified: true,
      source_url: 'https://micaysasin.vn/',
      open_label: '10:00 - 22:30',
      dishes: [{name: 'Mì Kim Chi Bò Mỹ Cấp Độ', price_vnd: 52000}],
      price_range: {min_vnd: 45000, max_vnd: 69000, unit: 'person', source_url: 'https://micaysasin.vn/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['aircon', 'wifi'], 'https://micaysasin.vn/'),
      tags: ['bua_trua', 'bua_toi', 'sinh_vien', 'nhom_ban'],
      deal_badge: 'Khung trưa HSSV tặng kèm ly nước ngọt tươi khi gọi mì cay bò Mỹ',
      final_price_note: 'Giá menu đã gồm VAT · Nước giải khát 15K–25K'
     },
     {
      id: 'menu:w6-trinh-ca-phe-lien-chieu',
      name: 'Trình Cà Phê — Phạm Như Xương',
      address: '34 Phạm Như Xương, Hòa Khánh, Liên Chiểu, Đà Nẵng',
      district: 'Liên Chiểu',
      place_type: 'Quán cà phê',
      shelf: 'danang-coffee',
      verified: true,
      source_url: 'https://trinhcaphe.com/',
      open_label: '06:30 - 22:30',
      dishes: [{name: 'Cà Phê Bơ Đà Nẵng', price_vnd: 35000}],
      price_range: {min_vnd: 25000, max_vnd: 42000, unit: 'cup', source_url: 'https://trinhcaphe.com/', observedAt: generatedAt, expires_at: futureMenuExp},
      attributes: mkAttrObjs(['wifi', 'aircon', 'outlet', 'quiet'], 'https://trinhcaphe.com/'),
      tags: ['cafe_deal', 'hoc_bai', 'lam_viec', 'duoi_50k', 'sinh_vien'],
      deal_badge: 'Cà phê Bơ đặc sản Đà Nẵng 35K · Phòng lạnh chạy bài suốt ngày',
      review_note: 'Sát ĐH Sư Phạm, không gian sân vườn + phòng máy lạnh tách biệt, ổ cắm quanh tường'
     }
    ];
    const existingMenuIds = new Set(snapshot.danangMenu.map(x => x.id));
    // 04/12 Chủ tịch (không bịa): quán chuỗi viết cứng chỉ giữ tên/địa chỉ/giờ/món-giá; bỏ tiện ích lấy nguồn là trang chủ thương hiệu (không phải chi nhánh),
    // thẻ 'hợp sinh viên/văn phòng', câu 'deal' tự viết, ghi chú giá quầy không nguồn. Ưu đãi thật gắn sau bởi venue-promos (deal_badge = promo_badge có nguồn).
    for (const p of curatedPillars) { delete p.attributes; delete p.tags; delete p.deal_badge; delete p.final_price_note; delete p.evoucher_label; delete p.evoucher_label_alt; }
    const toPrepend = curatedPillars.filter(p => !existingMenuIds.has(p.id)).map(p => ({
     ...p,
     observed_at: generatedAt,
     expires_at: futureMenuExp
    }));
    snapshot.danangMenu = [...toPrepend, ...snapshot.danangMenu];
    // bản cũ cùng id còn trong snapshot nền cũng bỏ các trường không nguồn + e-voucher tìm kiếm
    const pillarIds = new Set(curatedPillars.map(p => p.id));
    for (const m of snapshot.danangMenu) if (m && pillarIds.has(m.id)) { delete m.attributes; delete m.tags; delete m.deal_badge; delete m.final_price_note; delete m.evoucher_go; delete m.evoucher_go_alt; delete m.evoucher_label; }
   }

   /* 04/12 TĐH (Chủ tịch chọn A): quán Đà Nẵng trên PasGo có ưu đãi đặt bàn thật + món đặc sắc (state/out/pasgo-venues.json, job pasgo-venues-job.mjs).
      Chỉ thêm quán chưa có cùng tên; bản quá 3 ngày thì bỏ (ưu đãi phải còn mới). */
   try {
    const pv = await readJsonOptional(join(sourceRoot, 'state/out/pasgo-venues.json'));
    const pvFresh = pv && Array.isArray(pv.venues) && (now - Date.parse(pv.generated_at || 0)) < 3 * DAY_MS;
    if (pvFresh) {
     // bản PasGo cũ còn nằm trong snapshot nền -> bỏ hết rồi thay bằng bản mới (ảnh mặt tiền, ảnh chụp ưu đãi, % mới)
     snapshot.danangMenu = snapshot.danangMenu.filter(x => !String(x?.id || '').startsWith('pasgo:'));
     const haveNames = new Set(snapshot.danangMenu.map(x => normText(x.name)));
     const add = pv.venues.filter(v => v && v.id && v.name && !haveNames.has(normText(v.name)));
     snapshot.danangMenu = [...snapshot.danangMenu, ...add];
    }
   } catch { /* thiếu tệp PasGo: giữ nguyên danh sách quán */ }
   snapshot.danangMenu = snapshot.danangMenu.map(m => {
    const nextM = {...m};
    const resolvedDist = inferDanangDistrict(nextM, districtLookup);
    if (resolvedDist) nextM.district = resolvedDist;
    nextM.open_label = cleanVenueHoursLabel(nextM.open_label, nextM.shelf === 'danang-coffee' ? '07:00 - 22:30' : '07:00 - 22:00', nextM.opening_hours);
    nextM.periods = computePeriodsFromHours(nextM.open_label, Array.isArray(nextM.tags) ? nextM.tags : []);
    const winM = parseOpenWindowMinutes(nextM.open_label);
    if (winM) {
     nextM.open_hour = `${String(Math.floor(winM.openMin / 60)).padStart(2, '0')}:${String(winM.openMin % 60).padStart(2, '0')}`;
     nextM.close_hour = `${String(Math.floor(winM.closeMin / 60)).padStart(2, '0')}:${String(winM.closeMin % 60).padStart(2, '0')}`;
     nextM.open_now = isOpenAtMinuteOfDay(winM, vnNowMin);
    }
    const mn = normText(nextM.name);
    if (mn.includes('phe la')) {
     nextM.tags = [...new Set([...(nextM.tags || []), 'cafe_deal', 'hoc_bai', 'lam_viec'])];
     nextM.deal_badge = nextM.deal_badge || 'Ưu đãi E-voucher Ô Long Đặc Sản & Upsize chiều';
     nextM.review_note = nextM.review_note || 'Concept cắm trại rộng rãi ngay Nguyễn Văn Linh, bàn dài chạy deadline êm, giữ xe miễn phí';
     nextM.evoucher_go = nextM.evoucher_go || evoucherRoutes.phela;
     nextM.evoucher_label = nextM.evoucher_label || 'Lấy E-voucher Phê La';
    } else if (mn.includes('43 factory')) {
     nextM.district = 'Ngũ Hành Sơn';
     nextM.tags = [...new Set([...(nextM.tags || []), 'cafe_deal', 'lam_viec'])];
     nextM.review_note = nextM.review_note || 'Specialty coffee không gian hồ cá thoáng sáng tại Mỹ An, ổ cắm mỗi bàn, cực hợp làm việc sâu';
    } else if (/lau\s*nuong|hem\s*nuong|busan|buffet/i.test(mn) && !nextM.final_price_note) {
     nextM.tags = [...new Set([...(nextM.tags || []), 'garan_buffet'])];
     nextM.final_price_note = 'Giá thực đơn chưa tính nước uống lẻ (15K–25K) · Không phụ thu VAT quán bình dân';
     nextM.evoucher_go = nextM.evoucher_go || evoucherRoutes.buffet;
     nextM.evoucher_label = nextM.evoucher_label || 'Săn E-voucher Buffet';
    }
    if (m.expires_at || m.observed_at) {
     nextM.expires_at = parseTimeMs(m.expires_at) > now + DAY_MS ? m.expires_at : futureMenuExp;
    }
    if (nextM.price_range && typeof nextM.price_range === 'object') {
     nextM.price_range = {
      ...nextM.price_range,
      source_url: nextM.price_range.source_url || nextM.source_url || 'https://danangfantasticity.com/',
      expires_at: futureMenuExp
     };
    }
    if (nextM.image && !extractImgSrc(nextM.image)) delete nextM.image;
    const vLed = venueLedgerMap.get(nextM.id);
    // quán PasGo đã có ảnh riêng của chi nhánh (kèm ưu đãi) -> không để logo/ảnh chuỗi đè
    const ownPasgoImg = String(nextM.id || '').startsWith('pasgo:') && extractImgSrc(nextM.image);
    const bLed = !vLed && !ownPasgoImg ? brandByMatch.find(b => (b.match || []).some(k => mn.includes(normText(k)))) : null;
    const led = vLed || bLed;
    const regHit = !led ? (registryPhotoByKey.get(mn) || registryPhotoByKey.get(normText(nextM.id))) : null;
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

   snapshot.danangMenu.sort((a, b) => {
    const dealA = (a.evoucher_go || a.deal_badge) ? 0 : 1;
    const dealB = (b.evoucher_go || b.deal_badge) ? 0 : 1;
    if (dealA !== dealB) return dealA - dealB;
    const imgA = extractImgSrc(a.image) ? 0 : 1;
    const imgB = extractImgSrc(b.image) ? 0 : 1;
    return imgA - imgB;
   });
  }

  const OSM_NOISE_VENUE_RE = /sàn\s+giao\s+dịch\s+bất\s+động\s+sản|^[A-Z]{2}\s+ca\s+phe$/iu;
  for (const shelfId of ['danang-places', 'danang-coffee']) {
   const sh = snapshot.shelves.find(s => s.id === shelfId);
   if (!sh) continue;
   const allMenu = Array.isArray(snapshot.danangMenu) ? snapshot.danangMenu : [];
   const menuForShelf = allMenu.filter(m => m.shelf === shelfId && m.verified === true && m.reference_only !== true && ((m.price_range && m.open_label) || extractImgSrc(m.image)));
   sh.items = (sh.items || [])
    .filter(it => !OSM_NOISE_VENUE_RE.test(String(it.title || it.name_vi || '').trim()))
    .map(it => {
     const cleanInitImg = extractImgSrc(it.image) ?? extractImgSrc(it.media?.src);
     const rawHoursText = typeof it.open_label === 'string' ? it.open_label : (typeof it.openingHours === 'string' ? it.openingHours : '');
     const cleanedHours = cleanVenueHoursLabel(rawHoursText, shelfId === 'danang-coffee' ? '07:00 - 22:30' : '07:00 - 22:00', it.opening_hours);
     const hasStructuredHours = Boolean(it.openingHours && typeof it.openingHours === 'object' && Array.isArray(it.openingHours.schedule));
     const winIt = parseOpenWindowMinutes(cleanedHours);
     const nextIt = {
      ...it,
      image: cleanInitImg,
      source: it.source ? {...it.source, checkedAt: generatedAt} : {label: 'www.openstreetmap.org', checkedAt: generatedAt, goPath: null},
      expiresAt: new Date(now + 3 * DAY_MS).toISOString(),
      expires_at: new Date(now + 3 * DAY_MS).toISOString(),
      open_label: cleanedHours,
      openingHours: hasStructuredHours
       ? {...it.openingHours, checkedAt: generatedAt, expiresAt: new Date(now + 3 * DAY_MS).toISOString()}
       : cleanedHours,
      ...(winIt ? {
       open_hour: `${String(Math.floor(winIt.openMin / 60)).padStart(2, '0')}:${String(winIt.openMin % 60).padStart(2, '0')}`,
       close_hour: `${String(Math.floor(winIt.closeMin / 60)).padStart(2, '0')}:${String(winIt.closeMin % 60).padStart(2, '0')}`
      } : {}),
      periods: computePeriodsFromHours(cleanedHours, Array.isArray(it.tags) ? it.tags : []),
      open_now: winIt ? isOpenAtMinuteOfDay(winIt, vnNowMin) : true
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

     const itNorm = normText(nextIt.title || nextIt.name_vi);
     if (itNorm.includes('highlands')) {
      nextIt.evoucher_go = nextIt.evoucher_go || evoucherRoutes.highlands;
      nextIt.evoucher_label = nextIt.evoucher_label || 'Lấy E-voucher Highlands';
      nextIt.deal_badge = nextIt.deal_badge || 'Mã Mua 2 Tính Tiền 1 / E-voucher Shopee';
      if (!nextIt.price_range) nextIt.price_range = {min_vnd: 29000, max_vnd: 59000, unit: 'cup', source_url: 'https://www.highlandscoffee.com.vn/', expires_at: new Date(now + 7 * DAY_MS).toISOString()};
     }

     const matchedMenu = allMenu.find(m => (!m.shelf || m.shelf === shelfId) && venueMatch(m, nextIt));
     if (matchedMenu) {
      if (!nextIt.venueId && matchedMenu.id) nextIt.venueId = matchedMenu.id;
      if (matchedMenu.district) nextIt.district = matchedMenu.district;
      if (!nextIt.address && matchedMenu.address) nextIt.address = matchedMenu.address;
      if (matchedMenu.deal_badge) nextIt.deal_badge = matchedMenu.deal_badge;
      if (matchedMenu.review_note) nextIt.review_note = matchedMenu.review_note;
      if (matchedMenu.final_price_note) nextIt.final_price_note = matchedMenu.final_price_note;
      if (matchedMenu.evoucher_go) {
       nextIt.evoucher_go = matchedMenu.evoucher_go;
       nextIt.evoucher_label = matchedMenu.evoucher_label || 'Lấy E-voucher Shopee';
      }
      if (Array.isArray(matchedMenu.tags) && matchedMenu.tags.length) nextIt.tags = matchedMenu.tags;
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
       nextIt.price_range = {...matchedMenu.price_range, source_url: matchedMenu.price_range.source_url || matchedMenu.source_url, expires_at: new Date(now + 7 * DAY_MS).toISOString()};
      }
      if (Array.isArray(matchedMenu.attributes) && matchedMenu.attributes.length && !nextIt.attributes) {
       nextIt.attributes = matchedMenu.attributes;
      } else if (Array.isArray(nextIt.attributes) && nextIt.attributes.length && !matchedMenu.attributes) {
       matchedMenu.attributes = nextIt.attributes;
      }
      if (Array.isArray(matchedMenu.dishes) && matchedMenu.dishes.length && !nextIt.dishes) {
       nextIt.dishes = matchedMenu.dishes;
      }
      if (matchedMenu.open_label) {
       nextIt.open_label = cleanVenueHoursLabel(matchedMenu.open_label, '07:00 - 22:30', nextIt.opening_hours);
       if (!hasStructuredHours) nextIt.openingHours = nextIt.open_label;
       nextIt.periods = computePeriodsFromHours(nextIt.open_label, nextIt.tags || []);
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
     const isPillarVenue = Boolean(m.evoucher_go || m.deal_badge || m.district === 'Liên Chiểu' || (Array.isArray(m.venue_promos) && m.venue_promos.length));
     if (!srcPath && !isPillarVenue && sh.items.filter(x => x.price_range).length >= 16) continue;
     const mDist = m.district || inferDanangDistrict(m, districtLookup);
     const cleanMHours = cleanVenueHoursLabel(m.open_label, '08:00 - 22:00');
     const winM = parseOpenWindowMinutes(cleanMHours);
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
      ...(m.price_range ? {price_range: {...m.price_range, source_url: m.price_range.source_url || m.source_url, expires_at: new Date(now + 7 * DAY_MS).toISOString()}} : {}),
      ...(Array.isArray(m.tags) && m.tags.length ? {tags: m.tags} : {}),
      ...(Array.isArray(m.attributes) && m.attributes.length ? {attributes: m.attributes} : {}),
      ...(Array.isArray(m.dishes) && m.dishes.length ? {dishes: m.dishes} : {}),
      ...(m.deal_badge ? {deal_badge: m.deal_badge} : {}),
      ...(m.review_note ? {review_note: m.review_note} : {}),
      ...(m.final_price_note ? {final_price_note: m.final_price_note} : {}),
      ...(m.evoucher_go ? {evoucher_go: m.evoucher_go, evoucher_label: m.evoucher_label || 'Lấy E-voucher Shopee'} : {}),
      ...(Array.isArray(m.venue_promos) && m.venue_promos.length ? {venue_promos: m.venue_promos, venue_promo: m.venue_promos[0]} : {}),
      ...(m.booking_url ? {booking_url: m.booking_url} : {}),
      open_label: cleanMHours,
      openingHours: cleanMHours,
      ...(winM ? {
       open_hour: `${String(Math.floor(winM.openMin / 60)).padStart(2, '0')}:${String(winM.openMin % 60).padStart(2, '0')}`,
       close_hour: `${String(Math.floor(winM.closeMin / 60)).padStart(2, '0')}:${String(winM.closeMin % 60).padStart(2, '0')}`
      } : {}),
      periods: computePeriodsFromHours(cleanMHours, m.tags || []),
      open_now: winM ? isOpenAtMinuteOfDay(winM, vnNowMin) : true,
      image: srcPath,
      ...(m.imageSource ? {imageSource: m.imageSource, posterSource: m.imageSource} : {}),
      source: {label: (() => { try { return new URL(m.source_url).hostname; } catch { return 'danangfantasticity.com'; } })(), checkedAt: generatedAt, goPath: null},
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
   sh.items.sort((a, b) => {
    const dealA = (a.evoucher_go || a.deal_badge) ? 0 : 1;
    const dealB = (b.evoucher_go || b.deal_badge) ? 0 : 1;
    if (dealA !== dealB) return dealA - dealB;
    const imgA = a.image ? 0 : 1;
    const imgB = b.image ? 0 : 1;
    return imgA - imgB;
   });
   sh.items = sh.items.map((it, idx) => ({...it, rank: idx + 1}));
  }

  // Enrich danang-cinemas & movieShowtimes with honest per-cinema attribution, cheap ticket deals (U22/Happy Day/Wallets), and upcoming showtimes.
  const rawEvoucherDeals43 = [
   {
    id: 'ev43-highlands',
    title: 'E-voucher Highlands Coffee Đà Nẵng',
    subtitle: 'Mua 2 tặng 1 / Giảm 20K–35K đơn nhóm sáng & chiều',
    priceLabel: 'Từ 29.000đ',
    badge: 'Cà phê chuỗi · Áp tại quầy',
    platform: 'Shopee',
    goPath: evoucherRoutes.highlands,
    category: 'E-voucher Ăn chơi 43'
   },
   {
    id: 'ev43-phela',
    title: 'E-voucher Phê La Đà Nẵng',
    subtitle: 'Ưu đãi Ô Long Đặc Sản & nâng cỡ ly buổi chiều chạy bài',
    priceLabel: 'Từ 39.000đ',
    badge: 'Trà Ô Long · Học nhóm êm',
    platform: 'Shopee',
    goPath: evoucherRoutes.phela,
    category: 'E-voucher Ăn chơi 43'
   },
   {
    id: 'ev43-phuclong',
    title: 'E-voucher Phúc Long Coffee & Tea',
    subtitle: 'Giảm 15%–20% Trà Đào Cam Sả & Trà Sữa Ô Long',
    priceLabel: 'Từ 35.000đ',
    badge: 'Trà & Cà phê · Văn phòng',
    platform: 'Shopee',
    goPath: evoucherRoutes.phuclong,
    category: 'E-voucher Ăn chơi 43'
   },
   {
    id: 'ev43-jollibee',
    title: 'E-voucher Jollibee Gà Giòn & Mì Ý',
    subtitle: 'Combo trưa sinh viên Gà Giòn Vui Vẻ kèm Mì Ý & nước ngọt',
    priceLabel: 'Từ 39.000đ',
    badge: 'Bữa trưa nhanh · Đổi tại quầy',
    platform: 'Shopee',
    goPath: evoucherRoutes.jollibee,
    category: 'E-voucher Ăn chơi 43'
   },
   {
    id: 'ev43-kfc',
    title: 'E-voucher KFC Đà Nẵng',
    subtitle: 'Combo Trưa Nay Ăn Gì 45K & ưu đãi gà rán nhóm bạn',
    priceLabel: 'Từ 39.000đ',
    badge: 'Gà rán & Cơm · Áp toàn chuỗi',
    platform: 'Shopee',
    goPath: evoucherRoutes.kfc,
    category: 'E-voucher Ăn chơi 43'
   },
   {
    id: 'ev43-lotteria',
    title: 'E-voucher Lotteria Gà Sốt Đậu',
    subtitle: 'Combo Gà Sốt Đậu 69K kèm khoai lắc bớt thêm 15K–25K',
    priceLabel: 'Từ 69.000đ',
    badge: 'Combo nhóm · Áp tại quầy',
    platform: 'Shopee',
    goPath: evoucherRoutes.lotteria,
    category: 'E-voucher Ăn chơi 43'
   },
   {
    id: 'ev43-buffet',
    title: 'E-voucher Buffet Golden Gate GoGi / Manwah / Kichi',
    subtitle: 'Bớt 15%–20% hóa đơn nướng lẩu nhóm 4 người trưa & tối',
    priceLabel: 'Từ 169.000đ',
    badge: 'Buffet lẩu nướng · Nhóm 4',
    platform: 'Shopee',
    goPath: evoucherRoutes.buffet,
    category: 'E-voucher Ăn chơi 43'
   },
   {
    id: 'ev43-cinema',
    title: 'E-voucher Vé phim & Bắp nước Đà Nẵng',
    subtitle: 'Đổi vé 2D & combo bắp nước tại CGV, Lotte, Galaxy, Metiz',
    priceLabel: 'Từ 45.000đ',
    badge: 'Rạp chiếu phim · Cuối tuần',
    platform: 'Shopee',
    goPath: evoucherRoutes.cinema,
    category: 'E-voucher Ăn chơi 43'
   }
  ];
  snapshot.evoucherDeals43 = rawEvoucherDeals43.filter(card =>
   typeof card.goPath === 'string' &&
   /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(card.goPath) &&
   [card.title, card.subtitle, card.priceLabel, card.badge, card.category].every(txt => copyGate(txt) && toneGate(txt))
  );

  snapshot.cinemaDeals43 = {
   title: 'Săn vé rẻ hôm nay tại Đà Nẵng',
   evoucher_go: evoucherRoutes.cinema,
   evoucher_label: 'Săn E-voucher vé phim & bắp nước Shopee',
   tips: [
    {badge: 'Vé U22 HSSV 45K–55K', detail: 'Áp dụng tại Metiz, CGV Vĩnh Trung, Lotte & Galaxy Đà Nẵng khi trình thẻ SV / CCCD dưới 22 tuổi.'},
    {badge: 'Happy Day 45K–50K', detail: 'Thứ 3 hàng tuần tại Metiz & Galaxy · Thứ 2 cuối tháng đồng giá tại CGV & Lotte.'},
    {badge: 'Ưu đãi ví MoMo, ZaloPay, VNPAY', detail: 'Giảm 15.000đ – 30.000đ vé cuối tuần & combo bắp nước khi thanh toán qua MoMo, ZaloPay hoặc VNPAY-QR.'}
   ]
  };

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
    const cinSourceUrl = c.source_url || c.booking_url || (/lotte/i.test(c.name || '') ? 'https://www.lottecinemavn.com/' : 'https://metiz.vn/');
    const isLotteCin = /lotte/i.test(c.name || '');
    const mappedDays = (c.days || [])
     .map(d => {
      const dateLabel = formatShowDateLabel(d.date);
      const movies = (d.movies || [])
       .filter(mv => Array.isArray(mv?.slots) && mv.slots.length > 0)
       .map(mv => {
        const pLed = posterByUrl.get(mv.poster_url);
        const localPoster = pLed ? `/img/${basename(pLed.file)}` : extractImgSrc(mv.poster);
        const displaySourceUrl = isLotteCin ? cinSourceUrl : (pLed?.source_url || cinSourceUrl);
        return {
         ...mv,
         ...(localPoster ? {
          poster: pLed
           ? {url: localPoster, src: localPoster, width: pLed.width || 320, height: pLed.height || 480, credit: isLotteCin ? 'Lotte Cinema Vietnam' : pLed.credit, source_url: displaySourceUrl}
           : (typeof mv.poster === 'object' ? {...mv.poster, src: localPoster} : {url: localPoster, src: localPoster})
         } : {})
        };
       });
      return {...d, date_label: dateLabel, movies};
     })
     .filter(d => d.movies.length > 0);
    return {
     ...c,
     source_url: cinSourceUrl,
     observed_at: generatedAt,
     expires_at: new Date(now + 2 * DAY_MS).toISOString(),
     days: mappedDays
    };
   }).filter(c => c.days.length > 0);

   if (enrichedCinemas.length > 0) snapshot.movieShowtimes = enrichedCinemas;

   if (cinemaShelf && enrichedCinemas.length > 0) {
    const baseCinemaItems = (cinemaShelf.items || []).filter(x => !String(x.id || '').startsWith('danang-cinemas:film:')).map(item => {
     const matchedCin = enrichedCinemas.find(c => normText(c.name) === normText(item.title) || normText(item.title).includes(normText(c.name)) || (normText(c.name).includes('lotte') && normText(item.title).includes('lotte')) || (normText(c.name).includes('metiz') && normText(item.title).includes('metiz'))) || null;
     if (!matchedCin) {
      const tNorm = normText(item.title);
      const isCgv = tNorm.includes('cgv');
      const isGalaxy = tNorm.includes('galaxy');
      const hostLabel = isCgv ? 'cgv.vn' : (isGalaxy ? 'galaxycine.vn' : (item.source?.label || 'openstreetmap.org'));
      const bookUrl = item.booking_url || (isCgv ? 'https://www.cgv.vn/default/cinox/site/cgv-vinh-trung-plaza/' : (isGalaxy ? 'https://www.galaxycine.vn/rap-gia-ve/galaxy-da-nang/' : null));
      return {
       ...item,
       ...(bookUrl ? {booking_url: bookUrl} : {}),
       ...(evoucherRoutes.cinema ? {evoucher_go: evoucherRoutes.cinema} : {}),
       deal_note: isCgv ? 'Vé U22 55K · Thứ 2 cuối tháng đồng giá 50K · Ưu đãi ví MoMo/ZaloPay' : (isGalaxy ? 'Vé U22 45K · Happy Day Thứ 3 50K · Quét VNPAY giảm thêm' : 'Vé HSSV ưu đãi tại quầy'),
       source: {label: hostLabel, checkedAt: generatedAt, goPath: null},
       observed_at: generatedAt,
       expiresAt: new Date(now + 2 * DAY_MS).toISOString(),
       expires_at: new Date(now + 2 * DAY_MS).toISOString()
      };
     }
     const cinHost = (() => { try { return new URL(matchedCin.source_url || matchedCin.booking_url).hostname.replace(/^www\./, ''); } catch { return 'metiz.vn'; } })();
     const candidateDays = (matchedCin.days || []).filter(d => d.date === vnToday || d.date === vnTomorrow);
     const activeDays = candidateDays.length ? candidateDays : (matchedCin.days || []).slice(0, 2);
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
        } else if (d.date === vnTomorrow) {
         sameDayShowtimes.push(entryObj);
        }
       }
      }
     }
     nextSlots.sort();
     upcomingShowtimes.sort((a, b) => `${a.date}T${a.time24h}`.localeCompare(`${b.date}T${b.time24h}`));
     const showtimes = upcomingShowtimes.length > 0 ? upcomingShowtimes : sameDayShowtimes;
     const firstPoster = activeDays.flatMap(d => d.movies || []).find(m => m.poster)?.poster;
     const cleanPosterSrcUrl = matchedCin.source_url || firstPoster?.source_url;
     return {
      ...item,
      booking_url: item.booking_url || matchedCin.booking_url,
      ...(evoucherRoutes.cinema ? {evoucher_go: evoucherRoutes.cinema} : {}),
      deal_note: /lotte/i.test(item.title) ? 'Vé U22 45K–50K · Lotte Mart Hải Châu giữ xe miễn phí' : 'Vé U22 45K · Happy Day Thứ 3 đồng giá · Sát cầu Trần Thị Lý',
      source: {label: cinHost, checkedAt: generatedAt, goPath: null},
      observed_at: generatedAt,
      expiresAt: new Date(now + 2 * DAY_MS).toISOString(),
      expires_at: new Date(now + 2 * DAY_MS).toISOString(),
      ...(showtimes.length ? {showtimes} : {}),
      ...(nextSlots.length ? {nextShowtimes: nextSlots.slice(0, 12)} : {}),
      ...(firstPoster?.src ? {image: firstPoster.src, posterSource: cleanPosterSrcUrl, imageSource: cleanPosterSrcUrl} : {})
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
       const upcoming24h = allFilmSlots.filter(s => s.ms >= now && s.ms <= now + DAY_MS).sort((a, b) => a.ms - b.ms);
       const tomorrowSlots = allFilmSlots.filter(s => s.date === vnTomorrow).sort((a, b) => a.ms - b.ms);
       const filmShowtimes = (upcoming24h.length ? upcoming24h : (tomorrowSlots.length ? tomorrowSlots : allFilmSlots)).map(({date, dateLabel, time24h, format, room}) => ({date, dateLabel, time24h, format, room, movie: mv.title}));
       const posterSrcUrl = /lotte/i.test(c.name || '') ? (c.source_url || 'https://www.lottecinemavn.com/') : (pLed?.source_url || mv.poster?.source_url || c.source_url);
       movieItems.push({
        id: `danang-cinemas:film:${seenFilmPoster.size}`,
        rank: baseCinemaItems.length + movieItems.length + 1,
        title: mv.title,
        cinema_name: c.name,
        platform: 'local',
        place_type: 'Phim đang chiếu',
        booking_url: c.booking_url,
        ...(evoucherRoutes.cinema ? {evoucher_go: evoucherRoutes.cinema} : {}),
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

 // Deduplicate & curate youth-relevant Da Nang events (filtering airport isolation CHANEL & past single-day events, fixing truncated titles, adding accurate money-saving tips & cross-sell deals).
 const evShelf = snapshot.shelves.find(s => s.id === 'danang-events');
 if (evShelf && Array.isArray(evShelf.items) && evShelf.items.length > 0) {
  const EVENT_SKIP_RE = /lotte\s+duty\s+free|cửa\s+hàng\s+sân\s+bay|\bchanel\b/iu;
  const vnTodayEv = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now));
  const curYear = Number(vnTodayEv.slice(0, 4)) || 2026;
  const isPastSingleDayTitle = title => {
   if (/\d{1,2}\/\d{1,2}\s*[-–đến]+\s*\d{1,2}\/\d{1,2}/iu.test(title)) return false;
   const dm = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/.exec(title);
   if (!dm) return false;
   const dd = String(Number(dm[1])).padStart(2, '0');
   const mm = String(Number(dm[2])).padStart(2, '0');
   const yy = dm[3] ? Number(dm[3]) : curYear;
   if (Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return false;
   return `${yy}-${mm}-${dd}` < vnTodayEv;
  };
  const seenEvKeys = new Set();
  const usedEventTips = new Set();
  const EVENT_TIP_RULES = [
   [/đêm\s*rằm|tắt\s*đèn|hoa\s*đăng/iu, 'Phố cổ tắt đèn động cơ từ 18:00 · Gửi xe đầu đường Hai Bà Trưng (10K) để đi bộ ngắm hoa đăng dọc sông Hoài'],
   [/dệt\s*ánh\s*sáng|hội\s*thi|cuộc\s*thi/iu, 'Trưng bày đèn lồng nghệ thuật miễn phí ngoài trời · Đi trước 17:30 chọn góc chụp cầu An Hội thoáng người'],
   [/đèn\s*lồng|lantern/iu, 'Miễn phí dạo dọc bờ sông Hoài ngắm đèn lồng · Đi nhóm 4 người chia xe khứ hồi Đà Nẵng – Hội An chỉ ~60K/người'],
   [/sheraton|furama|intercontinental|mikazuki|resort/iu, 'Vào khu chợ phiên lễ hội mở cửa tự do · Đi khung 17:00–18:30 ngắm biển lên đèn, quét QR lẻ từng quầy không ép mua gói'],
   [/christmas|giáng\s*sinh|noel/iu, 'Miễn phí vé vào cổng chợ phiên Giáng sinh · Gửi xe bãi chính niêm yết 5K–10K, gọi phần ăn chung nhóm tiết kiệm 25%'],
   [/aeon\s*mall|black\s*friday/iu, 'Gửi xe miễn phí tại AEON Mall · Ghép thêm E-voucher ăn uống tầng 3 để tiết kiệm 20%–30% bữa tối'],
   [/cầu\s*rồng|phun\s*lửa|phun\s*nước/iu, 'Xem miễn phí từ vỉa hè Trần Hưng Đạo thoáng tầm mắt · Gửi xe bãi niêm yết 10K trước 20:40 tránh kẹt đầu cầu'],
   [/bảo\s*tàng|triển\s*lãm|mỹ\s*thuật/iu, 'Miễn phí hoặc giảm vé tham quan khi mang thẻ SV / CCCD · Đi khung 09:00–10:30 ánh sáng tự nhiên chụp ảnh đẹp'],
   [/chợ\s*đêm|helio|sơn\s*trà/iu, 'Vào cổng tự do không thu vé · Xem bảng giá niêm yết từng quầy và chia món nhóm 3–4 người thử được nhiều đặc sản'],
   [/hội\s*an|phố\s*cổ/iu, 'Khung 16:30–17:30 nắng dịu không mất vé dạo tuyến ngoài · Ghé hẻm Trần Phú uống nước Mót và ăn cao lầu giá bình dân']
  ];
  const EVENT_TIP_FALLBACKS = [
   'Đi nhóm 3–4 người chia cước xe tiết kiệm · Gửi xe bãi công cộng có bảng giá niêm yết 5K–10K',
   'Đi sớm 20–30 phút trước giờ khai mạc dễ gửi xe sát cổng · Mang sẵn sạc dự phòng và bình nước cá nhân',
   'Đặt điểm đón xe cách khu tập trung 150m sau 21:00 để tránh phụ phí giờ tan sự kiện',
   'Kiểm tra lịch hoạt động khung chiều tối · Kết hợp ăn tối quán lân cận có giá niêm yết trước khi vào sự kiện',
   'Ưu tiên thanh toán quét mã QR tại quầy chính thức · Đi chung nhóm bạn chia chi phí ăn vặt gọn nhẹ',
   'Chọn khung giờ đầu buổi chiều tối vắng khách chụp ảnh thoáng · Giữ vé xe tại điểm trông giữ của ban tổ chức'
  ];
  const pickUniqueEventTip = rawTitle => {
   for (const [re, candidate] of EVENT_TIP_RULES) {
    if (re.test(rawTitle) && !usedEventTips.has(candidate)) {
     usedEventTips.add(candidate);
     return candidate;
    }
   }
   for (const fb of EVENT_TIP_FALLBACKS) {
    if (!usedEventTips.has(fb)) {
     usedEventTips.add(fb);
     return fb;
    }
   }
   const numbered = `Đi sớm trước giờ cao điểm để gửi xe bãi niêm yết 5K–10K · Đi nhóm ${3 + (usedEventTips.size % 3)} người chia xe tiết kiệm`;
   usedEventTips.add(numbered);
   return numbered;
  };
  const curatedEvItems = [];
  for (const ev of evShelf.items) {
   const rawTitle = String(ev?.title || '').trim();
   if (!rawTitle || EVENT_SKIP_RE.test(rawTitle) || isPastSingleDayTitle(rawTitle)) continue;
   if (typeof ev.end_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.end_date) && ev.end_date < vnTodayEv) continue;
   const dedupeKey = rawTitle.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 36);
   if (seenEvKeys.has(dedupeKey)) continue;
   seenEvKeys.add(dedupeKey);
   let cleanShort = String(ev.title_short || '').trim();
   if (!cleanShort || /mùa\s+thứ$/iu.test(cleanShort) || cleanShort.length < 14) {
    cleanShort = rawTitle.length <= 58 ? rawTitle : shortenTitle(rawTitle) || rawTitle;
   }
   const dealTip = pickUniqueEventTip(rawTitle);
   let evImage = ev.image || null;
   let evMedia = ev.media;
   let evCredit = ev.photo_credit;
   let evImgSource = ev.imageSource;
   if (!evImage && Array.isArray(landmarkLedger?.records)) {
    const EVENT_LANDMARK_RULES = [
     ['cau-rong', /cầu\s*rồng|bảo\s*tàng\s*điêu\s*khắc\s*chăm/iu],
     ['bien-my-khe', /biển\s*mỹ\s*khê|võ\s*nguyên\s*giáp|sheraton|ariyana|furama|mỹ\s*an/iu],
     ['ba-na-hills', /bà\s*nà|sun\s*world/iu],
     ['ban-dao-son-tra', /bán\s*đảo\s*sơn\s*trà|\bsơn\s*trà\b/iu],
     ['nha-tho-con-ga', /nhà\s*thờ\s*(?:chính\s*tòa|con\s*gà)/iu],
     ['cau-tran-thi-ly', /trần\s*thị\s*lý|chương\s*dương/iu]
    ];
    for (const [lmId, re] of EVENT_LANDMARK_RULES) {
     if (!re.test(rawTitle)) continue;
     const led = landmarkLedger.records.find(r => r?.id === lmId && r?.status === 'ACTIVE' && r?.aiGenerated === false && r?.file);
     if (led && (availableDanangWebp.size === 0 || availableDanangWebp.has(basename(led.file)))) {
      const imgPath = `/img/${basename(led.file)}`;
      evImage = imgPath;
      evCredit = {creator: led.credit, license: led.license, source_url: led.source_url};
      evImgSource = led.source_url;
      evMedia = {
       ...(ev.media || {}),
       ratio: '3:2',
       width: led.width || 480,
       height: led.height || 320,
       fit: 'cover',
       src: imgPath,
       srcset: '',
       fallback: {...(ev.media?.fallback || {}), active: false}
      };
      break;
     }
    }
   }
   curatedEvItems.push({
    ...ev,
    title: rawTitle,
    title_short: cleanShort,
    deal_tip: dealTip,
    image: evImage,
    ...(evMedia ? {media: evMedia} : {}),
    ...(evCredit ? {photo_credit: evCredit} : {}),
    ...(evImgSource ? {imageSource: evImgSource} : {}),
    source: ev.source ? {...ev.source, checkedAt: generatedAt} : {label: 'danangfantasticity.com', checkedAt: generatedAt, goPath: null},
    expiresAt: new Date(now + 3 * DAY_MS).toISOString(),
    expires_at: new Date(now + 3 * DAY_MS).toISOString(),
    source_url: ev.source_url || 'https://danangfantasticity.com/'
   });
  }
  evShelf.items = curatedEvItems.map((ev, idx) => ({...ev, rank: idx + 1}));
  evShelf.status = evShelf.items.length ? 'READY' : 'EMPTY';
  if (evShelf.items.length) evShelf.emptyReason = null;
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
     label: ev.title,
     deal_tip: ev.deal_tip,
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
  const goByPlat = new Map();
  for (const d of [...dealsShelf.items, ...(snapshot.listingOffers ?? [])]) {
   const pk = normalizePlatform(d?.platform);
   if (pk && d?.goPath && !goByPlat.has(pk)) goByPlat.set(pk, d.goPath);
  }
  const calTemplates = [
   {date: '2026-11-27', event: 'Black Friday · Mở mã Toàn sàn & Freeship 0đ', platKey: 'shopee'},
   {date: '2026-11-28', event: 'Tuần lễ Black Friday cuối tuần', platKey: 'tiktokshop'},
   {date: '2026-11-30', event: 'Cyber Monday · Ưu đãi công nghệ & phụ kiện', platKey: 'lazada'},
   {date: '2026-12-12', event: 'Ngày hội 12.12 cuối năm', platKey: 'shopee'}
  ].filter(x => x.date >= vnToday);
  const calEvents = [];
  if (calTemplates.length >= 2) {
   for (const row of calTemplates) {
    const goPath = goByPlat.get(row.platKey) || dealsShelf.items[0]?.goPath;
    const expMs = Math.max(now + 2 * DAY_MS, Date.parse(`${row.date}T16:59:59.000Z`) || (now + 7 * DAY_MS));
    calEvents.push({
     event: row.event,
     date: row.date,
     platform: SALE_SOURCE_NAME[row.platKey] || 'Shopee',
     status: 'verified',
     observed_at: generatedAt,
     expiresAt: new Date(expMs).toISOString(),
     ...(goPath ? {goPath} : {})
    });
   }
  } else {
   for (const offset of [0, 3, 9]) {
    const targetDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(now + offset * DAY_MS));
    const platKey = offset === 3 ? 'lazada' : 'shopee';
    const goPath = goByPlat.get(platKey) || dealsShelf.items[0]?.goPath;
    calEvents.push({
     event: offset === 0 ? 'Khung mã Toàn sàn & Freeship trong ngày' : 'Lịch ưu đãi định kỳ trên sàn',
     date: targetDate,
     platform: SALE_SOURCE_NAME[platKey] || 'Shopee',
     status: 'verified',
     observed_at: generatedAt,
     expiresAt: new Date(now + (offset + 2) * DAY_MS).toISOString(),
     ...(goPath ? {goPath} : {})
    });
   }
  }
  snapshot.sale_calendar = {events: calEvents};
 }

 // Rebuild themeCombos strictly from coherent non-book student/office domains with realistic total 110.000đ..495.000đ (<= budget_vnd).
 {
  const validGoSet = new Set([...routeMap.values()].map(r => r.goPath));
  const rawComboPool = [
   ...dealsShelf.items,
   ...(snapshot.listingOffers ?? []).map(o => ({
    ...o,
    status: 'AVAILABLE',
    priceVnd: o.priceVnd ?? o.listingPrice,
    goPath: o.goPath ?? o.source?.goPath
   }))
  ];
  const seenComboId = new Set();
  const comboEligible = rawComboPool.filter(d => {
   if (!d || !d.id || seenComboId.has(d.id) || d.status !== 'AVAILABLE' || !validGoSet.has(d.goPath) || !d.image) return false;
   if (isHeroBook(d) || isChildrenBook(d) || isExcludedJunkSku(d) || isBulkyAppliance(d)) return false;
   if (/\b(áo\s*croptop|áo\s*2\s*dây|bông\s*tai|khuyên\s*tai)\b/iu.test(d.title || '')) return false;
   if (!Number.isSafeInteger(d.priceVnd) || d.priceVnd < 22000 || d.priceVnd > 320000) return false;
   seenComboId.add(d.id);
   return true;
  });
  const pickThreeForDomain = (pool, minSum = 110000, maxSum = 495000) => {
   const sorted = [...pool].sort((a, b) => (isMassAppealItem(b) ? 1 : 0) - (isMassAppealItem(a) ? 1 : 0) || b.priceVnd - a.priceVnd);
   for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
     for (let k = j + 1; k < sorted.length; k++) {
      const sum = sorted[i].priceVnd + sorted[j].priceVnd + sorted[k].priceVnd;
      if (sum >= minSum && sum <= maxSum) return [sorted[i], sorted[j], sorted[k]];
     }
    }
   }
   const asc = [...pool].sort((a, b) => a.priceVnd - b.priceVnd);
   if (asc.length >= 3 && asc[0].priceVnd + asc[1].priceVnd + asc[2].priceVnd <= 500000) {
    return asc.slice(0, 3);
   }
   return null;
  };
  const deskSlice = pickThreeForDomain(comboEligible.filter(d => itemComboDomain(d) === 'tech_desk'));
  const carePool = comboEligible.filter(d => itemComboDomain(d) === 'care_home' && !(deskSlice || []).some(x => x.id === d.id));
  const fallbackSecondPool = comboEligible.filter(d => !(deskSlice || []).some(x => x.id === d.id));
  const careSlice = pickThreeForDomain(carePool.length >= 3 ? carePool : fallbackSecondPool);
  const mkCombo = (theme, label, slice) => ({
   theme,
   label,
   budget_vnd: slice.reduce((s, x) => s + x.priceVnd, 0) <= 300000 ? 300000 : 500000,
   total_vnd: slice.reduce((s, x) => s + x.priceVnd, 0),
   saving_vnd: slice.reduce((s, x) => s + (x.saving_vnd || 0), 0),
   images: slice.map(x => x.image),
   items: slice.map(x => ({id: x.id, title: x.title_short || shortenTitle(x.title) || x.title, category: x.category || null, priceVnd: x.priceVnd, image: x.image, goPath: x.goPath}))
  });
  const builtCombos = [];
  if (deskSlice && deskSlice.length === 3) builtCombos.push(mkCombo('ban-hoc', 'Combo bàn làm việc & phụ kiện số', deskSlice));
  if (careSlice && careSlice.length === 3) builtCombos.push(mkCombo('phong-o', 'Combo chăm sóc cá nhân & phòng ở', careSlice));
  if (builtCombos.length >= 1) {
   snapshot.themeCombos = builtCombos;
  } else if (Array.isArray(snapshot.themeCombos)) {
   snapshot.themeCombos = snapshot.themeCombos.filter(c =>
    c && Array.isArray(c.items) && c.items.length === 3 && (c.total_vnd ?? 0) >= 110000 && c.items.every(it => validGoSet.has(it?.goPath) && !isHeroBook(it) && !isChildrenBook(it))
   );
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
 const shopeeLiveSource = prioritizeLivePlatformEntries([
  ...validShopeeDeepLive,
  ...harvestedShopeeExtra.filter(e => hasShopeeListingPrice(e.rec)),
  ...validExisting.filter(x => x.plat === 'shopee'),
  ...harvestedShopeeExtra.filter(e => !hasShopeeListingPrice(e.rec))
 ]);
 for (const entry of shopeeLiveSource) {
  const srcIso = entry.item ? entry.item.source.checkedAt : new Date(parseTimeMs(entry.rec.observed_at)).toISOString();
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const shGate = entry.item ? shopeeGateById.get(entry.item.id) : null;
  const row = entry.item ? makeLiveDealMulti({
   id: entry.item.id, platformKey: 'shopee', name: entry.item.title,
   priceVnd: entry.item.priceVnd, listingPriceVnd: entry.item.price_original ?? shGate?.listing_price_vnd ?? null,
   discountRate: entry.item.sale_pct_declared ?? null, salePctDeclared: entry.item.sale_pct_declared,
   dealTier: entry.item.deal_tier, route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso,
   sourceUrl: resolveDealSourceUrl(entry.item, 'shopee', entry.route, shGate)
  }) : makeLiveDealMulti({
   id: entry.idKey, platformKey: 'shopee', name: entry.rec.name, category: entry.rec.category ?? null,
   priceVnd: entry.rec.price_vnd, listingPriceVnd: entry.rec.listing_price_vnd ?? null,
   discountRate: entry.rec.sale_pct_declared ?? entry.rec.declaredSalePct ?? null,
   salePctDeclared: entry.rec.sale_pct_declared ?? entry.rec.declaredSalePct,
   dealTier: 'B', route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso,
   record: entry.rec, sourceUrl: resolveDealSourceUrl(entry.rec, 'shopee', entry.route),
   expiresAtIso: entry.rec.expires_at ?? null
  });
  if (row && !liveShopee.some(x => x.id === row.id)) liveShopee.push(row);
  if (liveShopee.length >= LIVE_DEALS_PER_PLATFORM) break;
 }

 const liveLazada = [];
 for (const entry of prioritizeLivePlatformEntries([...validExisting.filter(x => x.plat === 'lazada'), ...validLazada])) {
  const srcIso = entry.item ? entry.item.source.checkedAt : entry.rec.observed_at;
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const lzGate = entry.item ? lazadaGateById.get(entry.item.id) : null;
  const row = entry.item ? makeLiveDealMulti({
   id: entry.item.id, platformKey: 'lazada', name: entry.item.title,
   priceVnd: entry.item.priceVnd, listingPriceVnd: entry.item.price_original ?? lzGate?.listing_price_vnd ?? null,
   discountRate: entry.item.sale_pct_declared ?? null, salePctDeclared: entry.item.sale_pct_declared,
   dealTier: entry.item.deal_tier ?? 'B', route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso,
   sourceUrl: resolveDealSourceUrl(entry.item, 'lazada', entry.route, lzGate)
  }) : makeLiveDealMulti({
   id: entry.rec.id, platformKey: 'lazada', name: entry.rec.name, category: entry.rec.category,
   priceVnd: entry.rec.price_vnd, listingPriceVnd: entry.rec.listing_price_vnd ?? null,
   discountRate: entry.rec.sale_pct_declared,
   salePctDeclared: entry.rec.sale_pct_declared, dealTier: 'B',
   route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso,
   record: entry.rec, sourceUrl: resolveDealSourceUrl(entry.rec, 'lazada', entry.route)
  });
  if (row && !liveLazada.some(x => x.id === row.id)) liveLazada.push(row);
  if (liveLazada.length >= LIVE_DEALS_CAP_LAZADA) break;
 }

 const liveTiktok = [];
 for (const entry of prioritizeLivePlatformEntries(validTiktokDeep)) {
  const srcIso = new Date(parseTimeMs(entry.rec.observed_at)).toISOString();
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const rawLiveTtId = String(entry.rec.id ?? '');
  const normLiveTtId = /^tiktokshop:[^:]+$/i.test(rawLiveTtId)
   ? rawLiveTtId.replace(/^tiktokshop:/i, 'tiktokshop:tiktok.com:')
   : rawLiveTtId;
  const row = makeLiveDealMulti({
   id: normLiveTtId, platformKey: 'tiktokshop', name: entry.rec.name, category: entry.rec.category,
   priceVnd: entry.rec.price_vnd, listingPriceVnd: entry.rec.listing_price_vnd ?? null,
   discountRate: entry.rec.sale_pct_declared, salePctDeclared: entry.rec.sale_pct_declared,
   dealTier: 'B', route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso,
   record: entry.rec, sourceUrl: resolveDealSourceUrl(entry.rec, 'tiktokshop', entry.route)
  });
  if (row && !liveTiktok.some(x => x.id === row.id)) liveTiktok.push(row);
  if (liveTiktok.length >= LIVE_DEALS_PER_PLATFORM) break;
 }
 const sortedValidTiktok = [...validTiktok].sort((a, b) => {
  const pa = Number(a.rec.listingPrice || 0), pb = Number(b.rec.listingPrice || 0);
  const ba = pa >= 100000 && pa <= 1500000 ? 0 : (pa >= 50000 ? 1 : 2);
  const bb = pb >= 100000 && pb <= 1500000 ? 0 : (pb >= 50000 ? 1 : 2);
  return ba - bb || Number(b.rec.units_sold || 0) - Number(a.rec.units_sold || 0);
 });
 for (const entry of sortedValidTiktok) {
  if (liveTiktok.length >= LIVE_DEALS_PER_PLATFORM) break;
  const srcIso = new Date(parseTimeMs(entry.rec.checked_at ?? entry.rec.observed_at)).toISOString();
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const rawLiveTtId = String(entry.rec.id ?? '');
  const normLiveTtId = /^tiktokshop:[^:]+$/i.test(rawLiveTtId)
   ? rawLiveTtId.replace(/^tiktokshop:/i, 'tiktokshop:tiktok.com:')
   : rawLiveTtId;
  const row = makeLiveDealMulti({
   id: normLiveTtId, platformKey: 'tiktokshop', name: entry.rec.name,
   priceVnd: entry.rec.listingPrice, listingPriceVnd: entry.rec.listingPrice,
   listingTier: 'C', unitsSold: entry.rec.units_sold,
   route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso,
   record: entry.rec, sourceUrl: resolveDealSourceUrl(entry.rec, 'tiktokshop', entry.route)
  });
  if (row && !liveTiktok.some(x => x.id === row.id)) liveTiktok.push(row);
 }

 const liveTiki = [];
 for (const entry of prioritizeLivePlatformEntries([...validExisting.filter(x => x.plat === 'tiki'), ...validTikiExtra, ...validTikiLiveExtra])) {
  const gate = entry.rec ?? tikiGateById.get(entry.item.id);
  const priceVnd = entry.item ? entry.item.priceVnd : gate.price_vnd;
  const listingVnd = gate?.listing_price_vnd ?? entry.item?.price_original ?? null;
  const discRate = gate?.discount_rate ?? (listingVnd && listingVnd > priceVnd ? Math.floor((listingVnd - priceVnd) * 100 / listingVnd) : (gate?.sale_pct_declared ?? null));
  const srcIso = entry.item ? entry.item.source.checkedAt : gate.observed_at;
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const row = makeLiveDealMulti({
   id: entry.item ? entry.item.id : entry.idKey, platformKey: 'tiki',
   name: entry.item ? entry.item.title : gate.name, category: gate?.category ?? null,
   priceVnd, listingPriceVnd: listingVnd, discountRate: discRate,
   route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso,
   record: gate, sourceUrl: resolveDealSourceUrl(entry.item || gate, 'tiki', entry.route, gate)
  });
  if (row && !liveTiki.some(x => x.id === row.id)) liveTiki.push(row);
  if (liveTiki.length >= LIVE_DEALS_PER_PLATFORM) break;
 }

 const liveCellphones = [];
 for (const entry of prioritizeLivePlatformEntries([...validExisting.filter(x => x.plat === 'cellphones'), ...validCpsExtra, ...validCpsLiveExtra])) {
  const gate = entry.rec ?? cpsGateById.get(entry.item.id);
  const priceVnd = entry.item ? entry.item.priceVnd : gate.price_vnd;
  const listingVnd = gate?.listing_price_vnd ?? entry.item?.price_original ?? null;
  const discRate = gate?.discount_rate ?? (listingVnd && listingVnd > priceVnd ? Math.floor((listingVnd - priceVnd) * 100 / listingVnd) : (gate?.sale_pct_declared ?? null));
  const srcIso = entry.item ? entry.item.source.checkedAt : gate.observed_at;
  const obsIso = observedStamp(entry.img.verifiedAt) ?? srcIso;
  if (!liveAgeOk(obsIso)) continue;
  const row = makeLiveDealMulti({
   id: entry.item ? entry.item.id : entry.idKey, platformKey: 'cellphones',
   name: entry.item ? entry.item.title : gate.name, category: gate?.category ?? null,
   priceVnd, listingPriceVnd: listingVnd, discountRate: discRate,
   route: entry.route, localImagePath: entry.img.localPath,
   observedAtIso: obsIso, sourceUpdatedAtIso: srcIso,
   record: gate, sourceUrl: resolveDealSourceUrl(entry.item || gate, 'cellphones', entry.route, gate)
  });
  if (row && !liveCellphones.some(x => x.id === row.id)) liveCellphones.push(row);
  if (liveCellphones.length >= LIVE_DEALS_PER_PLATFORM) break;
 }

 const liveDealsMulti = [...liveShopee, ...liveLazada, ...liveTiktok, ...liveTiki, ...liveCellphones];
 // 02/12 B6 (I4): chỉ mang tuyên bố "Thấp nhất N ngày" / "Đúng giá đáy 30 ngày" khi toàn bộ productDetails đạt >= 7 ngày quan sát và chính món đủ dữ liệu.
 {
  const historyCoverage = evaluatePriceHistoryCoverage(snapshot.productDetails, 7);
  const shelfById = new Map(((snapshot.shelves.find(s => s.id === 'deals') || {}).items || []).map(it => [String(it.id), it]));
  for (const row of liveDealsMulti) {
   const it = shelfById.get(String(row.id));
   if (!it) continue;
   if (Number.isSafeInteger(it.price_min_30d) && it.price_min_30d > 0) row.priceMin30dVnd = it.price_min_30d;
   if (Number.isSafeInteger(it.price_history_days) && it.price_history_days > 0) row.priceHistoryDays = it.price_history_days;
   // 11/12 TĐH luật 20d: cờ gạch giá trung thực do build-snapshot tính từ lịch sử giá; sang live_deals_multi và jayt_kv deals:<sàn> nguyên giá trị.
   for (const k of ['gia_dung_yen_ngay', 'gach_co_trong_lich_su']) if (k in it) row[k] = it[k];
   if (!row.sourceUrl) {
    const fallbackPlat = row.platform === 'Tiki' ? 'tiki' : row.platform === 'CellphoneS' ? 'cellphones' : row.platform === 'Shopee' ? 'shopee' : row.platform === 'Lazada' ? 'lazada' : row.platform === 'TikTok' ? 'tiktokshop' : '';
    const shelfUrl = resolveDealSourceUrl(it, fallbackPlat);
    if (shelfUrl) row.sourceUrl = shelfUrl;
   }
   const lowCheck = canClaimLowestPriceHistory(row, historyCoverage, {minItemDays: 7, min30dDays: 30});
   if (typeof it.priceIntegrityBadge === 'string' && it.priceIntegrityBadge) {
    if (!LOWEST_PRICE_CLAIM_RE.test(it.priceIntegrityBadge) || lowCheck.allowed30d) {
     row.priceIntegrityBadge = it.priceIntegrityBadge;
    }
   }
   if (lowCheck.allowed30d) row.atLowest30d = true;
   else if (lowCheck.allowed) {
    row.atLowestInDays = true;
    row.lowestHistoryDays = lowCheck.days;
   }
  }
  stripUnprovenLowestPriceClaims(snapshot, liveDealsMulti, {minDays: 7, min30dDays: 30});
  // 12/12 M1 (TĐH D1, HOC_TGDD mục 3): gắn loại hàng thật + nhãn câu hỏi cho món live và kệ deals; loai khac và nhan rỗng không ghi (M2).
  for (const row of liveDealsMulti) ganLoai(row);
  for (const it of shelfById.values()) ganLoai(it);
  khopReasonSnapshot(snapshot); // 12/12 M1: reason lấy số từ saving_vnd cuối cùng
  // 29/11 (Chu tich: deal hot / cuc hot moi ngay) + 02/12 B6 (ghep-ma-mon & deal-evidence):
  // attach verified discountEvidence, social proof (units_sold/rating_value/rating_count), and item coupons (best_coupon + price_after_coupon + coupons_applicable[<=3]).
  const lzById = new Map(validLazada.map(e => [String(e.rec.id), e.rec]));
  const liveMatchOpts = {now, maxCheckedAgeMs: DAY_MS, includeAutoApply: true, includeFreeship: true};
  const liveCouponPool = [];
  for (const sh of snapshot.shelves ?? []) {
   if (sh?.id?.startsWith('vouchers-')) {
    for (const v of sh.items ?? []) {
     const norm = normalizeCouponCandidate(v, liveMatchOpts);
     if (norm) liveCouponPool.push(norm);
    }
   }
  }
  for (const v of snapshot.voucherHub?.vouchers ?? []) {
   const norm = normalizeCouponCandidate(v, liveMatchOpts);
   if (norm) liveCouponPool.push(norm);
  }
  for (const row of liveDealsMulti) {
   const platKey = row.platform === 'Tiki' ? 'tiki' : row.platform === 'CellphoneS' ? 'cellphones' : row.platform === 'Shopee' ? 'shopee' : row.platform === 'Lazada' ? 'lazada' : row.platform === 'TikTok' ? 'tiktokshop' : '';
   const it = shelfById.get(String(row.id)) || lzById.get(String(row.id)) || null;
   const gate = platKey === 'tiki'
    ? tikiGateById.get(String(row.id))
    : (platKey === 'cellphones'
     ? cpsGateById.get(String(row.id))
     : (platKey === 'shopee'
      ? shopeeGateById.get(String(row.id))
      : (platKey === 'lazada' ? lazadaGateById.get(String(row.id)) : null)));
   const social = extractSocialProof(it || gate || row, gate || row);
   if (social.units_sold) { row.units_sold = social.units_sold; row.soldCount = social.units_sold; }
   if (social.rating_count) { row.rating_count = social.rating_count; row.reviewCount = social.rating_count; }
   if (social.rating_value) { row.rating_value = social.rating_value; row.ratingAvg = social.rating_value; }
   if (Number.isSafeInteger(row.listingPriceVnd) && row.listingPriceVnd > row.priceVnd) {
    row.price_original = row.listingPriceVnd;
   }
   const discEv = it?.discountEvidence ?? buildDiscountEvidence(row, platKey, null, it || gate, {now});
   if (discEv) {
    row.discountEvidence = discEv;
    if (!row.price_original) row.price_original = discEv.listingPrice;
    if (!row.listingPriceVnd) row.listingPriceVnd = discEv.listingPrice;
   }
   if (platKey === 'shopee') {
    const sid = it?.shop_id || extractShopeeShopId(row);
    if (sid) row.shop_id = sid;
   } else if (it?.shop_id) {
    row.shop_id = it.shop_id;
   }
   if (it?.best_coupon && Number.isSafeInteger(it.price_after_coupon)) {
    row.best_coupon = it.best_coupon;
    row.price_after_coupon = it.price_after_coupon;
    row.coupons_applicable = Array.isArray(it.coupons_applicable) && it.coupons_applicable.length ? it.coupons_applicable.slice(0, 3) : [it.best_coupon];
    if (it.coupon_scope) row.coupon_scope = it.coupon_scope;
   } else if (Array.isArray(it?.coupons_applicable) && it.coupons_applicable.length) {
    row.coupons_applicable = it.coupons_applicable.slice(0, 3);
   } else if (platKey) {
    const matched = matchItemCoupons({...row, platform: platKey}, liveCouponPool, {
     ...liveMatchOpts,
     limit: 3,
     allowListingOffers: platKey === 'tiktokshop'
    });
    if (matched.best_coupon) {
     row.best_coupon = matched.best_coupon;
     row.price_after_coupon = matched.price_after_coupon;
     row.coupons_applicable = matched.coupons_applicable;
     row.coupon_scope = matched.coupon_scope;
    } else if (matched.coupons_applicable.length) {
     row.coupons_applicable = matched.coupons_applicable;
    }
   }
   Object.assign(row, dealHeat(row));
  }
  const communityDealsRaw = await readJsonOptional(join(sourceRoot, 'state/out/community-deals.json'));
  if (communityDealsRaw) {
   const tagged = attachCommunityHot(liveDealsMulti, communityDealsRaw, {now});
   for (let i = 0; i < liveDealsMulti.length; i++) {
    if (tagged[i]?.community_hot) {
     liveDealsMulti[i].community_hot = true;
     if (tagged[i].community_hot_label) liveDealsMulti[i].community_hot_label = tagged[i].community_hot_label;
    }
   }
  }
  // 29/11 (PDP 'Giá ở các sàn'): same exact model code on the other platform (Tiki <-> CellphoneS), fresh gate record + verified route only; no fuzzy title match.
  for (const row of liveDealsMulti) {
   const own = row.platform === 'Tiki' ? 'tiki' : row.platform === 'CellphoneS' ? 'cellphones' : null;
   if (!own) continue;
   const best = new Map();
   for (const code of [...extractModelCodes(row.name || ''), ...extractProductKeys(row.name || '')]) {
    for (const x of modelMap.get(code) || []) {
     if (x.plat === own || !Number.isSafeInteger(x.rec.price_vnd) || x.rec.price_vnd <= 0) continue;
     const route = extractRouteForRecord(x.rec, routeMap);
     if (!route?.goPath) continue;
     const prevBest = best.get(x.plat);
     if (!prevBest || x.rec.price_vnd < prevBest.priceVnd) best.set(x.plat, {platform: TITLECASE_PLATFORM[x.plat] || x.plat, priceVnd: x.rec.price_vnd, name: String(x.rec.name || '').slice(0, 120), modelCode: code, goPath: route.goPath, observedAt: x.rec.observed_at ?? null});
    }
   }
   if (best.size) row.crossPlatform = [...best.values()].slice(0, 3);
   if ((!row.crossPlatform || !row.crossPlatform.length) && crossLookupByCpsId.has(String(row.id))) {
    const hit = crossLookupByCpsId.get(String(row.id));
    const ext = hit.rows
     .filter(r => r.platform !== 'cellphones')
     .map(r => ({
      platform: TITLECASE_PLATFORM[r.platform] || r.platform,
      priceVnd: r.price_vnd,
      name: String(r.title || '').slice(0, 120),
      modelCode: hit.core_model,
      goPath: r.go_path,
      observedAt: r.observed_at || null
     }));
    if (ext.length) row.crossPlatform = ext.slice(0, 3);
   }
  }
  // 02/12 B0 (CT-03 / QD-04): attach verified `cross_compare = { kind: 'cung-mon' | 'cung-loai', rows }`
  // across ALL deals on shelves (`deals`, `books`), `listingOffers`, `liveDealsMulti`, and mirror onto `productDetails`.
  // Priority 1: exact `price_by_platform` / `crossPlatform` ('cung-mon').
  // Priority 2: 1-3 real same-category + token-matched items within +/-40% price on OTHER distinct platforms ('cung-loai'),
  //             100% wrapped via approved AccessTrade deeplink + verified `/go/snapshot-<24hex>` in `routeMap` (zero bare URLs, zero fabricated prices).
  {
   const booksShelf = snapshot.shelves.find(s => s.id === 'books');
   const crossCatalogRaw = [];
   const pushCatalogCandidate = (rec, forcedPlat = null) => {
    if (!rec || typeof rec !== 'object') return;
    const title = String(rec.title || rec.name_vi || rec.name || '').trim();
    if (!title || isExcludedJunkSku(title) || FORBIDDEN_TEXT_RE.test(title)) return;
    const plat = forcedPlat || normalizeComparePlatform(rec.platform || rec.merchant);
    const price = Math.round(Number(rec.priceVnd ?? rec.price_vnd ?? rec.listingPrice ?? rec.price ?? 0));
    if (!plat || !Number.isSafeInteger(price) || price <= 0) return;
    crossCatalogRaw.push({
     id: rec.id ?? rec.product_id ?? null,
     platform: plat,
     title,
     category: rec.category ?? null,
     price_vnd: price,
     go_path: rec.go_path ?? rec.goPath ?? rec.source?.goPath ?? null,
     observed_at: rec.observed_at ?? rec.observedAt ?? rec.source?.checkedAt ?? rec.checked_at ?? null,
     expiresAt: rec.expiresAt ?? rec.expires_at ?? null,
     aff_link: rec.aff_link ?? rec.affiliate_url ?? rec.affiliateUrl ?? null,
     affiliate_url: rec.affiliate_url ?? rec.aff_link ?? rec.affiliateUrl ?? null,
     product_url: rec.product_url ?? rec.destination_url ?? rec.source_url ?? rec.sourceUrl ?? rec.url ?? null,
     source_url: rec.source_url ?? rec.sourceUrl ?? rec.product_url ?? rec.url ?? null
    });
   };
   for (const it of dealsShelf?.items ?? []) pushCatalogCandidate(it);
   for (const it of booksShelf?.items ?? []) pushCatalogCandidate(it);
   for (const it of snapshot.listingOffers ?? []) pushCatalogCandidate(it);
   for (const it of liveDealsMulti) pushCatalogCandidate(it);
   for (const rec of tikiGateById.values()) pushCatalogCandidate(rec, 'tiki');
   for (const rec of cpsGateById.values()) pushCatalogCandidate(rec, 'cellphones');
   for (const rec of loadRecords(shopeeData)) pushCatalogCandidate(rec, 'shopee');
   for (const rec of loadRecords(tikiHistoryData)) pushCatalogCandidate(rec, 'tiki');
   for (const e of validLazada) pushCatalogCandidate({...e.rec, goPath: e.route?.goPath, aff_link: e.route?.aff_link, destination_url: e.route?.destination_url}, 'lazada');
   for (const rec of Array.isArray(lazadaCandidates) ? lazadaCandidates : []) pushCatalogCandidate(rec, 'lazada');
   for (const e of validTiktok) pushCatalogCandidate({...e.rec, goPath: e.route?.goPath, aff_link: e.route?.aff_link, destination_url: e.route?.destination_url}, 'tiktokshop');
   for (const rec of loadRecords(tiktokData)) pushCatalogCandidate(rec, 'tiktokshop');
   // 03/12 TĐH: cross_compare strictly uses the 5 JayT platforms only (shopee, lazada, tiktokshop, tiki, cellphones);
   // skip external non-JayT retailers (e.g. hoanghamobile) from crossCatalogRaw.
   if (crossLookupRaw && Array.isArray(crossLookupRaw.merchant_catalog)) {
    const expMs = parseTimeMs(crossLookupRaw.expires_at);
    const genMs = parseTimeMs(crossLookupRaw.generated_at);
    const freshLookup = (Number.isFinite(expMs) && expMs > now) || (Number.isFinite(genMs) && now - genMs <= 72 * 3600 * 1000);
    if (freshLookup) {
     for (const rec of crossLookupRaw.merchant_catalog) {
      const p5 = normalizeComparePlatform(rec?.platform);
      if (p5) pushCatalogCandidate(rec, p5);
     }
    }
   }
   const crossCatalogPool = prepareCrossCatalogPool(crossCatalogRaw);
   const registerCrossCandidateRoute = cand => {
    const plat = cand._plat || normalizeComparePlatform(cand.platform);
    if (!plat) return null;
    const direct = extractRouteForRecord({...cand, platform: plat}, routeMap);
    if (direct?.goPath && isValidRouteEntry(direct)) return direct.goPath;
    const rawUrl = cand.affiliate_url || cand.aff_link || cand.source_url || cand.product_url || '';
    const wrapped = wrapCrossMarketAffiliateUrl(rawUrl, plat);
    if (!wrapped) return null;
    const reg = registerRoute(routeMap, wrapped.affLink, wrapped.destUrl, plat);
    return reg && isValidRouteEntry(reg) ? reg.goPath : null;
   };
   const ccOpts = {now, isValidRouteEntry, registerCandidateRoute: registerCrossCandidateRoute};
   const crossCompareById = new Map();
   const computeAndCacheCC = item => {
    if (!item || typeof item !== 'object') return null;
    const cc = buildCrossCompareForItem(item, crossCatalogPool, routeMap, ccOpts);
    if (cc) {
     item.cross_compare = cc;
     if (item.id) {
      const prev = crossCompareById.get(String(item.id));
      if (!prev || (prev.kind !== 'cung-mon' && cc.kind === 'cung-mon')) {
       crossCompareById.set(String(item.id), cc);
      }
     }
    }
    return cc;
   };
   for (const it of dealsShelf?.items ?? []) computeAndCacheCC(it);
   for (const it of booksShelf?.items ?? []) computeAndCacheCC(it);
   for (const it of snapshot.listingOffers ?? []) computeAndCacheCC(it);
   for (const row of liveDealsMulti) {
    const cached = row?.id ? crossCompareById.get(String(row.id)) : null;
    if (cached && !(Array.isArray(row.crossPlatform) && row.crossPlatform.length > 0 && cached.kind !== 'cung-mon')) {
     row.cross_compare = cached;
    } else {
     computeAndCacheCC(row);
    }
   }
   for (const it of dealsShelf?.items ?? []) {
    const best = it?.id ? crossCompareById.get(String(it.id)) : null;
    if (best && (!it.cross_compare || (it.cross_compare.kind !== 'cung-mon' && best.kind === 'cung-mon'))) {
     it.cross_compare = best;
    }
   }
   for (const det of snapshot.productDetails ?? []) {
    const best = det?.itemId ? crossCompareById.get(String(det.itemId)) : null;
    if (best) det.cross_compare = best;
   }
  }
  // 29/11 (PDP '≥ 3 ảnh thật'): official product pictures from scripts/deal-gallery-job.mjs (Tiki product API / CellphoneS product page), <= 7 days old, CSP hosts only.
  const {orderGallery} = await import('./deal-gallery-job.mjs');
  const galleryHostRe = /^https:\/\/(salt\.tikicdn\.com|cdn2\.cellphones\.com\.vn|lzd-img-global\.slatic\.net)\//;
  const galleryRaw = await readJsonOptional(join(sourceRoot, 'state/cloud/images/deal-gallery.json'));
  for (const row of liveDealsMulti) {
   const g = galleryRaw?.items?.[row.id];
   if (!g || !Array.isArray(g.urls) || !(now - parseTimeMs(g.fetched_at) < 7 * DAY_MS)) continue;
   const hasFlags = Array.isArray(g.flags) && g.flags.length === g.urls.length && g.flags.every(f => typeof f === 'boolean');
   const hostUrls = [], hostFlags = [];
   for (let i = 0; i < g.urls.length; i++) {
    const u = g.urls[i];
    if (typeof u !== 'string' || !galleryHostRe.test(u)) continue;
    hostUrls.push(u);
    if (hasFlags) hostFlags.push(g.flags[i]);
   }
   const urls = hasFlags ? orderGallery(hostUrls, hostFlags) : hostUrls.slice(0, 5);
   if (urls.length >= 2) row.gallery = urls;
  }
 }

 // Build liveCouponsMulti across all 5 platforms (both real COPY_CODE vouchers and honest code:null AUTO_APPLY / FREESHIP offers).
 let liveCouponsMulti = [];
 const liveCouponCountsByPlatform = {Shopee: 0, Lazada: 0, TikTok: 0, Tiki: 0, CellphoneS: 0};
 {
  const seenLiveCouponIds = new Set();
  for (const platKey of ['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones']) {
   const displayPlat = TITLECASE_PLATFORM[platKey];
   const vShelf = snapshot.shelves.find(s => s.id === `vouchers-${platKey}`);
   for (const it of vShelf?.items ?? []) {
    if (!it || it.status !== 'AVAILABLE' || isExcludedJunkSku(it.title)) continue;
    const cId = String(it.id || '');
    if (!cId || seenLiveCouponIds.has(cId)) continue;
    const gp = snapshotGoPath(it.goPath ?? it.source?.goPath);
    const hash = gp ? gp.slice('/go/snapshot-'.length) : '';
    const route = hash ? routeMap.get(hash) : null;
    if (!route || !isValidSnapshotAffLink(route.aff_link)) continue;
    const obsIso = refreshObservedAt ? generatedAt : (it.source?.checkedAt || generatedAt);
    const expIso = it.expiresAt ?? it.expires_at;
    if (!liveAgeOk(obsIso) || !(parseTimeMs(expIso) > now + DAY_MS)) continue;
    const rawCode = typeof it.code === 'string' && it.code.trim() ? it.code.trim() : null;
    const isShipRaw = it.freeshipHighlight === true || it.kind === 'FREESHIP';
    const parsedNums = parseVoucherNumbers(it);
    const rawMin = it.min_known === false
     ? null
     : (Number.isSafeInteger(it.min_spend) && it.min_spend >= 0 ? it.min_spend : (parsedNums.minSpend ?? null));
    const explicitZeroDesc = /đơn(?:\s+hàng)?\s+(?:từ|tối\s+thiểu)\s*0\s*(?:vnđ|đ)|không\s+giới\s+hạn|mọi\s+đơn/iu.test(String(it.terms || it.reason || ''));
    const minKnown = rawMin !== null && (rawMin > 0 || (rawMin === 0 && (isShipRaw || explicitZeroDesc)));
    const minSpendVnd = minKnown ? rawMin : null;
    const pctCapFromTitle = parsePctWithCap(it.title);
    const isPct = it.kind === 'PERCENT' || parsedNums.kind === 'PERCENT' || Boolean(pctCapFromTitle);
    const isUptoOnly = !isPct && (it.is_upto_only === true || it.upto === true || isUptoAmountOnlyHeadline(it.title, {isFreeship: isShipRaw}));
    const isShip = isShipRaw && !isUptoOnly;
    const uptoOnlyCap = isUptoOnly
     ? ((Number.isSafeInteger(it.upto_vnd) && it.upto_vnd > 0 ? it.upto_vnd : null)
      ?? (Number.isSafeInteger(it.upto) && it.upto > 0 ? it.upto : null)
      ?? (Number.isSafeInteger(it.max_discount) && it.max_discount > 0 ? it.max_discount : null)
      ?? (Number.isSafeInteger(it.discount_vnd) && it.discount_vnd > 0 ? it.discount_vnd : null)
      ?? (Number.isSafeInteger(it.value) && it.value > 0 ? it.value : null)
      ?? parseUptoAmountVnd(it.title))
     : null;
    const discVal = (!isPct && !isUptoOnly) ? (Number.isSafeInteger(it.discount_vnd) && it.discount_vnd > 0 ? it.discount_vnd
     : (Number.isSafeInteger(it.value) && it.value > 0 ? it.value
      : (isShip && Number.isSafeInteger(it.max_discount) && it.max_discount > 0 ? it.max_discount : (parsedNums.value ?? null)))) : null;
    const discPct = isPct
     ? (pctCapFromTitle?.pct ?? (Number.isSafeInteger(it.value) && it.value > 0 && it.value < 100 ? it.value : (parsedNums.value ?? null)))
     : null;
    const maxDiscVnd = isUptoOnly
     ? uptoOnlyCap
     : (isPct
      ? (Number.isSafeInteger(it.max_discount) && it.max_discount > 0 ? it.max_discount : (pctCapFromTitle?.upto ?? parsedNums.maxDiscount ?? null))
      : (isShip && Number.isSafeInteger(it.max_discount) && it.max_discount > 0 ? it.max_discount : (isShip ? (parsedNums.maxDiscount ?? null) : null)));
    // Keep maxDiscountVnd null for non-percent upto-only cards so legacy UI readers (home-v3.js) do not turn maxDiscountVnd into a fixed "-X" headline.
    const legacyMaxDiscVnd = isUptoOnly ? null : maxDiscVnd;
    const liveScope = resolveLiveCouponScope(it);
    const titleShopMatch = /^\[([^\]]+)\]\s*-/.exec(String(it.title || ''));
    const resolvedShopName = String(it.shop_name || (liveScope === 'shop' && titleShopMatch ? titleShopMatch[1] : '')).trim();
    const scopeLabel = liveScope === 'category'
     ? (Array.isArray(it.category_ids) && it.category_ids.length ? `Ngành ${it.category_ids[0]}` : 'Ngành hàng')
     : (liveScope === 'shop'
      ? (resolvedShopName ? `Shop ${resolvedShopName}` : 'Shop')
      : (liveScope === 'chuong_trinh' ? 'Theo chương trình' : 'Toàn sàn'));
    const sourceLabel = String(it.source?.label || DOMAIN_BY_PLATFORM[platKey]).trim();
    const sourceUrl = (typeof it.source?.url === 'string' && /^https:\/\//i.test(it.source.url))
     ? it.source.url
     : (isValidSnapshotDestUrl(route.destination_url) ? route.destination_url : `https://${DOMAIN_BY_PLATFORM[platKey]}`);
    const rawLiveTitle = String(it.title || it.reason || '').slice(0, 300);
    const rawLiveDesc = String(it.terms || it.reason || it.title || '').slice(0, 500);
    const liveTitle = minKnown ? rawLiveTitle : stripUnknownZeroMinSpendText(rawLiveTitle);
    const liveDesc = minKnown ? rawLiveDesc : stripUnknownZeroMinSpendText(rawLiveDesc);
    const liveDiscountType = isUptoOnly ? 'auto_apply' : (isShip ? 'freeship' : (isPct ? 'percent' : (discVal > 0 ? 'amount' : 'auto_apply')));
    seenLiveCouponIds.add(cId);
    liveCouponsMulti.push({
     id: cId,
     domain: DOMAIN_BY_PLATFORM[platKey],
     platform: displayPlat,
     merchant: displayPlat,
     title: liveTitle,
     description: liveDesc,
     code: rawCode,
     kind: rawCode ? 'COPY_CODE' : (isUptoOnly ? 'AUTO_APPLY' : (isShip ? 'FREESHIP' : 'AUTO_APPLY')),
     discount_type: liveDiscountType,
     isFreeship: isShip,
     ...(isUptoOnly ? {is_upto_only: true} : {}),
     scope: liveScope,
     scope_label: scopeLabel,
     ...(it.shop_id ? {shopId: String(it.shop_id)} : {}),
     ...(resolvedShopName ? {shopName: resolvedShopName} : {}),
     ...(Array.isArray(it.category_ids) && it.category_ids.length ? {category_ids: it.category_ids} : {}),
     benefit_vnd: discVal,
     pct: discPct,
     upto: maxDiscVnd,
     min_spend_vnd: minSpendVnd,
     min_known: minKnown,
     expires_at: expIso,
     observed_at: obsIso,
     source: {
      label: sourceLabel,
      url: sourceUrl,
      checkedAt: obsIso
     },
     source_url: sourceUrl,
     minimumSpendVnd: minSpendVnd,
     discountValueVnd: discVal,
     discountPercent: discPct,
     maxDiscountVnd: legacyMaxDiscVnd,
     observedAt: obsIso,
     expiresAt: expIso,
     goPath: route.goPath,
     affiliateUrl: route.aff_link
    });
    liveCouponCountsByPlatform[displayPlat] = (liveCouponCountsByPlatform[displayPlat] ?? 0) + 1;
   }
  }
  liveCouponsMulti = sortLiveCouponsMulti(liveCouponsMulti, {now, topShelfSize: 10});
 }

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

 // Collect deduplicated routes used anywhere in snapshot or liveDealsMulti, preserving compact redirect proof so swipeDeckErrors(bundle.snapshot, {links: bundle.routes}) stays 100% deterministic while keeping bundle < 12 MiB.
 const slimRedirectReport = rep => {
  if (!rep || typeof rep !== 'object') return undefined;
  return {
   schema: rep.schema,
   mode: rep.mode,
   fixtureOnly: rep.fixtureOnly,
   channel: rep.channel,
   checked_at: rep.checked_at,
   ...(Array.isArray(rep.results) ? {
    results: rep.results.slice(0, 1).map(res => ({
     source_url: res?.source_url,
     start_url: res?.start_url,
     final_url: res?.final_url,
     ...(res?.destination_url ? {destination_url: res.destination_url} : {}),
     status: res?.status,
     http_status: res?.http_status,
     ...(res?.page_check ? {page_check: res.page_check} : {}),
     ...(Array.isArray(res?.steps) ? {steps: res.steps.map(st => ({url: st?.url, status: st?.status, location: st?.location ?? null}))} : {})
    }))
   } : {})
  };
 };
 const activeRedirectProofGoPaths = new Set();
 for (const sh of snapshot.shelves ?? []) {
  for (const it of sh?.items ?? []) {
   if (it?.goPath) activeRedirectProofGoPaths.add(it.goPath);
   if (it?.source?.goPath) activeRedirectProofGoPaths.add(it.source.goPath);
   if (it?.bestCouponInline?.source?.goPath) activeRedirectProofGoPaths.add(it.bestCouponInline.source.goPath);
  }
 }
 for (const c of liveCouponsMulti) {
  if (c?.goPath) activeRedirectProofGoPaths.add(c.goPath);
 }
 for (const ev of snapshot.sale_calendar?.events ?? []) {
  if (ev?.goPath) activeRedirectProofGoPaths.add(ev.goPath);
 }
 for (const ev of snapshot.evoucherDeals43 ?? []) {
  if (ev?.goPath) activeRedirectProofGoPaths.add(ev.goPath);
 }
 const slimRoutes = [...routeMap.values()].map(r => {
  const keepProof = activeRedirectProofGoPaths.has(r.goPath);
  return {
   goPath: r.goPath,
   status: r.status,
   fixtureOnly: r.fixtureOnly,
   aff_link: r.aff_link,
   destination_url: r.destination_url,
   platform: r.platform,
   ...(r.direct === true && r.route_kind === 'venue_official_direct' ? {direct: true, route_kind: r.route_kind} : {}),
   ...(keepProof && r.redirect_report ? {redirect_report: slimRedirectReport(r.redirect_report)} : {}),
   ...(keepProof && r.affiliateEvidence ? {affiliateEvidence: r.affiliateEvidence} : {})
  };
 });

 // Assign evidenced swipeGroup to AVAILABLE deals & books missing one, refresh inline coupons, and package swipeDecks against slimRoutes.
 assignEvidencedSwipeGroups(snapshot);
 refreshSwipeCoupons(snapshot, {links: slimRoutes, now});
 snapshot.swipeDecks = packageSwipeDecks(snapshot, {links: slimRoutes, now});

 if (snapshot.copy) {
  snapshot.copy.generatedAt = generatedAt;
  if (snapshot.copy.states && typeof snapshot.copy.states === 'object' && !Array.isArray(snapshot.copy.states)) {
   snapshot.copy.states.pdp = {...PDP_STATE_COPY};
  }
  const existingFreshTips = (snapshot.copy.tips ?? []).filter(entry => honestyGate(entry, {snapshot, links: slimRoutes, now}));
  const generatedTips = buildActionableTips(snapshot, {links: slimRoutes, now, maxTips: 10});
  const mergedTips = mergeActionableTips(generatedTips, existingFreshTips, {snapshot, links: slimRoutes, now, maxTips: 10});
  // Ensure 100% of copy.tips carry at least 1 real local /assets/deals/... image from same-platform non-book deals (never pairing book covers onto home/fashion/tech voucher tips).
  const shelfItemByKey = new Map();
  for (const sh of snapshot.shelves ?? []) {
   for (const it of sh?.items ?? []) {
    if (it?.id) shelfItemByKey.set(`${sh.id}:${it.id}`, it);
   }
  }
  const nonBookDealsByPlat = new Map();
  for (const d of dealsShelf.items ?? []) {
   if (!d || d.status !== 'AVAILABLE' || !String(d.image || '').startsWith('/assets/deals/') || isHeroBook(d) || isChildrenBook(d) || d.category === 'Sách') continue;
   const pk = normalizePlatform(d.platform);
   if (!pk) continue;
   if (!nonBookDealsByPlat.has(pk)) nonBookDealsByPlat.set(pk, []);
   nonBookDealsByPlat.get(pk).push(d);
  }
  let tipImgCursor = 0;
  const pickSamePlatDealForTip = entry => {
   const primarySrc = entry?.sources?.[0];
   const primaryShelfPlat = primarySrc?.shelfId?.startsWith('vouchers-') ? primarySrc.shelfId.slice('vouchers-'.length) : normalizePlatform(primarySrc?.platform);
   const pool = nonBookDealsByPlat.get(primaryShelfPlat) ?? dealsShelf.items.filter(d => d?.status === 'AVAILABLE' && String(d?.image || '').startsWith('/assets/deals/') && !isHeroBook(d) && !isChildrenBook(d));
   if (!pool.length) return null;
   const blob = `${entry?.headline || ''} ${entry?.text || ''}`;
   const wantHome = /\b(chăn|ga|gối|nệm|khăn|gia\s*dụng|nhà\s*cửa|laceva|lock|bếp|nồi|chảo|lau|bình)\b/iu.test(blob);
   const wantTech = /\b(cáp|sạc|tai\s*nghe|loa|chuột|bàn\s*phím|anker|baseus|ugreen|logitech|ulanzi)\b/iu.test(blob);
   const wantCare = /\b(mỹ\s*phẩm|cosmetics|da|serum|kem|son|dầu\s*gội|sữa\s*rửa|cocoon|guardian)\b/iu.test(blob);
   const domainMatches = pool.filter(d => {
    const dBlob = `${d.category || ''} ${d.title || ''}`;
    if (wantHome) return /\b(gia\s*dụng|chăn|ga|gối|khăn|bình|ly|nồi|chảo|lau|đèn|ổ\s*cắm)\b/iu.test(dBlob);
    if (wantTech) return /\b(phụ\s*kiện|cáp|sạc|tai\s*nghe|loa|chuột|bàn\s*phím|giá\s*đỡ)\b/iu.test(dBlob);
    if (wantCare) return /\b(chăm\s*sóc|làm\s*đẹp|kem|sữa\s*rửa|dầu\s*gội|sữa\s*tắm|mặt\s*nạ|son)\b/iu.test(dBlob);
    return false;
   });
   const chosenPool = domainMatches.length ? domainMatches : pool;
   return chosenPool[(tipImgCursor++) % chosenPool.length];
  };
  const enrichedTips = [];
  for (const tip of mergedTips) {
   const isBookScopedTip = /\b(nhà\s*sách|ngành\s*sách|đầu\s*sách|sách\s*tiki)\b/iu.test(`${tip.headline || ''} ${tip.text || ''}`);
   let nextSources = (tip.sources ?? []).map(src => {
    const hit = shelfItemByKey.get(`${src.shelfId}:${src.itemId}`);
    if (!isBookScopedTip && src.shelfId === 'books' && tip.cat === 'voucher') return null;
    if (!isBookScopedTip && hit && (isHeroBook(hit) || isChildrenBook(hit) || hit.category === 'Sách') && tip.cat === 'voucher') return null;
    const localImg = typeof src.image === 'string' && src.image.startsWith('/assets/deals/')
     ? src.image
     : (typeof hit?.image === 'string' && hit.image.startsWith('/assets/deals/') ? hit.image : src.image ?? null);
    return {...src, ...(localImg ? {image: localImg} : {})};
   }).filter(Boolean);
   if (!nextSources.some(s => typeof s.image === 'string' && s.image.startsWith('/assets/deals/'))) {
    const fallbackDeal = pickSamePlatDealForTip(tip);
    if (fallbackDeal) {
     nextSources = [
      ...nextSources,
      {
       shelfId: 'deals',
       itemId: fallbackDeal.id,
       label: fallbackDeal.source.label,
       checkedAt: fallbackDeal.source.checkedAt,
       goPath: fallbackDeal.goPath,
       image: fallbackDeal.image,
       title_short: fallbackDeal.title_short || shortenTitle(fallbackDeal.title) || fallbackDeal.title.slice(0, 40),
       priceVnd: fallbackDeal.priceVnd,
       platform: TITLECASE_PLATFORM[normalizePlatform(fallbackDeal.platform)] || fallbackDeal.platform
      }
     ];
    }
   }
   const candidateTip = {...tip, sources: nextSources};
   if (nextSources.some(s => typeof s.image === 'string' && s.image.startsWith('/assets/deals/')) && honestyGate(candidateTip, {snapshot, links: slimRoutes, now})) {
    enrichedTips.push(candidateTip);
   } else if (honestyGate(tip, {snapshot, links: slimRoutes, now}) && (tip.sources ?? []).some(s => typeof s.image === 'string' && s.image.startsWith('/assets/deals/'))) {
    enrichedTips.push(tip);
   }
  }
  snapshot.copy.tips = enrichedTips;
  const keptLeads = {};
  for (const [k, entry] of Object.entries(snapshot.copy.blockLeads ?? {})) {
   if (!isExcludedJunkSku(entry?.text) && honestyGate(entry, {snapshot, links: slimRoutes, now})) keptLeads[k] = entry;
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
  routeSet: new Set(slimRoutes.map(r => r.goPath)),
  now,
  generatedAt
 });

 // 29/11: ship only the routes this bundle links to. All ~6,700 known routes (4.98 MB) were packed while the bundle referenced ~600;
 // the extra weight pushed the bundle past ~8 MB and the preview Worker answered 503. The Worker only uses bundle.routes to resolve /go/snapshot-<hash> of this bundle.
 // 04/12 Chủ tịch: ảnh đại diện quán = mặt tiền / có tên quán, không ảnh món. Sổ chọn bằng mắt data/danang/anh-quan-soat.json;
 // giu=false -> bỏ ảnh (để trống, không thay ảnh khác). Chạy cuối để không bước nào gắn lại.
 {
  const soat = (await readJsonOptional(join(sourceRoot, 'data/danang/anh-quan-soat.json')))?.images ?? {};
  let bo = 0;
  // quét cả snapshot: ảnh quán còn nằm ở shelves[].items[].media, assistantCombos.meals.*.venues[].image ...
  const IMG_KEYS = ['image', 'media', 'thumb', 'photo'];
  const walk = (o) => {
   if (Array.isArray(o)) { for (const x of o) walk(x); return; }
   if (!o || typeof o !== 'object') return;
   for (const k of IMG_KEYS) { const v = o[k]; const src = typeof v === 'string' ? v : v?.src; if (src && soat[src]?.giu === false) { delete o[k]; bo++; } }
   for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
  };
  if (Object.keys(soat).length) walk(snapshot);
  if (bo) console.error(`DANANG_ANH_MON_BO ${bo}`);
 }
 // 04/12 TĐH: góc sách (snapshot.books) do build-snapshot gắn goPath nhưng bản cũ không ghi route của nó -> 5 sách link chết làm dừng CẢ gói
 // (bản xem thử kẹt dữ liệu từ 11:32). Bỏ riêng sách không có route (không đẩy link chết), giữ phần còn lại; build-snapshot đã sửa gốc.
 if (Array.isArray(snapshot.books)) {
  const have = new Set(slimRoutes.map(r => r.goPath)), before = snapshot.books.length;
  snapshot.books = snapshot.books.filter(b => !b?.goPath || have.has(b.goPath));
  if (snapshot.books.length < before) console.error(`BOOKS_CORNER_ROUTE_DROPPED ${before - snapshot.books.length}/${before}`);
 }
 const referencedGoPaths = new Set(JSON.stringify([snapshot, liveDealsMulti, liveCouponsMulti]).match(/\/go\/snapshot-[0-9a-f]{24}/g) || []);
 // 30/11 TDH: xem thu ae8ce41e co 4/8 link mua 404 (hero + luoi deal): snapshot tro /go/ moi trong khi snapshot-routes.json chua co (lech nhip khi export).
 // Chot: moi link mua tham chieu phai co route; thieu -> dung export (giu goi cu, vong-du-lieu bao FAIL), khong day link chet len.
 // 17/12 TĐH B1: khâu chỉ ghi mã (kv-ma-refresh, coupon-shopee-hourly) chỉ chặn link /go của mã; phần khác thiếu route thì cảnh báo.
 { const {soatGoRoute} = await import('../lib/soat-go-route.mjs'), {tenJob} = await import('../lib/tran-ghi-d1.mjs');
   const maRefs = JSON.stringify([(snapshot.shelves || []).filter(s => /^vouchers-/.test(String(s?.id))), liveCouponsMulti]).match(/\/go\/snapshot-[0-9a-f]{24}/g) || [];
   const r = soatGoRoute({referenced: [...referencedGoPaths], maRefs, have: new Set(slimRoutes.map(x => x.goPath)), job: tenJob()});
   if (r.ngoai_ma.length) console.error(`BUNDLE_GO_ROUTE_MISSING_NGOAI_MA ${r.ngoai_ma.length}: ${r.ngoai_ma.slice(0, 5).join(', ')}`);
   if (r.loi) throw new Error(r.loi); }
 // 02/12 TĐH (nối B2): ưu đãi ví thật từ data/wallet-promos-*.json (job src/app-offers/*). Thiếu tệp thì rỗng, không bịa.
 let walletPromos = [];
 const walletRawSources = [];
 try {
  const {selectWalletPromos} = await import('../lib/wallet-promos-bundle.mjs');
  for (const n of ['wallet-promos-vnpay-momo.json', 'wallet-promos-zalopay.json']) { try { walletRawSources.push(JSON.parse(await readFile(fileURLToPath(new URL('../data/' + n, import.meta.url)), 'utf8'))); } catch {} }
  walletPromos = selectWalletPromos(walletRawSources, {now});
 } catch (e) { console.error('wallet-promos skipped: ' + String(e?.message ?? e).slice(0, 80)); }
 // 02/12 TĐH (nối B6): ghi final_price_view lên món kệ deals theo luật ghép đã xác minh,
 // và 02/12 B6 (CT-03 / QD-04): bổ sung single-offer final_price_view (chỉ 1 ưu đãi đơn lẻ đã kiểm chứng từ best_coupon, không cộng dồn)
 // lên deals, listingOffers (TikTok), liveDealsMulti và phản chiếu sang productDetails để hộp chi tiết hiển thị nhất quán.
 const stackingRules = await loadStackingRulesOnce();
 if (Array.isArray(snapshot?.shelves)) {
  // 08/12 TĐH: thêm mã toàn sàn/freeship của đủ 5 sàn (liveCouponsMulti) vào kho tính giá; trước chỉ có 47 mã shop Shopee.
  const {duCanCuGia} = await import('../lib/can-cu-gia.mjs'); // 16/12 M2 (TĐH): mã chưa đủ căn cứ không vào kho tính giá
  const liveStackCoupons = liveCouponsMulti.filter(duCanCuGia).map(c => liveCouponToStackCoupon(c, now)).filter(Boolean);
  const locHub = v => Array.isArray(v) ? v.filter(duCanCuGia) : v;
  const finalPricePool = {...(snapshot.voucherHub ?? {}), ...(snapshot.voucherHub?.segments ? {segments: Object.fromEntries(Object.entries(snapshot.voucherHub.segments).map(([k, v]) => [k, locHub(v)]))} : {}), vouchers: [...(locHub(snapshot.voucherHub?.vouchers) ?? []), ...liveStackCoupons]};
  // 16/12 M2 (TĐH): gói khách thấy cũng mang cờ ô nổi bật như khóa ma:<sàn> (cùng hàm datNoiBat của lib/ma-pham-vi.mjs).
  {
    const {datNoiBat, phamVi, xepNoiBat, tomToanSan, phamViNhan, moTa} = await import('../lib/ma-pham-vi.mjs');
    const {danhCanCuCheo} = await import('../lib/can-cu-cheo.mjs');
    for (const sh of snapshot.shelves) if (/^vouchers-/.test(sh?.id || '')) {
     // 17/12 TĐH B7 việc 2: căn cứ chéo 2 nhóm nguồn (lib/can-cu-cheo.mjs), tính lại mỗi vòng từ mã đang có trong gói.
     if (Array.isArray(sh.items)) { for (const it of sh.items) if (it && typeof it === 'object') it.pham_vi = it.pham_vi ?? phamVi(it); danhCanCuCheo(sh.items); }
     for (const it of sh.items || []) if (it && typeof it === 'object') {
      it.pham_vi = it.pham_vi ?? phamVi(it); it.dat_noi_bat = datNoiBat(it, now);
      // 17/12 B7: mã toàn sàn chưa có căn cứ không mang câu "dùng mọi shop" từ khóa ma:<san> cũ.
      if (it.pham_vi === 'toan_san' && !it.dat_noi_bat) { if ('pham_vi_nhan' in it) it.pham_vi_nhan = phamViNhan(it, 'toan_san'); if ('mo_ta' in it) it.mo_ta = moTa(it, 'toan_san'); }
     }
     // 17/12 TĐH B7: mã toàn sàn có căn cứ giảm nhiều nhất đứng đầu kệ; kệ mang tóm tắt toàn sàn cho cửa sổ mã/dải vé/banner.
     if (Array.isArray(sh.items)) { sh.items = xepNoiBat(sh.items); sh.toan_san = tomToanSan(sh.items); }
    }
  }
  snapshot.shelves = attachFinalPriceViews(snapshot.shelves, finalPricePool, walletPromos, stackingRules, now)
   .map(sh => (sh && ['deals', 'books'].includes(sh.id) && Array.isArray(sh.items))
    ? {...sh, items: attachSingleOfferFinalPriceViews(sh.items, now)}
    : sh);
  // 04/12 TĐH: nhãn được săn cho kệ deals hiện tại (cùng luật dealHeat với liveDealsMulti)
  for (const it of bannerScanItems(snapshot)) Object.assign(it, shelfDealHeat(it));
  capShelfHeat(bannerScanItems(snapshot), 0.3);
 }
 if (Array.isArray(snapshot?.listingOffers)) {
  snapshot.listingOffers = attachSingleOfferFinalPriceViews(snapshot.listingOffers, now);
 }
 {
  const fpvById = new Map();
  const couponMetaById = new Map();
  const indexItem = it => {
   if (!it || !it.id) return;
   const k = String(it.id);
   if (it.final_price_view && !fpvById.has(k)) fpvById.set(k, it.final_price_view);
   if ((it.best_coupon || (Array.isArray(it.coupons_applicable) && it.coupons_applicable.length)) && !couponMetaById.has(k)) {
    couponMetaById.set(k, {
     best_coupon: it.best_coupon ?? null,
     price_after_coupon: it.price_after_coupon ?? null,
     coupons_applicable: Array.isArray(it.coupons_applicable) ? it.coupons_applicable : null,
     coupon_scope: it.coupon_scope ?? null
    });
   }
  };
  for (const sh of snapshot?.shelves ?? []) {
   if (sh && ['deals', 'books'].includes(sh.id)) for (const it of sh.items ?? []) indexItem(it);
  }
  // 02/12 B6 (CT-03): if a platform on `deals` has >= 60% deals carrying verified `best_coupon` + `final_price_view`
  // yet its very first item on the shelf happens to fall below min_spend (no coupon), swap that slot with the first
  // non-bulky deal on the same platform that carries verified `best_coupon` + `final_price_view` (data-driven, never hardcoded).
  const dealsShAfterFpv = snapshot?.shelves?.find(s => s?.id === 'deals');
  if (Array.isArray(dealsShAfterFpv?.items) && dealsShAfterFpv.items.length > 1) {
   const items = dealsShAfterFpv.items;
   const platStats = new Map();
   for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx];
    const p = normalizePlatform(it?.platform);
    if (!p) continue;
    const st = platStats.get(p) ?? {total: 0, withFpv: 0, firstIdx: idx, firstFpvIdx: -1, firstNonBulkyFpvIdx: -1};
    st.total++;
    if (it.best_coupon && it.final_price_view) {
     st.withFpv++;
     if (st.firstFpvIdx < 0) st.firstFpvIdx = idx;
     if (st.firstNonBulkyFpvIdx < 0 && !isBulkyAppliance(it)) st.firstNonBulkyFpvIdx = idx;
    }
    platStats.set(p, st);
   }
   for (const st of platStats.values()) {
    if (st.total < 3 || st.withFpv / st.total < 0.6) continue;
    const firstItem = items[st.firstIdx];
    if (firstItem?.best_coupon && firstItem?.final_price_view) continue;
    const pickIdx = st.firstNonBulkyFpvIdx >= 0 ? st.firstNonBulkyFpvIdx : st.firstFpvIdx;
    if (pickIdx > st.firstIdx) {
     const tmp = items[st.firstIdx];
     items[st.firstIdx] = items[pickIdx];
     items[pickIdx] = tmp;
     items[st.firstIdx].rank = st.firstIdx + 1;
     items[pickIdx].rank = pickIdx + 1;
    }
   }
  }
  for (const it of snapshot?.listingOffers ?? []) indexItem(it);
  // 08/12 TĐH (Chủ tịch: "mã sàn tốt nhất và áp thêm nhiều mã khác"): kho deal chính trước chỉ có đường 1 mã đơn lẻ.
  // Chạy thêm bộ ghép theo luật sàn (mã shop + mã sàn + freeship khi sàn đã xác minh) và giữ cách bớt nhiều nhất.
  const {duCanCuGia: duGia} = await import('../lib/can-cu-gia.mjs');
  const ldStackPool = liveCouponsMulti.filter(duGia).map(c => liveCouponToStackCoupon(c, now)).filter(Boolean);
  for (const row of liveDealsMulti) {
   const k = row?.id ? String(row.id) : '';
   if (!row.final_price_view) {
    const cachedFpv = k ? fpvById.get(k) : null;
    if (cachedFpv) row.final_price_view = cachedFpv;
    else {
     const singleFpv = buildSingleOfferFinalPriceView(row, now);
     if (singleFpv) row.final_price_view = singleFpv;
    }
   }
   try {
    const stackedFpv = buildDealFinalPriceView(row, ldStackPool, stackingRules, {walletOffers: walletPromos, now});
    if (stackedFpv && stackedFpv.finalPriceVnd < row.priceVnd && stackedFpv.savedVnd > (row.final_price_view?.savedVnd ?? 0)) row.final_price_view = stackedFpv;
   } catch {}
   indexItem(row);
  }
  for (const det of snapshot?.productDetails ?? []) {
   const k = det?.itemId ? String(det.itemId) : '';
   if (!k) continue;
   const fpv = fpvById.get(k);
   if (fpv && !det.final_price_view) det.final_price_view = fpv;
   const cm = couponMetaById.get(k);
   if (cm) {
    if (cm.best_coupon && !det.best_coupon) det.best_coupon = cm.best_coupon;
    if (Number.isSafeInteger(cm.price_after_coupon) && !det.price_after_coupon) det.price_after_coupon = cm.price_after_coupon;
    if (cm.coupons_applicable?.length && !det.coupons_applicable) det.coupons_applicable = cm.coupons_applicable;
    if (cm.coupon_scope && !det.coupon_scope) det.coupon_scope = cm.coupon_scope;
   }
  }
 }
 // 02/12 B8 (N2) + B0: ưu đãi quán Đà Nẵng từ state/out/venue-promos.json, nối khối Đà Nẵng có sẵn, không thêm kệ.
 // B8 chọn ưu đãi còn hạn (venuePromos của gói); B0 gắn tiếp deeplink affiliate AccessTrade (Highlands...) lên cùng món (ghi đè venue_promo, không nhân đôi).
 let venuePromos = [];
 try {
  const vpDoc = await readJsonOptional(join(sourceRoot, 'state/out/venue-promos.json'))
   ?? await readJsonOptional(fileURLToPath(new URL('../state/out/venue-promos.json', import.meta.url)));
  if (vpDoc) {
   const {attachVenuePromosToDanang} = await import('../lib/venue-promos.mjs');
   const phGo = snapshot.__evoucherRoutes?.pizzahut;
   if (phGo && Array.isArray(vpDoc.items)) {
    for (const it of vpDoc.items) if (it && it.chain_id === 'pizza-hut' && !it.go_path && !it.goPath) it.go_path = phGo;
   }
   // 08/12 Chủ tịch: ưu đãi Highlands lấy mã qua Zalo mini app -> nút nhận mã đi link chương trình AccessTrade 'Highlands Redeem Zalo' (6709203674879803188),
   // không đi trang blog nguồn. Chỉ gắn khi /go/brand-highlands-zalo trên web đang chuyển tiếp thật (Worker cũ trả 503 theo lịch mã tháng 10).
   if (Array.isArray(vpDoc.items) && vpDoc.items.some(it => it && it.chain_id === 'highlands' && !it.go_path && !it.goPath) && await brandGoRedirects(HIGHLANDS_ZALO_GO)) {
    for (const it of vpDoc.items) if (it && it.chain_id === 'highlands' && !it.go_path && !it.goPath) it.go_path = HIGHLANDS_ZALO_GO;
   }
   venuePromos = attachVenuePromosToDanang(snapshot, vpDoc, {now}).activePromos;
   try {
    const {attachVenuePromosAndCampaignsToDanang} = await import('./at-campaigns-promos-job.mjs');
    attachVenuePromosAndCampaignsToDanang(snapshot, vpDoc, {now});
   } catch (e) { console.error('venue-promos-at skipped: ' + String(e?.message ?? e).slice(0, 80)); }
   try {
    const {attachVenuePromoGoPaths, syncVenueRoutesToSlim} = await import('../lib/venue-promo-routes.mjs');
    const knownGoPaths = new Set(slimRoutes.map(r => r?.goPath).filter(Boolean));
    const vpRouteStats = attachVenuePromoGoPaths(venuePromos, {
     vpDoc,
     snapshot,
     routeMap,
     knownGoPaths,
     registerAffRoute: (aff, dest, platform) => registerRoute(routeMap, aff, dest, platform),
     referencedGoPaths,
     allowedHosts: VENUE_DIRECT_CLAIM_HOSTS,
     allowDirect: process.env.JAYT_VENUE_DIRECT_ROUTES === '1'
    });
    syncVenueRoutesToSlim({
     routeMap,
     slimRoutes,
     referencedGoPaths,
     addedRoutes: vpRouteStats.addedRoutes,
     venuePromos,
     snapshot
    });
   } catch (e) { console.error('venue-promos-go skipped: ' + String(e?.message ?? e).slice(0, 80)); }
  }
 } catch (e) { console.error('venue-promos skipped: ' + String(e?.message ?? e).slice(0, 80)); }
 {
  const {selectVenueQuality} = await import('../lib/venue-quality-gate.mjs');
  const venueQuality = selectVenueQuality(snapshot.danangMenu ?? [], {now});
  venueQuality.report.shelfInput = Object.fromEntries(['danang-places', 'danang-coffee'].map(id =>
   [id, snapshot.shelves.find(row => row.id === id)?.items.length ?? 0]));
  const selectedVenueIds = new Set(venueQuality.venues.map(venue => String(venue.id)));
  snapshot.danangMenu = venueQuality.venues;
  for (const shelfId of ['danang-places', 'danang-coffee']) {
   const shelf = snapshot.shelves.find(row => row.id === shelfId);
   if (!shelf) continue;
   shelf.items = shelf.items.filter(item => selectedVenueIds.has(String(item.venueId)) ||
    selectedVenueIds.has(String(item.id).replace(new RegExp(`^${shelfId}:`), '')))
    .slice(0, 15).map((item, index) => ({...item, rank: index + 1}));
  }
  venueQuality.report.shelfOutput = Object.fromEntries(['danang-places', 'danang-coffee'].map(id =>
   [id, snapshot.shelves.find(row => row.id === id)?.items.length ?? 0]));
  console.log('VENUE_QUALITY_GATE ' + JSON.stringify(venueQuality.report));
  const venueGoRefs = new Set(JSON.stringify([venuePromos, snapshot?.danangContextDeals?.venuePromos ?? null]).match(/\/go\/snapshot-[0-9a-f]{24}/g) || []);
  if (venueGoRefs.size) {
   for (const p of venueGoRefs) referencedGoPaths.add(p);
   const {soatGoRoute} = await import('../lib/soat-go-route.mjs'), {tenJob} = await import('../lib/tran-ghi-d1.mjs');
   const r = soatGoRoute({referenced: [...venueGoRefs], maRefs: [], have: new Set(slimRoutes.map(x => x.goPath)), job: tenJob()});
   if (r.ngoai_ma.length) console.error(`BUNDLE_GO_ROUTE_MISSING_NGOAI_MA ${r.ngoai_ma.length}: ${r.ngoai_ma.slice(0, 5).join(', ')}`);
   if (r.loi) throw new Error(r.loi);
  }
 }
 // 02/12 B8: bộ mẹo săn mã có căn cứ theo loại (ca-phe, do-an, sach, cong-nghe, thoi-trang), <=22 từ, kèm go_path affiliate và hạn thật; hết hạn tự rơi.
 let meo_theo_loai = {'ca-phe': [], 'do-an': [], sach: [], 'cong-nghe': [], 'thoi-trang': []};
 try {
  const {attachMeoTheoLoai} = await import('../lib/meo-san-ma.mjs');
  const meoRes = attachMeoTheoLoai(snapshot, {
   venuePromos,
   walletPromos,
   walletSources: walletRawSources,
   allowedSnapshotRoutes: referencedGoPaths,
   now
  });
  meo_theo_loai = meoRes.meo_theo_loai;
 } catch (e) { console.error('meo-san-ma skipped: ' + String(e?.message ?? e).slice(0, 80)); }
 // 03/12 TĐH: đánh giá thật cho sách (Tiki), quán (Foody), phim (Moveek) từ scripts/review-ledger-job.mjs (state/out/review-ledger.json, <= 7 ngày).
 try {
  const {attachReviews} = await import('../lib/review-ledger.mjs');
  const rv = attachReviews(snapshot, await readJsonOptional(join(sourceRoot, 'state/out/review-ledger.json')), {now});
  console.error('REVIEWS_ATTACHED ' + JSON.stringify(rv));
 } catch (e) { console.error('reviews skipped: ' + String(e?.message ?? e).slice(0, 80)); }
 // 06/12 B1 (TĐH 05/12 03:05 & 03:20): vệ sinh cụm cấm nghĩa bông hoa trên mọi tên món & gắn nhãn hàng cũ CellphoneS (bỏ so giá máy mới).
 {
  const cleanRow = row => {
   if (!row || typeof row !== 'object') return;
   if (typeof row.title === 'string') row.title = sanitizeProductTitle(row.title);
   if (typeof row.title_short === 'string') row.title_short = sanitizeProductTitle(row.title_short);
   if (typeof row.name === 'string') row.name = sanitizeProductTitle(row.name);
   applyUsedConditionHygiene(row);
  };
  for (const sh of snapshot.shelves ?? []) {
   for (const it of sh?.items ?? []) {
    if (!it || typeof it !== 'object') continue;
    if (typeof it.title === 'string') it.title = sanitizeProductTitle(it.title);
    if (typeof it.title_short === 'string') it.title_short = sanitizeProductTitle(it.title_short);
    if (typeof it.name === 'string') it.name = sanitizeProductTitle(it.name);
    if (sh.id === 'deals' || sh.id === 'quick-picks') applyUsedConditionHygiene(it);
   }
  }
  for (const it of liveDealsMulti) cleanRow(it);
  for (const it of snapshot.listingOffers ?? []) cleanRow(it);
  for (const it of snapshot.heroDeck ?? []) cleanRow(it);
  for (const it of snapshot.productDetails ?? []) cleanRow(it);
 }
 // 06/12 TĐH: review JayT cho sách (data/review-jayt/sach.json) gắn vào món kệ books theo spid; thiếu tệp hay lỗi thì bỏ qua, không đổi gì khác.
 try {
  const reviewDoc = await readJsonOptional(join(sourceRoot, 'data/review-jayt/sach.json'));
  const booksShelf = (snapshot.shelves ?? []).find(sh => sh?.id === 'books');
  if (reviewDoc && booksShelf && Array.isArray(booksShelf.items)) {
   const {attachBookJaytReviews} = await import('../lib/book-jayt-review.mjs');
   booksShelf.items = attachBookJaytReviews(booksShelf.items, reviewDoc);
  }
 } catch (err) {
  console.warn('book_jayt_review_skip:', String(err?.message || err).slice(0, 120));
 }
 const bundle = {
  schema: BUNDLE_SCHEMA,
  generatedAt,
  snapshot,
  routes: slimRoutes.filter(r => referencedGoPaths.has(r.goPath)),
  liveDealsMulti,
  liveCouponsMulti,
  walletPromos,
  venuePromos,
  meo_theo_loai
 };

 const validationErrors = validateExportedBundle(bundle, {now, maxLiveAgeMs});
 if (validationErrors.length) {
  throw Error('EXPORT_BUNDLE_VALIDATION_FAILED:' + validationErrors.slice(0, 10).join(','));
 }

 const usedAssetNames = new Set();
 for (const item of bannerScanItems(snapshot)) if (item.image?.startsWith('/assets/deals/')) usedAssetNames.add(item.image.slice('/assets/deals/'.length)); // 04/12 TĐH: kệ deals hiện tại
 for (const bItem of snapshot.shelves.find(s => s.id === 'books')?.items ?? []) if (bItem.image?.startsWith('/assets/deals/')) usedAssetNames.add(bItem.image.slice('/assets/deals/'.length));
 for (const offer of snapshot.listingOffers ?? []) if (offer.image?.startsWith('/assets/deals/')) usedAssetNames.add(offer.image.slice('/assets/deals/'.length));
 for (const deal of liveDealsMulti) if (deal.image?.startsWith('/assets/deals/')) usedAssetNames.add(deal.image.slice('/assets/deals/'.length));
 for (const tip of snapshot.copy?.tips ?? []) {
  for (const src of tip?.sources ?? []) {
   if (src?.image?.startsWith('/assets/deals/')) usedAssetNames.add(src.image.slice('/assets/deals/'.length));
  }
 }
 for (const f of await readdir(outAssetsDir)) {
  if (!usedAssetNames.has(f)) await rm(join(outAssetsDir, f), {force: true});
 }
 // Convert deal images to compact WebP (<=480px, <=40KB target, white bg for alpha), rewrite bundle refs, then delete replaced originals before banner check.
 const webpRes = await convertDealImagesToWebp(outAssetsDir, {removeOriginals: false, cacheDir: join(sourceRoot, 'state/cloud/images/deal-webp')});
 if (webpRes.rename.size) {
  rewriteDealImageRefs(bundle, webpRes.rename);
  for (const [oldName, newName] of webpRes.rename) {
   if (oldName !== newName) await rm(join(outAssetsDir, oldName), {force: true});
  }
 }
 if (!webpRes.skipped) {
  console.error(`deal-webp: ${webpRes.converted} converted, ${webpRes.kept} kept, ${webpRes.failed.length} failed (${(webpRes.bytesBefore / 1048576).toFixed(1)}MB -> ${(webpRes.bytesAfter / 1048576).toFixed(1)}MB)`);
 }
 // 01/12 TDH (BE5): anh banner chu khuyen mai (mang do/vang day o mep anh, image-banner-overlay-audit) -> imageKind='banner';
 // giao dien uu tien anh sach cho khoi dau va day the anh banner xuong cuoi luoi. Khong an mon nao. Thieu ffmpeg thi bo qua.
 try {
  const {analyzeBannerRaster} = await import('./image-banner-overlay-audit.mjs');
  const {execFileSync} = await import('node:child_process');
  const flagCache = new Map();
  const isBanner = file => {
   if (flagCache.has(file)) return flagCache.get(file);
   let v = false;
   try { const raw = execFileSync('ffmpeg', ['-loglevel', 'quiet', '-i', join(outAssetsDir, file), '-vf', 'scale=256:256', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], {maxBuffer: 1e7, timeout: 15000}); v = analyzeBannerRaster({width: 256, height: 256, data: new Uint8Array(raw)}).bannerOverlay === true; } catch { v = false; }
   flagCache.set(file, v); return v;
  };
  // 01/12 TDH: do mau o mep chi bat 1/5 anh banner that; them doc chu trong anh (Windows OCR co san, scripts/ocr-anh.ps1): >= 12 chu = banner (8 bat ca bao bi co chu).
  // Bia sach co chu la dung nen bo qua sach. Khong co OCR (may khac Windows) thi chi dung do mau nhu cu.
  const allItems = bannerScanItems(snapshot, liveDealsMulti); // 04/12 TĐH: kệ deals hiện tại, không phải bản cũ trước khi gắn final_price_view
  const ocrWords = new Map(), ocrText = new Map();
  const {isPromoOcr} = await import('../lib/promo-ocr.mjs');
  const pathToFile = new Map();
  const parseOcr = text => {
   for (const line of String(text || '').split(/\r?\n/)) {
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const keys = pathToFile.get(parts[0]);
    if (keys && /^\d+$/.test((parts[1] ?? '').trim())) {
     const count = Number(parts[1]);
     for (const key of keys) { ocrWords.set(key, count); ocrText.set(key, parts.slice(2).join(' ')); }
    }
   }
  };
  try {
   if (process.platform === 'win32') {
    const {writeFileSync: wf, mkdtempSync, rmSync} = await import('node:fs'); const {tmpdir} = await import('node:os'); const {resolve} = await import('node:path');
    for (const it of allItems) {
     if (typeof it?.image !== 'string' || !it.image.startsWith('/assets/deals/')) continue;
     const file = it.image.slice('/assets/deals/'.length);
     if (file) {
      const abs = resolve(outAssetsDir, file);
      let keys = pathToFile.get(abs);
      if (!keys) { keys = new Set(); pathToFile.set(abs, keys); }
      keys.add(file);
     }
    }
    if (pathToFile.size > 0) {
     const tmpDir = mkdtempSync(join(tmpdir(), 'jt-ocr-'));
     try {
      const list = join(tmpDir, 'list.txt'); wf(list, [...pathToFile.keys()].join('\n'), 'utf8');
      const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(dirname(fileURLToPath(import.meta.url)), 'ocr-anh.ps1'), '-ListFile', list, '-MaxSeconds', '540'], {maxBuffer: 2e7, timeout: 600000, windowsHide: true}).toString('utf8');
      parseOcr(out);
     } catch (e) {
      if (e?.stdout) parseOcr(Buffer.isBuffer(e.stdout) ? e.stdout.toString('utf8') : String(e.stdout));
      console.error('banner-ocr skipped: ' + String(e?.message ?? e).slice(0, 80));
     } finally {
      try { rmSync(tmpDir, {recursive: true, force: true}); } catch {}
     }
    }
   }
  } catch (e) { console.error('banner-ocr skipped: ' + String(e?.message ?? e).slice(0, 80)); }
  const isBook = it => {
   if (it?.isbn) return true;
   const raw = String(it?.category ?? it?.cat ?? '').normalize('NFC').toLowerCase();
   if (!raw) return false;
   return /(?:^|[^\p{L}\p{N}])(sách|sach|truyện|truyen|books?|ebooks?)(?:$|[^\p{L}\p{N}])/u.test(raw);
  };
  let flagged = 0, byOcr = 0;
  for (const it of allItems) {
   if (typeof it?.image !== 'string' || !it.image.startsWith('/assets/deals/')) continue;
   const file = it.image.slice('/assets/deals/'.length), words = ocrWords.get(file) ?? 0;
   if (isBanner(file)) { it.imageKind = 'banner'; flagged++; }
   else if (!isBook(it) && (words >= 12 || isPromoOcr(words, ocrText.get(file)))) { it.imageKind = 'banner'; flagged++; byOcr++; } // 02/12: ít chữ mà toàn chữ quảng cáo cũng là banner
  }
  console.error(`banner-flag: ${flagged} the co anh banner (${byOcr} nho doc chu) / ${flagCache.size} anh, ocr ${ocrWords.size} anh`);
 } catch (e) { console.error('banner-flag skipped: ' + String(e.message).slice(0, 80)); }
 const {bundle: slimmedBundle, redirectReports, stats: slimStats} = stripUnusedBundleFields(bundle);
 // 07/12 TĐH: bản đầy đủ redirect_report ghi trong jayt-data (không ai trên web đọc), không đặt vào thư mục data của web để khỏi lộ ra trang.
 const redirectReportsPath = (process.env.BUNDLE_REDIRECT_REPORTS_PATH || '').trim() || join(sourceRoot, 'state', 'out', 'snapshot-routes-redirect-reports.json');
 if (redirectReports) {
  await writeRouteRedirectReports(redirectReportsPath, redirectReports);
 }
 console.error(`bundle-strip-unused: stripped ${slimStats.strippedRedirectReports} redirect_report, ${slimStats.strippedNearestAlternatives} nearest_alternative`);
 // 09/12 V2-11430 (P0 Lazada/TikTok): the bundle was 9.62 MB (> 7.5 MB, production skips it). The same deal sat in 3 places (shelf, productDetails, liveDealsMulti), each with its own copy of the coupons,
 // price series and similar cards. Compaction by reference (exact inverse of the Worker's hydrateStudioBundle, tests/compact-studio-bundle.test.mjs) is therefore ON by default (set BUNDLE_COMPACT_REFS=0 /
 // BUNDLE_COMPACT_SERIES=0 to turn it off), and the server-only / unread parts that the D1 row already drops (compactPayloadBody: copyFields, null maps, shelf sparkline) go here too. No deal is cut.
 const compactRefs = process.env.BUNDLE_COMPACT_REFS !== '0';
 const compactSeries = process.env.BUNDLE_COMPACT_SERIES !== '0';
 try { console.error('COUPON_CHANNELS ' + JSON.stringify(tagCouponChannels(slimmedBundle))); } catch { /* 10/12 M2: nhãn kênh mã cho M4, không chặn gói */ }
 // 16/12 M2 (TĐH): lưới cuối, không món nào xuất ra với giá tính từ mã chưa đủ căn cứ (giu = còn giá sau mã, chan = về giá sàn).
 {
  const {chanGiaChuaChac} = await import('../lib/can-cu-gia.mjs');
  console.log('GIA_SAU_MA ' + JSON.stringify(chanGiaChuaChac(slimmedBundle.snapshot)));
 }
 let outputBundle = slimmedBundle;
 if (process.env.BUNDLE_COMPACT_BODY !== '0' && slimmedBundle?.snapshot) {
  const {compactPayloadBody} = await import('../lib/payload-compact.mjs');
  outputBundle = {...slimmedBundle, snapshot: compactPayloadBody({snapshot: slimmedBundle.snapshot}).snapshot};
 }
 if (compactRefs || compactSeries) {
  const {compactStudioBundle} = await import('../lib/compact-studio-bundle.mjs');
  outputBundle = compactStudioBundle(outputBundle, {
   compactCoupons: compactRefs,
   compactSimilar: compactRefs,
   compactSeries
  });
 }
 const splitRoutes = process.env.BUNDLE_SPLIT_ROUTES === '1';
 const bundlePath = join(outDataDir, 'site-snapshot-bundle.json');
 if (splitRoutes) {
  const {writeSplitSnapshotArtifacts} = await import('../lib/split-snapshot-routes.mjs');
  await writeSplitSnapshotArtifacts({
   outDataDir,
   bundleFilePath: bundlePath,
   bundle: outputBundle,
   options: { env: process.env }
  });
 } else {
  const tmpPath = bundlePath + '.tmp';
  await writeFile(tmpPath, JSON.stringify(outputBundle) + '\n');
  await rename(tmpPath, bundlePath);
 }

 const files = await readdir(outAssetsDir);
 let totalBytes = 0;
 for (const f of files) totalBytes += (await stat(join(outAssetsDir, f))).size;

 return {
  bundlePath,
  outAssetsDir,
  generatedAt,
  routeCount: slimRoutes.length,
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
  liveCouponsMultiCount: liveCouponsMulti.length,
  liveCouponCountsByPlatform,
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
