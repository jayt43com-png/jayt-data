import rules from '../data/copy/pros-cons-rules.json' with {type: 'json'};
import {sourceTime} from './data-window.mjs';

// V2-10708: "điểm được / điểm cần cân nhắc" of one product. Every point is tied to ONE real field of the item (field + the exact value) and appears only
// when its condition holds; nothing is a filler. Thresholds live in data/copy/pros-cons-rules.json.
const vnd = amount => new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_all, key) => values[key]);
const num = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const rule = code => rules.rules.find(row => row.code === code);

export function pdpProsCons(item = {}, {now = Date.now()} = {}) {
 const points = [], add = (code, field, value, values) => { const r = rule(code); points.push({code, side: r.side, field, value, text: fill(r.template, values)}); };
 const rating = num(item.rating_star), count = num(item.review_count), sold = num(item.sold);
 const ratingHigh = rule('rating_high'), ratingLow = rule('rating_low');
 if (rating !== null && count !== null) {
  if (rating >= ratingHigh.min_rating && rating <= 5 && count >= ratingHigh.min_count) add('rating_high', 'rating_star', rating, {rating: String(rating).replace('.', ','), count});
  if (rating > 0 && rating < ratingLow.max_rating && count >= ratingLow.min_count) add('rating_low', 'rating_star', rating, {rating: String(rating).replace('.', ','), count});
 }
 if (sold !== null && sold >= rule('sold_many').min_sold) add('sold_many', 'sold', sold, {sold});
 const platforms = new Set((Array.isArray(item.same_product_offers) ? item.same_product_offers : []).map(row => row?.platform).filter(Boolean)).size, gap = num(item.gap_vnd);
 if (platforms >= rule('cheapest_platform').min_platforms && gap === 0) add('cheapest_platform', 'gap_vnd', gap, {platforms});
 if (platforms >= 2 && gap !== null && gap > 0 && item.cheapest_platform) add('dearer_elsewhere', 'gap_vnd', gap, {gap: vnd(gap), cheapest: item.cheapest_platform});
 const history = item.price_history_summary;
 if (history && num(history.days_observed) >= 7) {
  if (history.position === 'thap_nhat' && history.high_vnd > history.low_vnd) add('history_low', 'price_history_summary.position', history.position, {days: history.days_observed});
  if (history.position === 'cao') add('history_high', 'price_history_summary.position', history.position, {days: history.days_observed});
 }
 const after = num(item.price_after_coupon), price = num(item.priceVnd);
 if (after !== null && price !== null && after > 0 && after < price && item.best_coupon && sourceTime(item.best_coupon.expires_at) > now) add('coupon_saves', 'price_after_coupon', after, {final: vnd(after)});
 const side = name => points.filter(point => point.side === name).slice(0, rules.max_per_side);
 return {pros: side('pro'), cons: side('con')};
}
