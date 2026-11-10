// Fixture data for Visitor 48h (Du khách 48 giờ)
// Entirely synthetic / test verified references.

export const sampleDayStart = '2026-11-10';

export function visitor48hSample() {
 const observed_at = '2026-11-09T08:00:00Z';
 const expires_at = '2026-11-16T08:00:00Z';

 const standardSchedule = {
  week: {
   0: [['06:00', '22:00']],
   1: [['06:00', '22:00']],
   2: [['06:00', '22:00']],
   3: [['06:00', '22:00']],
   4: [['06:00', '22:00']],
   5: [['06:00', '22:00']],
   6: [['06:00', '22:00']]
  }
 };

 const morningOnlySchedule = {
  week: {
   0: [['06:00', '10:30']],
   1: [['06:00', '10:30']],
   2: [['06:00', '10:30']],
   3: [['06:00', '10:30']],
   4: [['06:00', '10:30']],
   5: [['06:00', '10:30']],
   6: [['06:00', '10:30']]
  }
 };

 const lateNightOnlySchedule = {
  week: {
   0: [['23:30', '04:00']],
   1: [['23:30', '04:00']],
   2: [['23:30', '04:00']],
   3: [['23:30', '04:00']],
   4: [['23:30', '04:00']],
   5: [['23:30', '04:00']],
   6: [['23:30', '04:00']]
  }
 };

 return {
  fixtureOnly: true,
  generatedAt: '2026-11-10T00:00:00.000Z',
<<<<<<< HEAD
  // no-source-ok: synthetic Visitor 48h shelf envelopes for offline regression, never published.
  shelves: [
=======
   // no-source-ok: synthetic itinerary fixture, never a production observation.
   shelves: [
>>>>>>> main
   {
    id: 'danang-places',
    title: 'Địa điểm Đà Nẵng',
    status: 'READY',
<<<<<<< HEAD
    // no-source-ok: synthetic venue prices and coordinates exercise the offline itinerary.
=======
    // no-source-ok: synthetic itinerary examples with deliberately varied prices and coordinates.
>>>>>>> main
    items: [
     // Day 1 - Sáng
     {
      id: 'd1-food-sang',
      title: 'Bún chả cá 109 Nguyễn Chí Thanh',
      kind: 'restaurant',
      district: 'hai-chau',
      lat: 16.068,
      lng: 108.221,
      priceVnd: 45000,
      source_ref: 'https://danang.gov.vn/am-thuc/bun-cha-ca-109',
      source: {label: 'danang.gov.vn', checkedAt: observed_at, goPath: '/go/snapshot-food-1'},
      goPath: '/go/snapshot-food-1',
      directions: 'https://www.google.com/maps/dir/?api=1&destination=16.068,108.221',
      openingHours: {schedule: standardSchedule, checkedAt: observed_at, expiresAt: expires_at},
      status: 'AVAILABLE'
     },
     // Day 1 - Trưa
     {
      id: 'd1-food-trua',
      title: 'Cơm gà A Hải',
      kind: 'restaurant',
      district: 'hai-chau',
      lat: 16.065,
      lng: 108.219,
      priceVnd: 65000,
      source_ref: 'https://danang.gov.vn/am-thuc/com-ga-a-hai',
      source: {label: 'danang.gov.vn', checkedAt: observed_at, goPath: '/go/snapshot-food-2'},
      goPath: '/go/snapshot-food-2',
      directions: 'https://www.google.com/maps/dir/?api=1&destination=16.065,108.219',
      openingHours: {schedule: standardSchedule, checkedAt: observed_at, expiresAt: expires_at},
      status: 'AVAILABLE'
     },
     // Day 1 - Tối
     {
      id: 'd1-food-toi',
      title: 'Bánh xèo Bà Dưỡng',
      kind: 'restaurant',
      district: 'hai-chau',
      lat: 16.059,
      lng: 108.217,
      priceVnd: 70000,
      source_ref: 'https://danang.gov.vn/am-thuc/banh-xeo-ba-duong',
      source: {label: 'danang.gov.vn', checkedAt: observed_at, goPath: '/go/snapshot-food-3'},
      goPath: '/go/snapshot-food-3',
      directions: 'https://www.google.com/maps/dir/?api=1&destination=16.059,108.217',
      openingHours: {schedule: standardSchedule, checkedAt: observed_at, expiresAt: expires_at},
      status: 'AVAILABLE'
     },
     // Day 2 - Sáng
     {
      id: 'd2-food-sang',
      title: 'Mì Quảng Bà Mua',
      kind: 'restaurant',
      district: 'hai-chau',
      lat: 16.066,
      lng: 108.223,
      priceVnd: 50000,
      source_ref: 'https://danang.gov.vn/am-thuc/mi-quang-ba-mua',
      source: {label: 'danang.gov.vn', checkedAt: observed_at, goPath: '/go/snapshot-food-4'},
      goPath: '/go/snapshot-food-4',
      directions: 'https://www.google.com/maps/dir/?api=1&destination=16.066,108.223',
      openingHours: {schedule: standardSchedule, checkedAt: observed_at, expiresAt: expires_at},
      status: 'AVAILABLE'
     },
     // Day 2 - Trưa
     {
      id: 'd2-food-trua',
      title: 'Bún mắm nêm Bé Uyên',
      kind: 'restaurant',
      district: 'hai-chau',
      lat: 16.064,
      lng: 108.220,
      priceVnd: 40000,
      source_ref: 'https://danang.gov.vn/am-thuc/bun-mam-nem',
      source: {label: 'danang.gov.vn', checkedAt: observed_at, goPath: '/go/snapshot-food-5'},
      goPath: '/go/snapshot-food-5',
      directions: 'https://www.google.com/maps/dir/?api=1&destination=16.064,108.220',
      openingHours: {schedule: standardSchedule, checkedAt: observed_at, expiresAt: expires_at},
      status: 'AVAILABLE'
     },
     // Invalid item: V2-282 ticket (MUST be dropped)
     {
      id: 'v2-282-city-bus-ticket',
      title: 'Vé xe buýt Danang Hop-on Hop-off',
      kind: 'ticket',
      bucket: 'tickets',
      tag: 'V2-282',
      priceVnd: 150000,
      source_ref: 'https://danangtour.vn/tickets',
      status: 'AVAILABLE'
     },
     // Invalid item: missing price (MUST be dropped)
     {
      id: 'food-missing-price',
      title: 'Quán ăn chưa niêm yết giá',
      kind: 'restaurant',
      district: 'hai-chau',
      source_ref: 'https://danang.gov.vn/unpriced',
      openingHours: {schedule: standardSchedule}
     },
     // Invalid item: missing source_ref (MUST be dropped)
     {
      id: 'food-missing-source',
      title: 'Quán ăn chưa kiểm nguồn',
      kind: 'restaurant',
      priceVnd: 60000
     },
     // Invalid item: closed during all target slots (late night only)
     {
      id: 'food-closed-during-day',
      title: 'Quán ăn đêm khuya',
      kind: 'restaurant',
      district: 'hai-chau',
      priceVnd: 80000,
      source_ref: 'https://danang.gov.vn/dem',
      openingHours: {schedule: lateNightOnlySchedule}
     }
    ]
   },
   {
    id: 'danang-coffee',
    title: 'Cà phê',
    status: 'READY',
<<<<<<< HEAD
    // no-source-ok: synthetic cafe prices and coordinates exercise the offline itinerary.
=======
    // no-source-ok: synthetic itinerary examples with deliberately varied prices and coordinates.
>>>>>>> main
    items: [
     // Day 1 - Sáng cafe
     {
      id: 'd1-cafe-sang',
      title: 'Cà phê Long',
      kind: 'cafe',
      district: 'hai-chau',
      lat: 16.069,
      lng: 108.222,
      priceVnd: 25000,
      source_ref: 'https://danang.gov.vn/ca-phe/long',
      source: {label: 'danang.gov.vn', checkedAt: observed_at, goPath: '/go/snapshot-cafe-1'},
      goPath: '/go/snapshot-cafe-1',
      directions: 'https://www.google.com/maps/dir/?api=1&destination=16.069,108.222',
      openingHours: {schedule: standardSchedule, checkedAt: observed_at, expiresAt: expires_at},
      status: 'AVAILABLE'
     },
     // Day 1 - Trưa cafe
     {
      id: 'd1-cafe-trua',
      title: 'Cộng Cà Phê Bạch Đằng',
      kind: 'cafe',
      district: 'hai-chau',
      lat: 16.067,
      lng: 108.224,
      priceVnd: 45000,
      source_ref: 'https://danang.gov.vn/ca-phe/cong',
      source: {label: 'danang.gov.vn', checkedAt: observed_at, goPath: '/go/snapshot-cafe-2'},
      goPath: '/go/snapshot-cafe-2',
      directions: 'https://www.google.com/maps/dir/?api=1&destination=16.067,108.224',
      openingHours: {schedule: standardSchedule, checkedAt: observed_at, expiresAt: expires_at},
      status: 'AVAILABLE'
     },
     // Day 1 - Chiều cafe (only item in Day 1 Chiều slot)
     {
      id: 'd1-cafe-chieu',
      title: 'Út Tịch Cafe Bạch Đằng',
      kind: 'cafe',
      district: 'hai-chau',
      lat: 16.063,
      lng: 108.223,
      priceVnd: 40000,
      source_ref: 'https://danang.gov.vn/ca-phe/ut-tich',
      source: {label: 'danang.gov.vn', checkedAt: observed_at, goPath: '/go/snapshot-cafe-3'},
      goPath: '/go/snapshot-cafe-3',
      directions: 'https://www.google.com/maps/dir/?api=1&destination=16.063,108.223',
      openingHours: {schedule: standardSchedule, checkedAt: observed_at, expiresAt: expires_at},
      status: 'AVAILABLE'
     }
    ]
   },
   {
    id: 'danang-cinemas',
    title: 'Phim và rạp',
    status: 'READY',
    items: [
     // Day 1 - Tối cinema
     {
      id: 'd1-cinema-toi',
      title: 'Mưa Đỏ',
      kind: 'cinema',
      cinema_id: 'cgv-vinh-trung',
      cinema_name: 'CGV Vĩnh Trung Plaza',
      district: 'hai-chau',
      lat: 16.062,
      lng: 108.215,
      priceVnd: 85000,
      source_ref: 'https://www.cgv.vn/showtimes/mua-do',
      source: {label: 'cgv.vn', checkedAt: observed_at, goPath: '/go/snapshot-cinema-1'},
      goPath: '/go/snapshot-cinema-1',
      directions: 'https://www.google.com/maps/dir/?api=1&destination=16.062,108.215',
      showtimes: ['2026-11-10T19:45:00+07:00'],
      status: 'AVAILABLE'
     },
     // Film on wrong date (MUST be dropped for 2026-11-10/11)
     {
      id: 'cinema-wrong-date',
      title: 'Phim Tuần Sau',
      kind: 'cinema',
      district: 'hai-chau',
      priceVnd: 90000,
      source_ref: 'https://www.cgv.vn/showtimes/phim-sau',
      showtimes: ['2026-11-20T20:00:00+07:00']
     }
    ]
   },
   {
    id: 'danang-events',
    title: 'Sự kiện',
    status: 'READY',
    items: [
     // Event on wrong date (MUST be dropped for 2026-11-10/11)
     {
      id: 'event-wrong-date',
      title: 'Lễ hội Pháo hoa Quốc tế',
      kind: 'event',
      district: 'hai-chau',
      priceVnd: 0,
      source_ref: 'https://danang.gov.vn/phao-hoa',
      eventDate: '2026-12-25'
     }
    ]
   }
  ]
 };
}

export default visitor48hSample;
