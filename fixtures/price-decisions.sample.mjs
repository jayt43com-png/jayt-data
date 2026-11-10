// Synthetic algorithm fixtures only. None of these prices or histories is a
// captured offer; fixtureOnly must survive every projection and prevent release.
import {multiplatform105} from '../tests/fixtures/multiplatform-105.mjs';
import {sampleCoupon} from './final-price.sample.mjs';
import {observationVariantKey} from '../lib/list-price-evidence.mjs';

export const now = Date.parse('2026-11-07T04:00:00Z');
const DAY = 86400000;
export async function priceDecisionSamples() {
 const seed = (await multiplatform105()).find(row => row.platform === 'shopee');
 const samples = [];
 for (let scale = 1; scale <= 5; scale++) {
  const families = [ // no-source-ok: synthetic algorithm scenarios, never captured offers.
   {name: 'falling', prices: [130000, 120000, 110000], price: 100000, label: 'Nên mua'},
   {name: 'rising', prices: [70000, 80000, 90000], price: 100000, label: 'Nên đợi'},
   {name: 'flat', prices: [100000, 100000, 100000], price: 100000, label: 'Nên mua'},
   {name: 'raised-then-discounted', prices: [80000, 85000, 120000], listings: [125000, 125000, 250000],
    price: 100000, listing: 250000, label: 'Nên đợi', strike: null},
   {name: 'one-point', prices: [90000], price: 100000, listing: 125000, label: 'Chưa đủ căn cứ', strike: 125000},
   {name: 'no-listing', prices: [60000, 70000, 90000], price: 100000, label: 'Nên đợi'},
   {name: 'proven-20-percent', prices: [90000, 98000, 99000], price: 100000, listing: 125000, label: 'Nên mua', strike: 125000},
   {name: 'applicable-coupon', prices: [90000, 98000, 99000], price: 100000, coupon: true, label: 'Mua được, có mã'},
   {name: 'unsourced-listing', prices: [70000, 80000, 90000], price: 100000, listing: 300000, noProof: true, label: 'Nên đợi'},
   {name: 'old-listing-proof', prices: [70000, 80000, 90000], price: 100000, listing: 300000, oldProof: true, label: 'Nên đợi'}
  ];
  for (const family of families) {
   const item = {...structuredClone(seed), id: `TESTONLY-${family.name}-${scale}`, observedPrice: family.price * scale,
    salePrice: family.price * scale, listingPrice: family.listing ? family.listing * scale : null};
   item.discountEvidence = family.listing && !family.noProof ? {provider: 'ACCESSTRADE_DATAFEED',
    listingPrice: item.listingPrice, observedPrice: item.observedPrice,
    observedAt: family.oldProof ? new Date(now - 73 * 3600000).toISOString() : item.observedAt} : null;
   const priceObservations = family.prices.map((price, index) => ({item_id: item.id, variant_key: observationVariantKey(item),
    price_vnd: price * scale, listing_price_vnd: family.listings ? family.listings[index] * scale : null,
    observed_at: new Date(now - (family.prices.length - index) * DAY).toISOString(), source_kind: 'API',
    source_url: item.product_url, fixtureOnly: true}));
   samples.push({name: `${family.name}-${scale}`, item, priceObservations,
    coupons: family.coupon ? [sampleCoupon(item)] : [],
    expected: {label: family.label, strikePrice: family.strike ? family.strike * scale : null}});
  }
 }
 return samples;
}
