// Synthetic contract fixtures for pickVisual/deriveMedia (V2-432..434). fixtureOnly: never published, never real prices.
export const now = Date.parse('2026-11-11T05:00:00.000Z');
const hours = n => new Date(now + n * 3600000).toISOString();
const source = {label: 'fixture', checkedAt: hours(-1)};
const media = (ratio, width, height) => ({src: '/img/fixture.webp', width, height, ratio, fallback: {active: false}});
// no-source-ok: synthetic prices for offline pickVisual contract tests, never published.
const base = {fixtureOnly: true, source, priceVnd: 200000, evidence_level: 'original', price_original: 250000, media: media('1:1', 480, 480)};
// no-source-ok: synthetic cross-platform prices for offline contract tests, never published.
const rows = [['shopee', 200000], ['lazada', 210000]].map(([platform, price_vnd]) => ({platform, price_vnd, source}));
export const dailyMaxSavingsVnd = 50000;
// expected: pickVisual result for each case (null = text/list fallback)
// no-source-ok: synthetic card cases with made-up prices for offline contract tests, never published.
export const cases = [
 {name: 'hero: saving lớn nhất ngày + ảnh ≥ 960', item: {...base, media: media('1:1', 1080, 1080)}, expected: 'hero'},
 {name: 'card-proof: ≥ 2 sàn', item: {...base, priceVnd: 220000, price_by_platform: rows}, expected: 'card-proof'},
 {name: 'card-proof: 1 sàn không đủ -> card-saving', item: {...base, priceVnd: 220000, price_by_platform: rows.slice(0, 1)}, expected: 'card-saving'},
 {name: 'card-coupon: có mã khớp', item: {...base, priceVnd: 220000, best_coupon: {voucher_id: 'FX1', discount_vnd: 20000}}, expected: 'card-coupon'},
 {name: 'card-coupon: mã giảm ≥ giá -> bỏ qua', item: {...base, priceVnd: 220000, best_coupon: {voucher_id: 'FX1', discount_vnd: 220000}}, expected: 'card-saving'},
 {name: 'card-saving: có giá gốc', item: {...base, priceVnd: 220000}, expected: 'card-saving'},
 {name: 'card-expiring: hết hạn thật trong 24h', item: {...base, priceVnd: 250000, price_original: undefined, evidence_level: 'min30', price_min_30d: 240000, expires_at: hours(5)}, expected: 'card-expiring'},
 {name: 'card-plain: min30 không giảm', item: {...base, priceVnd: 250000, price_original: undefined, evidence_level: 'min30', price_min_30d: 240000}, expected: 'card-plain'},
 {name: 'null: evidence none', item: {...base, evidence_level: 'none'}, expected: null},
 {name: 'null: đã hết hạn', item: {...base, expires_at: hours(-1)}, expected: null},
 {name: 'null: thiếu nguồn', item: {...base, source: undefined}, expected: null},
 {name: 'venue-open: quán mở + ảnh 3:2', item: {fixtureOnly: true, source, isOpenNow: true, media: media('3:2', 720, 480)}, expected: 'venue-open'},
 {name: 'venue đóng -> null', item: {fixtureOnly: true, source, isOpenNow: false, media: media('3:2', 720, 480)}, expected: null},
 {name: 'poster: phim có suất + poster 2:3', item: {fixtureOnly: true, source, next_showtime: hours(3), media: media('2:3', 360, 540)}, expected: 'poster'},
 {name: 'poster: phim không poster -> null', item: {fixtureOnly: true, source, next_showtime: hours(3), media: {fallback: {active: true}}}, expected: null}
];
const image = {aiGenerated: false, derivatives: {'1x': '/img/a-1x.webp', '2x': '/img/a-2x.webp'}, placeholderColor: '#aabbcc'};
export const mediaCases = [
 {name: 'sản phẩm có ảnh', item: {kind: 'product', title: 'Tai nghe', platform: 'shopee', image}, src: '/img/a-1x.webp', fallback: false},
 {name: 'sản phẩm thiếu ảnh', item: {kind: 'product', title: 'Tai nghe', platform: 'shopee'}, src: null, fallback: true},
 {name: 'ảnh AI bị loại', item: {kind: 'product', title: 'Tai nghe', image: {...image, aiGenerated: true}}, src: null, fallback: true},
 {name: 'phim không poster', item: {kind: 'movie', title: 'Phim X'}, src: null, fallback: true},
 {name: 'quán có ảnh', item: {kind: 'restaurant', title: 'Quán Y', image: {...image, focal: {x: .2, y: .8}}}, src: '/img/a-1x.webp', fallback: false}
];