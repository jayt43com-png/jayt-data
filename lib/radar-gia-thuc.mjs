// lib/radar-gia-thuc.mjs (J43-2612-GIA3-08):
// Kiểm tra giá theo thời điểm nguồn có bằng chứng & so sánh biến thể trùng chéo >= 2 sàn.
// Xử lý dứt điểm FP01-07, INT01-03 và GIA2-BLK-01..04.
// Không ép kiểu boolean/chuỗi rác, không coi thiếu ship là 0, không dùng giá niêm yết,
// không ưu ái hoa hồng, không giảm kệ hiện có khi dữ liệu yếu (chỉ hạ về ứng viên).

export const MAX_SOURCE_AGE_MS = 15 * 60 * 1000; // 15 phút cho xếp hạng tức thời
export const PRICE_FLOOR_VND = 5000;
export const PRICE_CEILING_VND = 30000000;
const MIN_EPOCH_MS = Date.UTC(2020, 0, 1);
const MAX_EPOCH_MS = Date.UTC(2035, 0, 1);

const PLATFORM_MAP = {
  shopee: 'Shopee',
  'shopee.vn': 'Shopee',
  lazada: 'Lazada',
  'lazada.vn': 'Lazada',
  tiki: 'Tiki',
  'tiki.vn': 'Tiki',
  tiktok: 'TikTok',
  'tiktok shop': 'TikTok',
  tiktokshop: 'TikTok',
  'tiktok.com': 'TikTok',
  'shop.tiktok.com': 'TikTok',
  cellphones: 'CellphoneS',
  'cellphones.com.vn': 'CellphoneS',
};

const VALID_HOSTS = {
  Shopee: ['shopee.vn', 'www.shopee.vn'],
  Lazada: ['lazada.vn', 'www.lazada.vn'],
  Tiki: ['tiki.vn', 'www.tiki.vn'],
  TikTok: ['tiktok.com', 'www.tiktok.com', 'shop.tiktok.com'],
  CellphoneS: ['cellphones.com.vn', 'www.cellphones.com.vn'],
};

const PRODUCT_PATH_RE = {
  Shopee: [
    /^\/product\/\d{4,}\/\d{6,}$/i,
    /^\/(?!shop\/|collections\/|search\/|m\/|buyer\/|user\/|cart\/|flash_sale\/)[^/?#]+\/\d{4,}\/\d{6,}$/i,
    /^\/(?!shop\/|collections\/|search\/|m\/)[^?#]*-i\.\d{4,}\.\d{6,}$/i,
  ],
  Lazada: [
    /^\/products\/.+-i\d+(?:-s\d+)?(?:\.html)?$/i,
    /^\/products\/i\d+(?:-s\d+)?\.html$/i,
  ],
  Tiki: [
    /^\/.+-p\d+\.html$/i,
    /^\/product\/p?\d+$/i,
  ],
  TikTok: [
    /^\/view\/product\/\d{6,}$/i,
    /^\/product\/\d{6,}$/i,
  ],
  CellphoneS: [
    /^\/(?!search|tin-tuc|gio-hang|khuyen-mai|danh-muc)[a-z0-9][a-z0-9-]*\.html$/i,
  ],
};

const GO_PLATFORM_HINTS = {
  Shopee: 'shopee',
  Lazada: 'lazada',
  Tiki: 'tiki',
  TikTok: 'tiktok',
  CellphoneS: 'cellphones',
};

export function normPlatform(raw) {
  const k = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return Object.hasOwn(PLATFORM_MAP, k) ? PLATFORM_MAP[k] : null;
}

/**
 * Chỉ nhận số nguyên an toàn hoặc chuỗi chỉ chứa chữ số nguyên.
 * Chặn boolean (true/false), null, chuỗi rỗng, dấu phẩy, số thực, object/array.
 */
export function strictNonNegInt(val) {
  if (typeof val === 'number') {
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  if (typeof val === 'string') {
    const s = val.trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

function isValidCalendarYMDHMS(y, m, d, hh, mm, ss) {
  if (m < 1 || m > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return false;
  const dt = new Date(Date.UTC(y, m - 1, d, hh, mm, ss));
  return dt.getUTCFullYear() === y
    && dt.getUTCMonth() === m - 1
    && dt.getUTCDate() === d
    && dt.getUTCHours() === hh
    && dt.getUTCMinutes() === mm
    && dt.getUTCSeconds() === ss;
}

/**
 * Chuyển giờ nguồn thành epoch ms (chống tràn lịch Date.UTC rollover).
 * CHỈ nhận chuỗi/số có mốc thời gian rõ ràng & nằm trong biên hợp lý [2020..2035].
 */
export function parseSourceTimeMs(val) {
  if (typeof val === 'number') {
    return Number.isSafeInteger(val) && val >= MIN_EPOCH_MS && val <= MAX_EPOCH_MS ? val : NaN;
  }
  const s = String(val || '').trim();
  if (!s) return NaN;

  // Format AccessTrade: DD-MM-YYYYTHH:mm:ss (giờ Việt Nam UTC+7)
  const vn = /^(\d{2})-(\d{2})-(\d{4})T(\d{2}):(\d{2}):(\d{2})$/.exec(s);
  if (vn) {
    const d = +vn[1], m = +vn[2], y = +vn[3], hh = +vn[4], mm = +vn[5], ss = +vn[6];
    if (!isValidCalendarYMDHMS(y, m, d, hh, mm, ss)) return NaN;
    const ms = Date.UTC(y, m - 1, d, hh - 7, mm, ss);
    return ms >= MIN_EPOCH_MS && ms <= MAX_EPOCH_MS ? ms : NaN;
  }

  // ISO-8601 bắt buộc có giờ và múi giờ (Z hoặc ±HH:mm) + kiểm lịch hợp lệ
  const iso = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.exec(s);
  if (iso) {
    const y = +iso[1], m = +iso[2], d = +iso[3], hh = +iso[4], mm = +iso[5], ss = iso[6] ? +iso[6] : 0;
    if (!isValidCalendarYMDHMS(y, m, d, hh, mm, ss)) return NaN;
    const ms = Date.parse(s);
    return Number.isFinite(ms) && ms >= MIN_EPOCH_MS && ms <= MAX_EPOCH_MS ? ms : NaN;
  }
  return NaN;
}

export function isValidProductUrl(rawUrl, platform) {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  let u;
  try {
    u = new URL(s);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const hosts = VALID_HOSTS[platform] || [];
  if (!hosts.includes(u.hostname.toLowerCase())) return false;
  const pathPatterns = PRODUCT_PATH_RE[platform] || [];
  return pathPatterns.some(re => re.test(u.pathname));
}

export function isValidGoPathForPlatform(rawGo, platform, { allowSnapshot = false } = {}) {
  const s = String(rawGo || '').trim();
  const m = /^\/go\/([A-Za-z0-9._-]+)(?:\?[A-Za-z0-9=&._%+-]*)?$/.exec(s);
  if (!m) return false;
  const slug = m[1].toLowerCase();
  const ownHint = GO_PLATFORM_HINTS[platform];
  if (!ownHint) return false;
  for (const [p, hint] of Object.entries(GO_PLATFORM_HINTS)) {
    if (p !== platform && (slug.startsWith(hint + '-') || slug.startsWith(hint + '_'))) return false;
  }
  if (slug.startsWith('snapshot-')) return allowSnapshot;
  return slug.startsWith(ownHint + '-') || slug.startsWith(ownHint + '_');
}

export function isValidBuyUrl(rawUrl, platform) {
  return isValidProductUrl(rawUrl, platform) || isValidGoPathForPlatform(rawUrl, platform);
}

/**
 * Rút khóa listing chuẩn (bỏ query/hash, không bị lệch giữa có/không có shop_id).
 */
export function canonicalListingKey(platform, item, buyUrl) {
  const s = String(buyUrl || '').trim();
  try {
    const u = new URL(s);
    const p = u.pathname;
    if (platform === 'Shopee') {
      const m1 = /^\/(?:product|[^/?#]+)\/(\d{4,})\/(\d{6,})$/i.exec(p);
      if (m1) return `shopee:${m1[1]}:${m1[2]}`;
      const m2 = /-i\.(\d{4,})\.(\d{6,})$/i.exec(p);
      if (m2) return `shopee:${m2[1]}:${m2[2]}`;
    }
    if (platform === 'Lazada') {
      const m = /-?i(\d+)(?:-s(\d+))?(?:\.html)?$/i.exec(p);
      if (m) return `lazada:${m[1]}${m[2] ? ':sku:'+m[2] : ''}`;
    }
    if (platform === 'Tiki') {
      const m = /(?:-p|\/product\/p?)(\d+)(?:\.html)?$/i.exec(p);
      if (m) return `tiki:${m[1]}`;
    }
    if (platform === 'TikTok') {
      const m = /\/product\/(\d{6,})/i.exec(p);
      if (m) return `tiktok:${m[1]}`;
    }
    return `${String(platform).toLowerCase()}:${u.hostname.toLowerCase()}${p.toLowerCase()}`;
  } catch {
    const shop = normToken(item?.shop_id || item?.shopId || item?.sellerId || '');
    return `${String(platform).toLowerCase()}:${shop ? 'shop:'+shop+':' : ''}${s.split(/[?#]/)[0].toLowerCase()}`;
  }
}

function normToken(v) {
  return String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tạo khóa biến thể chuẩn KHÔNG tự điền mặc định qty/condition và chống trùng bằng JSON array.
 */
export function buildVariantKey(item) {
  const raw = [item?.productCode || item?.gtin || item?.ean || item?.modelCode, item?.variant, item?.unit, item?.condition];
  if (raw.some(v => typeof v !== 'string' || v.length > 160 || /^(?:-|unknown|null|n\/a|undefined|không rõ|chưa rõ)$/i.test(v.trim()))) return null;
  const productCode = normToken(item?.productCode || item?.gtin || item?.ean || item?.modelCode);
  const variant = normToken(item?.variant);
  const unit = normToken(item?.unit);
  const condition = normToken(item?.condition);
  const qty = strictNonNegInt(item?.qty);
  if (!productCode || !variant || !unit || !condition || qty === null || qty <= 0) {
    return null;
  }
  return JSON.stringify([productCode, variant, qty, unit, condition]);
}

function checkStockOk(item) {
  const st = String(item?.status || '').trim().toLowerCase();
  if (
    item?.outOfStock === true || item?.outOfStock === 'true' || item?.outOfStock === 1 || item?.outOfStock === '1'
    || item?.out_of_stock === true || item?.out_of_stock === 'true' || item?.out_of_stock === 1 || item?.out_of_stock === '1'
    || item?.inStock === false || item?.has_inventory === false || item?.hasInventory === false
    || item?.con_hang === false || item?.het_hang === true
    || st === 'out_of_stock' || st === 'sold_out' || st === 'het_hang'
  ) {
    return false;
  }
  // Kiểm TẤT CẢ trường stock / stock_left; nếu có bất kỳ trường nào = 0 hoặc xung đột -> hết hàng
  let hasPositiveStock = false;
  let hasStockField = false;
  for (const field of ['stock', 'stock_left']) {
    if (item?.[field] !== undefined && item?.[field] !== null) {
      hasStockField = true;
      const n = strictNonNegInt(item[field]);
      if (n === null) return 'UNKNOWN';
      if (n === 0) return false;
      hasPositiveStock = true;
    }
  }
  if (hasStockField) return hasPositiveStock;
  if (item?.inStock === true || item?.has_inventory === true || item?.hasInventory === true || item?.con_hang === true) {
    return true;
  }
  return 'UNKNOWN';
}

function hasPriceRangeMismatch(item) {
  const pairs = [
    [item?.priceMin, item?.priceMax],
    [item?.price_min, item?.price_max],
  ];
  for (const [lo, hi] of pairs) {
    if (lo === undefined && hi === undefined) continue;
    const nLo = strictNonNegInt(lo);
    const nHi = strictNonNegInt(hi);
    if (nLo === null || nHi === null || nLo !== nHi) return true;
  }
  return false;
}

/**
 * Đánh giá một bản ghi giá theo tiêu chí xếp hạng tức thời.
 * Trả { eligible, tier: 'instant_verified' | 'candidate', reasons: [...], normalized }.
 */
export function evaluateObservation(item, nowMs, { maxAgeMs = MAX_SOURCE_AGE_MS } = {}) {
  const reasons = [];
  if (!item || typeof item !== 'object') {
    return { eligible: false, tier: 'candidate', reasons: ['BAN_GHI_RONG'], normalized: null };
  }
  const now = typeof nowMs === 'number' ? nowMs : parseSourceTimeMs(nowMs);
  if (!Number.isFinite(now)) {
    throw new Error('NOW_MS_INVALID');
  }

  const platform = normPlatform(item.platform || item.domain);
  if (!platform) reasons.push('SAN_KHONG_HOP_LE');

  if (item.currency !== undefined && String(item.currency || '').trim().toUpperCase() !== 'VND') {
    reasons.push('TIEN_TE_KHONG_PHAI_VND');
  }
  if (item.priceBasis === 'listing' || item.isListingPrice === true) {
    reasons.push('GIA_NIEM_YET');
  }
  if (item.status_discount !== undefined && strictNonNegInt(item.status_discount) === 0) {
    reasons.push('HET_KHUYEN_MAI');
  }
  if (item.unverifiedDiscount === true) {
    reasons.push('GIAM_GIA_CHUA_XAC_MINH');
  }
  if (hasPriceRangeMismatch(item)) {
    reasons.push('GIA_KHOANG');
  }

  const priceVnd = strictNonNegInt(item.priceVnd);
  if (priceVnd === null || priceVnd < PRICE_FLOOR_VND || priceVnd > PRICE_CEILING_VND) {
    reasons.push('GIA_VND_KHONG_HOP_LE');
  }

  const srcUrl = item.sourceUrl || item.url || '';
  const goPath = item.goPath || '';
  const hasValidSrc = platform && isValidProductUrl(srcUrl, platform);
  const hasValidGo = platform && isValidGoPathForPlatform(goPath, platform, { allowSnapshot: false });
  if ((srcUrl ? !hasValidSrc : !hasValidGo) ||
      (goPath && !hasValidGo && !isValidGoPathForPlatform(goPath,platform,{allowSnapshot:true}))) {
    reasons.push('DUONG_MUA_KHONG_HOP_LE');
  }
  const buyUrl = hasValidSrc ? srcUrl : (hasValidGo ? goPath : (srcUrl || goPath));

  const rawTs = item.rawSourceUpdatedAt ?? item.sourceUpdatedAt ?? item.update_time;
  const sourceMs = parseSourceTimeMs(rawTs);
  if (!Number.isFinite(sourceMs)) {
    reasons.push('THIEU_GIO_NGUON');
  } else if (sourceMs > now) {
    reasons.push('THOI_GIAN_TUONG_LAI');
  } else if (now - sourceMs > maxAgeMs) {
    reasons.push('MAU_CU_QUA_15_PHUT');
  }

  if (item.priceFixedCarried === true) {
    const fixedMs = parseSourceTimeMs(item.priceFixedAt);
    if (!Number.isFinite(fixedMs) || fixedMs > now || now - fixedMs > maxAgeMs) {
      reasons.push('GIA_CU_GIU_LAI_QUA_HAN');
    }
  }

  if (item.hiddenReason || item.hidden === true) reasons.push('DA_AN');
  for (const end of [item.expiresAt, item.expires_at, item.het_han]) {
    if (end != null && !(parseSourceTimeMs(end) > now)) { reasons.push('HAN_BAN_KHONG_HOP_LE'); break; }
  }
  const stockTime = parseSourceTimeMs(item.stock_read_at);
  if(item.stock_read_at != null && !(stockTime<=now && now-stockTime<=maxAgeMs)) reasons.push('TON_KHO_CU_HOAC_SAI_GIO');
  const stockOk = checkStockOk(item);
  if (stockOk === false) reasons.push('HET_HANG');
  else if (stockOk === 'UNKNOWN') reasons.push('CHUA_XAC_NHAN_CON_HANG');

  let couponAppliedVnd = 0;
  if (item.coupon) {
    const c = item.coupon;
    const checkedMs = parseSourceTimeMs(c.checkedAt ?? c.checked_at ?? c.source?.checkedAt);
    if (!(checkedMs <= now && now - checkedMs <= 86400000) || normPlatform(c.platform)!==platform ||
        c.eligible === false || c.needs_save === true || c.chua_xac_nhan === true || c.du_can_cu!==true ||
        c.can_the === true || (c.offer_kind!=null && c.offer_kind!=='COPY_CODE') ||
        c.new_user_only !== false || (c.minSpendVnd ?? c.min_spend) == null ||
        !['platform_wide','shop','category'].includes(c.scope) ||
        (c.scope === 'shop' && (!c.shop_id || String(c.shop_id) !== String(item.shop_id))) ||
        (c.scope === 'category' && !(Array.isArray(c.category_ids) && c.category_ids.some(id => Array.isArray(item.category_ids) && item.category_ids.includes(id))))) {
      reasons.push('MA_THIEU_CAN_CU');
    }
    const expMs = parseSourceTimeMs(c.expiresAt ?? c.expires_at);
    if (!Number.isFinite(expMs) || expMs <= now) {
      reasons.push('MA_HET_HAN');
    } else if (c.verifiedApplicable !== true) {
      reasons.push('MA_CHUA_CHAC_AP_DUNG');
    } else {
      const amt = strictNonNegInt(c.discountVnd);
      const hasMinSpend = c.minSpendVnd !== undefined || c.min_spend !== undefined;
      const minSpend = hasMinSpend ? strictNonNegInt(c.minSpendVnd ?? c.min_spend) : 0;
      if (hasMinSpend && (minSpend === null || priceVnd === null || priceVnd < minSpend)) {
        reasons.push('MA_KHONG_DU_DON_TOI_THIEU');
      } else if (amt === null || priceVnd === null || amt >= priceVnd) {
        reasons.push('MA_GIA_TRI_KHONG_HOP_LE');
      } else if (priceVnd - amt < PRICE_FLOOR_VND) {
        reasons.push('GIA_SAU_MA_DUOI_SAN');
      } else {
        if (!reasons.includes('MA_THIEU_CAN_CU')) couponAppliedVnd = amt;
      }
    }
  }

  const hasShip = item.shippingVnd !== undefined && item.shippingVnd !== null && item.shippingVnd !== '';
  const shippingVnd = hasShip && item.shippingConfirmed===true && item.shippingDestination==='VN-DN'
    ? strictNonNegInt(item.shippingVnd) : null;
  if (hasShip && (shippingVnd === null || !Number.isSafeInteger(shippingVnd + priceVnd) || item.shippingConfirmed === false)) {
    reasons.push('PHI_SHIP_KHONG_HOP_LE');
  }

  if (item.giaTuBai === true || item.nguon_phu === 'kenh-san-sale') {
    reasons.push('GIA_TU_BAI_CONG_DONG');
  }

  const variantKey = buildVariantKey(item);
  if (!variantKey) reasons.push('THIEU_HOAC_SAI_BIEN_THE');

  const eligible = reasons.length === 0;
  const effectivePriceVnd = (priceVnd !== null && eligible) ? priceVnd - couponAppliedVnd : priceVnd;
  const listingKey = platform ? canonicalListingKey(platform, item, buyUrl) : '';
  const normalized = {
    platform,
    listingKey,
    variantKey,
    productCode: normToken(item.productCode || item.gtin || item.ean || item.modelCode) || null,
    variant: normToken(item.variant) || null,
    unit: normToken(item.unit) || null,
    qty: strictNonNegInt(item.qty),
    condition: normToken(item.condition) || null,
    priceVnd,
    couponAppliedVnd,
    effectivePriceVnd,
    shippingVnd,
    totalWithShipVnd: shippingVnd !== null && effectivePriceVnd !== null ? effectivePriceVnd + shippingVnd : null,
    sourceUrl: String(buyUrl || '').trim() || null,
    sourceUpdatedAt: Number.isFinite(sourceMs) ? new Date(sourceMs).toISOString() : null,
    sourceAgeMs: Number.isFinite(sourceMs) ? now - sourceMs : null,
    basis: item.basis || (item.giaTuBai ? 'community_post' : 'partner_feed'),
  };

  return {
    eligible,
    tier: eligible ? 'instant_verified' : 'candidate',
    reasons,
    normalized,
  };
}

/**
 * Lọc trùng theo canonical listingKey (chống lệch query string / shop_id).
 * So ship công bằng: nếu >= 2 sàn khác nhau đều có ship xác nhận, so chặt trên nhóm có ship
 * (không để 1 shop thiếu ship làm nhiễm nhóm và khiến shop ship đắt hơn thắng giả).
 */
export function rankCrossPlatformDeals(items, nowMs, { maxAgeMs = MAX_SOURCE_AGE_MS, requireSourceIndex = null } = {}) {
  const inputList = Array.isArray(items) ? items : [];
  const mustIncludeSet = requireSourceIndex instanceof Set ? requireSourceIndex : null;
  const evaluations = inputList.map((it, inputIndex) => ({
    inputIndex,
    raw: it,
    ev: evaluateObservation(it, nowMs, { maxAgeMs }),
  }));

  const candidates = [];
  const byVariant = new Map();
  let dedupedRemoved = 0;

  for (const { inputIndex, ev } of evaluations) {
    if (!ev.eligible) {
      candidates.push({
        platform: ev.normalized?.platform || null,
        variantKey: ev.normalized?.variantKey || null,
        priceVnd: ev.normalized?.priceVnd ?? null,
        sourceUrl: ev.normalized?.sourceUrl || null,
        sourceUpdatedAt: ev.normalized?.sourceUpdatedAt || null,
        reasons: ev.reasons,
      });
      continue;
    }
    // Gắn dấu vị trí đầu vào nội bộ (không đọc từ payload, không xuất ra offer công khai).
    const n = { ...ev.normalized, _idx: inputIndex };
    const dedupeKey = n.listingKey;
    if (!byVariant.has(n.variantKey)) byVariant.set(n.variantKey, new Map());
    const listingMap = byVariant.get(n.variantKey);
    const prev = listingMap.get(dedupeKey);
    if (!prev) {
      listingMap.set(dedupeKey, n);
    } else {
      dedupedRemoved++;
      const prevMs = Date.parse(prev.sourceUpdatedAt || '');
      const curMs = Date.parse(n.sourceUpdatedAt || '');
      if (curMs > prevMs || (curMs === prevMs && n.effectivePriceVnd < prev.effectivePriceVnd)) {
        listingMap.set(dedupeKey, n);
      }
    }
  }

  const comparedGroups = [];
  const insufficientPlatformGroups = [];
  let excludedBySourceCount = 0;

  for (const [variantKey, listingMap] of byVariant.entries()) {
    const allEntries = [...listingMap.values()];
    const distinctAll = [...new Set(allEntries.map(e => e.platform))].sort();
    if (distinctAll.length < 2) {
      insufficientPlatformGroups.push({
        variantKey,
        comparedPlatforms: distinctAll,
        reason: 'DUOI_2_SAN_KHAC_NHAU',
        entries: allEntries.map(({ _idx, ...pub }) => pub),
      });
      continue;
    }
    const withShip = allEntries.filter(e => e.shippingVnd !== null);
    const distinctWithShip = [...new Set(withShip.map(e => e.platform))].sort();
    const useShipSubset = distinctWithShip.length >= 2;
    const entries = useShipSubset ? withShip : allEntries;
    const excludedUnknownShip = useShipSubset ? allEntries.filter(e => e.shippingVnd === null) : [];
    const distinctPlatforms = useShipSubset ? distinctWithShip : distinctAll;
    // Kiểm dấu nguồn nội bộ SAU lọc trùng và SAU lọc tập đủ phí ship, TRƯỚC khi tạo offer công khai.
    if (mustIncludeSet && !entries.some(e => mustIncludeSet.has(e._idx))) {
      excludedBySourceCount++;
      continue;
    }
    const compareMetric = e => (useShipSubset ? e.totalWithShipVnd : e.effectivePriceVnd);

    entries.sort((a, b) => compareMetric(a) - compareMetric(b) || Date.parse(b.sourceUpdatedAt) - Date.parse(a.sourceUpdatedAt));
    const minVal = compareMetric(entries[0]);
    const tiedBest = entries.filter(e => compareMetric(e) === minVal);
    const tiedPlatforms = [...new Set(tiedBest.map(e => e.platform))];
    const isTie = tiedPlatforms.length >= 2;
    const toOffer = e => ({
      platform: e.platform,
      priceVnd: e.effectivePriceVnd,
      shippingVnd: e.shippingVnd,
      totalVnd: useShipSubset ? e.totalWithShipVnd : null,
      sourceUrl: e.sourceUrl,
      sourceUpdatedAt: e.sourceUpdatedAt,
    });
    comparedGroups.push({
      variantKey,
      comparedPlatforms: distinctPlatforms,
      comparedCount: distinctPlatforms.length,
      offerCount: entries.length,
      excludedUnknownShipCount: excludedUnknownShip.length,
      shippingIncluded: useShipSubset,
      shippingNote: useShipSubset
        ? (excludedUnknownShip.length ? 'Da gom phi ship xac nhan; da loai offer thieu ship khoi xep hang tong' : 'Da gom phi ship xac nhan tu moi san')
        : 'Chua gom phi ship (thieu du lieu ship o it nhat 1 san, khong coi la 0)',
      isTie,
      label: isTie ? 'Bằng giá thấp nhất trong các sàn đã so' : 'Thấp nhất trong các sàn đã so',
      winner: isTie ? null : toOffer(entries[0]),
      winners: tiedBest.map(toOffer),
      offers: entries.map(toOffer),
    });
  }

  return {
    checkedAt: new Date(typeof nowMs === 'number' ? nowMs : parseSourceTimeMs(nowMs)).toISOString(),
    maxSourceAgeMs: maxAgeMs,
    commissionIgnored: true,
    totalInput: evaluations.length,
    dedupedRemoved,
    excludedBySourceCount,
    comparedGroups,
    insufficientPlatformGroups,
    candidates,
  };
}

/**
 * Dùng chung chính evaluateObservation() để không bao giờ lệch chuẩn với rankCrossPlatformDeals().
 * KHÔNG loại món khỏi kệ hiện có; chỉ trả ranking_tier & radar_check.
 */
export function annotateRadarShelfItem(d, nowMs, { maxAgeMs = MAX_SOURCE_AGE_MS } = {}) {
  const ev = evaluateObservation(d, nowMs, { maxAgeMs });
  return {
    ranking_tier: ev.tier,
    radar_check: {
      source_updated_at: ev.normalized?.sourceUpdatedAt || null,
      source_age_ms: ev.normalized?.sourceAgeMs ?? null,
      max_source_age_ms: maxAgeMs,
      shipping_vnd: ev.normalized?.shippingVnd ?? null,
      cross_platform_verified: false,
      reasons: ev.reasons,
    },
  };
}
