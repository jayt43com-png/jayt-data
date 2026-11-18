import {dealSelectorSample, now} from '../../../fixtures/deal-selector.sample.mjs';

export {now};
export const source = 'fixture';
export const observed_at = new Date(now).toISOString();
export async function priceGlitchFixture() {
 const sample = await dealSelectorSample(), seed = sample.records[0];
 const record = {...seed, source, seller_key: 'fixture-shop', variant_key: 'fixture-sku',
  in_stock: true, is_official: true, listingPrice: 300000,
  discountEvidence: {...seed.discountEvidence, listingPrice: 300000}};
 const priceObservations = Array.from({length: 7}, (_, index) => ({source, fixtureOnly: true,
  item_id: record.id, platform: record.platform, seller_key: record.seller_key, variant_key: record.variant_key,
  source_kind: record.priceSource.provider, source_url: record.priceSource.source_url,
  price_vnd: 250000, listing_price_vnd: 300000,
  observed_at: new Date(now - (index + 1) * 86400000).toISOString()}));
 return {fixtureOnly: true, source, observed_at, records: [record], priceObservations};
}
