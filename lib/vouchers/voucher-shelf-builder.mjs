import {copyGate} from '../copy-gate.mjs';

const DAY = 24 * 3600000;
const PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki'];
const COPY_BANK = Object.freeze({
  shop: name => `Mã của Shop: ${name}`,
  platform: () => 'Mã toàn sàn',
  category: () => 'Mã ngành hàng',
  shopTab: () => 'Mã Gian Hàng Chọn Lọc',
  shopTerms: terms => `Chỉ áp cho shop này. ${terms}`,
  shopsOnly: () => 'Mã toàn sàn: 0. Chọn mã shop theo điều kiện của từng gian hàng.',
  categories: () => 'Mã toàn sàn: 0. Xem điều kiện shop hoặc ngành hàng của từng mã.',
  mixed: () => 'Chọn mã theo điều kiện và giá trị đơn hàng.',
  empty: () => 'Lần kiểm này có 0 mã đủ điều kiện hiển thị.'
});
const copy = (key, value) => {
  const label = COPY_BANK[key](value);
  return copyGate(label) ? label : null;
};
const text = value => typeof value === 'string' && copyGate(value.trim()) ? value.trim() : null;
const id = value => (typeof value === 'string' || Number.isSafeInteger(value)) && String(value).trim() ? String(value).trim() : null;
const number = value => Number.isSafeInteger(value) && value >= 0;
const time = value => typeof value === 'string' ? Date.parse(value) : NaN;
// An explicit null stays unknown, even if a legacy alias contains a value.
const field = (row, key, legacy) => row[key] !== undefined ? row[key] : legacy;

function displayVoucher(row, now) {
  if (!row || typeof row !== 'object') return null;
  const classification = row.classification ?? {};
  const voucherId = id(field(row, 'voucher_id', row.id));
  const scope = row.scope === 'toan_san' ? 'platform_wide' : row.scope;
  const platform = row.platform;
  const source = text(row.source);
  const observedAt = row.observed_at, checkedAt = row.checked_at, expiresAt = row.expires_at;
  const observed = time(observedAt), checked = time(checkedAt), expires = time(expiresAt);
  const terms = text(field(row, 'terms', row.description)), code = text(row.code);
  const goPath = field(row, 'go_path', row.goPath);
  const minimum = field(row, 'min_spend', classification.minimum_spend ?? row.minimum_spend);
  const newUserOnly = field(row, 'new_user_only', classification.new_customer_only);
  const categories = field(row, 'category_ids', classification.all_categories === true ? [] : classification.categories);
  if (!voucherId || !PLATFORMS.includes(platform) || !['platform_wide', 'shop', 'category'].includes(scope) ||
      !source || !code || !terms || !Number.isFinite(observed) || observed > now ||
      !Number.isFinite(checked) || checked > now || now - checked >= DAY || !Number.isFinite(expires) || expires <= now ||
      !number(minimum) || typeof newUserOnly !== 'boolean' || !Array.isArray(categories) || !categories.every(value => id(value)) ||
      typeof goPath !== 'string' || !/^\/go\/[A-Za-z0-9_-]+$/.test(goPath)) return null;
  if (row.not_before != null && !(time(row.not_before) <= now) ||
      row.stop_display_at != null && !(time(row.stop_display_at) > now)) return null;
  if (row.validation != null && row.validation !== 'PUBLISHED' || row.optimizerStatus === 'RECHECK_REQUIRED') return null;
  const shopId = id(row.shop_id), shopName = text(row.shop_name);
  if (scope === 'shop' && (!shopId || !shopName) || scope === 'category' && categories.length === 0) return null;

  const kind = field(row, 'kind', classification.kind);
  const cap = field(row, 'max_discount', classification.max_value ?? row.max_value);
  const value = field(row, 'value', kind === 'PERCENT' ? classification.discount_percentage ?? row.discount_percentage :
    kind === 'FREESHIP' ? cap ?? classification.discount_value ?? row.discount_value : classification.discount_value ?? row.discount_value);
  if (!['AMOUNT', 'PERCENT', 'FREESHIP'].includes(kind) || !number(value) || value <= 0 ||
      cap != null && (!number(cap) || cap <= 0) || kind === 'PERCENT' && (value > 100 || !number(cap) || cap <= 0)) return null;
  // This is a conditional voucher benefit at its minimum basket, never a product's final price.
  // Shipping has no known cash benefit until a shipping fee is supplied.
  const savingVnd = kind === 'FREESHIP' ? 0 : kind === 'PERCENT' ? Math.min(Math.floor(minimum * value / 100), cap) : Math.min(value, cap ?? value);
  const scopeLabel = copy(scope === 'shop' ? 'shop' : scope === 'category' ? 'category' : 'platform', shopName);
  const conditionLabel = scope === 'shop' ? copy('shopTerms', terms) : terms;
  if (!scopeLabel || !conditionLabel) return null;
  const remaining = row.remain_true === true && number(row.remain) ? row.remain : undefined;
  if (remaining === 0) return null;
  return {
    voucher_id: voucherId, code, platform, scope, source, observed_at: observedAt, checked_at: checkedAt, expires_at: expiresAt,
    goPath, scopeLabel, terms: conditionLabel, min_spend: minimum, ...(row.min_known === false ? {min_known: false} : {}), new_user_only: newUserOnly, category_ids: [...categories],
    kind, value, ...(cap != null ? {max_discount: cap} : {}), savingVnd,
    ...(kind === 'PERCENT' ? {savingBasisVnd: minimum} : {}),
    ...(scope === 'shop' ? {shop_id: shopId, shop_name: shopName} : {}),
    ...(remaining !== undefined ? {remain: remaining, remain_true: true} : {})
  };
}

const rank = (a, b) => b.savingVnd - a.savingVnd || a.min_spend - b.min_spend ||
  time(b.expires_at) - time(a.expires_at) || PLATFORMS.indexOf(a.platform) - PLATFORMS.indexOf(b.platform) ||
  a.voucher_id.localeCompare(b.voucher_id);

/** Curator records (or {records}) in; display payload out. Segments use minimum basket spend. */
export function buildVoucherShelf(curated = [], {now = Date.now()} = {}) {
  const records = Array.isArray(curated) ? curated : curated?.records;
  if (!Array.isArray(records) || !Number.isFinite(now)) throw Error('VOUCHER_SHELF_INPUT_INVALID');
  const unique = new Map();
  for (const row of records) {
    if (!row || !id(field(row, 'voucher_id', row.id)) || !Number.isFinite(time(row.checked_at)) || time(row.checked_at) > now) continue;
    // Code is not an identity: different shops may issue the same text.
    const key = JSON.stringify([row.platform, id(field(row, 'voucher_id', row.id))]);
    const previous = unique.get(key);
    if (!previous || time(row.checked_at) > time(previous.checked_at)) unique.set(key, row);
  }
  // A newer expired/rejected observation must not revive an older valid copy.
  const items = [...unique.values()].map(row => displayVoucher(row, now)).filter(Boolean).sort(rank);
  const platformVouchersCount = items.filter(item => item.scope === 'platform_wide').length;
  const shopVouchersCount = items.filter(item => item.scope === 'shop').length;
  const segments = {under50k: [], from50kTo200k: [], over200k: []};
  for (const item of items) segments[item.min_spend < 50000 ? 'under50k' : item.min_spend <= 200000 ? 'from50kTo200k' : 'over200k'].push(item);
  return {
    platformVouchersCount, shopVouchersCount, totalDisplayable: items.length, isShelfVisible: true,
    defaultTab: platformVouchersCount === 0 ? 'shop' : 'platform',
    defaultTabLabel: copy(platformVouchersCount === 0 ? 'shopTab' : 'platform'),
    honestBannerMessage: copy(items.length === 0 ? 'empty' : platformVouchersCount > 0 ? 'mixed' :
      items.some(item => item.scope === 'category') ? 'categories' : 'shopsOnly'),
    segments
  };
}
