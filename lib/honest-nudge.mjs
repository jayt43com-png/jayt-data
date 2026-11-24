// V2-10710 / TL-01: at most ONE honest nudge per deal, chosen from 5 levers in a fixed priority order.
// A lever fires only when its real source field exists; nothing is estimated. No countdown clocks, no "sap het hang"/stock claims
// (the source has no stock field). Expired nudges are dropped. Noi day: do chat du lieu noi (build-snapshot gan deal.nudge).
import {sourceTime} from './data-window.mjs';

export const NUDGE_LEVERS = Object.freeze(['khan_hiem_that', 'bang_chung_xa_hoi', 'neo_gia', 'so_sanh', 'tranh_mat']);
const HOUR = 3600000, TTL = 72 * HOUR;
const vnd = n => new Intl.NumberFormat('vi-VN').format(n) + 'đ';
const int = v => typeof v === 'number' && Number.isSafeInteger(v) ? v : null;
const PLATFORM_NAME = {shopee: 'Shopee', lazada: 'Lazada', tiktokshop: 'TikTok Shop', tiki: 'Tiki', cellphones: 'CellphoneS'};
const label = p => PLATFORM_NAME[String(p).toLowerCase()] ?? String(p);

// Returns {lever,text,field,value,valid_until} or null.
export function honestNudge(deal, {now = Date.now()} = {}) {
 if (!deal || typeof deal !== 'object') return null;
 const observed = sourceTime(deal.observed_at ?? deal.source?.checkedAt);
 if (!Number.isFinite(observed)) return null;
 const base = observed + TTL;
 const couponEnd = sourceTime(deal.coupon?.expires_at ?? deal.coupon_expires_at);
 const candidates = [];
 // 1. real scarcity: a coupon that applies to this item ends within 24h
 const hours = deal.coupon?.expiresInHours ?? deal.expiresInHours;
 if (typeof hours === 'number' && Number.isFinite(hours) && hours > 0 && hours <= 24) {
  const h = Math.ceil(hours);
  candidates.push({lever: 'khan_hiem_that', text: `Mã hết hạn sau ${h} giờ`, field: deal.coupon ? 'coupon.expiresInHours' : 'expiresInHours', value: hours,
   valid_until: Number.isFinite(couponEnd) ? couponEnd : observed + hours * HOUR});
 }
 // 2. social proof: the platform's own number, verbatim
 const sold = int(deal.sold), rc = int(deal.rating_count);
 if (sold !== null && sold >= 100) candidates.push({lever: 'bang_chung_xa_hoi', text: `Sàn ghi ${sold} lượt bán`, field: 'sold', value: sold, valid_until: base});
 else if (rc !== null && rc >= 50) candidates.push({lever: 'bang_chung_xa_hoi', text: `Sàn ghi ${rc} lượt đánh giá`, field: 'rating_count', value: rc, valid_until: base});
 // 3. price anchor
 const phs = deal.price_history_summary;
 if (phs?.position === 'thap_nhat' && Number.isSafeInteger(phs.days_observed) && phs.days_observed >= 7)
  candidates.push({lever: 'neo_gia', text: `Thấp nhất trong ${phs.days_observed} ngày qua`, field: 'price_history_summary.position', value: 'thap_nhat', valid_until: base});
 // 4. comparison: this offer is the cheapest of >= 2 platforms
 const offers = Array.isArray(deal.same_product_offers) ? deal.same_product_offers.filter(o => o && int(o.gap_vnd) !== null && o.platform) : [];
 const platforms = new Set(offers.map(o => String(o.platform).toLowerCase()));
 if (platforms.size >= 2 && offers.some(o => o.gap_vnd === 0 && String(o.platform).toLowerCase() === String(deal.platform ?? '').toLowerCase())) {
  const next = offers.filter(o => o.gap_vnd > 0).sort((a, b) => a.gap_vnd - b.gap_vnd)[0];
  if (next) candidates.push({lever: 'so_sanh', text: `Rẻ hơn ${label(next.platform)} ${vnd(next.gap_vnd)}`, field: 'same_product_offers.gap_vnd', value: next.gap_vnd, valid_until: base});
 }
 // 5. avoid loss: the coupon really lowers what you pay
 const price = int(deal.price ?? deal.priceVnd), after = int(deal.price_after_coupon);
 if (price !== null && after !== null && after < price) {
  const saving = price - after;
  if (deal.saving_vnd === undefined || deal.saving_vnd === saving)
   candidates.push({lever: 'tranh_mat', text: `Bớt ${vnd(saving)} khi dùng mã`, field: 'price_after_coupon', value: saving, valid_until: Number.isFinite(couponEnd) ? couponEnd : base});
 }
 for (const c of candidates) { // fixed priority = push order; expired nudge is dropped
  if (!(c.valid_until > now)) continue;
  if (/sắp hết hàng|còn \d+ (?:suất|sản phẩm)|đếm ngược/iu.test(c.text)) continue;
  return {...c, valid_until: new Date(c.valid_until).toISOString()};
 }
 return null;
}

// Summary for the real-run report: deals per lever and deals without nudge.
export function nudgeReport(deals, options = {}) {
 const byLever = Object.fromEntries(NUDGE_LEVERS.map(l => [l, 0])); let none = 0;
 for (const d of deals) { const n = honestNudge(d, options); if (n) byLever[n.lever]++; else none++; }
 return {total: deals.length, byLever, none};
}
