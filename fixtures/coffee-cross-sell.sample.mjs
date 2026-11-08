// Synthetic fixture only. No offer, price, campaign approval or redirect is live evidence.
export const sampleNow = Date.parse('2026-11-07T03:00:00Z');
export const observed_at = '2026-11-07T02:00:00Z';
const channels = {shopee: ['shopee.vn', '4751584435713464237'], tiki: ['tiki.vn', '4348614231480407268']};
const publisher = '7056405346456083290';

export function campaignWitness(campaign, source_url, sample_link) {
 const final_url = source_url + '?af_siteid=' + publisher;
 return {campaign: campaign.id, merchant: campaign.merchant, domain: new URL(source_url).hostname,
  status: 'approved', checked_at: observed_at, source_url, sample_link,
  redirect: {source_url, start_url: sample_link, final_url, status: 'PASS', http_status: 200,
   steps: [{url: sample_link, status: 302, location: final_url}, {url: final_url, status: 200, location: null}]}};
}

export function sampleDeal(id, title, category, merchant = 'shopee') {
 const [domain, campaign] = channels[merchant];
 const source_url = merchant === 'tiki' ? 'https://' + domain + '/test-p' + id + '.html' : 'https://' + domain + '/product/1/' + id;
 return {id: merchant + '-' + id, sku: String(id), product_id: String(id), title: title + ' (mẫu kiểm thử)', category, merchant,
  status: 'AVAILABLE', source_url, affiliate_url: 'https://go.isclix.com/deep_link/' + publisher + '/' + campaign + '?url=' + encodeURIComponent(source_url),
  price_vnd: 80000, listing_price_vnd: 100000, image_url: 'https://example.invalid/test-only.png', in_stock: true,
  observed_at, source_updated_at: observed_at, expires_at: '2026-11-09T02:00:00Z',
  terms: 'Điều kiện mẫu kiểm thử; không phải ưu đãi thật.',
  priceSource: {provider: 'ACCESSTRADE_DATAFEED', source_url, observed_at, source_updated_at: observed_at}, fixtureOnly: true};
}

export function sampleMarketplaceFeed() {
 const records = [
  sampleDeal(101, 'Sạc dự phòng', 'Phụ kiện điện thoại'),
  sampleDeal(102, 'Quạt mini', 'Điện gia dụng', 'tiki'),
  sampleDeal(103, 'Áo mưa gấp gọn', 'Du lịch'),
  sampleDeal(104, 'Cáp 2m', 'Phụ kiện điện thoại'),
  sampleDeal(105, 'Củ sạc', 'Phụ kiện điện thoại', 'tiki'),
  sampleDeal(106, 'Ly giữ nhiệt', 'Nhà cửa'),
  sampleDeal(107, 'Đèn đọc sách', 'Đèn chiếu sáng'),
  sampleDeal(108, 'Đèn bàn', 'Đèn chiếu sáng', 'tiki'),
  sampleDeal(109, 'Đèn đọc sách kẹp', 'Đèn chiếu sáng'),
  ...[201, 202, 203, 204, 205].map((id, index) => ({...sampleDeal(id, 'E-voucher cà phê đồ uống', 'Voucher ẩm thực', index % 2 ? 'tiki' : 'shopee'),
   provider_end_time: '2026-11-09T02:00:00Z'}))
 ];
 return {fixtureOnly: true, records};
}
