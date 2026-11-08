import {readFile} from 'node:fs/promises';
import {fixtureBookRow, tikiBooksBundle, csvRecord, fixtureNow, fixtureObserved} from './tiki-books.sample.mjs';
import {sampleMarketplaceFeed, sampleDeal} from './coffee-cross-sell.sample.mjs';
import {CINEMAS} from '../src/discovery.js';

// GIẢ ĐỊNH: synthetic captures following the adapters already in this repo.
// These are NOT offers, schedules, rights evidence or live redirects.
export const discoverySampleNow = Date.parse(fixtureNow);
export async function sampleDiscoveryInput() {
 const bundle = tikiBooksBundle(), products = {};
 const rows = [['sku', 'name', 'url', 'price', 'discount', 'image', 'desc', 'category']];
 for (let i = 5; i < 40; i++) {
  const row = fixtureBookRow(i);
  rows.push(row);
  products[row[0]] = bundle.responses['https://tiki.vn/api/v2/products/' + row[0] + '?spid=' + row[0]];
 }
 const partnerOffers = JSON.parse(await readFile(new URL('./partner-offers.sample.json', import.meta.url), 'utf8'));
 partnerOffers.campaigns.observed_at = fixtureObserved;
 for (const row of partnerOffers.campaignStatus.campaigns) row.checked_at = fixtureObserved;
 for (const response of Object.values(partnerOffers.responses)) response.observed_at = fixtureObserved;
 const marketplaceFeed = sampleMarketplaceFeed();
 marketplaceFeed.records.push(sampleDeal(301, 'Cà phê gói văn phòng', 'Đồ uống'));
 marketplaceFeed.records = marketplaceFeed.records.map(row => ({...row, observed_at: fixtureObserved, source_updated_at: fixtureObserved}));
 const expires_at = '2026-11-09T02:00:00Z';
 const cinemas = Object.entries(CINEMAS).map(([cinema, host]) => {
  const source_url = 'https://' + host + '/fixture-only/schedule';
  return {id: 'cinema-' + cinema, bucket: 'cinema_dn', cinema, status: 'AVAILABLE', title: 'Lối tắt mẫu kiểm thử ' + cinema,
   kind: 'OFFICIAL_SCHEDULE', link_policy: 'OFFICIAL_NO_AFFILIATE', source_url, action_url: source_url,
   reviewed_by: 'Người kiểm thử', no_affiliate_reason: 'Chỉ kiểm hợp đồng nội bộ, không phát link ra khách',
   observed_at: fixtureObserved, expires_at, fixtureOnly: true};
 });
 const events = Array.from({length: 5}, (_, i) => ({...cinemas[0], id: 'weekend-' + i, bucket: 'events_dn',
  title: 'Hoạt động cuối tuần mẫu kiểm thử ' + i, cinema: undefined, kind: 'WEEKEND_EVENT',
  source_url: 'https://danangfantasticity.com/fixture-only/event-' + i, action_url: 'https://danangfantasticity.com/fixture-only/event-' + i,
  location: 'Địa điểm mẫu kiểm thử', start_at: '2026-11-08T12:00:00Z', end_at: expires_at,
  recurring: true, exceptions_checked_at: fixtureObserved}));
 return {fixtureOnly: true, fixtureNote: 'GIẢ ĐỊNH: mẫu tự dựng, không được xuất bản.',
  tiki: {fixtureOnly: true, observed_at: fixtureObserved, csv: rows.map(csvRecord).join('\n'), products, affiliates: bundle.affiliates},
  partnerOffers, marketplaceFeed, crossSellPicks: null,
  manual: {schema: 'jayt-discovery-manual-v1', fixtureOnly: true, records: [...cinemas, ...events]}};
}
