// Fixture cho V2-11568: nguồn phụ bị HELD / thiếu tệp (chỉ dùng kiểm thử ngoại tuyến).
export const heldDealTikiBatch = observedAt => ({
 source_id: 'deal-tiki',
 status: 'HELD',
 reason: 'HTTP_403',
 source: 'fixture:tests/fixtures/V2-11568/held-sources.mjs#deal-tiki',
 observed_at: observedAt
});

export const heldCinemaShowtimes = observedAt => ({
 source_id: 'cinema-showtimes',
 status: 'HELD',
 reason: 'CINEMA_SOURCE_TIMEOUT',
 source: 'fixture:tests/fixtures/V2-11568/held-sources.mjs#cinema-showtimes',
 observed_at: observedAt
});

export const heldSaleCalendar = observedAt => ({
 source_id: 'saleCalendar',
 status: 'HELD',
 reason: 'SALE_SOURCE_UNAVAILABLE',
 source: 'fixture:tests/fixtures/V2-11568/held-sources.mjs#saleCalendar',
 observed_at: observedAt,
 records: [{id: 'broken', status: 'verified'}],
 studio: {events: []}
});
