import test from 'node:test';
import assert from 'node:assert/strict';
import {selectDeals} from '../scripts/deal-selector.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {budgetSample, now} from './fixtures/V2-10043/catalog.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const options = {now, allowFixtures: true};
const budget = input => selectDeals(input.catalog, {...options, maxPriceVnd: 100000, topN: 20});
const visible = input => buildSnapshot(input, options).shelves.find(s => s.id === 'deals').items;

test('Dải giá: đủ bằng chứng ngoài top chung -> giữ đủ lựa chọn và hành động cũ', async () => {
 const input = await budgetSample(), original = selectDeals(input.catalog, options).ranking;
 assert.ok(original.every(row => row.salePrice >= 100000));
 const snapshot = buildSnapshot(input, options), items = snapshot.shelves.find(s => s.id === 'deals').items;
 for (const row of [...original, ...input.catalog.records.filter(row => row.salePrice < 100000)]) assert.ok(items.some(item => item.id === 'shopee:' + row.id), row.id);
 assert.equal(items.filter(row => row.priceVnd < 50000).length, input.catalog.records.filter(row => row.salePrice < 50000).length);
 assert.equal(items.filter(row => row.priceVnd < 100000).length, input.catalog.records.filter(row => row.salePrice < 100000).length);
 assert.ok(items.every(row => row.evidence_level === 'original' && row.goPath && row.source.goPath === row.goPath));
 assert.equal(new Set(items.map(row => row.id)).size, items.length);
 assert.equal(validateSnapshot(snapshot, schema, {...options, links: input.links}).status, 'PASS');
});

test('Dải giá: thiếu giá, nguồn giá, hạn hoặc affiliate -> không bổ sung', async () => {
 for (const patch of [{observedPrice: 0, salePrice: 0}, {priceSource: null, discountEvidence: null},
  {observed_at: null, observedAt: null}, {expires_at: new Date(now).toISOString()}, {aff_link: null}, {stock: 0}]) {
  const input = await budgetSample([40000]);
  Object.assign(input.catalog.records.at(-1), patch);
  assert.equal(budget(input).ranking.length, 0, JSON.stringify(patch));
  assert.ok(!visible(input).some(row => row.id.endsWith(input.catalog.records.at(-1).id)), JSON.stringify(patch));
 }
});

test('Dải giá: ngưỡng nghiêm ngặt và quan sát mới hết hàng -> không hồi sinh bản cũ', async () => {
 const input = await budgetSample([49999, 50000, 99999, 100000]);
 assert.deepEqual(budget(input).ranking.map(row => row.salePrice).sort((a,b) => a-b), [49999, 50000, 99999]);
 assert.deepEqual(selectDeals(input.catalog, {...options, maxPriceVnd: 50000}).ranking.map(row => row.salePrice), [49999]);
 const latest = {...input.catalog.records.at(-2), stock: 0, observed_at: new Date(now).toISOString(), observedAt: new Date(now).toISOString()};
 input.catalog.records.push(latest);
 assert.ok(!budget(input).ranking.some(row => row.id === latest.id));
 for (const maxPriceVnd of [0, -1, NaN, '100000']) assert.throws(() => selectDeals(input.catalog, {...options, maxPriceVnd}), /DEAL_PRICE_CEILING_INVALID/);
});

test('Dải giá: nhiều món và toàn bộ lỗi -> tuân giới hạn, không bù món', async () => {
 const input = await budgetSample(Array.from({length: 35}, (_, i) => 30000 + i * 100));
 const selected = budget(input);
 assert.equal(selected.ranking.length, 20);
 assert.ok(selected.ranking.every(row => row.salePrice < 100000));
 input.catalog.records.forEach(row => {row.stock = 0;});
 assert.deepEqual(budget(input).ranking, []);
 assert.deepEqual(visible(input), []);
});

test('Dải giá: fixture không được tính thật -> giữ riêng kết quả từng sàn', async () => {
 const input = await budgetSample(), snapshot = buildSnapshot(input, options);
 const items = snapshot.shelves.find(s => s.id === 'deals').items.filter(row => row.status === 'AVAILABLE' && row.goPath && row.evidence_level !== 'none' && Date.parse(row.expiresAt) > now);
 const counts = Object.fromEntries(['shopee','tiktokshop','lazada','tiki','cellphones'].map(platform => [platform,
  {under50k: items.filter(row => row.platform === platform && row.priceVnd > 0 && row.priceVnd < 50000).length,
   under100k: items.filter(row => row.platform === platform && row.priceVnd > 0 && row.priceVnd < 100000).length}]));
 assert.equal(snapshot.fixtureOnly, true);
 assert.equal(counts.shopee.under50k, input.catalog.records.filter(row => row.salePrice < 50000).length);
 assert.equal(counts.shopee.under100k, input.catalog.records.filter(row => row.salePrice < 100000).length);
 for (const platform of ['tiktokshop', 'lazada', 'tiki', 'cellphones']) assert.deepEqual(counts[platform], {under50k: 0, under100k: 0});
 assert.deepEqual(selectDeals(input.catalog, {now, maxPriceVnd: 100000}).ranking, []);
});
