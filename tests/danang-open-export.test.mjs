import test from 'node:test';
import assert from 'node:assert/strict';

import {
  annotateDanangShelfItems,
  applyDanangOpenStateToShelves,
  hasVerifiedVenuePrice,
  normalizeCuratedVenue,
} from '../lib/danang-open-shelves.mjs';
import { buildCuratedAssistantCombos } from '../scripts/export-studio-bundle.mjs';

function dailyPeriods(openTime, closeTime) {
  return [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    open: { day, time: openTime },
    close: { day, time: closeTime },
  }));
}

test('quán thiếu giờ không bị điền 07:00 - 22:00 hay 07:00 - 22:30', () => {
  const rest = normalizeCuratedVenue(
    {
      id: 'rest-no-hours',
      name: 'Quán Ăn Thiếu Giờ',
      district: 'Sơn Trà',
      price_range: { min_vnd: 45000 },
      source_url: 'https://example.org/rest-no-hours',
    },
    'restaurant',
  );
  const cafe = normalizeCuratedVenue(
    {
      id: 'cafe-no-hours',
      name: 'Cà Phê Thiếu Giờ',
      district: 'Sơn Trà',
      price_range: { min_vnd: 35000 },
      source_url: 'https://example.org/cafe-no-hours',
    },
    'cafe',
  );

  assert.ok(rest);
  assert.ok(cafe);
  assert.equal('open_label' in rest, false);
  assert.equal('open_label' in cafe, false);
  assert.equal(rest.open_label, undefined);
  assert.equal(cafe.open_label, undefined);
});

test('quán thiếu nguồn bị bỏ khỏi combo (trả null)', () => {
  const noSource = normalizeCuratedVenue(
    {
      id: 'no-source-1',
      name: 'Quán Thiếu Nguồn',
      district: 'Thanh Khê',
      price_range: { min_vnd: 40000 },
      open_label: '08:00 - 21:00',
    },
    'restaurant',
  );
  const blankSource = normalizeCuratedVenue(
    {
      id: 'no-source-2',
      name: 'Quán Nguồn Rỗng',
      source_url: '   ',
      price_range: { min_vnd: 40000 },
    },
    'cafe',
  );

  assert.equal(noSource, null);
  assert.equal(blankSource, null);
});

test('quán thiếu giá có priceVnd null và không đạt điều kiện combo ngân sách; thiếu quận bỏ trường', () => {
  const noPriceNoDistrict = normalizeCuratedVenue(
    {
      id: 'no-price-no-district',
      name: 'Quán Thiếu Giá Và Quận',
      source_url: 'https://example.org/no-price',
      open_label: '09:00 - 21:00',
    },
    'restaurant',
  );

  assert.ok(noPriceNoDistrict);
  assert.equal(noPriceNoDistrict.priceVnd, null);
  assert.equal(noPriceNoDistrict.price_range.min_vnd, null);
  assert.equal(hasVerifiedVenuePrice(noPriceNoDistrict), false);
  assert.equal('district' in noPriceNoDistrict, false);
  assert.equal(noPriceNoDistrict.address.includes('Hải Châu'), false);
});

test('giữ nguyên hành vi chuẩn hóa khi đủ dữ liệu', () => {
  const full = normalizeCuratedVenue(
    {
      id: 'full-venue',
      name: 'Bún Chả Cá Mẫu',
      address: '100 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      district: 'Hải Châu',
      price_range: { min_vnd: 45000, max_vnd: 65000 },
      open_label: 'Giờ theo nguồn: 06:30 - 21:00',
      source_url: 'https://example.org/bun-cha-ca',
      tags: ['sang', 'trua'],
    },
    'restaurant',
    { genIso: '2026-12-02T03:00:00.000Z', ttlIso: '2026-12-04T03:00:00.000Z' },
  );

  assert.ok(full);
  assert.equal(full.district, 'Hải Châu');
  assert.equal(full.priceVnd, 45000);
  assert.equal(full.price_range.max_vnd, 65000);
  assert.equal(hasVerifiedVenuePrice(full), true);
  assert.equal(full.open_label, '06:30 - 21:00');
  assert.equal(full.source_url, 'https://example.org/bun-cha-ca');
});

test('annotateDanangShelfItems và applyDanangOpenStateToShelves gắn nhãn adapter và giữ open_label gốc hợp lệ', () => {
  const nowOpen = Date.parse('2026-12-02T10:00:00+07:00');
  const nowClosingSoon = Date.parse('2026-12-02T21:40:00+07:00');
  const nowClosed = Date.parse('2026-12-02T23:00:00+07:00');

  const items = [
    {
      id: 'p-periods',
      name: 'Quán Có Lịch',
      periods: dailyPeriods('0800', '2200'),
      open_now: false,
    },
    {
      id: 'p-fallback-valid',
      name: 'Quán Có Nhãn Gốc',
      open_label: '08:30 - 21:30',
      open_now: true,
    },
    {
      id: 'p-unknown',
      name: 'Quán Không Rõ Giờ',
    },
  ];

  const openRes = annotateDanangShelfItems(items, nowOpen);
  assert.equal(openRes[0].open_label, 'Đang mở · tới 22:00');
  assert.equal(openRes[0].is_open, true);
  assert.equal(openRes[0].open_state, 'open');
  assert.equal(openRes[0].closing_soon, false);
  assert.equal(openRes[0].open_now, true);

  assert.equal(openRes[1].open_label, '08:30 - 21:30');
  assert.equal(openRes[1].is_open, null);
  assert.equal(openRes[1].open_state, 'unknown');
  assert.equal(openRes[1].open_now, true);

  assert.equal(openRes[2].open_label, 'Chưa rõ giờ mở cửa');
  assert.equal(openRes[2].is_open, null);
  assert.equal(openRes[2].open_state, 'unknown');
  assert.equal('open_now' in openRes[2], false);

  const soonRes = annotateDanangShelfItems([items[0]], nowClosingSoon);
  assert.equal(soonRes[0].open_label, 'Sắp đóng · tới 22:00');
  assert.equal(soonRes[0].open_state, 'closing_soon');
  assert.equal(soonRes[0].closing_soon, true);

  const closedRes = annotateDanangShelfItems([items[0]], nowClosed);
  assert.equal(closedRes[0].open_label, 'Đóng cửa · mở 08:00 ngày mai');
  assert.equal(closedRes[0].is_open, false);
  assert.equal(closedRes[0].open_state, 'closed');

  const shelves = [
    { id: 'danang-places', items: [items[0]] },
    { id: 'danang-coffee', items: [items[1], items[2]] },
    { id: 'danang-cinemas', items: [{ id: 'c1', name: 'Rạp A', open_label: 'Gốc' }] },
  ];
  applyDanangOpenStateToShelves(shelves, nowOpen);
  assert.equal(shelves[0].items[0].open_label, 'Đang mở · tới 22:00');
  assert.equal(shelves[1].items[0].open_label, '08:30 - 21:30');
  assert.equal(shelves[1].items[1].open_label, 'Chưa rõ giờ mở cửa');
  assert.equal(shelves[2].items[0].open_label, 'Gốc');
  assert.equal('open_state' in shelves[2].items[0], false);

  assert.deepEqual(annotateDanangShelfItems(null, nowOpen), []);
  assert.deepEqual(annotateDanangShelfItems([], nowOpen), []);
  assert.equal(applyDanangOpenStateToShelves(undefined, nowOpen), undefined);
});

test('buildCuratedAssistantCombos gắn nhãn adapter lên 2 kệ và không đưa quán thiếu nguồn hoặc thiếu giá vào combo', () => {
  const now = Date.parse('2026-12-02T10:00:00+07:00');
  const snapshot = {
    danangMenu: [
      {
        id: 'menu-no-hours',
        name: 'Mì Quảng Không Giờ',
        shelf: 'danang-places',
        district: 'Sơn Trà',
        price_range: { min_vnd: 40000 },
        source_url: 'https://example.org/mi-quang',
      },
      {
        id: 'menu-no-source',
        name: 'Quán Thiếu Nguồn Cấm Vào',
        shelf: 'danang-places',
        district: 'Sơn Trà',
        price_range: { min_vnd: 35000 },
        open_label: '08:00 - 21:00',
      },
      {
        id: 'menu-no-price',
        name: 'Quán Thiếu Giá Cấm Combo Ngân Sách',
        shelf: 'danang-places',
        district: 'Sơn Trà',
        source_url: 'https://example.org/no-price',
        open_label: '08:00 - 21:00',
      },
    ],
    shelves: [
      {
        id: 'danang-places',
        items: [
          {
            id: 'place-with-periods',
            name: 'Cơm Gà Sơn Trà',
            district: 'Sơn Trà',
            address: '10 Võ Văn Kiệt, Sơn Trà, Đà Nẵng',
            price_range: { min_vnd: 45000 },
            source_url: 'https://example.org/com-ga',
            periods: dailyPeriods('0800', '2200'),
          },
        ],
      },
      {
        id: 'danang-coffee',
        items: [
          {
            id: 'coffee-with-periods',
            name: 'Cà Phê Sơn Trà',
            district: 'Sơn Trà',
            address: '20 Võ Văn Kiệt, Sơn Trà, Đà Nẵng',
            price_range: { min_vnd: 35000 },
            source_url: 'https://example.org/ca-phe',
            periods: dailyPeriods('0800', '2200'),
          },
          {
            id: 'coffee-fallback-label',
            name: 'Cà Phê Nhãn Gốc',
            district: 'Sơn Trà',
            price_range: { min_vnd: 32000 },
            source_url: 'https://example.org/ca-phe-goc',
            open_label: '08:30 - 21:30',
          },
        ],
      },
    ],
  };

  const result = buildCuratedAssistantCombos(snapshot, { now });

  const placeItem = snapshot.shelves[0].items[0];
  assert.equal(placeItem.open_label, 'Đang mở · tới 22:00');
  assert.equal(placeItem.is_open, true);
  assert.equal(placeItem.open_state, 'open');

  const coffeeItem = snapshot.shelves[1].items[0];
  assert.equal(coffeeItem.open_label, 'Đang mở · tới 22:00');
  assert.equal(coffeeItem.is_open, true);

  const fallbackCoffee = snapshot.shelves[1].items[1];
  assert.equal(fallbackCoffee.open_label, '08:30 - 21:30');
  assert.equal(fallbackCoffee.is_open, null);

  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('menu-no-source'), false);
  assert.equal(serialized.includes('Quán Thiếu Nguồn Cấm Vào'), false);
  assert.equal(serialized.includes('menu-no-price'), false);
  assert.equal(serialized.includes('07:00 - 22:00'), false);
  assert.equal(serialized.includes('07:00 - 22:30'), false);
  assert.equal(serialized.includes('https://danangfantasticity.com/'), false);
  assert.equal(serialized.includes('Hải Châu'), false);
});
