export const now = Date.parse('2026-11-10T03:00:00Z');
export const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
export function categoryRows(category, count, winner = 'tiki', gaps = [1000, 9000, 3000, 7000, 5000]) {
 return Array.from({length: count}, (_, index) => platforms.map((platform, p) => ({
  id: `${category}-${index}-${p}`, name: 'Sản phẩm kiểm thử', brand: 'Fixture', model: `${category}-${index}`,
  category, platform, salePrice: platform === winner ? 100000 : 100000 + gaps[index % gaps.length] + p,
  source: 'fixture', observed_at: new Date(now).toISOString(), fixtureOnly: true
 }))).flat();
}
export function catalog() {
 return [...categoryRows('sách', 5), ...categoryRows('phụ kiện', 4)];
}
