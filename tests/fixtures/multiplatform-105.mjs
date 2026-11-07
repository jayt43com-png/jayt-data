import {readFile} from 'node:fs/promises';
import {collectShopeeProducts} from '../../scripts/shopee-product-job.mjs';
import {collectTikTokShopProducts} from '../../scripts/tiktokshop-feed-job.mjs';
import {collectLazadaProducts} from '../../scripts/lazada-feed-job.mjs';
import {dealRows, observedAt} from './local-delta-sync.mjs';

const read = async file => JSON.parse((await readFile(new URL('../../' + file, import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
export const now = Date.parse('2026-11-07T04:00:00Z');
export const fixtureNote = 'Offline cardinality scenario, not the current 105 real products. Existing fixture values are replicated, never publish these rows.';
export const counts = {tiki: 44, shopee: 24, lazada: 11, tiktokshop: 10, cellphones: 16};
export async function multiplatform105() {
 const shopee = collectShopeeProducts(await read('fixtures/at-datafeed-shopee.sample.json'), {now}).records[0];
 const tiktok = collectTikTokShopProducts(await read('fixtures/tiktokshop-product-feeds.sample.json'), {now}).records[0];
 const lazada = collectLazadaProducts({csv: await readFile(new URL('../../fixtures/lazaffiliate-export.sample.csv', import.meta.url), 'utf8')}, {now}).records[0];
 const tikiSource = await read('docs-argon/mau-Tiki.json');
 const tikiFixture = await read('fixtures/tiki-pdp-api.sample.json');
 // The scenario clock is explicitly synthetic. The untouched historical source
 // is tested separately, and never promoted into a current offer by production code.
 const tiki = {id: tikiSource.id, name: 'Sách mẫu kiểm thử phân bố', platform: 'tiki', category: tikiSource.category,
  observedPrice: tikiSource.observedPrice, observedAt, product_url: tikiSource.sourceUrl,
  aff_link: tikiFixture.goRoutes[tikiSource.goPath]};
 const cell = dealRows(1)[0];
 const cellphones = {id: 'cell-fixture', platform: 'cellphones', name: cell.name, category: cell.cate,
  observedPrice: cell.discount, observedAt, aff_link: cell.aff_link, image: cell.image};
 const seeds = {tiki, shopee, lazada, tiktokshop: tiktok, cellphones};
 return Object.entries(counts).flatMap(([platform, count]) => Array.from({length: count}, (_, i) => ({
  ...structuredClone(seeds[platform]), id: platform + '-scenario-' + i, fixtureOnly: true
 })));
}

// Synthetic overlap stress case: 21 products x 5 platforms, with Tiki cheapest.
// Reuses issued-link fixture evidence; these prices and identities are test-only.
export async function overlapping105() {
 const records = await multiplatform105();
 const seeds = Object.keys(counts).map(platform => records.find(row => row.platform === platform));
 return Array.from({length: 21}, (_, i) => seeds.map((seed, p) => ({
  id: 'overlap-' + i, name: 'Sản phẩm mẫu kiểm thử ' + i, brand: 'TEST', model: 'TEST-' + i,
  platform: seed.platform, category: 'OFFLINE_TEST', observedPrice: 100000 + p * 10000 + i,
  observedAt: seed.observedAt || seed.observed_at, aff_link: seed.aff_link,
  product_url: seed.product_url, affiliateEvidence: structuredClone(seed.affiliateEvidence), fixtureOnly: true
 }))).flat();
}
