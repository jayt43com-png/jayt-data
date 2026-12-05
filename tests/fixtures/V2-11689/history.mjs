export const observed_at = '2026-12-05T00:00:00.000Z';
export function history({price = 533280, count = 25, span = 24} = {}) {
 return Array.from({length: count}, (_, index) => ({price_vnd: price, source: 'fixture',
  observed_at: new Date(Date.parse(observed_at) - (count > 1 ? index * span / (count - 1) : 0) * 86400000).toISOString(),
  goPath: '/go/snapshot-fixture'}));
}
export function card(extra = {}) {
 return {id: 'fixture', title: 'Chuột không dây', platform: 'shopee', image: 'https://fixture.invalid/image.jpg',
  priceVnd: 533280, price_original: 1111000, saving_vnd: 577720,
  source: {label: 'fixture', checkedAt: observed_at, goPath: '/go/snapshot-fixture'},
  goPath: '/go/snapshot-fixture', sparkline: history(), ...extra};
}
