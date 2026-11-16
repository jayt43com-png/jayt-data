import {sourceTime} from '../data-window.mjs';

const plain = value => typeof value === 'string' ? value.normalize('NFC').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/gu, ' ').trim() : '';
const integer = value => (typeof value === 'number' || typeof value === 'string' && /^\d+$/u.test(value)) && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const money = '(\\d+(?:[.,]\\d+)*)\\s*(triệu|trieu|tr|nghìn|ngàn|nghin|ngan|k|vnđ|vnd|đồng|đ|₫)';
function amount(content, prefix) {
 content = content.replace(/₫\s*(\d+(?:[.,]\d+)*)/gu, '$1đ');
 const matches = [...content.matchAll(new RegExp(prefix + '\\s*(?:là\\s*)?:?\\s*(?:₫\\s*)?' + money + '(?![\\p{L}\\d])', 'giu'))];
 if (!matches.length) return null;
 const values = matches.map(([, raw, unit]) => {
  const scale = /^(?:triệu|trieu|tr)$/iu.test(unit) ? 1000000 : /^(?:k|nghìn|ngàn|nghin|ngan)$/iu.test(unit) ? 1000 : 1;
  const grouped = /^\d{1,3}(?:\.\d{3})+$/u.test(raw) || /^\d{1,3}(?:,\d{3})+$/u.test(raw);
  if (!/^\d+$/u.test(raw) && !grouped && !(scale > 1 && /^\d+[.,]\d{1,2}$/u.test(raw))) return null;
  const value = Number(grouped ? raw.replace(/[.,]/gu, '') : raw.replace(',', '.')) * scale;
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
 });
 return values.every(value => value !== null && value === values[0]) ? values[0] : null;
}

export function voucherMinimumFromContent(content) {
 return amount(plain(content), 'đơn(?:\\s+hàng)?(?:\\s+có)?(?:\\s+giá\\s+trị)?\\s*(?:tối\\s+thiểu|ít\\s+nhất|từ|trên|≥|>=)');
}

// This is an input adapter, not publication permission. Keep expiry/affiliate gates downstream.
// In AT captures a zero min_spend is a placeholder; only full CONTENT can recover it.
export function normalizeVoucher(row, coupon = row?.coupons?.[0], evidence = {}) {
 if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
 coupon = coupon && typeof coupon === 'object' && !Array.isArray(coupon) ? coupon : {};
 const platform = ({tikivn: 'tiki'})[row.merchant ?? row.platform] ?? row.merchant ?? row.platform;
 const id = row.voucher_id ?? row.id;
 const source = row.source ?? evidence.source, observedAt = row.observed_at ?? evidence.observed_at;
 if (!['shopee', 'tiki'].includes(platform) || !(typeof id === 'string' && id.trim() || Number.isSafeInteger(id) && id >= 0) || !source || !Number.isFinite(sourceTime(observedAt))) return null;
 const get = key => coupon[key] ?? row[key];
 const content = plain(row.content), code = plain(coupon.coupon_code ?? row.code ?? row.coupons?.[0]?.coupon_code) || null;
 const shopId = integer(get('shop_id'));
 const freeship = integer(get('prior_type')) === 1 || /^FSV-/iu.test(code ?? '');
 const scope = freeship ? 'FREESHIP' : shopId === 0 ? 'PLATFORM_OR_CLUB' : shopId > 0 ? 'SHOP' : null;
 const shopName = scope === 'SHOP' ? plain(row.name).match(/^\[([^\]]+)\]/u)?.[1]?.trim() || null : null;
 const value = integer(get('discount_value'));
 let percentage = integer(get('discount_percentage'));
 if (platform === 'tiki' && !(percentage > 0) && value > 0 && value <= 100 && /\d\s*%/u.test(content)) percentage = value;
 const cap = platform === 'shopee' && percentage > 0 ? value : platform === 'tiki' && percentage > 0 ? amount(content, 'tối\\s+đa') : integer(get('max_discount_vnd') ?? get('max_value'));
 const minimum = integer(get('min_spend') ?? get('minimum_spend'));
 const minSpend = minimum > 0 ? minimum : voucherMinimumFromContent(content);
 const start = sourceTime(get('start_time')), end = sourceTime(get('end_time'));
 const zombie = end >= sourceTime('2038/01/01') || start < sourceTime('2025/01/01');
 const remain = integer(get('remain'));
 return {voucher_id: String(id), code, platform, scope, shop_id: shopId === null ? null : String(shopId), shop_name: shopName,
  discount_value: percentage > 0 ? null : value, discount_percentage: percentage, max_discount_vnd: cap, min_spend_vnd: minSpend,
  is_zombie_2038: zombie, source, observed_at: observedAt,
  ...(get('remain_true') === true && remain !== null ? {remain} : {})};
}
