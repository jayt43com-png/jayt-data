import {partnerMarketplaceSample, now} from '../../../fixtures/partner-marketplace.sample.mjs';

// Synthetic adapter/redirect witnesses only; no live Agoda or VeXeRe feed claim.
export {now};
export async function travelOffersFixture() {
 const sample = await partnerMarketplaceSample();
 const records = sample.records.filter(row => /Agoda|Vexere/.test(row.name))
  .map(row => ({...row, source: 'fixture', observed_at: row.observed_at ?? row.observedAt}));
 const destinations = new Set(records.map(row => row.product_url));
 return {fixtureOnly: true, records, links: sample.links.filter(link => destinations.has(link.destination_url))};
}
