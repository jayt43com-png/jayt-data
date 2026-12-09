// Loi tinh toan M2 (gia trong live) va M5 (ma live gan dung phien, gia cuoi sau ma)
// Thuan ESM, khong phu thuoc goi ngoai, khong goi mang, khong dung gia gach.

export const EXIT_CODES = Object.freeze({
  OK: 0,
  ERROR_OR_EMPTY: 1,
  BLOCKED_IP_OR_CAPTCHA: 2,
  DROP_GUARD_HELD: 3,
});

// Muc 10 KE_HOACH_SAN_LIVE_0912.md: /lptab/item tra 403 chong may nen cam goi.
export const FORBIDDEN_PATH_SUBSTRINGS = Object.freeze(['/lptab/item']);

const SCOPE_PRIORITY = Object.freeze({
  live_only: 4,
  hidden: 3,
  shop: 2,
  platform: 1,
});

export function toEpochMs(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value < 1e12 ? Math.trunc(value * 1000) : Math.trunc(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      return toEpochMs(Number(trimmed));
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function toIsoUtc(value) {
  const ms = toEpochMs(value);
  if (ms == null) return null;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function normalizeTextKey(value) {
  if (value == null) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Chi phan tich gia VND duong hop le; tu choi gia 0, so am, khoang gia (100k - 200k),
 * chuoi rac va khong bao gio tu bia so.
 */
export function parseVndPrice(raw, options = {}) {
  const { priceScale = 1, maxPrice = 1_000_000_000 } = options;
  if (raw == null || typeof raw === 'boolean') return null;

  let value = null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    value = Math.round(raw / priceScale);
  } else if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return null;
    if (/^\s*-/.test(s)) return null;
    if (/\d\s*[-–~]\s*\d/.test(s)) return null;

    const cleaned = s.replace(/(?:vnđ|vnd|đ|₫|\s)/gi, '');
    if (!cleaned) return null;

    if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      value = Math.round(Number(cleaned.replace(/\./g, '')) / priceScale);
    } else if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
      value = Math.round(Number(cleaned.replace(/,/g, '')) / priceScale);
    } else if (/^\d+(\.\d{1,2})?$/.test(cleaned)) {
      value = Math.round(Number(cleaned) / priceScale);
    } else if (/^\d+(,\d{1,2})?$/.test(cleaned)) {
      value = Math.round(Number(cleaned.replace(',', '.')) / priceScale);
    } else {
      return null;
    }
  } else {
    return null;
  }

  if (!Number.isSafeInteger(value) || value <= 0 || value > maxPrice) {
    return null;
  }
  return value;
}

export function extractSessionIdFromUrl(rawUrl, depth = 0) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || depth > 2) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    for (const key of ['session', 'session_id', 'sessionId', 'room_id']) {
      const candidate = parsed.searchParams.get(key);
      if (candidate && candidate.trim()) {
        return candidate.trim();
      }
    }
    // Muc 10: link co the duoc boc deep_link JayT chua URL goc trong tham so url/target
    for (const wrapperKey of ['url', 'target', 'redirect', 'deep_link']) {
      const inner = parsed.searchParams.get(wrapperKey);
      if (inner && /^https?:\/\//i.test(inner.trim())) {
        const nested = extractSessionIdFromUrl(inner, depth + 1);
        if (nested) return nested;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function inferPlatform(raw) {
  if (!raw || typeof raw !== 'object') return 'unknown';
  const explicit = String(raw.platform ?? raw.san ?? raw.source_platform ?? '')
    .trim()
    .toLowerCase();
  if (explicit === 'shopee' || explicit.includes('shopee')) return 'shopee';
  if (explicit === 'lazada' || explicit.includes('lazada') || explicit.includes('lazmall')) {
    return 'lazada';
  }
  if (explicit === 'tiktok' || explicit.includes('tiktok')) return 'tiktok';

  const urlStr = String(
    raw.live_url ?? raw.liveUrl ?? raw.url ?? raw.link ?? raw.deep_link ?? ''
  ).toLowerCase();
  if (urlStr.includes('shopee.vn') || urlStr.includes('shopee.')) return 'shopee';
  if (urlStr.includes('lazada.vn') || urlStr.includes('lazada.')) return 'lazada';
  if (urlStr.includes('tiktok.com')) return 'tiktok';
  return 'unknown';
}

export function normalizeLiveSessions(rawInput) {
  if (!rawInput) return [];
  const list = Array.isArray(rawInput)
    ? rawInput
    : Array.isArray(rawInput.liveSchedule)
      ? rawInput.liveSchedule
      : Array.isArray(rawInput.live_schedule)
        ? rawInput.live_schedule
        : Array.isArray(rawInput.sessions)
          ? rawInput.sessions
          : Array.isArray(rawInput.items)
            ? rawInput.items
            : [];

  const out = [];
  const seen = new Set();

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const liveUrl =
      entry.live_url ?? entry.liveUrl ?? entry.url ?? entry.link ?? entry.deep_link ?? null;
    const rawSessionId =
      entry.session_id ?? entry.sessionId ?? entry.id ?? extractSessionIdFromUrl(liveUrl);
    const sessionId = rawSessionId != null ? String(rawSessionId).trim() : '';

    const shopObj = entry.shop && typeof entry.shop === 'object' ? entry.shop : null;
    const rawShopId =
      entry.shop_id ??
      entry.shopId ??
      entry.merchant_id ??
      shopObj?.id ??
      shopObj?.shop_id ??
      (typeof entry.shop === 'number' ? String(entry.shop) : null);
    const shopId = rawShopId != null && String(rawShopId).trim() !== '' ? String(rawShopId).trim() : null;

    const rawShopName =
      entry.shop_name ??
      entry.shopName ??
      entry.brand ??
      entry.store_name ??
      shopObj?.name ??
      (typeof entry.shop === 'string' && entry.shop.trim() ? entry.shop : null) ??
      entry.title ??
      null;
    const shopName = rawShopName != null && String(rawShopName).trim() !== '' ? String(rawShopName).trim() : null;

    const shop = shopId || (shopName ? normalizeTextKey(shopName) : '');
    if (!sessionId || !shop) continue;
    if (seen.has(sessionId)) continue;
    seen.add(sessionId);

    const startsAtMs = toEpochMs(
      entry.starts_at ?? entry.startsAt ?? entry.start_time ?? entry.startTime
    );
    const expiresAtMs = toEpochMs(
      entry.expires_at ?? entry.expiresAt ?? entry.end_time ?? entry.endTime
    );
    const statusRaw = String(entry.status ?? entry.state ?? '')
      .trim()
      .toLowerCase();

    const isLiveFlag =
      entry.is_live === true ||
      entry.isLive === true ||
      entry.live === true ||
      statusRaw === 'live' ||
      statusRaw === 'streaming' ||
      statusRaw === 'ongoing';

    const isEndedFlag =
      statusRaw === 'ended' ||
      statusRaw === 'finished' ||
      statusRaw === 'cancelled' ||
      statusRaw === 'canceled' ||
      statusRaw === 'expired';

    let isOfficial = null;
    if (typeof entry.is_official === 'boolean') isOfficial = entry.is_official;
    else if (typeof entry.is_mall === 'boolean') isOfficial = entry.is_mall;
    else if (typeof entry.official === 'boolean') isOfficial = entry.official;

    out.push({
      sessionId,
      platform: inferPlatform(entry),
      shop,
      shopId,
      shopName,
      liveUrl: typeof liveUrl === 'string' ? liveUrl.trim() : null,
      startsAtMs,
      expiresAtMs,
      startsAt: toIsoUtc(startsAtMs),
      expiresAt: toIsoUtc(expiresAtMs),
      isLiveFlag,
      isEndedFlag,
      isOfficial,
    });
  }

  return out;
}

export function isSessionActive(session, nowMs) {
  if (!session || !Number.isFinite(nowMs)) return false;
  if (session.isEndedFlag) return false;
  if (session.expiresAtMs != null && nowMs >= session.expiresAtMs) return false;

  if (session.isLiveFlag) {
    if (session.startsAtMs != null && nowMs < session.startsAtMs) return false;
    return true;
  }

  if (session.startsAtMs != null && session.expiresAtMs != null) {
    return nowMs >= session.startsAtMs && nowMs < session.expiresAtMs;
  }

  return false;
}

export function selectActiveLiveSessions(rawInput, nowMs) {
  const all = normalizeLiveSessions(rawInput);
  return all.filter((session) => isSessionActive(session, nowMs));
}

export function isForbiddenEndpoint(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const full = (parsed.pathname + parsed.search).toLowerCase();
    return FORBIDDEN_PATH_SUBSTRINGS.some((needle) => full.includes(needle));
  } catch {
    const lower = rawUrl.toLowerCase();
    return FORBIDDEN_PATH_SUBSTRINGS.some((needle) => lower.includes(needle));
  }
}

function readHeaderCaseInsensitive(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    return headers.get(name);
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v.join(', ') : String(v ?? '');
    }
  }
  return null;
}

export function detectBlockSignal({ status = null, headers = null, body = null, finalUrl = null } = {}) {
  if (status === 403) {
    return { blocked: true, reason: 'HTTP 403 nguồn chặn truy cập máy hoặc IP', httpStatus: 403 };
  }
  if (status === 429) {
    return { blocked: true, reason: 'HTTP 429 nguồn giới hạn tần suất', httpStatus: 429 };
  }
  if (status === 451) {
    return { blocked: true, reason: 'HTTP 451 nguồn chặn theo khu vực', httpStatus: 451 };
  }

  const cfMitigated = readHeaderCaseInsensitive(headers, 'cf-mitigated');
  if (cfMitigated && /challenge/i.test(cfMitigated)) {
    return { blocked: true, reason: 'Cloudflare challenge chống máy', httpStatus: status };
  }

  if (typeof finalUrl === 'string' && /\/(captcha|verify|security-check|buyer\/login|challenge)\b/i.test(finalUrl)) {
    return {
      blocked: true,
      reason: 'Chuyển hướng tới trang xác minh captcha hoặc đăng nhập',
      httpStatus: status,
    };
  }

  let parsedJson = null;
  if (body && typeof body === 'object') {
    parsedJson = body;
  } else if (typeof body === 'string') {
    const trimmed = body.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        parsedJson = JSON.parse(trimmed);
      } catch {
        parsedJson = null;
      }
    }
    if (!parsedJson) {
      const blockRegex =
        /(?:g-recaptcha|h-captcha|hcaptcha|cf-turnstile|cf-challenge|verify you are human|access denied|request blocked|anti[_-]?bot|captcha|xác minh.*người|truy cập bị từ chối)/i;
      if (blockRegex.test(trimmed)) {
        return {
          blocked: true,
          reason: 'Phát hiện trang captcha hoặc chống máy trong phản hồi',
          httpStatus: status,
        };
      }
      if (status === 503 && /cloudflare|attention required|just a moment/i.test(trimmed)) {
        return {
          blocked: true,
          reason: 'HTTP 503 màn chắn chống máy',
          httpStatus: 503,
        };
      }
    }
  }

  if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
    const errCode = parsedJson.error ?? parsedJson.err_code ?? parsedJson.code;
    if (errCode === 90309999 || String(errCode) === '90309999') {
      return {
        blocked: true,
        reason: 'API trả mã 90309999 chống máy',
        httpStatus: status,
      };
    }
    if (parsedJson.verify_url || parsedJson.captcha_url) {
      return {
        blocked: true,
        reason: 'API yêu cầu xác minh captcha',
        httpStatus: status,
      };
    }
    if (parsedJson.is_customized === true && errCode) {
      return {
        blocked: true,
        reason: 'API trả phản hồi chặn tùy biến chống máy',
        httpStatus: status,
      };
    }
    const msg = String(
      parsedJson.error_msg ?? parsedJson.message ?? parsedJson.msg ?? parsedJson.error_description ?? ''
    );
    if (/(?:captcha|anti[_-]?bot|too many requests|rate limit|access denied|forbidden|blocked|verify)/i.test(msg)) {
      return {
        blocked: true,
        reason: `API báo chặn: ${msg.slice(0, 120)}`,
        httpStatus: status,
      };
    }
  }

  return { blocked: false, reason: null, httpStatus: status };
}

export function itemMatchesSessionShop(rawItem, session) {
  if (!rawItem || typeof rawItem !== 'object' || !session) return false;

  const itemPlatform = inferPlatform(rawItem);
  if (itemPlatform !== 'unknown' && session.platform !== 'unknown' && itemPlatform !== session.platform) {
    return false;
  }

  if (rawItem._boundToSession === true) {
    return true;
  }

  if (rawItem.session_id != null && String(rawItem.session_id).trim() !== '') {
    if (String(rawItem.session_id).trim() !== session.sessionId) {
      return false;
    }
  }

  const rawShopId =
    rawItem.shop_id ?? rawItem.shopId ?? rawItem.merchant_id ?? rawItem.seller_id ?? null;
  if (rawShopId != null && String(rawShopId).trim() !== '') {
    const itemShopId = String(rawShopId).trim();
    if (session.shopId) {
      return itemShopId === session.shopId;
    }
    return normalizeTextKey(itemShopId) === normalizeTextKey(session.shop);
  }

  const rawShopName =
    rawItem.shop_name ?? rawItem.shopName ?? rawItem.merchant_name ?? rawItem.merchant ?? rawItem.brand ?? null;
  if (rawShopName != null && String(rawShopName).trim() !== '') {
    const itemKey = normalizeTextKey(rawShopName);
    const sessionKey = normalizeTextKey(session.shopName || session.shop);
    return itemKey.length >= 2 && itemKey === sessionKey;
  }

  return false;
}

/**
 * Chuan hoa 1 mon gia tu nguon M2.
 * Chi doc gia dang ban/gia live; TUYET DOI khong doc gia gach (original_price, strike_price...).
 */
export function normalizePriceItem(raw, { session, source, at, priceScale = 1 } = {}) {
  if (!raw || typeof raw !== 'object' || !session || !source || !at) return null;
  if (!itemMatchesSessionShop(raw, session)) return null;

  const rawItemId =
    raw.item_id ?? raw.itemId ?? raw.product_id ?? raw.productId ?? raw.sku ?? raw.id ?? null;
  const item = rawItemId != null ? String(rawItemId).trim() : '';
  if (!item) return null;

  const rawPrice =
    raw.live_price ??
    raw.livePrice ??
    raw.sale_price ??
    raw.salePrice ??
    raw.current_price ??
    raw.currentPrice ??
    raw.price ??
    null;
  const price = parseVndPrice(rawPrice, { priceScale });
  if (price == null) return null;

  let inStock = null;
  if (typeof raw.in_stock === 'boolean') {
    inStock = raw.in_stock ? 1 : 0;
  } else if (raw.in_stock === 0 || raw.in_stock === 1) {
    inStock = raw.in_stock;
  } else if (typeof raw.stock === 'number' && Number.isFinite(raw.stock)) {
    inStock = raw.stock > 0 ? 1 : 0;
  } else if (typeof raw.availability === 'string') {
    if (/OutOfStock|SoldOut/i.test(raw.availability)) inStock = 0;
    else if (/InStock/i.test(raw.availability)) inStock = 1;
  }

  const rawName = raw.item_name ?? raw.itemName ?? raw.name ?? raw.title ?? null;
  const itemName = rawName != null && String(rawName).trim() ? String(rawName).trim() : null;

  return {
    session_id: session.sessionId,
    platform: session.platform,
    shop: session.shop,
    shop_name: session.shopName || null,
    item,
    item_name: itemName,
    price,
    in_stock: inStock,
    source: String(source),
    at,
  };
}

function collectJsonLdProducts(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) collectJsonLdProducts(child, out);
    return;
  }
  const rawTypes = node['@type'];
  const types = Array.isArray(rawTypes) ? rawTypes : rawTypes ? [rawTypes] : [];
  if (types.some((t) => typeof t === 'string' && t.toLowerCase() === 'product')) {
    out.push(node);
  }
  if (node['@graph']) {
    collectJsonLdProducts(node['@graph'], out);
  }
}

export function extractPriceFromJsonLdHtml(
  html,
  { session, itemIdFallback = null, source = 'item_page', at } = {}
) {
  if (typeof html !== 'string' || !html.trim() || !session || !at) return [];
  const regex = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const products = [];
  let match;
  while ((match = regex.exec(html)) !== null) {
    const content = match[1]?.trim();
    if (!content) continue;
    try {
      const parsed = JSON.parse(content);
      collectJsonLdProducts(parsed, products);
    } catch {
      // Bo qua khoi JSON-LD loi cu phap
    }
  }

  const items = [];
  for (const product of products) {
    const offersRaw = product.offers;
    const offers = Array.isArray(offersRaw) ? offersRaw : offersRaw ? [offersRaw] : [];
    for (const offer of offers) {
      if (!offer || typeof offer !== 'object') continue;
      const currency = offer.priceCurrency ? String(offer.priceCurrency).trim().toUpperCase() : 'VND';
      if (currency !== 'VND') continue;

      const offerType = String(offer['@type'] || '').toLowerCase();
      let candidatePrice = null;
      if (offerType === 'aggregateoffer') {
        const low = parseVndPrice(offer.lowPrice);
        const high = parseVndPrice(offer.highPrice);
        if (low != null && high != null && low === high) {
          candidatePrice = low;
        }
      } else {
        candidatePrice = parseVndPrice(offer.price);
      }

      if (candidatePrice == null) continue;
      const normalized = normalizePriceItem(
        {
          _boundToSession: true,
          item_id: product.sku ?? product.productID ?? product.mpn ?? itemIdFallback,
          item_name: product.name ?? null,
          price: candidatePrice,
          availability: offer.availability ?? null,
        },
        { session, source, at }
      );
      if (normalized) items.push(normalized);
    }
  }

  return items;
}

function normalizeVoucherScope(raw) {
  const rawScope = String(raw.scope ?? raw.voucher_scope ?? raw.type ?? raw.voucher_type ?? '')
    .trim()
    .toLowerCase();
  if (['live', 'live_only', 'livestream', 'live_voucher'].includes(rawScope)) return 'live_only';
  if (['shop', 'seller', 'mall', 'brand', 'shop_voucher'].includes(rawScope)) return 'shop';
  if (['hidden', 'secret', 'private'].includes(rawScope)) return 'hidden';
  if (['platform', 'sitewide', 'san'].includes(rawScope)) return 'platform';

  if (raw.live_only === true || raw.session_id || raw.sessionId) return 'live_only';
  if (raw.shop_id || raw.shopId) return 'shop';
  return 'platform';
}

export function normalizeVouchers(rawInput) {
  if (!rawInput) return [];
  const list = Array.isArray(rawInput)
    ? rawInput
    : Array.isArray(rawInput.vouchers)
      ? rawInput.vouchers
      : Array.isArray(rawInput.codes)
        ? rawInput.codes
        : Array.isArray(rawInput.items)
          ? rawInput.items
          : Array.isArray(rawInput.data)
            ? rawInput.data
            : [];

  const out = [];
  for (const v of list) {
    if (!v || typeof v !== 'object') continue;
    const rawCode = v.code ?? v.voucher_code ?? v.voucherCode ?? '';
    const code = String(rawCode).trim().toUpperCase();
    if (!code) continue;

    const statusRaw = String(v.status ?? '').trim().toLowerCase();
    const exhausted =
      v.is_used_up === true ||
      v.exhausted === true ||
      ['expired', 'exhausted', 'inactive', 'disabled'].includes(statusRaw);

    const remaining =
      typeof v.remaining === 'number' && Number.isFinite(v.remaining) ? v.remaining : null;

    const rawMinSpend = v.min_spend ?? v.minSpend ?? v.min_order ?? v.minOrder;
    let minSpend = 0;
    if (rawMinSpend != null && rawMinSpend !== '' && rawMinSpend !== 0 && rawMinSpend !== '0') {
      const parsedMin = parseVndPrice(rawMinSpend);
      if (parsedMin == null) continue; // Khong tu y ha min_spend loi ve 0
      minSpend = parsedMin;
    }

    const explicitType = String(v.discount_type ?? v.discountType ?? '').trim().toLowerCase();
    const hasPercentField = v.discount_percent != null || v.discountPercent != null || v.percent != null;
    let discountType = 'fixed';
    let discountValue = null;
    let maxDiscount = null;

    if (explicitType === 'percent' || (explicitType === '' && hasPercentField)) {
      const pct = Number(v.discount_percent ?? v.discountPercent ?? v.percent ?? v.discount_value ?? v.discountValue);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) continue;
      discountType = 'percent';
      discountValue = pct;
      const rawCap = v.max_discount ?? v.maxDiscount ?? v.cap;
      if (rawCap != null && rawCap !== '') {
        maxDiscount = parseVndPrice(rawCap);
        if (maxDiscount == null) continue;
      }
    } else {
      const fixed = parseVndPrice(
        v.discount_value ?? v.discountValue ?? v.discount_amount ?? v.discountAmount ?? v.amount
      );
      if (fixed == null) continue;
      discountType = 'fixed';
      discountValue = fixed;
    }

    const sessionId =
      v.session_id ?? v.sessionId ? String(v.session_id ?? v.sessionId).trim() : null;
    const shopId =
      v.shop_id ?? v.shopId ?? v.merchant_id
        ? String(v.shop_id ?? v.shopId ?? v.merchant_id).trim()
        : null;
    const shopName =
      v.shop_name ?? v.shopName ?? v.brand
        ? String(v.shop_name ?? v.shopName ?? v.brand).trim()
        : null;

    const itemIds = Array.isArray(v.item_ids ?? v.itemIds)
      ? (v.item_ids ?? v.itemIds)
          .map((x) => (x != null ? String(x).trim() : ''))
          .filter(Boolean)
      : null;

    const startsAtMs = toEpochMs(v.starts_at ?? v.startsAt ?? v.start_time ?? v.startTime);
    const expiresAtMs = toEpochMs(v.expires_at ?? v.expiresAt ?? v.end_time ?? v.endTime);

    out.push({
      code,
      platform: inferPlatform(v),
      scope: normalizeVoucherScope(v),
      session_id: sessionId || null,
      shop_id: shopId || null,
      shop_name: shopName || null,
      item_ids: itemIds && itemIds.length > 0 ? itemIds : null,
      discount_type: discountType,
      discount_value: discountValue,
      max_discount: maxDiscount,
      min_spend: minSpend,
      starts_at_ms: startsAtMs,
      expires_at_ms: expiresAtMs,
      starts_at: toIsoUtc(startsAtMs),
      expires_at: toIsoUtc(expiresAtMs),
      remaining,
      exhausted,
      stackable: v.stackable === true,
      live_eligible: v.live_eligible !== false,
      live_only_flag: v.live_only === true,
      source: String(v.source || 'voucher_pool'),
    });
  }

  return out;
}

export function matchVouchersForSession(vouchers, session, nowMs) {
  if (!Array.isArray(vouchers) || !session || !Number.isFinite(nowMs)) return [];
  const matched = [];
  const seenCodes = new Set();

  for (const v of vouchers) {
    if (!v || !v.code) continue;
    if (v.exhausted) continue;
    if (v.remaining != null && v.remaining <= 0) continue;
    if (!v.live_eligible) continue;
    if (v.starts_at_ms != null && nowMs < v.starts_at_ms) continue;
    if (v.expires_at_ms != null && nowMs >= v.expires_at_ms) continue;

    // Kiem khop san
    if (session.platform !== 'unknown') {
      if (v.platform !== 'unknown' && v.platform !== session.platform) continue;
      if (v.platform === 'unknown' && !v.session_id && !v.shop_id) continue;
    }

    // Kiem gan dung phien / dung gian
    if (v.session_id) {
      if (v.session_id !== session.sessionId) continue;
      if (v.shop_id && session.shopId && v.shop_id !== session.shopId) continue;
    } else if (v.shop_id) {
      const targetShop = session.shopId || session.shop;
      if (v.shop_id !== targetShop) continue;
    } else if (v.shop_name) {
      const vKey = normalizeTextKey(v.shop_name);
      const sKey = normalizeTextKey(session.shopName || session.shop);
      if (!vKey || vKey !== sKey) continue;
    } else {
      // Ma khong gan shop/session chi duoc gan neu la ma live (live_only hoac hidden live)
      const isPlatformLive = v.scope === 'live_only' || (v.scope === 'hidden' && v.live_only_flag);
      if (!isPlatformLive) continue;
    }

    if (seenCodes.has(v.code)) continue;
    seenCodes.add(v.code);

    matched.push({
      ...v,
      session_id: session.sessionId,
      shop: session.shop,
      platform: session.platform !== 'unknown' ? session.platform : v.platform,
    });
  }

  return matched;
}

export function computeVoucherDiscount(price, voucher, itemId = null, nowMs = null) {
  if (!Number.isSafeInteger(price) || price <= 0 || !voucher) return 0;
  if (voucher.exhausted) return 0;
  if (voucher.remaining != null && voucher.remaining <= 0) return 0;
  if (nowMs != null) {
    if (voucher.starts_at_ms != null && nowMs < voucher.starts_at_ms) return 0;
    if (voucher.expires_at_ms != null && nowMs >= voucher.expires_at_ms) return 0;
  }
  if (voucher.item_ids && voucher.item_ids.length > 0) {
    if (!itemId || !voucher.item_ids.includes(String(itemId))) return 0;
  }
  if (price < (voucher.min_spend || 0)) return 0;

  let discount = 0;
  if (voucher.discount_type === 'percent') {
    discount = Math.floor((price * voucher.discount_value) / 100);
    if (voucher.max_discount != null) {
      discount = Math.min(discount, voucher.max_discount);
    }
  } else {
    discount = Math.round(voucher.discount_value);
  }

  if (!Number.isFinite(discount) || discount <= 0) return 0;
  return Math.min(price, discount);
}

function compareVoucherCandidate(a, b) {
  if (a.discount !== b.discount) return a.discount - b.discount;
  // Cung muc giam thi uu tien it ma hon (de khach de dung)
  if (a.applied.length !== b.applied.length) return b.applied.length - a.applied.length;
  if (a.priority !== b.priority) return a.priority - b.priority;
  return b.codeKey.localeCompare(a.codeKey);
}

export function applyBestVouchersToItem(price, itemId, sessionVouchers, nowMs = null) {
  if (!Number.isSafeInteger(price) || price <= 0 || !Array.isArray(sessionVouchers) || sessionVouchers.length === 0) {
    return {
      voucher_code: null,
      voucher_discount: 0,
      final_price: Number.isSafeInteger(price) && price > 0 ? price : 0,
      voucher_scope: null,
      applied_vouchers: [],
    };
  }

  let best = null;

  // 1. Xet tung ma don le
  for (const v of sessionVouchers) {
    const d = computeVoucherDiscount(price, v, itemId, nowMs);
    if (d <= 0) continue;
    const candidate = {
      discount: d,
      codeKey: v.code,
      scopeLabel: v.scope,
      priority: SCOPE_PRIORITY[v.scope] || 0,
      applied: [{ code: v.code, scope: v.scope, discount: d }],
    };
    if (!best || compareVoucherCandidate(candidate, best) > 0) {
      best = candidate;
    }
  }

  // 2. Xet ghep than trong: toi da 1 ma shop + 1 ma live_only CHI KHI ca 2 khai bao stackable=true
  const shopStackable = sessionVouchers.filter((v) => v.scope === 'shop' && v.stackable === true);
  const liveStackable = sessionVouchers.filter((v) => v.scope === 'live_only' && v.stackable === true);

  for (const sv of shopStackable) {
    const dShop = computeVoucherDiscount(price, sv, itemId, nowMs);
    if (dShop <= 0) continue;
    const afterShop = price - dShop;
    if (afterShop <= 0) continue;

    for (const lv of liveStackable) {
      if (lv.code === sv.code) continue;
      // Kiem min_spend va tinh phan tram tren gia sau ma gian de khong hua qua muc
      const dLive = computeVoucherDiscount(afterShop, lv, itemId, nowMs);
      if (dLive <= 0) continue;
      const totalDiscount = Math.min(price, dShop + dLive);
      const candidate = {
        discount: totalDiscount,
        codeKey: `${sv.code}+${lv.code}`,
        scopeLabel: 'shop+live_only',
        priority: SCOPE_PRIORITY.live_only,
        applied: [
          { code: sv.code, scope: sv.scope, discount: dShop },
          { code: lv.code, scope: lv.scope, discount: dLive },
        ],
      };
      if (!best || compareVoucherCandidate(candidate, best) > 0) {
        best = candidate;
      }
    }
  }

  if (!best) {
    return {
      voucher_code: null,
      voucher_discount: 0,
      final_price: price,
      voucher_scope: null,
      applied_vouchers: [],
    };
  }

  return {
    voucher_code: best.codeKey,
    voucher_discount: best.discount,
    final_price: Math.max(0, price - best.discount),
    voucher_scope: best.scopeLabel,
    applied_vouchers: best.applied,
  };
}

export function buildLivePriceRows({
  items,
  session,
  sessionVouchers = [],
  previousMap = new Map(),
  nowMs,
  heartbeatMinutes = 120,
  maxItemsPerShop = 40,
} = {}) {
  if (!Array.isArray(items) || !session || !Number.isFinite(nowMs)) {
    return { allRows: [], rowsToWrite: [], skippedUnchangedCount: 0, stepChanges: [] };
  }

  // Khu trung mon trong cung luot quet (uu tien con hang va gia hop le thap hon)
  const deduped = new Map();
  for (const it of items) {
    if (!it || !it.item || !Number.isSafeInteger(it.price) || it.price <= 0) continue;
    const existing = deduped.get(it.item);
    if (!existing) {
      deduped.set(it.item, it);
      continue;
    }
    const existingInStock = existing.in_stock === 1 ? 1 : 0;
    const candidateInStock = it.in_stock === 1 ? 1 : 0;
    if (candidateInStock > existingInStock || (candidateInStock === existingInStock && it.price < existing.price)) {
      deduped.set(it.item, it);
    }
  }

  const cappedItems = Array.from(deduped.values()).slice(0, Math.max(1, maxItemsPerShop));
  const heartbeatMs = Math.max(1, heartbeatMinutes) * 60 * 1000;

  const allRows = [];
  const rowsToWrite = [];
  const stepChanges = [];
  let skippedUnchangedCount = 0;

  for (const it of cappedItems) {
    const m5 = applyBestVouchersToItem(it.price, it.item, sessionVouchers, nowMs);
    const key = `${session.sessionId}::${session.shop}::${it.item}`;
    const prev = previousMap instanceof Map ? previousMap.get(key) || null : null;

    const prevPrice =
      prev && Number.isSafeInteger(prev.price) && prev.price > 0 ? prev.price : null;
    const prevAtMs = prev ? toEpochMs(prev.at) : null;
    const elapsedMs = prevAtMs != null ? nowMs - prevAtMs : Infinity;

    const changed =
      !prev ||
      prev.price !== it.price ||
      prev.final_price !== m5.final_price ||
      (prev.voucher_code ?? null) !== (m5.voucher_code ?? null) ||
      (prev.in_stock ?? null) !== (it.in_stock ?? null);

    const heartbeatDue = elapsedMs >= heartbeatMs;
    const shouldWrite = changed || heartbeatDue;

    const row = {
      session_id: session.sessionId,
      platform: session.platform,
      shop: session.shop,
      shop_name: session.shopName || it.shop_name || null,
      item: it.item,
      item_name: it.item_name || null,
      price: it.price,
      voucher_code: m5.voucher_code,
      voucher_discount: m5.voucher_discount,
      final_price: m5.final_price,
      voucher_scope: m5.voucher_scope,
      prev_price: prevPrice,
      in_stock: it.in_stock ?? null,
      source: it.source,
      at: it.at,
    };

    allRows.push(row);

    if (prevPrice != null && prevPrice !== it.price) {
      stepChanges.push({
        session_id: session.sessionId,
        shop: session.shop,
        item: it.item,
        from_price: prevPrice,
        to_price: it.price,
        delta: it.price - prevPrice,
      });
    }

    if (shouldWrite) {
      rowsToWrite.push(row);
    } else {
      skippedUnchangedCount += 1;
    }
  }

  return { allRows, rowsToWrite, skippedUnchangedCount, stepChanges };
}

/**
 * Luat muc 2 KE_HOACH_SAN_LIVE_0912.md:
 * Nguon loi thi giu ban tot gan nhat, khong day du lieu roi qua nua.
 */
export function evaluateDropGuard({
  previousGoodCount = 0,
  currentRowCount = 0,
  hadSourceErrorsOrBlocks = false,
  minRetentionRatio = 0.5,
} = {}) {
  if (!hadSourceErrorsOrBlocks || previousGoodCount < 2) {
    return {
      keepPrevious: false,
      ratio: previousGoodCount > 0 ? currentRowCount / previousGoodCount : 1,
    };
  }
  const ratio = currentRowCount / previousGoodCount;
  return {
    keepPrevious: ratio < minRetentionRatio,
    ratio,
  };
}

export function determineExitCode({
  inputBlocked = false,
  inputError = false,
  activeSessionCount = 0,
  totalRowsObserved = 0,
  blockedSourcesCount = 0,
  dropGuardTriggered = false,
  strictNonEmpty = false,
} = {}) {
  if (inputBlocked) return EXIT_CODES.BLOCKED_IP_OR_CAPTCHA;
  if (inputError) return EXIT_CODES.ERROR_OR_EMPTY;
  if (dropGuardTriggered) return EXIT_CODES.DROP_GUARD_HELD;

  if (activeSessionCount === 0) {
    return strictNonEmpty ? EXIT_CODES.ERROR_OR_EMPTY : EXIT_CODES.OK;
  }

  if (totalRowsObserved === 0) {
    return blockedSourcesCount > 0
      ? EXIT_CODES.BLOCKED_IP_OR_CAPTCHA
      : EXIT_CODES.ERROR_OR_EMPTY;
  }

  return EXIT_CODES.OK;
}
