// Stack advisor (V2-10311/10312): for a basket of 100K / 300K / 500K, pick the best VALID combination of vouchers from the snapshot's voucher shelves.
// Rules (jayt-gio-ma): at most one platform-wide code + one shop code (different scopes stack, two codes of one scope do not); a code applies only when basket >= min_spend,
// is not past expiry, was checked within 24 h, and is not new-customer-only. Shop codes need a known shop. Not enough data -> found=false with a concrete reason, never a guess.
const DAY = 86400000, BASKETS = [100000, 300000, 500000];
const money = value => Number.isSafeInteger(value) && value > 0;

function benefit(code, basket) {
 if (code.kind === 'PERCENT' || code.discount_type === 'percent') {
  const percent = code.value ?? code.discount_percentage ?? code.discount_value, cap = code.max_discount_vnd ?? code.max_value;
  if (!(percent > 0 && percent <= 100) || !money(cap)) return null;
  return Math.min(Math.floor(basket * percent / 100), cap);
 }
 const value = code.value ?? code.discount_value ?? code.savingVnd;
 return money(value) ? Math.min(value, basket - 1) : null;
}

export function usableCodes(vouchers, basket, now) {
 const out = [];
 for (const code of vouchers ?? []) {
  const min = code.min_spend ?? code.min_spend_vnd, checked = Date.parse(code.checked_at), expires = Date.parse(code.expires_at);
  if (!Number.isSafeInteger(min) || min < 0 || min > basket) continue;
  if (!Number.isFinite(checked) || checked > now || now - checked >= DAY || !Number.isFinite(expires) || expires <= now) continue;
  if (code.new_user_only !== false) continue;
  const scope = String(code.scope).toLowerCase();
  if (scope === 'shop' && !(code.shop_id && String(code.shop_id) !== '0')) continue;
  const amount = benefit(code, basket);
  // A real code never gives half the basket or more with no minimum spend: that is a feed reading error (min_spend 0), not a deal.
  if (!amount || amount * 2 >= basket) continue;
  out.push({code: code.code, voucher_id: code.voucher_id, platform: code.platform, scope: scope === 'shop' ? 'shop' : 'platform', shop_id: code.shop_id ?? null, goPath: code.goPath, amount});
 }
 return out;
}

export function stackAdvisor(vouchers, {now = Date.now(), baskets = BASKETS} = {}) {
 return baskets.map(basket => {
  const codes = usableCodes(vouchers, basket, now);
  if (!codes.length) return {basket, found: false, reason: vouchers?.length ? 'NO_CODE_VALID_FOR_BASKET' : 'NO_VOUCHER_DATA'};
  const best = scope => codes.filter(code => code.scope === scope).sort((a, b) => b.amount - a.amount || String(a.code).localeCompare(String(b.code)))[0];
  // Platform + shop stack only when the shop code is from the same platform as the platform code.
  const shop = best('shop');
  const platformCodes = codes.filter(code => code.scope === 'platform' && (!shop || code.platform === shop.platform)).sort((a, b) => b.amount - a.amount)[0];
  const picks = [shop, platformCodes].filter(Boolean);
  const total = Math.min(picks.reduce((sum, code) => sum + code.amount, 0), basket - 1);
  return {basket, found: true, codes: picks.map(({code, voucher_id, platform, scope, goPath, amount}) => ({code, voucher_id, platform, scope, goPath, amount})),
   saving_vnd: total, basket_after_vnd: basket - total};
 });
}
