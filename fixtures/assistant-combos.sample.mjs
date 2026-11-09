// Synthetic offline fixtures only. Never publish these identities or coordinates.
import {readFile} from 'node:fs/promises';
import {buildDanangFeed} from '../scripts/danang-live-job.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {sampleCoupon} from './final-price.sample.mjs';

export const config = {...permissions, channels: {...permissions.channels,
 cgv: {domain: 'cgv.example.invalid', campaignId: '123456789', campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'}}};
const observed_at = '2026-11-09T06:00:00+07:00', expires_at = '2026-11-10T06:00:00+07:00';
function link(platform, destination_url, id) {
 const aff_link = `https://go.isclix.com/deep_link/${config.publisherId}/${config.channels[platform].campaignId}?url=${encodeURIComponent(destination_url)}`;
 const final_url = destination_url + '?af_siteid=' + config.publisherId;
 return {platform, destination_url, aff_link, status: 'verified', goPath: '/go/snapshot-TESTONLY-' + id, fixtureOnly: true,
  redirect_report: {schema: 'jayt-redirect-evidence-v1', mode: 'FIXTURE', fixtureOnly: true, channel: platform, checked_at: observed_at,
   results: [{source_url: destination_url, start_url: aff_link, final_url, status: 'PASS', http_status: 200,
    steps: [{url: aff_link, status: 302, location: final_url}, {url: final_url, status: 200, location: null}]}]}};
}
export async function assistantSample(now) {
 const raw = JSON.parse(await readFile(new URL('../tests/fixtures/danang-places-and-movies.json', import.meta.url), 'utf8'));
 const danang = buildDanangFeed(raw, {now});
 const cinema = link('cgv', 'https://cgv.example.invalid/booking', 'cinema');
 const productLink = link('shopee', 'https://shopee.vn/TESTONLY-assistant', 'product');
 const product = {id: 'TESTONLY-product', name: 'Món kiểm thử', platform: 'shopee', category: 'Sách', price_vnd: 90000,
  product_url: productLink.destination_url, aff_link: productLink.aff_link, fixtureOnly: true, observed_at, expires_at};
 const coupon = sampleCoupon(product, {terms: 'Điều kiện giả lập chỉ kiểm thử', expires_at, stop_display_at: expires_at});
 const locations = ['restaurant-1', 'restaurant-2', 'restaurant-3', 'cafe-1', 'cgv'].map((id, index) => ({
  id, city: 'da-nang', district: 'hai-chau', lat: 16.06 + index * 0.001, lng: 108.22,
  status: 'verified', fixtureOnly: true, source_url: 'https://fixture.example.invalid/location/' + id, observed_at, expires_at}));
 return {fixtureOnly: true, products: [product], coupons: [coupon], links: [productLink, cinema], danang,
  assistantLocations: {fixtureOnly: true, records: locations}};
}
