import {canonicalGroupId} from './canonical-group-id.mjs';
import {attachSameProductOffers} from './same-product-offers.mjs';
import {normalizePlatformRating} from './platform-rating-normalizer.mjs';
import {pdpCouponStack} from './pdp-coupon-stack.mjs';
import {pdpProsCons} from './pros-cons.mjs';
import {priceMilestones} from './price-history-milestones.mjs';

// 21/11: the extra product-detail fields (canonical id, same product on other platforms, rating, coupon stack, price milestones, pros and cons).
// Every field is built from real source fields only; a field that cannot be built is left out and named in `missing` with a reason code.
const whole = value => Number.isSafeInteger(value) && value > 0;
const price = row => row.observedPrice ?? row.price_vnd;
const cache = new WeakMap();
export const groupOf = row => { if (!cache.has(row)) cache.set(row, canonicalGroupId(row)); return cache.get(row); };
const host = url => { try { return new URL(url).hostname; } catch { return null; } };

export function couponsForStack(rows) {
 return (Array.isArray(rows) ? rows : []).flatMap(row => {
  if (!row || typeof row !== 'object') return [];
  const percent = Number(row.discount_percentage), fixed = whole(row.discount_value) && !(percent > 0) ? row.discount_value : undefined;
  if (!fixed && !(percent > 0)) return [];
  return [{voucher_id: row.id ?? row.voucher_id, code: row.code, platform: row.platform ?? row.merchant, scope: row.scope, shop_id: row.shop_id,
   ...(fixed ? {discount_vnd: fixed} : {discount_percentage: percent, ...(whole(row.max_value) ? {max_value_vnd: row.max_value} : {})}),
   min_spend_vnd: whole(row.minimum_spend) ? row.minimum_spend : 0, checked_at: row.observed_at, expires_at: row.expires_at}];
 });
}

export function pdpExtras({raw, item, allOffers = [], observations = [], summary = null, coupons = [], now = Date.now()}) {
 const fields = {}, missing = {}, me = raw.platform + ':' + raw.id;
 const own = groupOf(raw);
 if (own.canonical_group_id) Object.assign(fields, {canonical_group_id: own.canonical_group_id, canonical_group_basis: own.canonical_group_basis});
 else missing.canonical_group_id = own.canonical_group_reason;

 let peers = [raw];
 if (own.canonical_group_id) {
  peers = allOffers.filter(row => groupOf(row).canonical_group_id === own.canonical_group_id);
  const rows = peers.map(row => ({canonical_group_id: own.canonical_group_id, platform: row.platform, item_id: row.platform + ':' + row.id, price_vnd: price(row), source: host(row.product_url) ?? 'feed',
   observed_at: row.observed_at, evidence_tier: row === raw ? (item?.evidence_level ?? 'feed') : 'feed', go_path: row.goPath}));
  const mine = attachSameProductOffers(rows, {now}).find(row => row.item_id === me);
  if (mine?.same_product_offers) Object.assign(fields, {same_product_offers: mine.same_product_offers, cheapest_platform: mine.cheapest_platform, gap_vnd: mine.gap_vnd});
  else missing.same_product_offers = 'CHI_CO_MOT_SAN_HOAC_NHOM_RONG';
 } else missing.same_product_offers = 'KHONG_CO_ID_NHOM';

 // The feed keeps the proof of a rating next to it (fieldEvidence.<field>: {provider, observed_at}); use it as the rating source, never an invented one.
 const proof = raw.fieldEvidence?.rating_avg ?? raw.fieldEvidence?.['marketplaceEvidence.rating_avg'];
 const rating = normalizePlatformRating(raw.rating_source === undefined && proof?.provider && proof?.observed_at ? {...raw, rating_source: {source: proof.provider, observed_at: proof.observed_at}} : raw);
 if (Object.keys(rating).length) fields.rating = rating; else missing.rating = 'SAN_KHONG_CUNG_CAP_SAO_HOAC_SO_LUOT';
 const milestones = priceMilestones(observations, {now});
 if (milestones) fields.price_milestones = milestones; else missing.price_milestones = 'CHUA_CO_LICH_SU_GIA';

 const stack = pdpCouponStack({offers: peers.filter(row => price(row) > 0).map(row => ({platform: row.platform, item_id: row.platform + ':' + row.id, price_vnd: price(row), shop_id: row.shop_id, go_path: row.goPath})), coupons, now});
 if (stack.stack.some(row => row.coupon)) fields.coupon_stack = {cheapest_platform: stack.cheapest_platform, final_price_vnd: stack.final_price_vnd,
  stack: stack.stack.map(({go_path, ...row}) => row)};
 else missing.coupon_stack = 'KHONG_CO_MA_HOP_SAN';

 const points = pdpProsCons({...rating, sold: raw.sold, same_product_offers: fields.same_product_offers, cheapest_platform: fields.cheapest_platform, gap_vnd: fields.gap_vnd,
  price_history_summary: summary, priceVnd: item?.priceVnd, price_after_coupon: item?.price_after_coupon, best_coupon: item?.best_coupon}, {now});
 if (points.pros.length || points.cons.length) fields.pros_cons = points; else missing.pros_cons = 'KHONG_DU_TRUONG_THAT';
 return {fields, missing};
}
