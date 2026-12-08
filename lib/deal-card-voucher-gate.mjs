import {platformKey} from './fair-ranking.mjs';

const DEFAULT_DEAL_SHELVES = ['deals', 'quick-picks', 'books'];

const DIRECT_MIN_SPEND_KEYS = [
 'minimum_spend',
 'min_spend',
 'minSpendVnd',
 'minSpend',
 'min_spend_vnd',
 'min_order_vnd',
 'minOrderVnd',
 'min_order'
];

const TEXT_FIELDS = ['terms', 'condition', 'conditions', 'description', 'title', 'reason', 'subtitle'];

function normalizeNumberString(raw, unit) {
 if (typeof raw !== 'string') return null;
 const cleaned = raw.trim().replace(/\s+/g, '');
 if (!cleaned) return null;
 const u = String(unit ?? '').trim().toLowerCase();

 if (u === 'triệu' || u === 'trieu' || u === 'tr') {
  const numeric = Number(cleaned.replace(',', '.'));
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.round(numeric * 1_000_000);
 }

 if (u === 'k' || u === 'nghìn' || u === 'nghin' || u === 'ngàn' || u === 'ngan') {
  // Handle thousand-grouped like "1.000k" vs decimal like "1,5k" or "250.5k"
  const isGrouped = /^\d{1,3}(?:\.\d{3})+$/.test(cleaned);
  const numeric = isGrouped ? Number(cleaned.replace(/\./g, '')) : Number(cleaned.replace(',', '.'));
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.round(numeric * 1_000);
 }

 // Plain VND (with optional đ/vnd/vnđ): strip thousand separators "." or ","
 if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
  const parsed = Number(cleaned.replace(/[.,]/g, ''));
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
 }
 if (/^\d+$/.test(cleaned)) {
  const parsed = Number(cleaned);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
 }
 return null;
}

const MIN_SPEND_PATTERNS = [
 // "đơn tối thiểu 500.000đ", "đơn hàng từ 300K", "HĐ từ 1,5 triệu", "giỏ hàng >= 250k"
 /(?:đơn(?:\s+hàng)?|don(?:\s+hang)?|hóa\s*đơn|hoa\s*don|hđ|giỏ(?:\s+hàng)?|gio(?:\s+hang)?|mua|chi\s+tiêu)\s*(?:tối\s*thiểu|toi\s*thieu|từ|tu|trên|tren|>=|≥)?\s*(?:từ|tu)?\s*([\d.,]+)\s*(triệu|trieu|tr|nghìn|nghin|ngàn|ngan|k|vnđ|vnd|đ)?(?![\d%])/giu,
 // "tối thiểu 200k", "min spend 300.000đ", "min order: 150k"
 /(?:tối\s*thiểu|toi\s*thieu|minimum\s*(?:spend|order)|min\s*(?:spend|order))\s*(?:đơn(?:\s+hàng)?\s*)?[:=]?\s*([\d.,]+)\s*(triệu|trieu|tr|nghìn|nghin|ngàn|ngan|k|vnđ|vnd|đ)?(?![\d%])/giu,
 // Standalone clause: ", từ 300K trở lên" or "(từ 250.000đ)"
 /(?:^|[,.;(])\s*(?:từ|tu)\s*([\d.,]+)\s*(triệu|trieu|tr|nghìn|nghin|ngàn|ngan|k|vnđ|vnd|đ)(?!\w)/giu
];

export function extractMinSpendVndFromText(text) {
 if (typeof text !== 'string' || !text.trim()) return null;
 let maxFound = null;
 for (const pattern of MIN_SPEND_PATTERNS) {
  pattern.lastIndex = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
   const full = match[0];
   // Guard: never mistake "tối đa X" (discount cap) for minimum spend
   if (/tối\s*đa|toi\s*da|max\b/iu.test(full)) continue;
   const amount = normalizeNumberString(match[1], match[2]);
   if (amount == null) continue;
   // Avoid bare small integers without unit unless explicitly 0 or >= 1000
   if (!match[2] && amount > 0 && amount < 1000) continue;
   if (maxFound == null || amount > maxFound) maxFound = amount;
  }
 }
 return maxFound;
}

function readDirectMinSpend(record) {
 if (!record || typeof record !== 'object') return null;
 let maxFound = null;
 const sources = [record, record.classification];
 for (const src of sources) {
  if (!src || typeof src !== 'object') continue;
  for (const key of DIRECT_MIN_SPEND_KEYS) {
   const value = src[key];
   if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    const rounded = Math.round(value);
    if (maxFound == null || rounded > maxFound) maxFound = rounded;
   } else if (typeof value === 'string' && value.trim()) {
    const parsed = normalizeNumberString(value, '');
    if (parsed != null && (maxFound == null || parsed > maxFound)) maxFound = parsed;
   }
  }
 }
 return maxFound;
}

function readTextMinSpend(record) {
 if (!record || typeof record !== 'object') return null;
 let maxFound = null;
 for (const field of TEXT_FIELDS) {
  const parsed = extractMinSpendVndFromText(record[field]);
  if (parsed != null && (maxFound == null || parsed > maxFound)) maxFound = parsed;
 }
 return maxFound;
}

export function extractMinSpendVnd(ticket, {couponRecord = null, voucherRecord = null} = {}) {
 if (typeof ticket === 'string') {
  return extractMinSpendVndFromText(ticket) ?? 0;
 }
 const candidates = [];
 for (const record of [ticket, couponRecord, voucherRecord]) {
  const direct = readDirectMinSpend(record);
  if (direct != null) candidates.push(direct);
  const fromText = readTextMinSpend(record);
  if (fromText != null) candidates.push(fromText);
 }
 return candidates.length ? Math.max(...candidates) : 0;
}

function normalizeCode(code) {
 return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

function buildLookup(records = [], isVoucherShelf = false) {
 const byId = new Map();
 const byPlatformCode = new Map();
 for (const row of records) {
  if (!row || typeof row !== 'object') continue;
  const platform = platformKey(row) ?? String(row.platform ?? '').trim().toLowerCase();
  if (row.id != null) {
   const rawId = String(row.id);
   byId.set(rawId, row);
   if (!isVoucherShelf && platform && !rawId.startsWith(`${platform}:`)) {
    byId.set(`${platform}:${rawId}`, row);
   }
  }
  const code = normalizeCode(row.code);
  if (code) {
   const key = platform ? `${platform}:${code}` : code;
   if (!byPlatformCode.has(key)) byPlatformCode.set(key, row);
  }
 }
 return {byId, byPlatformCode};
}

function lookupRecord(lookup, ticket, platform) {
 if (!lookup || !ticket || typeof ticket !== 'object') return null;
 const idCandidates = [ticket.voucher_id, ticket.couponId, ticket.id].filter(v => v != null && String(v).trim() !== '');
 for (const rawId of idCandidates) {
  const id = String(rawId);
  if (lookup.byId.has(id)) return lookup.byId.get(id);
  if (platform && !id.startsWith(`${platform}:`) && lookup.byId.has(`${platform}:${id}`)) {
   return lookup.byId.get(`${platform}:${id}`);
  }
 }
 const code = normalizeCode(ticket.code);
 if (code) {
  if (platform && lookup.byPlatformCode.has(`${platform}:${code}`)) return lookup.byPlatformCode.get(`${platform}:${code}`);
  if (lookup.byPlatformCode.has(code)) return lookup.byPlatformCode.get(code);
 }
 return null;
}

function isShippingOnlyVoucher(ticket, couponRecord, voucherRecord) {
 for (const rec of [ticket, couponRecord, voucherRecord]) {
  if (!rec || typeof rec !== 'object') continue;
  if (rec.shipping_only === true || rec.shippingOnly === true) return true;
  const kind = String(rec.kind ?? rec.classification?.kind ?? '').toUpperCase();
  if (kind === 'FREESHIP') return true;
 }
 return false;
}

function readDiscountVnd(ticket) {
 if (!ticket || typeof ticket !== 'object') return null;
 for (const key of ['discount_vnd', 'discountVnd', 'discount']) {
  const val = ticket[key];
  if (typeof val === 'number') return val;
 }
 return null;
}

export function isDealCardVoucherEligible(deal, ticket, {couponLookup = null, voucherLookup = null, platform = null} = {}) {
 if (!deal || typeof deal !== 'object' || !ticket || typeof ticket !== 'object') {
  return {eligible: false, reason: 'INVALID_INPUT', minSpendVnd: null, priceVnd: null};
 }

 const rawPrice = deal.priceVnd ?? deal.price_vnd ?? deal.price;
 const priceVnd = typeof rawPrice === 'number' && Number.isSafeInteger(rawPrice) ? rawPrice : null;
 if (priceVnd == null || priceVnd <= 0) {
  return {eligible: false, reason: 'INVALID_DEAL_PRICE', minSpendVnd: null, priceVnd};
 }

 const resolvedPlatform = platform ?? platformKey(deal) ?? platformKey(ticket) ?? '';
 const couponRecord = lookupRecord(couponLookup, ticket, resolvedPlatform);
 const voucherRecord = lookupRecord(voucherLookup, ticket, resolvedPlatform);

 const minSpendVnd = extractMinSpendVnd(ticket, {couponRecord, voucherRecord});
 if (minSpendVnd > priceVnd) {
  return {eligible: false, reason: 'MIN_SPEND_EXCEEDS_DEAL_PRICE', minSpendVnd, priceVnd};
 }

 if (!isShippingOnlyVoucher(ticket, couponRecord, voucherRecord)) {
  const discountVnd = readDiscountVnd(ticket);
  if (discountVnd !== null) {
   if (!Number.isSafeInteger(discountVnd) || discountVnd <= 0 || discountVnd >= priceVnd) {
    return {eligible: false, reason: 'DISCOUNT_NOT_REDUCING_PRICE', minSpendVnd, priceVnd};
   }
  }
  const remainingVnd = ticket.remainingVnd ?? ticket.price_after_coupon;
  if (typeof remainingVnd === 'number') {
   if (!Number.isSafeInteger(remainingVnd) || remainingVnd <= 0 || remainingVnd >= priceVnd) {
    return {eligible: false, reason: 'REMAINING_PRICE_INVALID', minSpendVnd, priceVnd};
   }
  }
 }

 return {eligible: true, reason: null, minSpendVnd, priceVnd};
}

function stripBestCouponFields(item) {
 delete item.best_coupon;
 delete item.price_after_coupon;
 delete item.coupon_scope;
 if (item.final_price_view !== undefined) delete item.final_price_view;
}

export function filterDealCardVouchers(snapshot, {coupons = [], shelfIds = DEFAULT_DEAL_SHELVES} = {}) {
 const stats = {
  checkedDeals: 0,
  strippedBestCoupon: 0,
  strippedInline: 0,
  strippedApplicable: 0,
  strippedSwipeCards: 0,
  keptBestCoupon: 0,
  keptInline: 0,
  keptApplicable: 0,
  stripped: []
 };
 if (!snapshot || !Array.isArray(snapshot.shelves)) return stats;

 const voucherItems = snapshot.shelves
  .filter(shelf => typeof shelf?.id === 'string' && shelf.id.startsWith('vouchers-') && Array.isArray(shelf.items))
  .flatMap(shelf => shelf.items);

 const couponLookup = buildLookup(coupons, false);
 const voucherLookup = buildLookup(voucherItems, true);
 const targetSet = new Set(shelfIds);

 for (const shelf of snapshot.shelves) {
  if (!targetSet.has(shelf?.id) || !Array.isArray(shelf.items)) continue;
  for (const item of shelf.items) {
   if (!item || typeof item !== 'object') continue;
   stats.checkedDeals += 1;
   const platform = platformKey(item);

   if (item.best_coupon != null) {
    const check = isDealCardVoucherEligible(item, item.best_coupon, {couponLookup, voucherLookup, platform});
    const priceAfterBad = typeof item.price_after_coupon === 'number' &&
     (!Number.isSafeInteger(item.price_after_coupon) || item.price_after_coupon <= 0 || item.price_after_coupon >= item.priceVnd);
    if (!check.eligible || priceAfterBad) {
     stats.strippedBestCoupon += 1;
     stats.stripped.push({
      shelfId: shelf.id,
      itemId: item.id,
      field: 'best_coupon',
      code: item.best_coupon?.code ?? null,
      reason: !check.eligible ? check.reason : 'PRICE_AFTER_COUPON_INVALID',
      minSpendVnd: check.minSpendVnd,
      priceVnd: check.priceVnd
     });
     stripBestCouponFields(item);
    } else {
     stats.keptBestCoupon += 1;
    }
   } else if (item.price_after_coupon !== undefined || item.coupon_scope !== undefined) {
    stripBestCouponFields(item);
   }

   if (item.bestCouponInline != null) {
    const check = isDealCardVoucherEligible(item, item.bestCouponInline, {couponLookup, voucherLookup, platform});
    if (!check.eligible) {
     stats.strippedInline += 1;
     stats.stripped.push({
      shelfId: shelf.id,
      itemId: item.id,
      field: 'bestCouponInline',
      code: item.bestCouponInline?.code ?? null,
      reason: check.reason,
      minSpendVnd: check.minSpendVnd,
      priceVnd: check.priceVnd
     });
     delete item.bestCouponInline;
    } else {
     stats.keptInline += 1;
    }
   }

   if (Array.isArray(item.coupons_applicable)) {
    const kept = [];
    for (const ticket of item.coupons_applicable) {
     const check = isDealCardVoucherEligible(item, ticket, {couponLookup, voucherLookup, platform});
     if (check.eligible) {
      kept.push(ticket);
      stats.keptApplicable += 1;
     } else {
      stats.strippedApplicable += 1;
      stats.stripped.push({
       shelfId: shelf.id,
       itemId: item.id,
       field: 'coupons_applicable',
       code: ticket?.code ?? null,
       reason: check.reason,
       minSpendVnd: check.minSpendVnd,
       priceVnd: check.priceVnd
      });
     }
    }
    if (kept.length) {
     item.coupons_applicable = kept;
     if (item.coupons_count !== undefined) item.coupons_count = kept.length;
    } else {
     delete item.coupons_applicable;
     if (item.coupons_count !== undefined) delete item.coupons_count;
    }
   }
  }
 }

 // Keep swipeDecks consistent when caller invokes filterDealCardVouchers after packageSwipeDecks.
 // Note: swipeCard schema requires bestCouponInline (nullable), so set to null rather than deleting.
 if (snapshot.swipeDecks && typeof snapshot.swipeDecks === 'object') {
  for (const listKey of ['dailyQuickSwipe', 'swapCandidates', 'cards']) {
   const list = snapshot.swipeDecks[listKey];
   if (!Array.isArray(list)) continue;
   for (const card of list) {
    if (!card || card.bestCouponInline == null) continue;
    const check = isDealCardVoucherEligible(card, card.bestCouponInline, {couponLookup, voucherLookup, platform: card.platform ?? platformKey(card)});
    if (!check.eligible) {
     card.bestCouponInline = null;
     stats.strippedSwipeCards += 1;
     stats.stripped.push({
      shelfId: `swipeDecks.${listKey}`,
      itemId: card.id,
      field: 'bestCouponInline',
      code: null,
      reason: check.reason,
      minSpendVnd: check.minSpendVnd,
      priceVnd: check.priceVnd
     });
    }
   }
  }
 }

 return stats;
}
