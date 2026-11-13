// Entirely synthetic. This generator never produces publishable affiliate evidence.
import {dealSelectorSample, now} from './deal-selector.sample.mjs';
import {buildSaleCalendar} from '../lib/sale-calendar.mjs';
export {now};
export async function snapshotSample() {
 const catalog = await dealSelectorSample();
 const seeds = [...new Map(catalog.records.map(row => [row.platform, row])).values()];
 const observed_at = new Date(now - 3600000).toISOString(), expires_at = new Date(now + 3600000).toISOString();
 const links = catalog.records.map((row, index) => {
  const destination_url = row.product_url ?? new URL(row.aff_link).searchParams.get('url');
  const final_url = destination_url + (destination_url.includes('?') ? '&' : '?') + 'af_siteid=7056405346456083290';
  return {platform: row.platform, destination_url, aff_link: row.aff_link, affiliateEvidence: row.affiliateEvidence,
   status: 'verified', goPath: '/go/snapshot-TESTONLY-' + index, fixtureOnly: true,
   redirect_report: {schema: 'jayt-redirect-evidence-v1', mode: 'FIXTURE', fixtureOnly: true, channel: row.platform, checked_at: observed_at,
    results: [{source_url: destination_url, start_url: row.aff_link, final_url, status: 'PASS', http_status: 200,
     affiliateEvidence: row.affiliateEvidence, steps: [{url: row.aff_link, status: 302, location: final_url}, {url: final_url, status: 200, location: null}]}]}};
 });
 // Product fixture rows share destinations. A registry must bind each destination once.
 const uniqueLinks = [...new Map(links.map(link => [link.destination_url, link])).values()];
 const row = {...seeds.find(item => item.platform === 'tiki'), id: 'TESTONLY-book', title: 'Sách mẫu kiểm thử',
  merchant: 'tiki', status: 'AVAILABLE', observed_at, expires_at, price_vnd: 100000, listing_price_vnd: 200000,
  in_stock: true, image_url: 'https://salt.tikicdn.com/TESTONLY.jpg'};
 row.source_url = row.product_url ?? new URL(row.aff_link).searchParams.get('url');
 row.affiliate_url = row.aff_link;
 const fact = {id: 'TESTONLY-fact', title: 'Địa điểm mẫu kiểm thử', status: 'verified', fixtureOnly: true,
  source_type: 'official_site', source_url: row.source_url, verified_by: 'TEST_ONLY', verified_at: observed_at,
  expires_at, selection_reason: 'Thông tin nguồn giả lập để kiểm hợp đồng'};
 return {fixtureOnly: true, catalog, links: uniqueLinks, books: {records: [row]},
  feeds: {coupons: {records: seeds.map(seed => ({...seed, title: 'Mã mẫu kiểm thử', code: 'TESTONLY', terms: 'Điều kiện mẫu kiểm thử giảm 15k đơn từ 50k', observed_at, expires_at,
   source_url: seed.product_url ?? new URL(seed.aff_link).searchParams.get('url'),
   scope: 'toan_san',
   classification: {kind: 'AMOUNT', discount_value: 15000, discount_percentage: null, max_value: null,
    minimum_spend: 50000, all_categories: true, categories: null, new_customer_only: false}}))},
   records: [{...row, id: 'TESTONLY-coffee', bucket: 'coffee_offers', kind: 'COFFEE_GOODS'}]},
  venues: {records: [fact]}, entertainment: {films: [{...fact, id: 'TESTONLY-cinema'}], events: [{...fact, id: 'TESTONLY-event'}]},
  // Quick picks now require price evidence too; preserve the editorial envelope.
  quickPicks: {records: [{...catalog.records.find(item => item.platform === 'tiki'), ...fact, id: 'TESTONLY-quick'}]},
  saleCalendar: buildSaleCalendar({fixtureOnly: true,
   events: [{id: 'testonly-1111', platform: 'tiki', event: '11.11', title: 'Lịch 11.11 mẫu kiểm thử'}],
   editorial: [{platform: 'tiki', event: '11.11', start: new Date(now + 1800000).toISOString(), end: expires_at,
    source_url: row.source_url, verified_at: observed_at, fixtureOnly: true}]}, {now})};
}
