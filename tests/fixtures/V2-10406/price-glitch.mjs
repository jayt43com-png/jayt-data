import {priceIntegritySample, now} from '../../../fixtures/price-integrity.sample.mjs';
import {observationVariantKey} from '../../../lib/list-price-evidence.mjs';

// Synthetic offline captures only; never a product feed or a published offer.
export {now};
export const DAY = 86400000;
export async function priceGlitchSample(prices = Array(7).fill(1000000)) {
 const seed = (await priceIntegritySample()).records[30];
 const record = {...seed, source: 'fixture', source_url: seed.product_url,
  observedPrice: 400000, salePrice: 400000, in_stock: true, trusted_shop: true,
  seller_key: 'fixture-seller', observed_at: new Date(now).toISOString(),
  observedAt: new Date(now).toISOString(), source_updated_at: new Date(now).toISOString()};
 record.discountEvidence = {...record.discountEvidence, observedPrice: record.observedPrice,
  observedAt: record.observed_at};
 const priceObservations = prices.map((price_vnd, index) => ({item_id: record.id,
  variant_key: observationVariantKey(record), platform: record.platform, seller_key: record.seller_key,
  price_vnd, source: 'fixture', source_kind: 'TEST_API', source_url: record.source_url,
  observed_at: new Date(now - (prices.length - index) * DAY).toISOString(), fixtureOnly: true}));
 return {fixtureOnly: true, records: [record], priceObservations};
}
