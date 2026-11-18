// Synthetic public structured-data responses; never a claim about a real film.
export const source = 'fixture';
export const observed_at = '2026-11-17T09:00:00.000Z';
export const now = Date.parse(observed_at);
export const sources = [
 {cinema_id: 'cgv', source_url: 'https://www.cgv.vn/default/cinox/site/'},
 {cinema_id: 'galaxy', source_url: 'https://www.galaxycine.vn/rap-gia-ve/'}
];
export function event(cinema = 'cgv', patch = {}) {
 return {'@type': 'ScreeningEvent', source, observed_at,
  workPresented: {'@type': 'Movie', name: 'Phim mẫu, Giữ nguyên chữ', contentRating: 'T13',
   image: `https://www.${cinema === 'cgv' ? 'cgv.vn' : 'galaxycine.vn'}/media/poster-fixture.jpg`},
  location: {'@type': 'MovieTheater', name: `${cinema} rạp mẫu Đà Nẵng`, address: {addressLocality: 'Đà Nẵng'}},
  startDate: '2026-11-17T18:30:00+07:00', offers: {'@type': 'Offer', price: '65000', priceCurrency: 'VND'}, ...patch};
}
export const page = events => '<html><script type="application/ld+json">' + JSON.stringify({'@context': 'https://schema.org', '@graph': events}) + '</script></html>';
