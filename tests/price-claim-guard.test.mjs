import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {guardPriceClaims} from '../lib/price-claim-guard.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {evidenceSample, historyFor, quickRow, now} from './fixtures/V2-335/evidence.mjs';

// Synthetic observations; no exported data or network is changed.
const history = count => Array.from({length: count}, (_, index) => ({source: 'fixture',
 observed_at: new Date(Date.UTC(2026, 10, 1 + index, 5)).toISOString()}));
const deal = () => ({id: 'fixture', source: 'fixture', observed_at: '2026-11-07T05:00:00Z',
 price_min_30d: 90000, baseline: 110000, goPath: '/go/snapshot-fixture'});
const run = (row, points) => guardPriceClaims([row], new Map([[row.id, points]]));

test('lịch sử: 6 ngày -> gỡ hai trường và ghi đúng lý do', () => {
 const row = deal();
 assert.deepEqual(run(row, history(6)), {kept: 0, stripped: 1});
 assert.equal(Object.hasOwn(row, 'price_min_30d'), false);
 assert.equal(Object.hasOwn(row, 'baseline'), false);
 assert.equal(row.price_claim_status, 'INSUFFICIENT_HISTORY');
 assert.equal(row.days_observed, 6);
 assert.equal(row.eligible_from, '2026-11-06T17:00:00.000Z');
 assert.equal(row.goPath, '/go/snapshot-fixture');
});

test('lịch sử: đúng 7 ngày -> giữ nguyên toàn bộ deal', () => {
 const row = deal(), before = structuredClone(row);
 assert.deepEqual(run(row, history(7)), {kept: 1, stripped: 0});
 assert.deepEqual(row, before);
});

test('lịch sử: không có chỉ mục -> gỡ claim, ngày 0 và chưa biết ngày đủ', () => {
 const row = deal();
 assert.deepEqual(guardPriceClaims([row]), {kept: 0, stripped: 1});
 assert.equal(row.days_observed, 0);
 assert.equal(row.eligible_from, null);
 assert.equal(Object.hasOwn(row, 'price_min_30d'), false);
 assert.equal(Object.hasOwn(row, 'baseline'), false);
});

test('lịch sử: chỉ baseline -> gỡ cả khi giá trị là 0', () => {
 const row = {id: 'fixture', baseline: 0};
 assert.deepEqual(run(row, []), {kept: 0, stripped: 1});
 assert.deepEqual(row, {id: 'fixture', price_claim_status: 'INSUFFICIENT_HISTORY', days_observed: 0, eligible_from: null});
});

for (const field of ['price_min_30d', 'baseline']) for (const days of [6, 7]) {
 test(`lịch sử: chỉ ${field}, ${days} ngày -> ${days < 7 ? 'gỡ và ghi lý do' : 'giữ nguyên'}`, () => {
  const row = deal();
  delete row[field === 'baseline' ? 'price_min_30d' : 'baseline'];
  const before = structuredClone(row);
  const index = new Map([[row.id, history(days)]]);
  const counts = guardPriceClaims([row], index);
  assert.deepEqual(counts, {kept: days < 7 ? 0 : 1, stripped: days < 7 ? 1 : 0});
  if (days < 7) {
   delete before[field];
   assert.deepEqual(row, {...before, price_claim_status: 'INSUFFICIENT_HISTORY',
    days_observed: 6, eligible_from: '2026-11-06T17:00:00.000Z'});
  } else assert.deepEqual(row, before);
  const guarded = structuredClone(row);
  assert.deepEqual(guardPriceClaims([row], index), counts);
  assert.deepEqual(row, guarded);
 });
}

test('lịch sử: không có trường claim -> không đổi deal', () => {
 const row = {id: 'fixture', priceVnd: 100000, source: 'fixture', observed_at: '2026-11-07T05:00:00Z'}, before = structuredClone(row);
 assert.deepEqual(run(row, []), {kept: 1, stripped: 0});
 assert.deepEqual(row, before);
});

test('lịch sử: chạy hai lần -> cùng đầu ra và số đếm', () => {
 const rows = [deal(), {...deal(), id: 'enough'}, {id: 'plain'}], index = new Map([['fixture', history(6)], ['enough', history(7)]]);
 const counts = guardPriceClaims(rows, index), before = structuredClone(rows);
 assert.deepEqual(counts, {kept: 2, stripped: 1});
 assert.deepEqual(guardPriceClaims(rows, index), counts);
 assert.deepEqual(rows, before);
});

test('lịch sử: nhiều lần đo, trùng điểm và giờ lỗi -> chỉ đếm 6 ngày', () => {
 const row = deal(), points = history(6);
 assert.deepEqual(run(row, [...points, ...points, {...points[0], observed_at: '2026-11-01T06:00:00Z'},
  {observed_at: '2026-02-30T05:00:00Z'}, {observed_at: 'invalid'}, {}]), {kept: 0, stripped: 1});
 assert.equal(row.days_observed, 6);
});

test('lịch sử: nửa đêm Việt Nam -> đếm theo ngày Việt Nam', () => {
 const row = deal();
 run(row, [{observed_at: '2026-11-01T16:59:59Z'}, {observed_at: '2026-11-01T17:00:00Z'},
  {observed_at: '2026-11-02T00:00:00Z'}]);
 assert.equal(row.days_observed, 2);
 assert.equal(row.eligible_from, '2026-11-06T17:00:00.000Z');
});

test('lịch sử: chỉ mục object thiếu khóa riêng -> không mượn thuộc tính prototype', () => {
 const row = {...deal(), id: 'inherited'};
 guardPriceClaims([row], Object.create({inherited: history(7)}));
 assert.equal(row.days_observed, 0);
 const enough = deal();
 assert.deepEqual(guardPriceClaims([enough], {fixture: history(7)}), {kept: 1, stripped: 0});
});

test('lịch sử: rỗng và 2000 deal đều thiếu dữ liệu -> xử lý hết', () => {
 assert.deepEqual(guardPriceClaims([]), {kept: 0, stripped: 0});
 const rows = Array.from({length: 2000}, (_, id) => ({...deal(), id}));
 assert.deepEqual(guardPriceClaims(rows), {kept: 0, stripped: rows.length});
 assert.ok(rows.every(row => !Object.hasOwn(row, 'price_min_30d') && !Object.hasOwn(row, 'baseline') && row.days_observed === 0));
});

test('hồi quy: cố ý hạ ngưỡng còn 6 -> phép kiểm bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/price-claim-guard.mjs', import.meta.url), 'utf8');
 const mutant = source.replace("'./data-window.mjs'", JSON.stringify(new URL('../lib/data-window.mjs', import.meta.url).href))
  .replace('MIN_DAYS = 7', 'MIN_DAYS = 6');
 assert.notEqual(mutant, source);
 const altered = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 const row = deal();
 altered.guardPriceClaims([row], new Map([[row.id, history(6)]]));
 assert.throws(() => assert.equal(Object.hasOwn(row, 'price_min_30d'), false), {code: 'ERR_ASSERTION'});
});

test('dựng snapshot: 6 ngày chỉ có lịch sử -> không phát nhãn thấp nhất 30 ngày', async () => {
 const input = await evidenceSample(), row = input.catalog.records[0], diagnostics = {};
 row.listingPrice = null; row.discountEvidence = null;
 input.quickPicks.records = [quickRow(input, row)];
 const points = historyFor(row, 6);
 input.catalog.priceObservations = [...points, {...points[0], observed_at: new Date(Date.parse(points[0].observed_at) + 1000).toISOString()}];
 const snapshot = buildSnapshot(input, {now, allowFixtures: true, evidenceDiagnostics: diagnostics});
 assert.ok(snapshot.shelves.flatMap(shelf => shelf.items).every(item => item.id !== row.platform + ':' + row.id));
 assert.equal(diagnostics.priceClaims.reasons.find(reason => reason.id === row.platform + ':' + row.id).days_observed, 6);
});

for (const days of [6, 7]) test(`dựng snapshot: ${days} ngày có nhiều lần đo -> claim đúng và schema giữ nguyên`, async () => {
 const input = await evidenceSample(), row = input.catalog.records[0], diagnostics = {};
 const points = historyFor(row, days, {price: 110000});
 input.catalog.priceObservations = [...points, {...points[0], observed_at: new Date(Date.parse(points[0].observed_at) + 1000).toISOString()}];
 row.baseline = 200000;
 const before = structuredClone(input);
 const snapshot = buildSnapshot(input, {now, allowFixtures: true, evidenceDiagnostics: diagnostics});
 const item = snapshot.shelves[0].items.find(item => item.id === row.platform + ':' + row.id);
 assert.ok(item);
 assert.equal(item.price_original, 200000);
 assert.equal(item.evidence_level, 'original');
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 if (days === 6) {
  assert.equal(Object.hasOwn(item, 'price_min_30d'), false);
  const reason = diagnostics.priceClaims.reasons.find(reason => reason.id === item.id);
  assert.equal(reason.price_claim_status, 'INSUFFICIENT_HISTORY');
  assert.equal(reason.days_observed, 6);
  assert.ok(reason.eligible_from);
 } else {
  assert.equal(item.price_min_30d, 110000);
  assert.equal(diagnostics.priceClaims.reasons.some(reason => reason.id === item.id), false);
 }
 assert.deepEqual(input, before);
});

test('snapshot hiện tại: guard trên bản sao -> báo số gỡ và không còn claim thiếu 7 ngày', async t => {
 const snapshot = JSON.parse(await readFile(new URL('../state/site-snapshot.json', import.meta.url), 'utf8'));
 const rows = structuredClone(snapshot.shelves.find(shelf => shelf.id === 'deals').items);
 const {readFeedPriceHistory} = await import('../lib/feed-price-history.mjs');
 const points = rows.length ? await readFeedPriceHistory({directory: fileURLToPath(new URL('../state/price-history', import.meta.url)),
  now: Date.parse(snapshot.generatedAt), minimumDays: 0}) : [];
 const index = new Map(rows.map(row => [row.id, points.filter(point => row.id === point.platform + ':' + point.item_id)]));
 const result = guardPriceClaims(rows, index);
 const unsafe = rows.filter(row => Object.hasOwn(row, 'price_min_30d') &&
  new Set((index.get(row.id) ?? []).map(point => Math.floor((Date.parse(point.observed_at) + 7 * 3600000) / 86400000))).size < 7);
 assert.equal(unsafe.length, 0);
 t.diagnostic(`Snapshot hiện tại: gỡ ${result.stripped}/${rows.length} deal; còn claim dưới 7 ngày: ${unsafe.length}`);
});
