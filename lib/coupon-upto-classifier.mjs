// coupon-upto-classifier.mjs (02/12, B1): honest distinction between:
//   1. "giảm đến X" / "ưu đãi đến X" / "giảm tới X" / "lên đến X" (ceiling-only -> benefit_vnd=null, upto=X, kind=AUTO_APPLY, never top/best)
//   2. "giảm X" (fixed monetary amount -> benefit_vnd=X)
//   3. "giảm P% tối đa X" (fixed percentage with explicit VND cap -> benefit_vnd=null, pct=P, upto=X)
// Uses Unicode letter/digit lookaround instead of JS ASCII \b (which silently fails before Vietnamese "đ" in "đến").

const CURRENCY_UNIT_PATTERN = '(?:tr(?![\\p{L}])|triệu|trieu|k(?![\\p{L}])|nghìn|ngàn|vnđ|vnd|đồng|đ|₫)';
const AMOUNT_CAPTURE = `(\\d+(?:[.,]\\d+)*)\\s*(${CURRENCY_UNIT_PATTERN})`;

// Fixed percentage + explicit VND cap, e.g. "giảm 30% tối đa 120.000đ", "Giảm 3%-tối đa 100,000 VNĐ".
// Explicitly rejects variable percentages ("giảm đến 50%").
const FIXED_PCT_WITH_CAP_RE = new RegExp(
 `(?<![\\p{L}\\p{N}])giảm(?:\\s+giá|\\s+ngay|\\s+thêm)?\\s+(\\d{1,2})\\s*%(?:[^\\d\\n]{0,25}(?:tối\\s*đa|max)\\s*${AMOUNT_CAPTURE})`,
 'iu'
);

// Variable / ceiling monetary amount (no fixed %): "giảm đến 12 Triệu", "ưu đãi đến 2 triệu", "lên đến 500K", "giảm tới 222K", "giảm tối đa 500K", "up to 1.000.000đ".
// Requires a currency unit right after the number so expiry dates like "đến 31/12/2026" NEVER false-positive.
const UPTO_AMOUNT_RE = new RegExp(
 `(?<![\\p{L}\\p{N}])(?:(?:giảm(?:\\s+giá|\\s+ngay|\\s+trực\\s*tiếp|\\s+thêm)?|ưu\\s*đãi|hoàn(?:\\s*tiền)?|trợ\\s*giá|tặng|voucher(?:\\s+max)?(?:\\s+toàn\\s+sàn)?)\\s+)?(?:lên\\s+)?(?:đến|tới|tối\\s*đa|up\\s*to)\\s+${AMOUNT_CAPTURE}`,
 'iu'
);

// Shipping fee cap phrasing on verified Freeship codes (e.g. "giảm tối đa 20K phí ship").
const FREESHIP_FEE_CAP_RE = new RegExp(
 `(?:tối\\s*đa|đến|tới)\\s+${AMOUNT_CAPTURE}\\s*(?:phí\\s*(?:ship|vận\\s*chuyển|giao\\s*hàng))`,
 'iu'
);

export function parseVndMoneyToken(numStr, unitStr) {
 const raw = String(numStr || '').trim();
 const unit = String(unitStr || '').trim().toLowerCase();
 if (!raw || !unit) return null;
 if (/^(?:tr|triệu|trieu)$/u.test(unit)) {
  const v = Number(raw.replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  const n = Math.round(v * 1e6);
  return n >= 1000 && n <= 100e6 ? n : null;
 }
 if (/^(?:k|nghìn|ngàn)$/u.test(unit)) {
  const v = Number(raw.replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  const n = Math.round(v * 1e3);
  return n >= 1000 && n <= 100e6 ? n : null;
 }
 let cleaned = raw;
 // Typo guard seen on CellphoneS JCB headline: "1.000.0000Đ" -> 1.000.000
 if (/[.,]\d{4}$/.test(cleaned) && /0$/.test(cleaned)) cleaned = cleaned.slice(0, -1);
 const n = Number(cleaned.replace(/[.,]/g, ''));
 return Number.isSafeInteger(n) && n >= 1000 && n <= 100e6 ? n : null;
}

/** Parse fixed "giảm P% tối đa X" (returns {pct, upto} or null). */
export function parsePctWithCap(text) {
 const m = FIXED_PCT_WITH_CAP_RE.exec(String(text || ''));
 if (!m) return null;
 const pct = Number(m[1]);
 const upto = parseVndMoneyToken(m[2], m[3]);
 if (!Number.isInteger(pct) || pct <= 0 || pct >= 100 || !Number.isSafeInteger(upto) || upto <= 0) return null;
 return {pct, upto};
}

/** Extract the VND cap from a "giảm đến X" / "ưu đãi đến X" / "tối đa X" headline, or null. */
export function parseUptoAmountVnd(text) {
 const m = UPTO_AMOUNT_RE.exec(String(text || ''));
 if (!m) return null;
 return parseVndMoneyToken(m[1], m[2]);
}

/**
 * True when the headline states a non-percentage monetary ceiling ("giảm đến X", "ưu đãi đến X",
 * "giảm tới X", "lên đến X", "giảm tối đa X", "up to X") rather than a guaranteed fixed discount.
 * Returns false for fixed "% tối đa X" and for explicit freeship shipping-fee caps ("tối đa 20K phí ship").
 */
export function isUptoAmountOnlyHeadline(text, {isFreeship = false} = {}) {
 const s = String(text || '');
 if (!s) return false;
 if (parsePctWithCap(s)) return false;
 if (/(?<![\p{L}\p{N}])\d{1,2}\s*%/u.test(s) && /tối\s*đa/iu.test(s)) return false;
 const m = UPTO_AMOUNT_RE.exec(s);
 if (!m) return false;
 if (isFreeship && FREESHIP_FEE_CAP_RE.test(s)) {
  // Only treat as freeship fee cap when the sole ceiling phrase is "tối đa XK phí ship".
  const withoutShipCap = s.replace(FREESHIP_FEE_CAP_RE, ' ');
  if (!UPTO_AMOUNT_RE.test(withoutShipCap)) return false;
 }
 return true;
}

// 03/12 (B1 / TĐH honesty rule): selective-program vouchers that only apply to selected products,
// specific program tags ("Shopee Xử Lý", "Shop nổi bật", "Shop triển vọng"), or selected users
// MUST be classified as scope 'chuong_trinh' and NEVER enter bestCouponByBasket as platform_wide.
export const SELECTIVE_PROGRAM_RE = /(?:một\s+số\s+sản\s+phẩm|sản\s+phẩm\s+nhất\s+định|sản\s+phẩm\s+tham\s+gia|sản\s+phẩm\s+chọn\s+lọc|có\s+nhãn|chương\s+trình\s+khuyến\s+mãi|tham\s+gia\s+chương\s+trình|một\s+số\s+người\s+dùng|shop\s+nổi\s+bật|shop\s+triển\s+vọng|xử\s+lý\s+bởi\s+shopee|shopee\s+xử\s+lý)/iu;

export function isSelectiveProgramText(text) {
 return SELECTIVE_PROGRAM_RE.test(String(text || ''));
}
