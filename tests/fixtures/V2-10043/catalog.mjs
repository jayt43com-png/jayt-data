import {snapshotSample, now} from '../../../fixtures/site-snapshot.sample.mjs';
export {now};
export async function budgetSample(prices = [...Array.from({length: 12}, (_, i) => 30000 + i * 1000), ...Array.from({length: 8}, (_, i) => 60000 + i * 1000)]) {
 const input = await snapshotSample(), seed = input.catalog.records[0];
 const make = (price, index, expensive = false) => ({...structuredClone(seed),
  id: `TESTONLY-budget-${index}`, name: `Món TESTONLY${index}`, subType: `budget-${index}`, category: 'Đồ gia dụng',
  source: 'fixture', observed_at: seed.observed_at, observedPrice: price, salePrice: price,
  listingPrice: expensive ? 1000000 : price + 10000,
  discountEvidence: {...seed.discountEvidence, observedPrice: price, listingPrice: expensive ? 1000000 : price + 10000}
 });
 input.catalog.records = [...Array.from({length: 13}, (_, i) => make(150000 + i * 1000, i, true)),
  ...prices.map((price, i) => make(price, i + 13))];
 input.catalog.coupons = [];
 return input;
}
