import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {savedPriceCandidates} from '../lib/saved-price-alerts.mjs';

const DAY = 86400000;
const input = await snapshotSample();
const snapshot = buildSnapshot(input, {now, allowFixtures: true});
snapshot.fixtureOnly = false;
for (const route of input.links) { route.fixtureOnly = false; route.redirect_report.fixtureOnly = false; route.redirect_report.mode = 'HOST'; }
const item = snapshot.shelves.flatMap(shelf => shelf.items).find(row => row.status === 'AVAILABLE' && row.priceVnd);
item.bestCouponInline = undefined;
const seed = JSON.parse(await readFile('tests/fixtures/V2-324/prices.json', 'utf8'));
snapshot.productDetails = [{itemId: item.id, observed_at: item.source.checkedAt,
 price_series: seed.multipliers.map((multiple, i) => ({price_vnd: Math.round(item.priceVnd * multiple),
  source: seed.source, observed_at: new Date(now - (i + 1) * DAY).toISOString(), goPath: item.goPath}))}];
const base = {snapshot, routes: input.links};
function fixture() {
 const bundle = structuredClone(base);
 return {bundle, item: bundle.snapshot.shelves.flatMap(shelf => shelf.items).find(row => row.id === item.id),
  series: bundle.snapshot.productDetails[0].price_series};
}
const selected = bundle => savedPriceCandidates(bundle, {now}).find(row => row.item_id === item.id);

test('giá thấp nhất: đủ lịch sử -> giá và nguồn đúng', () => {
 const {bundle, item: row} = fixture(), result = selected(bundle);
 assert.equal(result.event, 'min30');
 assert.equal(result.price_vnd, row.priceVnd);
 assert.equal(result.payload.data.price_min_30d, row.priceVnd);
 assert.equal(result.payload.data.url, row.goPath);
});

test('giá thấp nhất: thiếu bằng chứng hoặc đường mua -> không chọn', () => {
 for (const change of [f => delete f.series[0].source, f => delete f.series[0].goPath,
  f => f.bundle.snapshot.productDetails[0].observed_at = '', f => f.bundle.routes = []]) {
  const f = fixture(); change(f); assert.equal(selected(f.bundle), undefined);
 }
});

test('lịch sử: bảy và ba mươi điểm hợp lệ, ngoài giới hạn -> không chọn', () => {
 for (const count of [6, 7, 30, 31]) {
  const f = fixture();
  f.bundle.snapshot.productDetails[0].price_series = Array.from({length: count}, (_, i) => ({
   ...f.series[i % f.series.length], price_vnd: f.item.priceVnd,
   observed_at: new Date(now - (i + 1) * 23 * 3600000).toISOString()}));
  assert.equal(Boolean(selected(f.bundle)), count >= 7 && count <= 30, `count=${count}`);
 }
});

test('độ mới: sát ba ngày được chọn, đúng ba ngày hoặc hết hạn -> không chọn', () => {
 for (const age of [3 * DAY - 1, 3 * DAY, 3 * DAY + 1]) {
  const f = fixture(); f.bundle.snapshot.generatedAt = new Date(now - age).toISOString();
  assert.equal(Boolean(selected(f.bundle)), age < 3 * DAY);
 }
 const f = fixture(); f.item.expiresAt = new Date(now).toISOString();
 assert.equal(selected(f.bundle), undefined);
});

test('tải và trùng khóa: nhiều mục lỗi không che mục hợp lệ, một id chỉ ra một lần', () => {
 const f = fixture(), shelf = f.bundle.snapshot.shelves.find(row => row.items.some(x => x.id === item.id));
 shelf.items = [...Array.from({length: 100}, (_, i) => ({...f.item, id: `invalid-${i}`, priceVnd: 0})), f.item, {...f.item}];
 const results = savedPriceCandidates(f.bundle, {now});
 assert.equal(results.filter(row => row.item_id === item.id).length, 1);
 assert.equal(results.some(row => row.item_id.startsWith('invalid-')), false);
});

test('đột biến độ mới: đổi nhỏ hơn thành nhỏ hơn hoặc bằng -> test bắt lỗi', async () => {
 const location = pathToFileURL(resolve('lib/saved-price-alerts.mjs'));
 const original = await readFile(location, 'utf8');
 const mutantSource = original.replace('now - Date.parse(at) < age', 'now - Date.parse(at) <= age')
  .replace(/from '(\.[^']+)'/g, (_, specifier) => `from '${new URL(specifier, location).href}'`);
 assert.notEqual(mutantSource, original);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(mutantSource).toString('base64'));
 const f = fixture(); f.bundle.snapshot.generatedAt = new Date(now - 3 * DAY).toISOString();
 assert.equal(selected(f.bundle), undefined);
 assert.throws(() => assert.equal(mutant.savedPriceCandidates(f.bundle, {now}).find(row => row.item_id === item.id), undefined),
  {code: 'ERR_ASSERTION'});
});
