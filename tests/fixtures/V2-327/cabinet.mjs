export const now = Date.parse('2026-11-10T03:00:00Z');
export function cabinetFixture(count = 15) {
 const checkedAt = new Date(now - 3600000).toISOString(), expiresAt = new Date(now + 3600000).toISOString();
 const items = Array.from({length: count}, (_, index) => ({id: 'shopee:item-' + index, title: 'Món thật ' + index,
  platform: 'shopee', priceVnd: 100000 + index * 1000, status: 'AVAILABLE',
  goPath: '/go/snapshot-item-' + index, source: {label: 'fixture', checkedAt}, expiresAt,
  source_url: 'https://shopee.vn/private', email: 'private@example.test', observed_at: checkedAt}));
 const snapshot = {generatedAt: checkedAt, shelves: [{id: 'deals', items}],
  copy: {states: {expiredDeal: 'Hết deal · món tương tự'}},
  productDetails: [{itemId: items[0].id, category: 'fixture', canonical_group_key: 'a', similar: [
   {itemId: items[1].id, category: 'fixture', canonical_group_key: 'b', price_vnd: items[1].priceVnd,
    expiresAt, goPath: items[1].goPath}]}]};
 return {snapshot, current: structuredClone(snapshot)};
}
