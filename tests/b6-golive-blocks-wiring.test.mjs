import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {captureLeadWeek, recordsFromCrossMarketLookup, inferCrossMarketCategory} from '../lib/platform-lead-week.mjs';
import {currentPlatformLeads} from '../lib/platform-lead-by-category.mjs';
import {currentBestHours} from '../lib/best-hours.mjs';
import {computeBestHoursReport, inferBestHoursCategory} from '../scripts/best-hours-job.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const HOUR = 3600000;
const DAY = 86400000;
const NOW = Date.parse('2026-12-02T13:00:00.000Z');

const makePair = (i, {title, cpsPrice, hhPrice, ageMs = HOUR}) => ({
 cps_id: `cellphones:cellphones.com.vn:3049_${1000 + i}`,
 brand: 'lg',
 raw_model: `FV140${i}S4W`,
 core_model: `FV140${i}S4W`,
 checked_at: new Date(NOW - ageMs).toISOString(),
 price_by_platform: [
  {
   platform: 'cellphones',
   sku: `3049_${1000 + i}`,
   title,
   price_vnd: cpsPrice,
   source_url: `https://cellphones.com.vn/may-giat-${i}.html`,
   observed_at: new Date(NOW - ageMs).toISOString()
  },
  {
   platform: 'hoanghamobile',
   sku: `hh_${1000 + i}`,
   title,
   price_vnd: hhPrice,
   source_url: `https://hoanghamobile.com/may-giat-${i}`,
   observed_at: new Date(NOW - ageMs).toISOString()
  }
 ]
});

test('I7 platform_lead_by_category (duong tinh): >= 5 cap cross-market hop le trong 72h -> dat schema', () => {
 const cm = {
  generated_at: new Date(NOW - HOUR).toISOString(),
  items: Array.from({length: 5}, (_, i) => makePair(i, {
   title: `Máy giặt LG Inverter 9kg FV140${i}S4W`,
   cpsPrice: 8000000,
   hhPrice: 8150000
  }))
 };
 const records = recordsFromCrossMarketLookup(cm);
 assert.equal(records.length, 10);
 const prevEmpty = {week: '2026-11-30', computed_at: new Date(NOW - 2 * HOUR).toISOString(), fixtureOnly: false, entries: {}};
 const weekRes = captureLeadWeek(records, prevEmpty, {now: NOW});
 const leads = currentPlatformLeads(weekRes.entries, {now: NOW});
 assert.deepEqual(Object.keys(leads), ['Máy giặt']);
 assert.equal(leads['Máy giặt'].platform, 'cellphones');
 assert.equal(leads['Máy giặt'].pairs, 5);
 assert.equal(leads['Máy giặt'].median_gap_vnd, 150000);
 assert.deepEqual(schemaErrors(leads['Máy giặt'], schema.$defs.platformLead, schema, 'lead'), []);
});

test('I7 platform_lead_by_category (am tinh & bien): 4 cap (<5), qua han 72h+1ms, hoac doi thu re hon -> khong xuat', () => {
 // Biên 4 cặp (< 5) -> rỗng
 const cm4 = {
  generated_at: new Date(NOW - HOUR).toISOString(),
  items: Array.from({length: 4}, (_, i) => makePair(i, {
   title: `Máy giặt LG Inverter FV140${i}S4W`,
   cpsPrice: 8000000,
   hhPrice: 8200000
  }))
 };
 assert.deepEqual(currentPlatformLeads(captureLeadWeek(recordsFromCrossMarketLookup(cm4), null, {now: NOW}).entries, {now: NOW}), {});

 // Biên TTL 72h + 1ms -> loại
 const cmStale = {
  generated_at: new Date(NOW - 72 * HOUR - 1).toISOString(),
  items: Array.from({length: 5}, (_, i) => makePair(i, {
   title: `Máy sấy LG FV140${i}S4W`,
   cpsPrice: 9000000,
   hhPrice: 9500000,
   ageMs: 72 * HOUR + 1
  }))
 };
 assert.deepEqual(currentPlatformLeads(captureLeadWeek(recordsFromCrossMarketLookup(cmStale), null, {now: NOW}).entries, {now: NOW}), {});

 // Âm tính: HoangHa rẻ hơn CellphoneS -> CellphoneS KHÔNG được gắn là sàn dẫn đầu
 const cmPeerCheaper = {
  generated_at: new Date(NOW - HOUR).toISOString(),
  items: Array.from({length: 6}, (_, i) => makePair(i, {
   title: `Tủ lạnh Samsung Inverter RT4${i}CB`,
   cpsPrice: 15500000,
   hhPrice: 15000000
  }))
 };
 assert.deepEqual(currentPlatformLeads(captureLeadWeek(recordsFromCrossMarketLookup(cmPeerCheaper), null, {now: NOW}).entries, {now: NOW}), {});
 assert.equal(inferCrossMarketCategory('Tủ lạnh Samsung 460L'), 'Tủ lạnh');
 assert.equal(inferCrossMarketCategory('Máy sấy bơm nhiệt LG'), 'Máy sấy');
});

test('I7 best-hours-job (duong tinh & bien 25 ngay vs 30 ngay): suy nganh tu ten khi category null, giu nguyen nguong 30 ngay', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'b6-bh-test-'));
 try {
  await mkdir(join(dir, 'state/cloud'), {recursive: true});
  await mkdir(join(dir, 'state/price-history'), {recursive: true});
  await writeFile(join(dir, 'state/cloud/snapshot-input.json'), JSON.stringify({
   catalog: {
    records: [
     {id: 'tiki:62_100', platform: 'tiki', name: 'Sách Đắc Nhân Tâm tái bản', category: null}
    ]
   }
  }));

  // 1) Biên 25 ngày (< 30 ngày): suy ra ngành 'Sách' nên points > 0 và history_days = 25, nhưng ready = false và không bịa best_hours
  const lines25 = [];
  for (let d = 25; d >= 1; d--) {
   const ts = new Date(NOW - d * DAY).toISOString();
   lines25.push(JSON.stringify({item_id: 'tiki:62_100', platform: 'tiki', price_vnd: 80000, observed_at: ts}));
  }
  await writeFile(join(dir, 'state/price-history/tiki.jsonl'), lines25.join('\n') + '\n');
  const rep25 = await computeBestHoursReport({sourceRoot: dir, now: NOW});
  assert.equal(rep25.points, 25);
  assert.equal(rep25.history_days, 25);
  const cur25 = currentBestHours(rep25, {now: NOW});
  assert.equal(cur25.best_hours_status.ready, false);
  assert.equal(cur25.best_hours_status.history_days, 25);
  assert.equal(cur25.best_hours, undefined);

  // 2) Dương tính 31 ngày (>= 30 ngày, giờ 20h VN rẻ hơn 10% với >= 20 quan sát): xuất best_hours['Sách']['tiki']
  const lines31 = [];
  for (let d = 31; d >= 1; d--) {
   // 20:00 VN = 13:00 UTC (rẻ hơn 10%: 90,000đ) và 10:00 VN = 03:00 UTC (giá thường: 100,000đ)
   const baseDay = Date.UTC(2026, 11, 2) - d * DAY;
   lines31.push(JSON.stringify({item_id: 'tiki:62_100', platform: 'tiki', price_vnd: 90000, observed_at: new Date(baseDay + 13 * HOUR).toISOString()}));
   lines31.push(JSON.stringify({item_id: 'tiki:62_100', platform: 'tiki', price_vnd: 100000, observed_at: new Date(baseDay + 3 * HOUR).toISOString()}));
  }
  await writeFile(join(dir, 'state/price-history/tiki.jsonl'), lines31.join('\n') + '\n');
  const rep31 = await computeBestHoursReport({sourceRoot: dir, now: NOW});
  assert.ok(rep31.history_days >= 30);
  const cur31 = currentBestHours(rep31, {now: NOW});
  assert.equal(cur31.best_hours_status.ready, true);
  assert.ok(cur31.best_hours?.['Sách']?.tiki);
  assert.ok(cur31.best_hours['Sách'].tiki.hours.includes(20));
  assert.ok(cur31.best_hours['Sách'].tiki.n >= 20);
  assert.ok(cur31.best_hours['Sách'].tiki.median_gap_pct >= 5);
  assert.equal(inferBestHoursCategory({name: 'Tai nghe Bluetooth Anker Soundcore', category: null}), 'Phụ kiện');
 } finally {
  await rm(dir, {recursive: true, force: true});
 }
});
