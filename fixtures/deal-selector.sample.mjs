// Synthetic prices and clocks for offline tests only; never captured catalog data.
import {multiplatform105} from '../tests/fixtures/multiplatform-105.mjs';
import {sampleCoupon} from './final-price.sample.mjs';
import {PLATFORMS} from '../scripts/deal-selector.mjs';

export const now = Date.parse('2026-11-07T04:00:00Z');
export async function dealSelectorSample() {
 const seeds = await multiplatform105();
 const records = PLATFORMS.flatMap(platform => {
  const seed = seeds.find(row => row.platform === platform);
  return Array.from({length: 15}, (_, index) => {
   const observedAt = new Date(now - (index + 1) * 3600000).toISOString();
   const source = seed.product_url || new URL(seed.aff_link).searchParams.get('url');
   const salePrice = 100000 + index * 1000, listingPrice = 200000;
   return {...structuredClone(seed), id: `TESTONLY-${platform}-${index}`, name: 'Món mẫu kiểm thử',
    fixtureOnly: true, observed_at: observedAt, observedAt, source_updated_at: observedAt, sourceUpdatedAt: null,
    observedPrice: salePrice, salePrice, listingPrice,
    priceSource: {provider: 'TEST_API', source_url: source, observed_at: observedAt, source_updated_at: observedAt},
    discountEvidence: {basis: 'SAME_LISTING_SAME_OBSERVATION', sourceKind: 'TEST_API', sourceUrl: source,
     observedAt, observedPrice: salePrice, listingPrice}};
  });
 });
 const item = records.find(row => row.platform === 'shopee');
 return {fixtureOnly: true, records, coupons: [sampleCoupon(item)]};
}
