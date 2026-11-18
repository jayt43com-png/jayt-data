import {snapshotSample, now} from '../../../fixtures/site-snapshot.sample.mjs';
export {now};
export async function fableInput() {
 const seed = await snapshotSample(), links = seed.links;
 const tiki = links.find(row => row.platform === 'tiki'), shopee = links.find(row => row.platform === 'shopee');
 const observed_at = new Date(now - 3600000).toISOString(), expires_at = new Date(now + 3600000).toISOString();
 const coupon = {voucher_id: 'voucher-1', code: 'MẪU,THỬ', title: 'Mã mẫu kiểm thử', terms: 'Giảm 15k đơn từ 50k, mọi ngành và mọi khách hàng',
  scope: 'platform', min_spend: 50000, discount_value: 15000, discount_percentage: null, cap: null,
  source: 'fixture', source_kind: 'AT_COUPON_BY_URL', observed_at, expires_at, fixtureOnly: true,
  classification: {kind: 'AMOUNT', minimum_spend: 50000, discount_value: 15000, discount_percentage: null, max_value: null,
   all_categories: true, categories: null, new_customer_only: false}};
 return {fixtureOnly: true, links,
  tikiCoupons: {fixtureOnly: true, status: 'READY', codes: [{...coupon, product_url: tiki.destination_url}]},
  walletOffers: {fixtureOnly: true, status: 'READY', records: [{...coupon, voucher_id: 'wallet-1', provider: 'momo',
   platforms: ['shopee'], scope: 'toan_san', source_url: 'https://momo.vn/fixture-only', product_url: shopee.destination_url}]},
  listings: {fixtureOnly: true, listings: [{id: 'listing-1', platform: 'shopee', name: 'Món mẫu niêm yết', source: 'fixture', observed_at,
   product_url: shopee.destination_url, listingPrice: 120000, priceKind: 'LISTING', dealEligible: false, checked_at: observed_at}]}};
}
