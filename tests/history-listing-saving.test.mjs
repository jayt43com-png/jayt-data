import test from 'node:test';
import assert from 'node:assert/strict';
import {history, card} from './fixtures/V2-11689/history.mjs';
import {heroScore, pickHeroIndex, buildHeroDeck} from '../lib/hero-pick.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import {evidenceSample, historyFor, quickRow, now} from './fixtures/V2-335/evidence.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {guardHistorySaving} from '../lib/history-saving.mjs';
import {normalizeExistingDealItem} from '../scripts/export-studio-bundle.mjs';

async function build({count = 25, span = 24, peak = 533280, listing = 1111000} = {}) {
 const input = await evidenceSample(), row = input.catalog.records[0];
 row.observedPrice = row.salePrice = 533280; row.listingPrice = listing;
 row.discountEvidence = {...row.discountEvidence, observedPrice: row.salePrice, salePrice: row.salePrice, listingPrice: listing};
 input.catalog.records = [row];
 input.quickPicks.records = [quickRow(input, row)];
 input.catalog.priceObservations = historyFor(row, count).map((point, i) => ({...point,
  price_vnd: peak, observed_at: new Date(now - 86400000 - (count > 1 ? i * span / (count - 1) : 0) * 86400000).toISOString()}));
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const item = snapshot.shelves.flatMap(s => s.items).find(it => it.id === row.platform + ':' + row.id);
 assert.ok(item, 'keep the item and its purchase action');
 return {snapshot, item, input};
}

test('giá treo: đứng giá 25 ngày -> bớt null, giữ giá gạch và đường mua', async () => {
 const {item, snapshot, input} = await build();
 assert.equal(item.saving_vnd, null);
 assert.equal(item.list_over_history, true);
 assert.equal(item.history_peak_vnd, 533280);
 assert.equal(item.history_drop_vnd, null);
 assert.equal(item.price_original, 1111000);
 assert.equal(item.saving_label, undefined);
 assert.ok(item.goPath);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});
test('giá treo: từng bán giá gạch -> giữ nguyên khoản bớt', async () => {
 const {item} = await build({peak: 1111000});
 assert.equal(item.saving_vnd, 577720);
 assert.notEqual(item.list_over_history, true);
});
test('giá treo: thiếu lịch sử, dưới 5 điểm hoặc dưới 14 ngày -> giữ hành vi cũ', async () => {
 for (const options of [{count: 0}, {count: 4, span: 25}, {count: 25, span: 13.999}]) {
  const {item} = await build(options);
  assert.equal(item.saving_vnd, 577720);
  assert.notEqual(item.list_over_history, true);
 }
});
test('giá treo: đúng 5 điểm trải 14 ngày -> chặn dù chưa xuất sparkline', async () => {
 const {item} = await build({count: 5, span: 14});
 assert.equal(item.saving_vnd, null);
 assert.equal(item.list_over_history, true);
});
test('giá treo: đúng 115 phần trăm đỉnh -> giữ, vượt 1 đồng -> chặn', async () => {
 const {item} = await build({peak: 1000000, listing: 1150000});
 assert.equal(item.saving_vnd, 616720);
 assert.equal((await build({peak: 1000000, listing: 1150001})).item.saving_vnd, null);
});
test('giảm lịch sử: đủ 10000 đồng và 5 phần trăm -> đúng số; thiếu một ngưỡng -> null', async () => {
 for (const [peak, expected] of [[600000, 66720], [540000, null], [550000, null]]) {
  const {item} = await build({peak});
  assert.equal(item.history_peak_vnd, peak);
  assert.equal(item.history_drop_vnd, expected);
 }
});
test('hero: lịch sử giá treo hoặc cờ đã lưu -> không lọt cả fallback B và hero deck', () => {
 for (const bad of [card(), card({sparkline: undefined, list_over_history: true}), card({deal_tier: 'B', sale_pct_declared: 30, saving_vnd: null})]) {
  assert.equal(heroScore(bad), 0);
  assert.equal(pickHeroIndex([bad]), -1);
  assert.equal(buildHeroDeck([bad], []).some(it => it?.itemId === bad.id), false);
 }
 assert.ok(heroScore(card({sparkline: history({price: 1111000})})) > 0);
});
test('schema: chỉ mở rộng null cho khoản bớt, trường lịch sử vẫn chặn sai kiểu và âm', async () => {
 const {snapshot, item} = await build();
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 for (const [field, bad] of [['list_over_history', 'true'], ['history_peak_vnd', 0], ['history_drop_vnd', -1], ['saving_vnd', '0']]) {
  const copy = structuredClone(snapshot), it = copy.shelves.flatMap(s => s.items).find(it => it.id === item.id);
  it[field] = bad;
  assert.ok(schemaErrors(copy, schema).length > 0, field);
 }
});
test('cổng snapshot: khoản bớt null không cờ hoặc bằng chứng lịch sử sai -> từ chối', async () => {
 const {snapshot, item, input} = await build();
 for (const change of [{list_over_history: false}, {saving_vnd: 577720}, {history_peak_vnd: 1111000}, {history_drop_vnd: 10000}]) {
  const copy = structuredClone(snapshot), it = copy.shelves.flatMap(s => s.items).find(it => it.id === item.id);
  Object.assign(it, change);
  assert.equal(validateSnapshot(copy, schema, {now, links: input.links, allowFixtures: true}).status, 'FAIL');
 }
});
test('giá treo: lô không có giá treo -> giữ toàn bộ khoản bớt ngoài nhóm bị chặn', async () => {
 const results = await Promise.all(Array.from({length: 12}, (_, i) => build(i % 3 ? {peak: 1111000 + i} : {})));
 const outside = results.map(r => r.item).filter(it => it.list_over_history !== true);
 assert.ok(outside.length > 0);
 assert.ok(outside.every(it => it.saving_vnd === 577720));
 assert.ok(results.every(({item}) => !(item.saving_vnd > 0 && item.list_over_history === true)));
});

test('xuất Studio: gate gán lại giá gạch -> vẫn chặn khoản bớt của món đã đánh dấu', () => {
 for (const extra of [{}, {sparkline: undefined, list_over_history: true, history_peak_vnd: 533280, history_drop_vnd: null}, {deal_tier: 'B', sale_pct_declared: 30}]) {
  const item = card(extra), route = {goPath: item.goPath, destination_url: 'https://shopee.vn/product/1/2'};
  const out = normalizeExistingDealItem(item, '/assets/deals/fixture.jpg', route, {listing_price_vnd: 1111000});
  assert.equal(out.saving_vnd, null);
  assert.equal(out.list_over_history, true);
  assert.equal(out.goPath, item.goPath);
 }
 const item = card({sparkline: history({price: 1111000})});
 assert.equal(normalizeExistingDealItem(item, '/assets/deals/fixture.jpg', {goPath: item.goPath}, {listing_price_vnd: 1111000}).saving_vnd, 577720);
});
test('giảm lịch sử: đúng 10000 đồng và đúng 5 phần trăm -> giữ; dưới 1 đồng -> null', () => {
 for (const [peak, price, expected] of [[200000, 190000, 10000], [200000, 190001, null], [1000000, 950000, 50000], [1000000, 950001, null]]) {
  const out = guardHistorySaving(card({priceVnd: price, price_original: 2000000, saving_vnd: undefined, sparkline: history({price: peak})}));
  assert.equal(out.history_drop_vnd, expected);
 }
});
test('giá treo: thiếu nguồn, giờ, giá hoặc trùng điểm -> không chế lịch sử đủ ngưỡng', () => {
 const source = history({count: 5, span: 14});
 for (const field of ['source', 'observed_at', 'price_vnd']) {
  const points = structuredClone(source); delete points[0][field];
  const out = guardHistorySaving(card({sparkline: points}));
  assert.equal(out.saving_vnd, 577720);
  assert.equal(out.list_over_history, undefined);
 }
 for (const points of [[], Array(1000).fill(source[0]), source.map(p => ({...p, price_vnd: 0}))]) {
  assert.equal(guardHistorySaving(card({sparkline: points})).saving_vnd, 577720);
 }
});
test('giá treo: lô lớn toàn lịch sử lỗi -> giữ khoản bớt và xử lý được món tốt kế tiếp', () => {
 const items = Array.from({length: 1000}, (_, id) => card({id: String(id), sparkline: history().map(p => ({...p, observed_at: 'invalid'}))}));
 items.push(card({id: 'valid'}));
 const out = items.map(it => guardHistorySaving(it));
 assert.ok(out.slice(0, -1).every(it => it.saving_vnd === 577720));
 assert.equal(out.at(-1).saving_vnd, null);
 assert.equal(out.at(-1).history_peak_vnd, 533280);
});
