import {snapshotSample, now} from '../../../fixtures/site-snapshot.sample.mjs';
import {observationVariantKey} from '../../../lib/list-price-evidence.mjs';
export {now};
// Synthetic observations only; the affiliate registry remains fixture-only.
export async function evidenceSample() {
 const input = await snapshotSample();
 for (const row of input.catalog.records) row.source = 'fixture';
 return input;
}
export function historyFor(row, count, {ageDays = 1, price = 90000} = {}) {
 return Array.from({length: count}, (_, index) => ({item_id: row.id, platform: row.platform,
  variant_key: observationVariantKey(row), price_vnd: price + index * 1000,
  source: 'fixture', source_kind: 'TEST_API', source_url: row.product_url ?? row.priceSource.source_url,
  observed_at: new Date(now - (ageDays + index) * 86400000).toISOString(), fixtureOnly: true}));
}
export function quickRow(input, row) {
 return {...input.quickPicks.records[0], ...row, status: 'verified', id: row.id, source_url: row.product_url ?? row.priceSource.source_url,
  platform: row.platform, observed_at: row.observed_at, verified_at: row.observed_at,
  expires_at: new Date(now + 3600000).toISOString(), source: 'fixture',
  listingPrice: row.listingPrice, discountEvidence: row.discountEvidence};
}
