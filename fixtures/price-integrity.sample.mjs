// Synthetic offline scenarios only. These prices are not captured market data.
import {dealSelectorSample} from './deal-selector.sample.mjs';
import {observationVariantKey} from '../lib/list-price-evidence.mjs';
export const now = Date.parse('2026-11-07T04:00:00Z');
const DAY = 86400000;
const products = ['Tai nghe', 'Củ sạc', 'Sạc dự phòng', 'Bàn phím', 'Chuột không dây',
 'Bình giữ nhiệt', 'Nồi chiên không dầu', 'Bàn ủi', 'Balo', 'Ấm siêu tốc',
 'Nồi cơm điện', 'Máy xay', 'Quạt điện', 'Máy hút bụi', 'Bếp từ'];

export async function priceIntegritySample() {
 const seeds = (await dealSelectorSample()).records.filter((_, index) => index % 15 === 0);
 const records = [], priceObservations = [];
 for (let index = 0; index < 60; index++) {
  const kind = index < 15 ? 'bait' : index < 30 ? 'inflated' : 'genuine';
  const seed = seeds[index % seeds.length];
  const salePrice = kind === 'bait' ? 9000 + Math.round(index * 26000 / 14) :
   kind === 'inflated' ? 1260001 : index % 2 ? 900000 : 1100000;
  const listingPrice = 2000000;
  const record = {...structuredClone(seed), id: `TESTONLY-integrity-${index}`, name: products[index % 15], model: `TESTMODEL-${index}`,
   product_url: seed.product_url ?? seed.priceSource.source_url,
   variant_name: kind === 'bait' && index === 6 ? 'Giấy lót nồi' : null,
   observedPrice: salePrice, salePrice, listingPrice,
   discountEvidence: {...seed.discountEvidence, observedPrice: salePrice, listingPrice}};
  records.push(record);
  for (const [offset, price] of [900000, 1200000, 1300000].entries()) priceObservations.push({
   item_id: record.id, platform: record.platform, variant_key: observationVariantKey(record),
   seller_key: record.seller_key, observed_at: new Date(now - (offset + 1) * DAY).toISOString(),
   price_vnd: price, source_kind: 'TEST_API', source_url: record.product_url,
   fixtureOnly: true});
 }
 return {fixtureOnly: true, records, priceObservations};
}
