import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {marketplaceDeals} from '../lib/marketplace-deals.mjs';
import {sampleDeal, sampleNow as now} from '../fixtures/coffee-cross-sell.sample.mjs';

const deal = id => sampleDeal(id, 'Sạc dự phòng', 'Phụ kiện điện thoại');
const run = records => marketplaceDeals({fixtureOnly: true, records}, {now});

test('deal: đủ nguồn và giảm đúng ngưỡng -> giữ giá và danh tính', () => {
 const row = deal(101), result = run([row]);
 assert.deepEqual(result.records.map(item => [item.id, item.price_vnd, item.listing_price_vnd]), [[row.id, 80000, 100000]]);
 assert.deepEqual(result.held, []);
});

test('deal: thiếu thời gian nguồn -> giữ lại với lý do', () => {
 const row = deal(101); delete row.source_updated_at; delete row.priceSource.source_updated_at;
 const result = run([row]);
 assert.deepEqual(result.records, []);
 assert.deepEqual(result.held.map(item => item.reason), ['PRICE_SOURCE_STALE_OR_MISSING']);
});

test('deal: giá sát ngưỡng và khóa trùng -> phân loại từng bản ghi', () => {
 const first = deal(101), below = {...deal(102), price_vnd: 80001}, duplicate = {...first};
 const result = run([first, below, duplicate]);
 assert.deepEqual(result.records.map(item => item.id), [first.id]);
 assert.deepEqual(result.held.map(item => item.reason), ['DISCOUNT_BELOW_20', 'DUPLICATE_DEAL']);
 assert.deepEqual(run([]).records, []);
});

test('deal: nhiều bản ghi lỗi xen bản hợp lệ -> xử lý hết đầu vào', () => {
 const rows = Array.from({length: 25}, (_, i) => ({...deal(200 + i), price_vnd: 0}));
 const valid = deal(999); rows.push(valid);
 const result = run(rows);
 assert.deepEqual(result.records.map(item => item.id), [valid.id]);
 assert.equal(result.held.length, rows.length - result.records.length);
 assert.deepEqual(result.held.map(item => item.id), rows.filter(row => row.id !== valid.id).map(row => row.id));
 assert.ok(result.held.every(item => item.reason === 'DISCOUNT_BELOW_20'));
});

test('đột biến: đổi ranh giới giảm giá -> kiểm thử phát hiện', async () => {
 const url = new URL('../lib/marketplace-deals.mjs', import.meta.url);
 const original = await readFile(url, 'utf8');
 let changed = original.replace('BigInt(listing_price_vnd) * 80n', 'BigInt(listing_price_vnd) * 79n');
 assert.notEqual(changed, original);
 for (const path of ['../config/campaign-permissions.json', './data-window.mjs', './fixture-http.mjs', './importers/shopee-csv-importer.mjs', '../src/discovery.js', './truth-and-affiliate-guard.mjs']) {
  changed = changed.replace(path, new URL(path, url).href);
 }
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.throws(() => assert.deepEqual(mutant.marketplaceDeals({records: [deal(101)]}, {now}).records.map(item => item.id), [deal(101).id]));
});
