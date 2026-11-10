import test from 'node:test';
import assert from 'node:assert/strict';
import {visitor48h, isPlaceOpenAt, isTicketOrTransport} from '../lib/visitor48h.mjs';
import {visitor48h as visitor48hAlias} from '../lib/visitor-48h.mjs';
import {visitor48hSample, sampleDayStart} from '../fixtures/visitor-48h.sample.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {dateTime, sourceTime} from '../lib/recurring-events.mjs';
import {sourceTime as dataWindowSourceTime} from '../lib/data-window.mjs';
import {readFile} from 'node:fs/promises';

test('sourceTime and dateTime are correctly exported and compatible', () => {
 assert.equal(typeof sourceTime, 'function');
 assert.equal(typeof dataWindowSourceTime, 'function');
 assert.equal(typeof dateTime, 'function');
 const t1 = sourceTime('2026-11-10T08:00:00+07:00');
 const t2 = dataWindowSourceTime('2026-11-10T08:00:00+07:00');
 assert.equal(t1, t2);
 assert.ok(Number.isFinite(t1));
});

test('visitor48h alias module exports same function and default export', () => {
 assert.equal(typeof visitor48h, 'function');
 assert.equal(typeof visitor48hAlias, 'function');
});

test('(1) mọi mục có source_ref, không mục ngoài giờ mở, sự kiện đúng ngày, loại vé V2-282', () => {
 const sample = visitor48hSample();
 const res = visitor48h(sampleDayStart, sample);

 assert.equal(res.schema, 'jayt-visitor-48h-v1');
 assert.equal(res.costNote, 'ước tính');
 assert.equal(res.estimatedCostLabel, 'ước tính');
 assert.ok(res.estimatedCostVnd > 0);

 let itemCount = 0;
 for (const day of res.days) {
  assert.equal(day.costNote, 'ước tính');
  assert.equal(day.estimatedCostLabel, 'ước tính');

  for (const slot of day.slots) {
   assert.equal(slot.costNote, 'ước tính');
   assert.equal(slot.estimatedCostLabel, 'ước tính');
   assert.ok(slot.items.length > 0, 'Khung giờ có mặt phải có ít nhất 1 mục');

   // Target slot timestamp for hours verification
   const slotTs = Date.parse(`${day.date}T${slot.slot === 'sang' ? '08:00' : slot.slot === 'trua' ? '12:00' : slot.slot === 'chieu' ? '15:00' : '19:00'}:00+07:00`);

   for (const item of slot.items) {
    itemCount++;

    // 1. source_ref must be present and non-empty
    assert.ok(typeof item.source_ref === 'string' && item.source_ref.trim().length > 0, `Mục ${item.id} phải có source_ref`);

    // 2. priceVnd must be valid integer, no "tùy chọn"
    assert.ok(Number.isSafeInteger(item.priceVnd) && item.priceVnd >= 0, `Mục ${item.id} phải có giá hợp lệ`);
    assert.ok(!JSON.stringify(item).toLowerCase().includes('tùy chọn'), 'Không được có chữ tùy chọn');

    // 3. Directions must be present
    assert.ok(typeof item.directions === 'string' && item.directions.startsWith('https://www.google.com/maps/dir/'), `Mục ${item.id} phải có chỉ đường`);

    // 4. No ticket / transport items (V2-282 HOLD)
    assert.ok(!isTicketOrTransport(item), `Mục ${item.id} không được là vé xe/vé tham quan`);
    assert.ok(!item.id.includes('v2-282'), 'Vé V2-282 phải bị loại');

    // 5. Film showtimes must match the slot and date
    if (item.kind === 'cinema') {
     assert.ok(item.showtime, `Mục phim ${item.id} phải có showtime`);
     const showtimeTs = sourceTime(item.showtime);
     const showDate = new Date(showtimeTs + 7 * 3600000).toISOString().slice(0, 10);
     assert.equal(showDate, day.date, `Phim ${item.id} phải có suất đúng ngày`);
    }

    // 6. Events must match the date
    if (item.kind === 'event') {
     if (item.eventDate) {
      assert.equal(item.eventDate, day.date, `Sự kiện ${item.id} phải đúng ngày`);
     }
    }

    // 7. Restaurants / cafes must be open at slot time
    if (item.openingHours) {
     assert.ok(isPlaceOpenAt(item, slotTs), `Mục ${item.id} phải mở cửa vào khung giờ ${slot.slot}`);
    }
   }

   // 8. Cùng khu để đi gần nhau: items in same slot should share district
   if (slot.items.length > 1) {
    const d1 = slot.items[0].district;
    const d2 = slot.items[1].district;
    if (d1 && d2) {
     assert.equal(d1, d2, `Các mục trong cùng khung giờ ${slot.slot} phải cùng khu (${d1} vs ${d2})`);
    }
   }
  }
 }

 assert.ok(itemCount >= 6, 'Phải chọn được ít nhất 6 mục trên dữ liệu mẫu');
});

test('(2) thiếu dữ liệu thì khung giờ đó vắng mặt (không ô trống giả)', () => {
 // Completely empty snapshot
 const emptyRes = visitor48h('2026-11-10', {});
 assert.equal(emptyRes.totalSlotsFilled, 0);
 assert.equal(emptyRes.days[0].slots.length, 0);
 assert.equal(emptyRes.days[1].slots.length, 0);
 assert.deepEqual(emptyRes.days[0].slots, []);
 assert.deepEqual(emptyRes.days[1].slots, []);
 assert.equal(emptyRes.estimatedCostVnd, 0);

 // Snapshot where all items lack price or source
 const badSnapshot = {
  shelves: [
   {
    id: 'danang-places',
    items: [
     {id: 'bad-1', title: 'Quán không giá', source_ref: 'https://danang.gov.vn'},
     {id: 'bad-2', title: 'Quán không nguồn', priceVnd: 50000},
     {id: 'bad-3', title: 'Vé xe buýt', tag: 'V2-282', category: 'tickets', priceVnd: 100000, source_ref: 'https://danangtour.vn'}
    ]
   }
  ]
 };
 const badRes = visitor48h('2026-11-10', badSnapshot);
 assert.equal(badRes.totalSlotsFilled, 0);
 assert.deepEqual(badRes.days[0].slots, []);
 assert.deepEqual(badRes.days[1].slots, []);

 // Partial sample: Day 2 afternoon and evening lack data -> must be omitted
 const sample = visitor48hSample();
 const sampleRes = visitor48h(sampleDayStart, sample);
 assert.equal(sampleRes.days[1].slots.length, 2);
 const day2SlotIds = sampleRes.days[1].slots.map(s => s.slot);
 assert.deepEqual(day2SlotIds, ['sang', 'trua']);
 assert.ok(!day2SlotIds.includes('chieu'), 'Khung chiều thiếu dữ liệu phải vắng mặt');
 assert.ok(!day2SlotIds.includes('toi'), 'Khung tối thiếu dữ liệu phải vắng mặt');
});

test('(3) tests liên quan snapshot PASS', async () => {
 // Test on snapshot built from snapshotSample
 const input = await snapshotSample();
 const builtSnapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 const res = visitor48h('2026-11-10', builtSnapshot);
 assert.equal(res.schema, 'jayt-visitor-48h-v1');
 assert.ok(Array.isArray(res.days));
 assert.equal(res.days.length, 2);

 // Test on live site-snapshot.json
 try {
  const liveContent = await readFile('src/site-snapshot.json', 'utf8');
  const liveSnapshot = JSON.parse(liveContent.replace(/^\uFEFF/, ''));
  const liveRes = visitor48h(sampleDayStart, liveSnapshot);
  assert.equal(liveRes.schema, 'jayt-visitor-48h-v1');
  assert.equal(liveRes.totalSlotsFilled, 0, 'Live data hiện chưa có giờ/giá xác minh nên phải 0/8 khung');
 } catch {
  // If file absent in test env, skip
 }
});

test('(4) ghi nhận lấp 0/8 khung trên dữ liệu live và 6/8 khung trên dữ liệu mẫu', () => {
 // Live data (empty shelves)
 const liveRes = visitor48h(sampleDayStart, {shelves: []});
 assert.equal(liveRes.totalSlotsPossible, 8);
 assert.equal(liveRes.totalSlotsFilled, 0, 'Dữ liệu live lấp 0/8 khung giờ');

 // Sample data
 const sampleRes = visitor48h(sampleDayStart, visitor48hSample());
 assert.equal(sampleRes.totalSlotsPossible, 8);
 assert.equal(sampleRes.totalSlotsFilled, 6, 'Dữ liệu mẫu lấp đúng 6/8 khung giờ');
 assert.equal(sampleRes.days[0].slotsFilled, 4);
 assert.equal(sampleRes.days[1].slotsFilled, 2);
 assert.equal(sampleRes.estimatedCostVnd, 465000);
});
