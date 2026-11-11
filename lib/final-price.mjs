import {matchCoupons, discountAmount, itemPrice} from './coupon-matcher.mjs';
import {calculateBasketOffers} from './basket-filler-and-groupbuy.mjs';
import {sourceTime} from './data-window.mjs';
import {platformKey, prepareOffer} from './fair-ranking.mjs';
import {canonicalGroupKey} from './canonical-matcher.mjs';

const integer = value => Number.isSafeInteger(value) && value >= 0;
const clean = value => typeof value === 'string' ? value.replace(/<[^>]*>/g, '').trim() : null;
const link = (item, options = {}) => {
 const value = item.aff_link || item.affiliate_url || item.affiliateUrl || item.goPath;
 return options.goRoutes?.[value] || value;
};
function paymentFor(item, amount, hasCoupon, options) {
 const wallet = item.sourceWalletOffers, now = options.now ?? Date.now();
 const held = reason => ({discount: 0, offer: null, reason});
 if (!wallet) return held('MISSING');
 if (wallet.entryMode !== 'MANUAL' || !wallet.sourceUrl || wallet.productId !== item.id ||
     ![item.product_url, link(item, options)].includes(wallet.sourceUrl)) return held('MANUAL_SOURCE_REQUIRED');
 if ((wallet.fixtureOnly === true || wallet.publication === 'HELD_FIXTURE') && item.fixtureOnly !== true) return held('FIXTURE_PAYMENT');
 if (!(sourceTime(wallet.observedAt) <= now && sourceTime(wallet.reviewUntil) > now &&
     sourceTime(wallet.reviewUntil) > sourceTime(wallet.observedAt))) return held('PAYMENT_REVIEW_EXPIRED_OR_INVALID');
 if (!options.paymentMethod) return held('PAYMENT_METHOD_REQUIRED');
 const applicable = (Array.isArray(wallet.offers) ? wallet.offers : []).filter(offer => offer && offer.paymentMethod === options.paymentMethod &&
  (!(offer.fixtureOnly === true || offer.publication === 'HELD_FIXTURE') || item.fixtureOnly === true) &&
  (!offer.platform || platformKey(offer) === platformKey(item)) &&
  sourceTime(offer.starts_at) <= now && sourceTime(offer.expires_at) > now &&
  (!hasCoupon || offer.stackableWithCoupons === true) && integer(offer.minimum_spend) && amount >= offer.minimum_spend)
  .map(offer => ({offer, discount: discountAmount(offer, amount)})).filter(row => row.discount > 0)
  .sort((a, b) => b.discount - a.discount || String(a.offer.id).localeCompare(String(b.offer.id)));
 return applicable[0] ? {...applicable[0], reason: 'APPLIED', wallet} : held('NO_ELIGIBLE_PAYMENT_OFFER');
}

// All amounts are VND item prices, excluding shipping; no cashback is deducted.
export function calculateFinalPrice(item, options = {}) {
 const price = itemPrice(item), coupons = [...(item.suggestedCoupons || []), ...(options.coupons || [])];
 const matches = matchCoupons(item, coupons, options), best = matches.applicable[0];
 const couponDiscount = best?.discount_vnd ?? 0, afterCoupon = price === null ? null : price - couponDiscount;
 const payment = price === null ? {discount: 0, reason: 'SELECTED_VARIANT_PRICE_REQUIRED'} : paymentFor(item, afterCoupon, !!best, options);
 const sourceUrl = link(item, options), steps = price === null ? [] : [{kind: 'SALE_PRICE', amount: price, balance: price,
  sourceUrl, observedAt: item.observed_at || item.observedAt}];
 const couponView = candidate => ({id: candidate.coupon.id, code: clean(candidate.coupon.code),
  discount: candidate.discount_vnd, reason: candidate.reason, sourceUrl: link(candidate.coupon, options),
  terms: clean(candidate.coupon.terms || candidate.coupon.description), observedAt: candidate.coupon.observed_at, expiresAt: candidate.coupon.expires_at});
 if (best) steps.push({kind: 'COUPON', amount: couponDiscount, balance: afterCoupon, ...couponView(best)});
 if (payment.discount > 0) steps.push({kind: 'PAYMENT', amount: payment.discount, balance: afterCoupon - payment.discount,
  id: payment.offer.id, paymentMethod: clean(payment.offer.paymentMethod), sourceUrl, observedAt: payment.wallet.observedAt,
  expiresAt: new Date(Math.min(sourceTime(payment.wallet.reviewUntil), sourceTime(payment.offer.expires_at))).toISOString()});
 return {...calculateBasketOffers(item, {...options, singleFinalPrice: afterCoupon === null ? null : afterCoupon - payment.discount}), id: item.id, platform: platformKey(item), price, couponDiscount, paymentDiscount: payment.discount,
  finalPrice: afterCoupon === null ? null : afterCoupon - payment.discount, steps,
  applicableCoupons: matches.applicable.map(couponView), paymentState: payment.reason,
  paymentMethod: payment.discount > 0 ? clean(options.paymentMethod) : null,
  priceScope: 'ITEM_PRICE_EXCLUDING_SHIPPING', aff_link: sourceUrl,
  observedAt: item.observed_at || item.observedAt, fixtureOnly: item.fixtureOnly === true};
}

export function compareFinalPrices(records, options = {}) {
 records = records.map(record => prepareOffer(record, options).record).filter(Boolean);
 if (new Set(records.map(record => record.fixtureOnly === true || record.publication === 'HELD_FIXTURE')).size > 1) throw Error('MIXED_FIXTURE_RECORDS');
 if (new Set(records.map(canonicalGroupKey)).size > 1) throw Error('MIXED_CANONICAL_GROUPS');
 const finalPriceTable = records.map(item => calculateFinalPrice(item, options))
  .sort((a, b) => (a.finalPrice ?? Infinity) - (b.finalPrice ?? Infinity) || a.platform.localeCompare(b.platform) || String(a.id).localeCompare(String(b.id)));
 const priced = finalPriceTable.filter(row => row.finalPrice !== null), platforms = [...new Set(priced.map(row => row.platform))];
 const comparable = platforms.length >= 2;
 return {finalPriceTable, crossPlatform: {status: comparable ? 'COMPARED' : 'INSUFFICIENT_PLATFORMS', platforms,
  scope: 'OBSERVED_ITEM_PRICES_EXCLUDING_SHIPPING', paymentMethod: options.paymentMethod || null,
  lowestObserved: comparable ? priced.filter(row => row.finalPrice === priced[0].finalPrice).map(row => ({id: row.id, platform: row.platform, finalPrice: row.finalPrice})) : [],
  checkedAt: new Date(options.now ?? Date.now()).toISOString()}};
}
