import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {lazadaPortalObservations, runObservePrices} from '../scripts/observe-prices-job.mjs';
import {loadLazadaPortalCandidates} from '../scripts/cloud-feed-jobs.mjs';
import {readFeedPriceHistory} from '../lib/feed-price-history.mjs';

// 05/12 TĐH: the Lazada portal offers are the source of every Lazada deal on the site, but their prices were never recorded,
// so state/price-history had no lazada.jsonl and no Lazada deal could ever be proven by JayT's own history.
// no-source-ok: synthetic portal rows shaped like state/inbox/lazada-affiliate/lazada-portal-offers-*.json
const D1 = '2026-12-04T03:00:00.000Z', D2 = '2026-12-05T03:00:00.000Z', NOW = Date.parse('2026-12-05T12:00:00.000Z');
const NAME = 'Lăn khử mùi X-Men For Boss Intense 50ml';
const offer = (id, price, extra = {}) => ({product_id: String(id), sku_id: '9' + id, name: NAME, name_vi: NAME, price_vnd: price,
 listing_price_vnd: 128000, sale_pct_declared: 35, price_kind: 'PORTAL_LISTING_PRICE_OBSERVED', rating: 5, reviews: 319,
 image: 'https://filebroker-cdn.lazada.vn/kf/S35d1be6fd139489890524c0f96bd8061H.jpg',
 product_url: `https://www.lazada.vn/products/pdp-i${id}.html`, verified_at: D1, ...extra});
const file = (offers, extra = {}) => ({schema: 'lazada-portal-offers-v1', observed_at: D1, price_verification: 'LAZADA_SEARCH_LISTING_READ', count: offers.length, offers, ...extra});

test('lazada portal: records the price read on lazada.vn with the instant it was read, drops what cannot be a real price', () => {
 const {records, dropped} = lazadaPortalObservations([
  file([
   offer(2679541461, 83160),
   offer(2679541461, 83160),
   offer('ab12', 5000),
   offer(3000000001, 0),
   offer(3000000002, 58081710000),
   offer(3000000003, 9000, {product_url: 'https://evil.example/products/pdp-i3000000003.html'}),
   offer(3000000004, 9000, {verified_at: '2026-12-06T03:00:00.000Z'}),
   offer(3000000005, 9000, {name: '', name_vi: ''}),
   offer(3000000006, 150000)
  ]),
  file([offer(2679541461, 79000, {verified_at: D2, listing_price_vnd: 70000, price_verification: 'PAGE_PRICE_READ_LISTING_MATCH_<=1%'})], {observed_at: D2, price_verification: 'PAGE_PRICE_READ_LISTING_MATCH_<=1%'}),
  file([offer(4000000001, 1000)], {fixtureOnly: true}),
  file([offer(5000000001, 1000)], {price_verification: undefined})
 ], {now: NOW});
 assert.deepEqual(records.map(r => [r.id, r.price_vnd, r.listing_price_vnd, r.source_kind, r.observed_at]), [
  ['lazada:2679541461', 83160, 128000, 'LAZADA_SEARCH_LISTING_PRICE_OBSERVED', D1],
  ['lazada:3000000006', 150000, null, 'LAZADA_SEARCH_LISTING_PRICE_OBSERVED', D1],
  ['lazada:2679541461', 79000, null, 'LAZADA_PAGE_PRICE_OBSERVED', D2]
 ]);
 assert.equal(records[0].platform, 'lazada');
 assert.equal(records[0].source_url, 'https://www.lazada.vn/products/pdp-i2679541461.html');
 assert.equal(records[0].name, NAME);
 assert.deepEqual(dropped, {DUPLICATE: 1, PRODUCT_ID: 1, PRICE_INVALID: 1, PRICE_ABOVE_CEILING: 1, SOURCE_URL: 1, OBSERVED_AT: 1, NAME_MISSING: 1, FIXTURE: 1, PRICE_UNVERIFIED: 1});
});

test('lazada portal: each run writes lazada.jsonl, the history attaches to the shelf record of the same product, a replay adds nothing', async () => {
 const root = await mkdtemp(join(tmpdir(), 'obs-lzp-'));
 const hist = join(root, 'hist');
 try {
  const inbox = join(root, 'state', 'inbox', 'lazada-affiliate');
  await mkdir(inbox, {recursive: true});
  await writeFile(join(inbox, 'lazada-portal-offers-2026-12-04-catalog-10.json'), JSON.stringify(file([offer(2679541461, 99000)])));
  await writeFile(join(inbox, 'lazada-portal-offers-2026-12-05-catalog-10.json'), JSON.stringify(file([offer(2679541461, 83160, {verified_at: D2})], {observed_at: D2})));
  await writeFile(join(inbox, 'lazada-open-api-2026-12-05.json'), JSON.stringify({observed_at: D2, offers: [{product_id: '777', sale_price: 1000}]}));

  const first = await runObservePrices({root, now: NOW, env: {}, historyDir: hist, refreshLazada: false});
  assert.equal(first.shopee, null);
  assert.equal(first.lazada, null);
  assert.equal(first.lazadaPortal.files, 2);
  assert.equal(first.lazadaPortal.accepted, 2);
  const lines = (await readFile(join(hist, 'lazada.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.map(l => [l.item_id, l.price_vnd, l.observed_at]), [['lazada:2679541461', 99000, D1], ['lazada:2679541461', 83160, D2]]);

  const shelf = await loadLazadaPortalCandidates({now: NOW, directory: inbox});
  assert.equal(shelf.length, 1);
  const attached = await readFeedPriceHistory({directory: hist, now: NOW, minimumDays: 0, records: shelf});
  assert.deepEqual(attached.map(p => [p.item_id, p.price_vnd]), [['lazada:2679541461', 99000], ['lazada:2679541461', 83160]]);

  await runObservePrices({root, now: NOW, env: {}, historyDir: hist, refreshLazada: false});
  const again = (await readFile(join(hist, 'lazada.jsonl'), 'utf8')).trim().split('\n');
  assert.equal(again.length, 2);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('lazada portal: no portal file keeps the result exactly as before', async () => {
 const root = await mkdtemp(join(tmpdir(), 'obs-lzp0-'));
 try {
  const none = await runObservePrices({root, now: NOW, env: {}, historyDir: join(root, 'hist'), refreshLazada: false});
  assert.equal('lazadaPortal' in none, false);
 } finally { await rm(root, {recursive: true, force: true}); }
});
