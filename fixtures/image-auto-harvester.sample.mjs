import {readFile} from 'node:fs/promises';

// Diagnostic pixels from V2-261; these are synthetic test images, not photos
// licensed for customer publication. The entire fixture stays HELD_FIXTURE.
export function imageFixture(now = Date.now()) {
 const at = new Date(now).toISOString();
 return {schema: 'jayt-image-harvest-v1', fixtureOnly: true, items: Array.from({length: 120}, (_, i) => {
  const kind = ['restaurant', 'cafe', 'book', 'event', 'deal'][i % 5], id = 'diagnostic-' + i;
  const item = {id, kind};
  if (['book', 'deal'].includes(kind)) {
   const product_url = `https://shopee.vn/product/800001/${900000 + i}`;
   const aff_link = 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=' + encodeURIComponent(product_url);
   const final = product_url + '?af_siteid=7056405346456083290';
   item.product = {id: String(900000 + i), platform: 'shopee', product_url, aff_link,
    feed: {type: 'product-feed', official: true, provider: 'ACCESSTRADE_DATAFEED', campaignId: '4751584435713464237',
     source_url: 'https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn', observed_at: at},
    images: [{url: 'https://cf.shopee.vn/file/diagnostic-clean.png', aiGenerated: false}]};
   item.rights = {status: 'APPROVED', campaignId: item.product.feed.campaignId, reviewedBy: 'fixture-only',
    evidenceUrl: 'https://example.org/fixture-rights', reviewedAt: at, expiresAt: new Date(now + 86400000).toISOString()};
   item.redirectReport = {schema: 'jayt-redirect-evidence-v1', channel: 'shopee', mode: 'FIXTURE', fixtureOnly: true,
    checked_at: at, results: [{source_url: product_url, start_url: aff_link, final_url: final, status: 'PASS', http_status: 200,
     steps: [{url: aff_link, status: 302, location: final}, {url: final, status: 200, location: null}]}]};
  }
  return item;
 })};
}
export async function fixtureDiscover(item, {now}) {
 if (item.product) return item.product.images.map(image => ({...image, provider: 'official-feed', fixtureOnly: true,
  sourceUrl: item.product.feed.source_url, observedAt: item.product.feed.observed_at}));
 return [{url: 'https://upload.wikimedia.org/diagnostic-clean.png', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Diagnostic',
  provider: 'commons', fixtureOnly: true, observedAt: new Date(now).toISOString(), aiGenerated: false, mediaType: 'photograph', subjectId: item.id,
  title: 'Diagnostic fixture', creator: 'Fixture only', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', allowedHosts: ['upload.wikimedia.org']}];
}
export async function fixtureTransport(url) {
 if (!['https://upload.wikimedia.org/diagnostic-clean.png', 'https://cf.shopee.vn/file/diagnostic-clean.png'].includes(url)) throw Error('FIXTURE_URL_UNEXPECTED');
 return new Response(await readFile(new URL('./image-picker/clean-a.png', import.meta.url)), {status: 200, headers: {'content-type': 'image/png'}});
}
