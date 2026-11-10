import {snapshotSample, now} from '../../../fixtures/site-snapshot.sample.mjs';
import {observationVariantKey} from '../../../lib/list-price-evidence.mjs';
export {now};
export async function detailSample(count = 7) {
 const input = await snapshotSample();
 for (const row of input.catalog.records) {
  row.source = 'fixture'; row.brand = 'TESTONLY'; row.model = 'TESTONLY-A';
 }
 const item = input.catalog.records[0];
 input.catalog.priceObservations = Array.from({length: count}, (_, index) => ({
  item_id: item.id, platform: item.platform, variant_key: observationVariantKey(item),
  price_vnd: 130000 - index * 100, observed_at: new Date(now - (count - index) * 12 * 3600000).toISOString(),
  source: 'fixture', source_kind: 'FIXTURE_API', source_url: item.product_url, fixtureOnly: true
 }));
 return input;
}
