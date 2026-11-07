// Synthetic offline fixture only; never a production feed or source evidence.
export const publisherId = '7056405346456083290';
export const observedAt = '2026-11-07T02:00:00.000Z';
export function couponRows(count = 1000) {
 return Array.from({length: count}, (_, i) => {
  const link = 'https://shopee.vn/offline-fixture-' + i;
  return {id: String(i), merchant: 'shopee', status: 1, campaign_id: '4751584435713464237', link,
   aff_link: 'https://go.isclix.com/deep_link/' + publisherId + '/4751584435713464237?url=' + encodeURIComponent(link),
   name: 'Mã mẫu kiểm thử ngoại tuyến', content: 'Đơn từ 200.000đ',
   coupons: [{coupon_code: 'TEST' + i, coupon_desc: 'Dữ liệu mẫu ngoại tuyến'}],
   start_time: '2026/11/01 00:00', end_time: '2026/11/10 00:00', shop_id: 0,
   discount_value: 10000, discount_percentage: null, max_value: 10000};
 });
}
export function dealRows(count = 1000) {
 return Array.from({length: count}, (_, i) => ({domain: 'cellphones.com.vn', product_id: String(i), name: 'Cáp mẫu kiểm thử ngoại tuyến',
  merchant: 'cellphones', cate: 'Phụ kiện', price: 500000, discount: 350000, discount_rate: 0.3,
  update_time: '07-11-2026', image: 'https://cdn2.cellphones.com.vn/offline-fixture.jpg',
  aff_link: 'https://go.isclix.com/deep_link/' + publisherId + '/6259155740535091857?url=' + encodeURIComponent('https://cellphones.com.vn/offline-fixture-' + i + '.html')
 }));
}
