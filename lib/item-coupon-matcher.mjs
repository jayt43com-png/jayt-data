import {normalizePlatform} from './platform-normalize.mjs';
import {snapshotGoPath} from './site-snapshot.mjs';

const DAY_MS = 24 * 3600000;
const DOMAIN_BY_PLATFORM = Object.freeze({
 shopee: 'shopee.vn',
 lazada: 'lazada.vn',
 tiktokshop: 'tiktok.com',
 tiki: 'tiki.vn',
 cellphones: 'cellphones.com.vn'
});
const NEW_USER_RE = /khách\s*mới|bạn\s*mới|đơn\s*đầu\s*tiên|new\s*user|thành\s*viên\s*mới/iu;
const FREESHIP_RE = /freeship|miễn\s*phí\s*vận\s*chuyển|phí\s*ship|hỗ\s*trợ\s*phí\s*vận\s*chuyển/iu;
const SHOP_TERMS_RE = /^chỉ\s*áp\s*(?:cho\s*shop|tại\s*gian\s*hàng)/iu;
const BRACKET_SHOP_RE = /^\[([^\]]+)\]\s*-/;

const parseTimeMs = value => {
 if (typeof value === 'number' && Number.isFinite(value)) return value;
 if (typeof value !== 'string' || !value.trim()) return NaN;
 const norm = value.trim().replace(/\//g, '-');
 if (/^\d{4}-\d{2}-\d{2}$/.test(norm)) return Date.parse(`${norm}T16:59:59.000Z`);
 return Date.parse(norm);
};

const normText = value => String(value ?? '')
 .normalize('NFD')
 .replace(/[\u0300-\u036f]/g, '')
 .replace(/đ/gi, 'd')
 .toLowerCase()
 .trim();

const parseMoneyToken = (numStr, unitStr) => {
 const raw = String(numStr || '').trim();
 if (!raw) return null;
 const u = String(unitStr || '').toLowerCase();
 if (/^(tr|triệu|trieu|m)$/i.test(u)) {
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 1000000) : null;
 }
 if (/^k|nghìn|nghin$/i.test(u)) {
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 1000) : null;
 }
 const digits = raw.replace(/[.,\s]/g, '');
 const n = Number(digits);
 return Number.isSafeInteger(n) ? n : null;
};

const parseDiscountMeta = raw => {
 const blob = `${raw.title ?? ''} ${raw.reason ?? ''} ${raw.terms ?? ''} ${raw.description ?? ''}`;
 let minSpend = [raw.min_spend, raw.minimum_spend, raw.minimumSpendVnd, raw.classification?.minimum_spend]
  .find(v => Number.isSafeInteger(v) && v >= 0);
 if (minSpend === undefined) {
  const m = /(?:đơn(?:\s*hàng)?\s*(?:tối\s*thiểu|từ)|tối\s*thiểu)\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|k|nghìn|nghin|vnđ|vnd|đ)?/iu.exec(blob);
  if (m) {
   const parsed = parseMoneyToken(m[1], m[2] || '');
   if (Number.isSafeInteger(parsed) && parsed >= 0) minSpend = parsed;
  } else if (/0\s*(?:vnđ|vnd|đ)\b|không\s+giới\s+hạn/iu.test(blob)) {
   minSpend = 0;
  }
 }

 const rawKind = String(raw.kind ?? raw.discount_type ?? raw.classification?.kind ?? '').toUpperCase();
 let kind = rawKind === 'PERCENT' || rawKind === 'PERCENTAGE' ? 'PERCENT'
  : (rawKind === 'AMOUNT' || rawKind === 'FIXED' ? 'AMOUNT' : null);

 let value = [raw.discount_percentage, raw.discountPercent, raw.value, raw.discount_value, raw.discountValueVnd, raw.discount_vnd, raw.classification?.discount_value]
  .find(v => Number.isSafeInteger(v) && v > 0);
 let maxDiscount = [raw.max_discount, raw.maxDiscountVnd, raw.max_value, raw.classification?.max_value]
  .find(v => Number.isSafeInteger(v) && v > 0) ?? null;

 if (kind === 'PERCENT' && raw.discount_percentage == null && raw.discountPercent == null && Number.isSafeInteger(raw.value) && raw.value > 0 && raw.value <= 100) {
  value = raw.value;
 }
 if (!kind || !Number.isSafeInteger(value) || value <= 0) {
  const pctM = /giảm\s*(\d{1,2})\s*%(?:[^0-9]*tối\s*đa\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|k|nghìn|đ)?)?/iu.exec(blob);
  if (pctM) {
   kind = 'PERCENT';
   value = Number(pctM[1]);
   if (!maxDiscount && pctM[2]) maxDiscount = parseMoneyToken(pctM[2], pctM[3] || 'k');
  } else {
   const amtM = /giảm\s*(\d+(?:[.,]\d+)*)\s*(tr|triệu|k|nghìn|vnđ|vnd|đ)/iu.exec(blob);
   if (amtM) {
    kind = 'AMOUNT';
    value = parseMoneyToken(amtM[1], amtM[2]);
   }
  }
 }
 if (!kind && Number.isSafeInteger(value) && value >= 1000) kind = 'AMOUNT';
 return {minSpend: Number.isSafeInteger(minSpend) ? minSpend : null, kind, value: Number.isSafeInteger(value) ? value : null, maxDiscount};
};

export function extractShopeeShopId(item) {
 if (!item || typeof item !== 'object') return null;
 const direct = item.shop_id ?? item.shopId;
 if (direct != null && String(direct).trim() && String(direct).trim() !== '0') return String(direct).trim();
 const urls = [
  item.source?.url,
  item.sourceUrl,
  item.source_url,
  item.product_url,
  item.url,
  item.marketplaceEvidence?.sourceUrl,
  item.discountEvidence?.sourceUrl,
  item.affiliate_url,
  item.affiliateUrl
 ];
 for (const raw of urls) {
  if (typeof raw !== 'string' || !raw.trim()) continue;
  let candidate = raw.trim();
  try {
   const parsed = new URL(candidate);
   const inner = parsed.searchParams.get('url');
   if (inner) candidate = inner;
  } catch {}
  const m1 = /shopee\.vn\/product\/(\d+)\/\d+/i.exec(candidate);
  if (m1) return m1[1];
  const m2 = /-i\.(\d+)\.\d+/i.exec(candidate);
  if (m2) return m2[1];
 }
 return null;
}

export function inferCouponScope(raw) {
 if (!raw || typeof raw !== 'object') return 'shop';
 const shopId = raw.shop_id ?? raw.shopId;
 if (shopId != null && String(shopId).trim() && String(shopId).trim() !== '0') return 'shop';
 const explicit = String(raw.scope ?? '').trim().toLowerCase();
 const title = String(raw.title ?? raw.name ?? '').trim();
 const terms = String(raw.terms ?? raw.reason ?? raw.description ?? '').trim();
 if (explicit === 'shop' || SHOP_TERMS_RE.test(terms)) return 'shop';
 const m = BRACKET_SHOP_RE.exec(title);
 if (m && !/^(shopee|lazada|tiki|tiktok|cellphones)\b/iu.test(m[1].trim())) return 'shop';
 if (explicit === 'category' || explicit === 'nganh' || (Array.isArray(raw.category_ids) && raw.category_ids.length > 0)) return 'category';
 if (explicit === 'platform_wide' || explicit === 'platform' || explicit === 'toan_san') return 'platform_wide';
 return 'shop';
}

export function normalizeCouponCandidate(raw, {now = Date.now(), maxCheckedAgeMs = DAY_MS} = {}) {
 if (!raw || typeof raw !== 'object') return null;
 if (raw.fixtureOnly === true) return null;
 const code = typeof raw.code === 'string' ? raw.code.trim() : '';
 if (!code) return null;
 if (raw.status && raw.status !== 'AVAILABLE') return null;
 const plat = normalizePlatform(raw.platform ?? raw.merchant);
 if (!plat) return null;
 const blob = `${raw.title ?? raw.name ?? ''} ${raw.reason ?? ''} ${raw.terms ?? ''} ${raw.description ?? ''}`;
 if (raw.new_user_only === true || NEW_USER_RE.test(blob)) return null;
 if (
  raw.freeshipHighlight === true ||
  raw.isFreeship === true ||
  String(raw.kind ?? '').toUpperCase() === 'FREESHIP' ||
  String(raw.discount_type ?? '').toLowerCase() === 'freeship' ||
  FREESHIP_RE.test(blob)
 ) return null;

 const expMs = parseTimeMs(raw.expires_at ?? raw.expiresAt ?? raw.end_time);
 if (!Number.isFinite(expMs) || expMs <= now) return null;

 const ckRaw = raw.source?.checkedAt ?? raw.checked_at ?? raw.observed_at ?? raw.observedAt;
 const ckMs = ckRaw != null ? parseTimeMs(ckRaw) : now;
 if (!Number.isFinite(ckMs) || ckMs > now || (Number.isFinite(maxCheckedAgeMs) && now - ckMs > maxCheckedAgeMs)) return null;

 const goPath = snapshotGoPath(raw.go_path ?? raw.goPath ?? raw.source?.goPath);
 if (!goPath) return null;

 const {minSpend, kind, value, maxDiscount} = parseDiscountMeta(raw);
 if (!Number.isSafeInteger(minSpend) || minSpend < 0) return null;
 if (kind !== 'AMOUNT' && kind !== 'PERCENT') return null;
 if (!Number.isSafeInteger(value) || value <= 0) return null;
 if (kind === 'PERCENT' && (value > 90 || !Number.isSafeInteger(maxDiscount) || maxDiscount <= 0)) return null;

 const scope = inferCouponScope(raw);
 const rawShopId = raw.shop_id ?? raw.shopId;
 const shopId = rawShopId != null && String(rawShopId).trim() && String(rawShopId).trim() !== '0' ? String(rawShopId).trim() : null;
 if (scope === 'shop' && !shopId && !(Array.isArray(raw.applies_to) && raw.applies_to.length)) return null;

 const categoryIds = Array.isArray(raw.category_ids) ? raw.category_ids.map(String).filter(Boolean) : [];
 const appliesTo = Array.isArray(raw.applies_to) && raw.applies_to.length
  ? raw.applies_to.map(row => (typeof row === 'string' ? row : row?.item_id ?? row?.itemId)).filter(Boolean).map(String)
  : null;

 const rawId = String(raw.voucher_id ?? raw.id ?? `${plat}:${code}`);
 const voucherId = rawId.startsWith(`${plat}:`) ? rawId : `${plat}:${rawId}`;

 return {
  voucher_id: voucherId,
  code,
  platform: plat,
  scope,
  shop_id: shopId,
  category_ids: categoryIds,
  applies_to: appliesTo,
  min_spend: minSpend,
  kind,
  value,
  max_discount: kind === 'PERCENT' ? maxDiscount : null,
  checked_at: new Date(ckMs).toISOString(),
  expires_at: new Date(expMs).toISOString(),
  exp_ms: expMs,
  go_path: goPath,
  source_label: raw.source?.label || DOMAIN_BY_PLATFORM[plat] || `${plat}.vn`,
  terms: String(raw.terms || raw.reason || raw.description || raw.title || `Mã ${code}`).trim()
 };
}

export function computeCouponSaveVnd(coupon, priceVnd) {
 if (!coupon || !Number.isSafeInteger(priceVnd) || priceVnd <= 0) return 0;
 if (coupon.min_spend > priceVnd) return 0;
 let save = 0;
 if (coupon.kind === 'AMOUNT') save = coupon.value;
 else if (coupon.kind === 'PERCENT') {
  const raw = Math.floor((priceVnd * coupon.value) / 100);
  save = Number.isSafeInteger(coupon.max_discount) && coupon.max_discount > 0 ? Math.min(raw, coupon.max_discount) : 0;
 }
 return Number.isSafeInteger(save) && save > 0 && save < priceVnd ? save : 0;
}

export function matchItemCoupons(item, coupons = [], {now = Date.now(), limit = 3, maxCheckedAgeMs = DAY_MS} = {}) {
 const empty = {best_coupon: null, price_after_coupon: null, coupons_applicable: [], coupon_scope: null};
 if (!item || typeof item !== 'object') return empty;
 if (item.status && item.status !== 'AVAILABLE') return empty;
 if (item.listing_tier === 'C' || item.price_kind === 'LISTING') return empty;
 const price = Number(item.priceVnd ?? item.price_vnd);
 if (!Number.isSafeInteger(price) || price <= 0) return empty;
 const plat = normalizePlatform(item.platform);
 if (!plat) return empty;

 const itemShopId = plat === 'shopee'
  ? extractShopeeShopId(item)
  : (item.shop_id ?? item.shopId ? String(item.shop_id ?? item.shopId).trim() : null);

 const itemCats = new Set([
  ...(Array.isArray(item.category_ids) ? item.category_ids : []),
  ...(Array.isArray(item.category_tags) ? item.category_tags : []),
  ...(typeof item.category === 'string' && item.category.trim() ? [item.category.trim()] : [])
 ].map(normText).filter(Boolean));

 const byCode = new Map();
 for (const raw of Array.isArray(coupons) ? coupons : []) {
  const cand = raw && raw.exp_ms && raw.go_path && raw.voucher_id
   ? (raw.exp_ms > now ? raw : null)
   : normalizeCouponCandidate(raw, {now, maxCheckedAgeMs});
  if (!cand || cand.platform !== plat) continue;
  if (cand.min_spend > price) continue;

  if (cand.applies_to && cand.applies_to.length) {
   if (!item.id || !cand.applies_to.includes(String(item.id))) continue;
  }

  if (cand.scope === 'shop') {
   const byShop = Boolean(cand.shop_id && itemShopId && String(cand.shop_id) === String(itemShopId));
   const byItem = Boolean(cand.applies_to && item.id && cand.applies_to.includes(String(item.id)));
   if (!byShop && !byItem) continue;
  } else if (cand.scope === 'category') {
   if (!cand.category_ids.length || !itemCats.size) continue;
   const hit = cand.category_ids.some(cid => {
    const nc = normText(cid);
    for (const ic of itemCats) if (ic === nc || ic.includes(nc)) return true;
    return false;
   });
   if (!hit) continue;
  } else if (cand.scope !== 'platform_wide') {
   continue;
  }

  const saveVnd = computeCouponSaveVnd(cand, price);
  if (!(saveVnd > 0 && saveVnd < price)) continue;

  const entry = {
   voucher_id: cand.voucher_id,
   code: cand.code,
   platform: plat,
   scope: cand.scope,
   ...(cand.shop_id ? {shop_id: cand.shop_id} : {}),
   save_vnd: saveVnd,
   discount_vnd: saveVnd,
   min_spend: cand.min_spend,
   new_user_only: false,
   category_ids: cand.category_ids,
   kind: cand.kind,
   value: cand.value,
   ...(cand.kind === 'PERCENT' && cand.max_discount ? {max_discount: cand.max_discount} : {}),
   checked_at: cand.checked_at,
   expires_at: cand.expires_at,
   go_path: cand.go_path,
   goPath: cand.go_path,
   source: {label: cand.source_label, checkedAt: cand.checked_at, goPath: cand.go_path},
   terms: cand.terms,
   _expMs: cand.exp_ms
  };

  const codeKey = cand.code.toUpperCase();
  const prev = byCode.get(codeKey);
  if (
   !prev ||
   entry.save_vnd > prev.save_vnd ||
   (entry.save_vnd === prev.save_vnd && (entry.min_spend < prev.min_spend || (entry.min_spend === prev.min_spend && entry._expMs > prev._expMs)))
  ) {
   byCode.set(codeKey, entry);
  }
 }

 const sorted = [...byCode.values()]
  .sort((a, b) => b.save_vnd - a.save_vnd || a.min_spend - b.min_spend || b._expMs - a._expMs || a.code.localeCompare(b.code))
  .slice(0, Math.max(1, limit))
  .map(({_expMs, ...pub}) => pub);

 if (!sorted.length) return empty;
 const best = sorted[0];
 const scopeLabel = best.scope === 'platform_wide' ? 'toàn sàn' : (best.scope === 'category' ? 'ngành' : 'một shop');
 return {
  best_coupon: best,
  price_after_coupon: price - best.save_vnd,
  coupons_applicable: sorted,
  coupon_scope: scopeLabel
 };
}

export function attachItemCoupons(items = [], coupons = [], {now = Date.now(), limit = 3, maxCheckedAgeMs = DAY_MS} = {}) {
 const prepared = [];
 for (const raw of Array.isArray(coupons) ? coupons : []) {
  const norm = normalizeCouponCandidate(raw, {now, maxCheckedAgeMs});
  if (norm) prepared.push(norm);
 }
 const byPlatform = {};
 let matched = 0;
 let total = 0;
 for (const item of Array.isArray(items) ? items : []) {
  if (!item || typeof item !== 'object') continue;
  total++;
  const plat = normalizePlatform(item.platform) ?? 'unknown';
  const stat = byPlatform[plat] ?? (byPlatform[plat] = {total: 0, matched: 0});
  stat.total++;
  const res = matchItemCoupons(item, prepared, {now, limit, maxCheckedAgeMs});
  if (res.best_coupon) {
   item.best_coupon = res.best_coupon;
   item.price_after_coupon = res.price_after_coupon;
   item.coupons_applicable = res.coupons_applicable;
   item.coupon_scope = res.coupon_scope;
   matched++;
   stat.matched++;
  } else {
   delete item.best_coupon;
   delete item.price_after_coupon;
   delete item.coupons_applicable;
   delete item.coupon_scope;
  }
 }
 return {total, matched, byPlatform};
}
