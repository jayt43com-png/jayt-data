// Synthetic prices and clocks for offline tests only; never captured catalog data.
import {multiplatform105} from '../tests/fixtures/multiplatform-105.mjs';
import {sampleCoupon} from './final-price.sample.mjs';
// Keep the fixture independent of the CLI that loads it on missing real input.
const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];

export const now = Date.parse('2026-11-07T04:00:00Z');
export async function dealSelectorSample() {
 const seeds = await multiplatform105();
 const records = platforms.flatMap(platform => {
  const seed = seeds.find(row => row.platform === platform);
  return Array.from({length: 15}, (_, index) => {
   const observedAt = new Date(now - (index + 1) * 3600000).toISOString();
   const source = seed.product_url || new URL(seed.aff_link).searchParams.get('url');
   const salePrice = 100000 + index * 1000, listingPrice = 200000;
   return {...structuredClone(seed), id: `TESTONLY-${platform}-${index}`, name: `Món mẫu kiểm thử ${platform}${index}`,
    fixtureOnly: true, observed_at: observedAt, observedAt, source_updated_at: observedAt, sourceUpdatedAt: null,
    observedPrice: salePrice, salePrice, listingPrice,
    priceSource: {provider: 'TEST_API', source_url: source, observed_at: observedAt, source_updated_at: observedAt},
    discountEvidence: {basis: 'SAME_LISTING_SAME_OBSERVATION', sourceKind: 'TEST_API', sourceUrl: source,
     observedAt, observedPrice: salePrice, listingPrice}};
  });
 });
 const item = records.find(row => row.platform === 'shopee');
 return {schema: 'jayt-deal-selector-input-v1', fixtureOnly: true,
  fixtureNote: 'GIẢ ĐỊNH: 75 món tổng hợp để kiểm hợp đồng; không phải catalog thật, không xuất bản.',
  records, coupons: [sampleCoupon(item)]};
}
