import {duCanCuGia} from './can-cu-gia.mjs';
import {normalizePlatform} from './platform-normalize.mjs';
import {snapshotGoPath} from './site-snapshot.mjs';
import {isSelectiveProgramText} from './coupon-upto-classifier.mjs';

const DAY_MS = 24 * 3600000;
const DOMAIN_BY_PLATFORM = Object.freeze({
 shopee: 'shopee.vn',
 lazada: 'lazada.vn',
 tiktokshop: 'tiktok.com',
 tiki: 'tiki.vn',
 cellphones: 'cellphones.com.vn'
});
const NEW_USER_RE = /khách\s*mới|bạn\s*mới|đơn\s*đầu\s*tiên|new\s*user|thành\s*viên\s*mới/iu;
// 10/12 M2: CellphoneS "GIẢM 600.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI" was paired as everyone's coupon (4.990.000đ -> 4.390.000đ).
// Offers that need a specific card, wallet or instalment plan are not a price anyone gets: never subtract them from price_after_coupon.
export const PAYMENT_ONLY_RE = /trả\s*góp|chủ\s*thẻ|thẻ\s*(tín\s*dụng|ghi\s*nợ|thanh\s*toán|quốc\s*tế)|(thanh\s*toán|bằng|qua|mở)\s[^.]{0,40}?(\bthẻ\b|mastercard|visa|\bjcb\b|napas|momo|zalopay|vnpay|shopeepay|kredivo|paylater|ngân\s*hàng|techcom|vpbank|vikki|vietcombank|vietinbank|bidv|sacombank|tpbank|hdbank|\bvib\b|shinhan|hsbc|\bocb\b|\bshb\b|\bmsb\b|\bacb\b|pvcombank|nam\s*á)/iu;
const FREESHIP_RE = /freeship|miễn\s*phí\s*vận\s*chuyển|phí\s*ship|hỗ\s*trợ\s*phí\s*vận\s*chuyển/iu;
const SHOP_TERMS_RE = /^chỉ\s*áp\s*(?:cho\s*shop|tại\s*gian\s*hàng)/iu;
const BRACKET_SHOP_RE = /^\[([^\]]+)\]\s*-/;
const BANK_CARD_RE = /thẻ\s*(?:tín\s*dụng|thanh\s*toán|quốc\s*tế)?|\b(?:visa|mastercard|jcb|vikki|acb|vpbank|techcombank|hsbc|bidv|vib|msb|ncb|uob|shinhan|sacombank|pvcombank|home\s*credit|vietbank|standard\s*chartered|payoo|kredivo|momo|vnpay|zalopay)\b/iu;

const PRODUCT_LINE_RULES = [
 {detect: /\biphone[\s-]*18\b/i, match: /\biphone[\s-]*18\b/i},
 {detect: /\biphone[\s-]*duo\b/i, match: /\biphone[\s-]*duo\b/i},
 {detect: /\biphone[\s-]*17\b/i, match: /\biphone[\s-]*17\b/i},
 {detect: /\biphone[\s-]*16\b/i, match: /\biphone[\s-]*16\b/i},
 {detect: /\biphone[\s-]*15\b/i, match: /\biphone[\s-]*15\b/i},
 {detect: /\biphone[\s-]*14\b/i, match: /\biphone[\s-]*14\b/i},
 {detect: /\bmacbook\b/i, match: /\bmacbook\b/i},
 {detect: /\bipad\b/i, match: /\bipad\b/i},
 {detect: /\bapple[\s-]*watch\b/i, match: /\bapple[\s-]*watch\b/i},
 {detect: /\bairpods\b/i, match: /\bairpods\b/i},
 {detect: /\bgalaxy[\s-]*s2[0-9]\b/i, match: /\bgalaxy[\s-]*s2[0-9]\b/i},
 {detect: /\bgalaxy[\s-]*z\b/i, match: /\bgalaxy[\s-]*z\b/i},
 {detect: /\bsamsung[\s-]*galaxy\b/i, match: /\bgalaxy\b/i},
 {detect: /\benchanteur\b/i, match: /\benchanteur\b/i},
 {detect: /\bsensodyne\b/i, match: /\bsensodyne\b/i},
 {detect: /\banessa\b/i, match: /\banessa\b/i}
];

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

const extractProductRestrictions = raw => {
 const hay = `${raw.id ?? ''} ${raw.voucher_id ?? ''} ${raw.slug ?? ''} ${raw.title ?? ''} ${raw.name ?? ''} ${raw.terms ?? ''} ${raw.reason ?? ''} ${raw.description ?? ''}`;
 const patterns = [];
 for (const rule of PRODUCT_LINE_RULES) {
  if (rule.detect.test(hay)) patterns.push(rule.match);
 }
 // Generic iPhone restriction when no specific generation matched above.
 if (!patterns.length && /\biphone\b/i.test(hay)) patterns.push(/\biphone\b/i);
 return patterns;
};

const deriveOfferLabel = (raw, plat, isFreeship, isBankCard) => {
 if (isFreeship) return 'Miễn phí vận chuyển';
 const title = String(raw.title ?? raw.name ?? '').replace(/https?:\/\/\S+/gi, '').replace(/[<>]/g, '').trim();
 const hay = `${raw.partner ?? ''} ${title} ${raw.id ?? ''} ${raw.voucher_id ?? ''}`;
 const bankPairs = [
  [/vikki/i, 'Thẻ Mastercard Vikki'],
  [/acb/i, 'Thẻ ACB Visa'],
  [/vpbank/i, 'Thẻ VPBank Mastercard'],
  [/techcombank/i, 'Thẻ Techcombank'],
  [/\bjcb\b/i, 'Thẻ JCB'],
  [/hsbc/i, 'Thẻ HSBC'],
  [/bidv/i, 'Thẻ BIDV'],
  [/shinhan/i, 'Thẻ Shinhan'],
  [/sacombank/i, 'Thẻ Sacombank'],
  [/pvcombank/i, 'Thẻ PVcomBank'],
  [/standard\s*chartered/i, 'Thẻ Standard Chartered'],
  [/home\s*credit/i, 'Thẻ Home Credit'],
  [/vietbank/i, 'Thẻ VietBank'],
  [/\bmb\s*bank\b/i, 'Thẻ MB Bank'],
  [/\bmsb\b/i, 'Thẻ MSB Visa'],
  [/\bncb\b/i, 'Thẻ NCB'],
  [/\buob\b/i, 'Thẻ UOB'],
  [/\bvib\b/i, 'Thẻ VIB']
 ];
 if (isBankCard) {
  for (const [re, lbl] of bankPairs) {
   if (re.test(hay)) return /trả\s*góp/iu.test(hay) ? `${lbl} (trả góp)` : lbl;
  }
  return 'Ưu đãi thanh toán thẻ';
 }
 if (title && title.length <= 64) return title;
 const platLabel = plat === 'tiktokshop' ? 'TikTok Shop' : (plat === 'cellphones' ? 'CellphoneS' : (plat === 'shopee' ? 'Shopee' : (plat === 'tiki' ? 'Tiki' : 'Lazada')));
 /* 12/12 M1 (TĐH, T4): Lazada, TikTok là lưu mã trong app trước khi thanh toán, không nói tự áp. */
 if (plat === 'lazada' || plat === 'tiktokshop') return `Lưu mã trong app ${platLabel}`;
 return `Ưu đãi tự áp ${platLabel}`;
};

const parseDiscountMeta = (raw, {isFreeship = false, allowZeroDefault = true} = {}) => {
 const blob = `${raw.title ?? ''} ${raw.reason ?? ''} ${raw.terms ?? ''} ${raw.description ?? ''}`;
 let minSpend = raw.min_known === false
  ? undefined
  : [raw.min_spend, raw.minimum_spend, raw.minimumSpendVnd, raw.min_spend_vnd, raw.classification?.minimum_spend]
   .find(v => Number.isSafeInteger(v) && v >= 0);
 if (minSpend === undefined) {
  const m = /(?:(?:đơn|hóa\s*đơn)(?:\s*hàng)?\s*(?:tối\s*thiểu|từ)|tối\s*thiểu)\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|k|nghìn|nghin|vnđ|vnd|đ)?/iu.exec(blob);
  if (m) {
   const parsed = parseMoneyToken(m[1], m[2] || '');
   if (Number.isSafeInteger(parsed) && parsed >= 0) minSpend = parsed;
  } else if (allowZeroDefault && /0\s*(?:vnđ|vnd|đ)\b|không\s+giới\s+hạn/iu.test(blob)) {
   minSpend = 0;
  }
 }

 const rawKind = String(raw.kind ?? raw.discount_type ?? raw.classification?.kind ?? '').toUpperCase();
 // 02/12 (B1 honesty): "giảm đến X" ceiling-only offers (upto without fixed discount_pct) must never be matched as fixed save_vnd.
 if (raw.is_upto_only === true || (raw.upto && !raw.discount_pct && !raw.discountPercent && !raw.pct && rawKind !== 'PERCENT' && rawKind !== 'FREESHIP')) {
  return {minSpend: Number.isSafeInteger(minSpend) ? minSpend : null, kind: null, value: null, maxDiscount: null};
 }
 let kind = isFreeship || rawKind === 'FREESHIP' ? 'FREESHIP'
  : (rawKind === 'PERCENT' || rawKind === 'PERCENTAGE' ? 'PERCENT'
   : (rawKind === 'AMOUNT' || rawKind === 'FIXED' ? 'AMOUNT' : null));

 let value = [raw.discount_percentage, raw.discountPercent, raw.discount_pct, raw.value, raw.discount_value, raw.discountValueVnd, raw.discount_vnd, raw.classification?.discount_value]
  .find(v => Number.isSafeInteger(v) && v > 0);
 let maxDiscount = [raw.max_discount, raw.maxDiscountVnd, raw.max_discount_vnd, raw.max_value, raw.classification?.max_value]
  .find(v => Number.isSafeInteger(v) && v > 0) ?? null;

 if (kind === 'PERCENT' && raw.discount_percentage == null && raw.discountPercent == null && raw.discount_pct == null && Number.isSafeInteger(raw.value) && raw.value > 0 && raw.value <= 100) {
  value = raw.value;
 }
 if (kind === 'FREESHIP') {
  if (!Number.isSafeInteger(value) || value <= 0) value = maxDiscount;
  if (!Number.isSafeInteger(value) || value <= 0) {
   const capM = /(?:tối\s*đa|giảm(?:\s*đến)?)\s*(\d+(?:[.,]\d+)*)\s*(tr|triệu|k|nghìn|vnđ|vnd|đ)/iu.exec(blob);
   if (capM) value = parseMoneyToken(capM[1], capM[2]);
  }
  return {minSpend: Number.isSafeInteger(minSpend) ? minSpend : null, kind: 'FREESHIP', value: Number.isSafeInteger(value) ? value : null, maxDiscount: null};
 }

 // If structured value is already a VND amount (>= 1000) and kind wasn't PERCENT, treat as AMOUNT before regex fallback.
 if (!kind && Number.isSafeInteger(value) && value >= 1000) kind = 'AMOUNT';
 else if (!kind && Number.isSafeInteger(value) && value > 0 && value <= 90 && Number.isSafeInteger(maxDiscount) && maxDiscount > 0) kind = 'PERCENT';

 if (!kind || !Number.isSafeInteger(value) || value <= 0) {
  const pctM = /giảm\s*(\d{1,2})\s*%(?:[^0-9]*tối\s*đa\s*(\d+(?:[.,]\d+)?)\s*(tr|triệu|k|nghìn|đ)?)?/iu.exec(blob);
  if (pctM) {
   kind = 'PERCENT';
   value = Number(pctM[1]);
   if (!maxDiscount && pctM[2]) maxDiscount = parseMoneyToken(pctM[2], pctM[3] || 'k');
  } else {
   const amtM = /giảm(?:\s*ngay|\s*giá|\s*trực\s*tiếp)?\s*(\d+(?:[.,]\d+)*)\s*(tr|triệu|k|nghìn|vnđ|vnd|đ)/iu.exec(blob);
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
 if (explicit === 'chuong_trinh' || isSelectiveProgramText(`${title} ${terms}`)) return 'chuong_trinh';
 if (explicit === 'platform_wide' || explicit === 'platform' || explicit === 'toan_san') return 'platform_wide';
 return 'shop';
}

export function normalizeCouponCandidate(
 raw,
 {now = Date.now(), maxCheckedAgeMs = DAY_MS, includeAutoApply = false, includeFreeship = false} = {}
) {
 if (!raw || typeof raw !== 'object') return null;
 if (raw.fixtureOnly === true) return null;
 if (raw.status && raw.status !== 'AVAILABLE') return null;
 const plat = normalizePlatform(raw.platform ?? raw.merchant);
 if (!plat) return null;

 const rawCode = typeof raw.code === 'string' ? raw.code.trim() : '';
 const isAutoApply = !rawCode;
 if (isAutoApply && !includeAutoApply) return null;

 const blob = `${raw.title ?? raw.name ?? ''} ${raw.reason ?? ''} ${raw.terms ?? ''} ${raw.description ?? ''}`;
 if (raw.new_user_only === true || NEW_USER_RE.test(blob)) return null;
 if (PAYMENT_ONLY_RE.test(blob)) return null;

 const isFreeship =
  raw.freeshipHighlight === true ||
  raw.isFreeship === true ||
  raw.freeship === true ||
  String(raw.kind ?? '').toUpperCase() === 'FREESHIP' ||
  String(raw.discount_type ?? '').toLowerCase() === 'freeship' ||
  /^FSV-/i.test(rawCode) || // 11/12 M2: mã FSV- luôn là freeship cần lưu ở Shopee, dù tên/loại thiếu chữ freeship -> không bao giờ là best_coupon ("Chép mã và mua")
  FREESHIP_RE.test(blob);
 if (isFreeship) {
  // Verified platform_wide Freeship vouchers (copy-code FSV-* or auto-apply with explicit min_spend + value when includeAutoApply is enabled)
  // are eligible ONLY for coupons_applicable (shipping_only: true) and NEVER subtracted from price_after_coupon.
  if (!includeFreeship) return null;
  if (isAutoApply && !includeAutoApply) return null;
 }

 const expMs = parseTimeMs(raw.expires_at ?? raw.expiresAt ?? raw.end_time);
 if (!Number.isFinite(expMs) || expMs <= now) return null;

 const ckRaw = raw.source?.checkedAt ?? raw.checked_at ?? raw.observed_at ?? raw.observedAt;
 const ckMs = ckRaw != null ? parseTimeMs(ckRaw) : now;
 if (!Number.isFinite(ckMs) || ckMs > now || (Number.isFinite(maxCheckedAgeMs) && now - ckMs > maxCheckedAgeMs)) return null;

 const goPath = snapshotGoPath(raw.go_path ?? raw.goPath ?? raw.source?.goPath);
 if (!goPath) return null;

 const scope = inferCouponScope(raw);
 if (isAutoApply && scope !== 'platform_wide') return null;
 if (isFreeship && scope !== 'platform_wide') return null;

 const {minSpend, kind, value, maxDiscount} = parseDiscountMeta(raw, {
  isFreeship,
  allowZeroDefault: !isAutoApply
 });
 if (!Number.isSafeInteger(minSpend) || minSpend < 0) return null;
 if (isFreeship) {
  if (!Number.isSafeInteger(value) || value <= 0) return null;
 } else {
  if (kind !== 'AMOUNT' && kind !== 'PERCENT') return null;
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  if (kind === 'PERCENT' && (value > 90 || !Number.isSafeInteger(maxDiscount) || maxDiscount <= 0)) return null;
 }

 const rawShopId = raw.shop_id ?? raw.shopId;
 const shopId = rawShopId != null && String(rawShopId).trim() && String(rawShopId).trim() !== '0' ? String(rawShopId).trim() : null;
 if (scope === 'shop' && !shopId && !(Array.isArray(raw.applies_to) && raw.applies_to.length)) return null;

 const categoryIds = Array.isArray(raw.category_ids) ? raw.category_ids.map(String).filter(Boolean) : [];
 const appliesTo = Array.isArray(raw.applies_to) && raw.applies_to.length
  ? raw.applies_to.map(row => (typeof row === 'string' ? row : row?.item_id ?? row?.itemId)).filter(Boolean).map(String)
  : null;

 const rawId = String(raw.voucher_id ?? raw.id ?? `${plat}:${rawCode || 'auto'}`);
 const voucherId = rawId.startsWith(`${plat}:`) ? rawId : `${plat}:${rawId}`;

 const isBankCard = isAutoApply && BANK_CARD_RE.test(`${raw.partner ?? ''} ${blob} ${voucherId}`);
 const offerKind = isFreeship ? 'FREESHIP' : (isAutoApply ? (isBankCard ? 'BANK_CARD' : 'AUTO_APPLY') : 'COPY_CODE');
 const productRestrictions = isAutoApply ? extractProductRestrictions(raw) : [];
 const label = (isAutoApply || isFreeship) ? deriveOfferLabel(raw, plat, isFreeship, isBankCard) : null;
 // 15/12 S62 (TĐH): không có mã để chép KHÔNG có nghĩa là sàn tự trừ. Chỉ gọi tự áp khi nguồn ghi rõ; còn lại khách phải lưu mã trong app.
 const tuAp = isAutoApply && !isFreeship && (raw.auto_apply === true || raw.autoApply === true || TU_AP_RE.test(blob));

 return {
  voucher_id: voucherId,
  code: isAutoApply ? null : rawCode,
  platform: plat,
  scope,
  shop_id: shopId,
  category_ids: categoryIds,
  applies_to: appliesTo,
  min_spend: minSpend,
  kind: isFreeship ? 'FREESHIP' : kind,
  value,
  max_discount: !isFreeship && kind === 'PERCENT' ? maxDiscount : null,
  auto_apply: isAutoApply,
  tu_ap: tuAp,
  can_luu: isAutoApply && !isFreeship && !tuAp,
  can_the: isBankCard,
  offer_kind: offerKind === 'AUTO_APPLY' && !tuAp ? 'SAVE_IN_APP' : offerKind,
  ...(label ? {label} : {}),
  freeship: isFreeship,
  shipping_only: isFreeship,
  product_restrictions: productRestrictions,
  checked_at: new Date(ckMs).toISOString(),
  expires_at: new Date(expMs).toISOString(),
  exp_ms: expMs,
  go_path: goPath,
  // 16/12 M2 (TĐH): xét căn cứ trên nguồn gốc, trước khi nhãn thiếu được điền tên miền sàn.
  chua_xac_nhan: isFreeship ? false : isBankCard || !duCanCuGia({...raw, platform: plat, scope, shop_id: shopId}),
  source_label: raw.source?.label || DOMAIN_BY_PLATFORM[plat] || `${plat}.vn`,
  terms: String(raw.terms || raw.reason || raw.description || raw.title || (rawCode ? `Mã ${rawCode}` : label || 'Ưu đãi tự áp')).trim()
 };
}

export function computeCouponSaveVnd(coupon, priceVnd) {
 if (!coupon || !Number.isSafeInteger(priceVnd) || priceVnd <= 0) return 0;
 if (coupon.min_spend > priceVnd) return 0;
 if (coupon.kind === 'FREESHIP' || coupon.shipping_only === true) {
  return Number.isSafeInteger(coupon.value) && coupon.value > 0 ? coupon.value : 0;
 }
 let save = 0;
 if (coupon.kind === 'AMOUNT') save = coupon.value;
 else if (coupon.kind === 'PERCENT') {
  const raw = Math.floor((priceVnd * coupon.value) / 100);
  save = Number.isSafeInteger(coupon.max_discount) && coupon.max_discount > 0 ? Math.min(raw, coupon.max_discount) : 0;
 }
 return Number.isSafeInteger(save) && save > 0 && save < priceVnd ? save : 0;
}

export const TU_AP_RE = /tự\s*động\s*(?:áp|trừ|giảm)|tự\s*áp\s*dụng|không\s*cần\s*(?:lưu|nhập|thu\s*thập|săn)\s*mã|auto[-\s]?apply/iu;
const TEN_SAN = {lazada: 'Lazada', tiktok: 'TikTok Shop', tiktokshop: 'TikTok Shop', shopee: 'Shopee', tiki: 'Tiki', cellphones: 'CellphoneS'};
export const cachDung =(plat, cand) => (cand?.can_the ? 'Thanh toán bằng thẻ đúng ngân hàng ghi trong ưu đãi; ' : '') + `Mở app ${TEN_SAN[plat] || plat}, lưu mã trước khi thanh toán`;
const formatCouponEntry = (cand, plat, saveVnd) => ({
 voucher_id: cand.voucher_id,
 code: cand.code,
 platform: plat,
 scope: cand.scope,
 ...(cand.shop_id ? {shop_id: cand.shop_id} : {}),
 ...(cand.chua_xac_nhan ? {chua_xac_nhan: true} : {}),
 // auto_apply ra ngoài = sàn tự trừ thật (tu_ap). Ưu đãi phải lưu trong app: needs_save + cach_dung; cần thẻ: can_the.
 ...(cand.auto_apply ? {auto_apply: cand.tu_ap === true, offer_kind: cand.offer_kind, ...(cand.tu_ap === true ? {} : {needs_save: true, cach_dung: cachDung(plat, cand)}), ...(cand.can_the ? {can_the: true} : {}), ...(cand.label ? {label: cand.label} : {})} : {}),
 ...(cand.freeship ? {freeship: true, shipping_only: true, offer_kind: 'FREESHIP', ...(cand.label ? {label: cand.label} : {})} : {}),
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
 _expMs: cand.exp_ms,
 _auto: cand.auto_apply ? 1 : 0
});

export function matchItemCoupons(
 item,
 coupons = [],
 {now = Date.now(), limit = 3, maxCheckedAgeMs = DAY_MS, includeAutoApply = false, includeFreeship = false, allowListingOffers = false} = {}
) {
 const empty = {best_coupon: null, price_after_coupon: null, coupons_applicable: [], coupon_scope: null};
 if (!item || typeof item !== 'object') return empty;
 if (item.status && item.status !== 'AVAILABLE') return empty;
 if (!allowListingOffers && (item.listing_tier === 'C' || item.price_kind === 'LISTING')) return empty;
 const price = Number(item.priceVnd ?? item.price_vnd);
 if (!Number.isSafeInteger(price) || price <= 0) return empty;
 const plat = normalizePlatform(item.platform);
 if (!plat) return empty;

 const itemShopId = plat === 'shopee'
  ? extractShopeeShopId(item)
  : (item.shop_id ?? item.shopId ? String(item.shop_id ?? item.shopId).trim() : null);

 const itemTitle = String(item.title ?? item.name ?? '').trim();
 const itemCats = new Set([
  ...(Array.isArray(item.category_ids) ? item.category_ids : []),
  ...(Array.isArray(item.category_tags) ? item.category_tags : []),
  ...(typeof item.category === 'string' && item.category.trim() ? [item.category.trim()] : [])
 ].map(normText).filter(Boolean));

 const monetaryByKey = new Map();
 const freeshipByKey = new Map();

 for (const raw of Array.isArray(coupons) ? coupons : []) {
  const isNormalized = Boolean(raw && raw.exp_ms && raw.go_path && raw.voucher_id);
  const cand = isNormalized
   ? (raw.exp_ms > now ? raw : null)
   : normalizeCouponCandidate(raw, {now, maxCheckedAgeMs, includeAutoApply, includeFreeship});
  if (!cand || cand.platform !== plat) continue;
  if (cand.auto_apply && !includeAutoApply) continue;
  if (cand.freeship && !includeFreeship) continue;
  if (cand.min_spend > price) continue;

  if (cand.applies_to && cand.applies_to.length) {
   if (!item.id || !cand.applies_to.includes(String(item.id))) continue;
  }

  // Enforce strict product-line restriction on auto-apply partner offers (e.g. iPhone 18 bank offers never attach to Samsung/LG).
  if (Array.isArray(cand.product_restrictions) && cand.product_restrictions.length) {
   if (!itemTitle || !cand.product_restrictions.some(re => re.test(itemTitle))) continue;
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
  if (cand.freeship) {
   if (!(saveVnd > 0)) continue;
   const entry = formatCouponEntry(cand, plat, saveVnd);
   const key = `FSV:${String(cand.code || cand.voucher_id).toUpperCase()}`;
   const prev = freeshipByKey.get(key);
   if (!prev || entry.save_vnd > prev.save_vnd || (entry.save_vnd === prev.save_vnd && entry._expMs > prev._expMs)) {
    freeshipByKey.set(key, entry);
   }
   continue;
  }

  if (!(saveVnd > 0 && saveVnd < price)) continue;
  const entry = formatCouponEntry(cand, plat, saveVnd);
  const key = cand.code ? `CODE:${cand.code.toUpperCase()}` : `AUTO:${cand.voucher_id}`;
  const prev = monetaryByKey.get(key);
  if (
   !prev ||
   entry.save_vnd > prev.save_vnd ||
   (entry.save_vnd === prev.save_vnd && (entry._auto < prev._auto || (entry._auto === prev._auto && (entry.min_spend < prev.min_spend || (entry.min_spend === prev.min_spend && entry._expMs > prev._expMs)))))
  ) {
   monetaryByKey.set(key, entry);
  }
 }

 const sortMonetary = (a, b) =>
  b.save_vnd - a.save_vnd ||
  a._auto - b._auto ||
  a.min_spend - b.min_spend ||
  b._expMs - a._expMs ||
  String(a.code || a.voucher_id).localeCompare(String(b.code || b.voucher_id));

 const sortFreeship = (a, b) =>
  b.save_vnd - a.save_vnd ||
  a.min_spend - b.min_spend ||
  b._expMs - a._expMs ||
  String(a.code || a.voucher_id).localeCompare(String(b.code || b.voucher_id));

 const stripInternal = ({_expMs, _auto, ...pub}) => pub;
 const maxItems = Math.max(1, limit);
 const sortedMonetary = [...monetaryByKey.values()].sort(sortMonetary).map(stripInternal);
 const sortedFreeship = [...freeshipByKey.values()].sort(sortFreeship).map(stripInternal);

 if (!sortedMonetary.length && !sortedFreeship.length) return empty;

 if (!sortedMonetary.length) {
  // Freeship-only: populate coupons_applicable with shipping_only: true, NEVER subtract shipping from price_after_coupon!
  return {
   best_coupon: null,
   price_after_coupon: null,
   coupons_applicable: sortedFreeship.slice(0, maxItems),
   coupon_scope: null
  };
 }

 // Mã đủ căn cứ đứng trước; không mã nào đủ thì chỉ liệt kê, không trừ vào giá.
 sortedMonetary.sort((a, b) => (a.chua_xac_nhan ? 1 : 0) - (b.chua_xac_nhan ? 1 : 0));
 if (sortedMonetary[0].chua_xac_nhan) return {best_coupon: null, price_after_coupon: null, coupons_applicable: [...sortedMonetary, ...sortedFreeship].slice(0, maxItems), coupon_scope: null};
 const best = sortedMonetary[0];
 const scopeLabel = best.scope === 'platform_wide' ? 'toàn sàn' : (best.scope === 'category' ? 'ngành' : 'một shop');
 // Monetary discounts first; fill remaining slots (up to limit) with top Freeship code if present.
 const combined = [...sortedMonetary.slice(0, maxItems)];
 if (combined.length < maxItems && sortedFreeship.length) {
  combined.push(...sortedFreeship.slice(0, maxItems - combined.length));
 }
 return {
  best_coupon: best,
  price_after_coupon: price - best.save_vnd,
  coupons_applicable: combined.slice(0, maxItems),
  coupon_scope: scopeLabel
 };
}

export function attachItemCoupons(
 items = [],
 coupons = [],
 {now = Date.now(), limit = 3, maxCheckedAgeMs = DAY_MS, includeAutoApply = false, includeFreeship = false, allowListingOffers = false} = {}
) {
 const prepared = [];
 for (const raw of Array.isArray(coupons) ? coupons : []) {
  const norm = normalizeCouponCandidate(raw, {now, maxCheckedAgeMs, includeAutoApply, includeFreeship});
  if (norm) prepared.push(norm);
 }
 const byPlatform = {};
 let matched = 0;
 let matchedWithApplicable = 0;
 let total = 0;
 for (const item of Array.isArray(items) ? items : []) {
  if (!item || typeof item !== 'object') continue;
  total++;
  const plat = normalizePlatform(item.platform) ?? 'unknown';
  const stat = byPlatform[plat] ?? (byPlatform[plat] = {total: 0, matched: 0, matchedWithApplicable: 0});
  stat.total++;
  const res = matchItemCoupons(item, prepared, {now, limit, maxCheckedAgeMs, includeAutoApply, includeFreeship, allowListingOffers});
  if (res.best_coupon) {
   item.best_coupon = res.best_coupon;
   item.price_after_coupon = res.price_after_coupon;
   item.coupons_applicable = res.coupons_applicable;
   item.coupon_scope = res.coupon_scope;
   matched++;
   matchedWithApplicable++;
   stat.matched++;
   stat.matchedWithApplicable++;
  } else if (res.coupons_applicable.length) {
   delete item.best_coupon;
   delete item.price_after_coupon;
   delete item.coupon_scope;
   item.coupons_applicable = res.coupons_applicable;
   matchedWithApplicable++;
   stat.matchedWithApplicable++;
  } else {
   delete item.best_coupon;
   delete item.price_after_coupon;
   delete item.coupons_applicable;
   delete item.coupon_scope;
  }
 }
 return {total, matched, matchedWithApplicable, byPlatform};
}
