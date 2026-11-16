import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {evidenceSample, historyFor, quickRow, now} from './fixtures/V2-335/evidence.mjs';

const HOUR = 3600000, DAY = 24 * HOUR;
const build = input => buildSnapshot(input, {now, allowFixtures: true});
const itemFor = (snapshot, row) => snapshot.shelves.flatMap(s => s.items).find(item => item.id === row.platform + ':' + row.id); // one item lives on one shelf (13/11): deals or quick-picks
async function sample(count = 7) {
 const input = await evidenceSample(), row = input.catalog.records[0];
 input.catalog.priceObservations = historyFor(row, count);
 input.quickPicks.records = [quickRow(input, row)];
 return {input, row};
}

for (const count of [0, 6, 7, 30, 1000]) test(`sparkline: ${count} quan sát -> chỉ giữ điểm thật đủ ngưỡng trong 30 ngày`, async () => {
 const {input, row} = await sample(count), before = structuredClone(input);
 const snapshot = build(input), item = itemFor(snapshot, row);
 const expected = input.catalog.priceObservations.filter(point => Date.parse(point.observed_at) > now - 30 * DAY)
  .sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at))
  .map(point => ({price_vnd: point.price_vnd, observed_at: point.observed_at, source: point.source_kind, goPath: item.goPath}));
 assert.ok(item);
 if (expected.length < 7) assert.equal(Object.hasOwn(item, 'sparkline'), false);
 else assert.deepEqual(item.sparkline, expected.slice(-30));
 assert.deepEqual(input, before);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

for (const field of ['source_kind', 'source_url', 'observed_at', 'variant_key', 'platform', 'item_id']) test(`sparkline: thiếu ${field} -> vắng trường, giữ thẻ và hành động`, async () => {
 const {input, row} = await sample();
 delete input.catalog.priceObservations[0][field];
 const item = itemFor(build(input), row);
 assert.ok(item.goPath.startsWith('/go/snapshot-'));
 assert.equal(Object.hasOwn(item, 'sparkline'), false);
});

for (const condition of ['wrong-source', 'wrong-seller', 'wrong-variant', 'zero', 'conflicted', 'future', 'stale', 'duplicate']) test(`sparkline: ${condition} -> không dùng làm điểm thứ bảy`, async () => {
 const {input, row} = await sample(), points = input.catalog.priceObservations;
 if (condition === 'wrong-source') points[0].source_url = 'https://example.com/other';
 if (condition === 'wrong-seller') points[0].seller_key = 'other';
 if (condition === 'wrong-variant') points[0].variant_key = 'other';
 if (condition === 'zero') points[0].price_vnd = 0;
 if (condition === 'conflicted') points[0].conflicted = true;
 if (condition === 'future') points[0].observed_at = new Date(now + 1).toISOString();
 if (condition === 'stale') points[0].observed_at = new Date(now - 30 * DAY).toISOString();
 if (condition === 'duplicate') points[0] = {...points[1]};
 assert.equal(Object.hasOwn(itemFor(build(input), row), 'sparkline'), false);
});

test('sparkline: nhiều lần trong ngày -> chọn lần cuối, không tạo đủ bảy ngày giả', async () => {
 const {input, row} = await sample();
 const latest = {...input.catalog.priceObservations[0], price_vnd: 123456,
  observed_at: new Date(Date.parse(input.catalog.priceObservations[0].observed_at) + HOUR).toISOString()};
 input.catalog.priceObservations.push(latest);
 assert.equal(itemFor(build(input), row).sparkline.at(-1).price_vnd, 123456);
 input.catalog.priceObservations = Array.from({length: 1000}, (_, i) => ({...latest,
  observed_at: new Date(now - DAY + i).toISOString()}));
 assert.equal(Object.hasOwn(itemFor(build(input), row), 'sparkline'), false);
});

test('sparkline: cửa sổ chạm 31 ngày lịch -> giữ đúng 30 điểm thật mới nhất', async () => {
 const {input, row} = await sample(30);
 const points = input.catalog.priceObservations;
 points.at(-1).observed_at = new Date(now - 30 * DAY + 1).toISOString();
 points.push({...points[0], observed_at: row.observed_at, price_vnd: row.salePrice ?? row.price_vnd ?? row.priceVnd});
 // Source order must not change which real capture is kept.
 points.reverse();
 const item = itemFor(build(input), row);
 const expected = [...points].sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at))
  .slice(-30).map(point => ({price_vnd: point.price_vnd, observed_at: point.observed_at,
   source: point.source_kind, goPath: item.goPath}));
 assert.deepEqual(item.sparkline, expected);
 assert.deepEqual(schemaErrors(build(input), schema), []);
});

for (const [delta, expected] of [[1, 1], [HOUR, 1], [HOUR + 1, 2], [24 * HOUR, 24], [24 * HOUR + 1, undefined], [null, undefined]]) {
 test(`expiresInHours: hạn thật ${delta}ms -> ${expected}`, async () => {
  const {input, row} = await sample(0), raw = input.quickPicks.records[0];
  if (delta === null) delete raw.expires_at;
  else raw.expires_at = new Date(now + delta).toISOString();
  raw.expiresAt = new Date(now + 2 * HOUR).toISOString();
  raw.expiresInHours = 999;
  // The item now lives on the deals shelf only (13/11), so the catalog row carries the same deadline.
  if (delta === null) delete row.expires_at; else row.expires_at = raw.expires_at;
  row.expiresAt = raw.expiresAt;
  const item = itemFor(build(input), row);
  assert.equal(item.expiresInHours, expected);
  assert.equal(Object.hasOwn(item, 'expiresInHours'), expected !== undefined);
 });
}

for (const expiry of [new Date(now).toISOString(), new Date(now - 1).toISOString(), 'invalid']) test(`expiresInHours: hạn hết hoặc lỗi ${expiry} -> không xuất thẻ quá hạn`, async () => {
 const {input, row} = await sample(0);
 input.quickPicks.records[0].expires_at = expiry;
 const snapshot = build(input);
 assert.equal(itemFor(snapshot, row), undefined);
});

test('schema: sửa hỏng sparkline và giờ -> cổng bắt lỗi; snapshot cũ vẫn hợp lệ', async () => {
 const {input, row} = await sample(), snapshot = build(input), item = itemFor(snapshot, row);
 for (const [field, value] of [['sparkline', []], ['sparkline', [...item.sparkline, ...item.sparkline, ...item.sparkline, ...item.sparkline, ...item.sparkline]],
  ['sparkline', item.sparkline.map(point => ({...point, price_vnd: 0}))],
  ['sparkline', item.sparkline.map(({source, ...point}) => point)],
  ['expiresInHours', 0], ['expiresInHours', 25], ['expiresInHours', 1.5]]) {
  const old = item[field]; item[field] = value;
  assert.ok(schemaErrors(snapshot, schema).length, field);
  item[field] = old;
 }
 delete item.sparkline; delete item.expiresInHours;
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('hợp đồng: hạ ngưỡng bảy điểm hoặc làm tròn giờ xuống -> test bắt lỗi', async () => {
 const url = new URL('../scripts/build-snapshot.mjs', import.meta.url);
 const original = await readFile(url, 'utf8');
 const {input, row} = await sample(6);
 input.quickPicks.records[0].expires_at = new Date(now + HOUR + 1).toISOString();
 for (const [before, after, verify, failure] of [
  ['series.length >= 7', 'series.length >= 6', item => assert.equal(Object.hasOwn(item, 'sparkline'), false), /SNAPSHOT_GATE_FAILED:.*sparkline:minItems/],
  ['Math.ceil(remaining / HOUR)', 'Math.floor(remaining / HOUR)', item => assert.equal(item.expiresInHours, 2), assert.AssertionError]
 ]) {
  verify(itemFor(build(input), row));
  const changed = original.replace(before, after);
  assert.notEqual(changed, original);
  // Resolve imports in memory; never alter production files for mutation tests.
  const module = changed.replace(/from (['"])(\.[^'"]+)\1/g,
   (_, quote, path) => 'from ' + quote + new URL(path, url).href + quote);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
  assert.throws(() => verify(itemFor(mutant.buildSnapshot(input, {now, allowFixtures: true}), row)), failure);
 }
});

test('currentSnapshot: doc snapshot cu -> gio tinh lai theo luc doc, chuoi thieu diem bi bo', async () => {
 const {currentSnapshot} = await import('../lib/site-snapshot.mjs');
 const {detailSample, now: detailNow} = await import('./fixtures/V2-316/detail.sample.mjs');
 const input = await detailSample();
 input.catalog.records[0].expires_at = new Date(detailNow + 24 * HOUR).toISOString();
 input.catalog.priceObservations[0].observed_at = new Date(detailNow - 30 * DAY).toISOString();
 const snapshot = buildSnapshot(input, {now: detailNow, allowFixtures: true}); snapshot.fixtureOnly = false;
 const pick = s => s.shelves.find(shelf => shelf.id === 'deals').items.find(row => row.id === 'shopee:TESTONLY-shopee-0');
 // Simulated host proof stays in memory; no production request is made.
 const links = input.links.map(link => ({...link, fixtureOnly: false, redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
 const first = pick(currentSnapshot(snapshot, {links, now: detailNow}));
 assert.match(first.goPath, /^\/go\/snapshot-/);
 assert.equal(first.expiresInHours, 24);
 const later = pick(currentSnapshot(snapshot, {links, now: detailNow + HOUR}));
 assert.equal(later.expiresInHours, 23);
 assert.equal(Object.hasOwn(later, 'sparkline'), false);
});