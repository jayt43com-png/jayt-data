import test from 'node:test';
import assert from 'node:assert/strict';
import {attachReviews, filmKey, filmMatch, moveekReviewPost, postMeta, rtSameDirector, letterboxdRating, moveekDanangSlugs, moveekMeta, moveekRating, pickFoody, rtCount, rtPick, sameBranch} from '../lib/review-ledger.mjs';

const NOW = Date.parse('2026-12-03T12:00:00Z'), OBS = '2026-12-03T11:00:00Z';

test('sameBranch: số nhà + đường phải khớp', () => {
 assert.equal(sameBranch('148 Nguyễn Văn Linh, Hải Châu, Đà Nẵng', '148 Nguyễn Văn Linh, P. Nam Dương'), true);
 assert.equal(sameBranch('148 Nguyễn Văn Linh, Hải Châu', '255 Nguyễn Văn Linh, P. Nam Dương'), false);
 assert.equal(sameBranch('', '148 Nguyễn Văn Linh'), false);
 assert.equal(sameBranch('Tầng 4 Vincom Plaza, 910A Ngô Quyền, Sơn Trà', 'Tầng 4, Vincom Center, 910A Ngô Quyền, P. An Hải Bắc'), true);
 assert.equal(sameBranch('Lô A5 Nguyễn Văn Linh, Hải Châu', 'Tầng 4, Vincom Center, 910A Ngô Quyền'), false);
});
test('pickFoody: đúng chi nhánh, có điểm + bình luận', () => {
 const items = [
  {Name: 'Gà Rán KFC - Lê Duẩn', DetailUrl: '/da-nang/kfc-le-duan', AvgRating: '7.9', TotalReview: 50, Address: '10 Lê Duẩn'},
  {Name: 'Gà Rán KFC - Nguyễn Văn Linh', DetailUrl: '/da-nang/ga-ran-kfc-nguyen-van-linh', AvgRating: '7.2', TotalReview: 142, Address: '148 Nguyễn Văn Linh, P. Nam Dương'}];
 const r = pickFoody(items, {name_vi: 'KFC Nguyễn Văn Linh', address: '148 Nguyễn Văn Linh, Hải Châu'});
 assert.deepEqual([r.score, r.count, r.url], [7.2, 142, 'https://www.foody.vn/da-nang/ga-ran-kfc-nguyen-van-linh']);
});
test('pickFoody: chưa có điểm (_._) hoặc 0 bình luận -> không gắn', () => {
 assert.equal(pickFoody([{Name: 'KATINAT - Đà Nẵng 2', DetailUrl: '/da-nang/katinat-da-nang-2', AvgRating: '_._', TotalReview: 0, Address: '34 Bạch Đằng'}], {name_vi: 'Katinat Bạch Đằng', address: '34 Bạch Đằng, Hải Châu'}), null);
});
test('pickFoody: không có địa chỉ để đối chiếu -> không gắn', () => {
 assert.equal(pickFoody([{Name: 'KFC', DetailUrl: '/da-nang/kfc', AvgRating: '7', TotalReview: 9, Address: '1 Hùng Vương'}], {name_vi: 'KFC'}), null);
});
test('moveekRating đọc aggregateRating thang 100', () => {
 const html = '<script type="application/ld+json">{"@type":"Movie","aggregateRating":{"@type":"AggregateRating","ratingValue":92,"ratingCount":87,"bestRating":100,"worstRating":0}}</script>';
 assert.deepEqual(moveekRating(html), {pct: 92, count: 87});
 assert.equal(moveekRating('<html>Chưa có ai đánh giá</html>'), null);
});
test('filmKey bỏ nhãn tuổi/lồng tiếng', () => {
 assert.equal(filmKey('(Lồng tiếng) Trại Giam Hạnh Phúc (T16)'), filmKey('Trại giam hạnh phúc'));
});
test('attachReviews gắn sách/quán/phim, bỏ bản quá 7 ngày, không đè dữ liệu có sẵn', () => {
 const snap = {shelves: [
  {id: 'books', items: [{id: 'b1'}, {id: 'b2', rating_avg: 4.1, review_count: 3}, {id: 'b3'}]},
  {id: 'danang-places', items: [{id: 'v1'}, {id: 'v2'}]}],
  movieShowtimes: [{days: [{movies: [{title: '(Lồng tiếng) Trại Giam Hạnh Phúc (T16)'}, {title: 'Phim Mới'}]}]}]};
 const ledger = {
  books: {b1: {rating_avg: 4.7, review_count: 91, sold: 300, url: 'https://tiki.vn/p1.html', observedAt: OBS}, b2: {rating_avg: 5, review_count: 1, url: 'x', observedAt: OBS},
   b3: {rating_avg: 4, review_count: 2, url: 'x', observedAt: '2026-11-20T00:00:00Z'}},
  venues: {v1: {provider: 'FOODY', score: 7.2, scale: 10, count: 142, url: 'https://www.foody.vn/da-nang/x', observedAt: OBS}},
  films: {[filmKey('Trại Giam Hạnh Phúc')]: {pct: 92, count: 87, url: 'https://moveek.com/phim/trai-giam-hanh-phuc/', observedAt: OBS}}};
 const r = attachReviews(snap, ledger, {now: NOW});
 assert.deepEqual(r, {books: 1, venues: 0, films: 1}); // 12/12 TDH: diem Foody khong vao goi production
 const [b1, b2, b3] = snap.shelves[0].items;
 assert.deepEqual([b1.rating_avg, b1.review_count, b1.units_sold, b1.ratingSource.provider], [4.7, 91, 300, 'TIKI_API']);
 assert.equal(b2.rating_avg, 4.1); assert.equal(b3.rating_avg, undefined);
 assert.equal(snap.shelves[1].items[0].review, undefined); assert.equal(snap.shelves[1].items[1].review, undefined);
 assert.equal(snap.movieShowtimes[0].days[0].movies[0].review.pct, 92); assert.equal(snap.movieShowtimes[0].days[0].movies[1].review, undefined);
});

// 03/12: phim mới ra rạp - tên gốc Moveek + Rotten Tomatoes + Letterboxd
const MV = '<h1>Wildwood: Lời Tiên Tri Của Khu Rừng</h1> <p class="x"><span class="hidden lg:inline">Wildwood · </span><span class="hidden lg:inline">2026 · </span><span>132 phút · </span><span>Adventure</span></p><div>';
const MV_VN = '<h1>Bắt Cá Ba Tay</h1> <p><span class="hidden lg:inline">2026 · </span><span>119 phút · </span><span>Romance</span></p>';
const MV_NOYEAR = '<h1>Những Ông Hoàng Xa Lộ</h1> <p><span>Kings of the Road · </span><span>175 phút · </span><span>Drama</span></p>';
test('moveekMeta: tên gốc + năm; phim Việt không có tên gốc', () => {
 assert.deepEqual(moveekMeta(MV), {orig: 'Wildwood', year: 2026, director: null});
 assert.deepEqual(moveekMeta(MV_VN), {orig: null, year: 2026, director: null});
 assert.deepEqual(moveekMeta(MV_NOYEAR), {orig: 'Kings of the Road', year: null, director: null});
});
const row = (y, sc, slug, alt) => `<search-page-media-row release-year="${y}" tomatometer-score="${sc}" ><a href="https://www.rottentomatoes.com/m/${slug}" slot="thumbnail"><img alt="${alt}"></a></search-page-media-row>`;
test('rtPick: khớp tên gốc + năm lệch <= 1; sai năm/tên/thiếu điểm thì bỏ', () => {
 assert.deepEqual(rtPick(row(1990, 50, 'wildwood_1990', 'Wildwood') + row(2026, 97, 'wildwood', 'Wildwood'), 'Wildwood', 2026), {pct: 97, url: 'https://www.rottentomatoes.com/m/wildwood', year: 2026});
 assert.equal(rtPick(row(2020, 97, 'wildwood', 'Wildwood'), 'Wildwood', 2026).reissue, true);
 assert.equal(rtPick(row(1993, 10, 'hexed', 'Hexed') + row(1980, 50, 'hexed_1980', 'Hexed'), 'Hexed', 2026), null);
 assert.equal(rtPick(row(2026, 50, 'arnie', 'Arnie &amp; Barney'), 'Arnie & Barney', 2026).pct, 50);
 assert.equal(rtPick(row(2026, 97, 'wild', 'Wild'), 'Wildwood', 2026), null);
 assert.equal(rtPick(row(2026, '', 'wildwood', 'Wildwood'), 'Wildwood', 2026), null);
 assert.equal(rtPick(row(2026, 97, 'wildwood', 'Wildwood'), null, 2026), null);
 assert.equal(rtPick(row(1976, 90, 'kings', 'Kings of the Road'), 'Kings of the Road', null).reissue, true);
 assert.equal(rtPick(row(1976, 90, 'k1', 'Kings of the Road') + row(2024, 50, 'k2', 'Kings of the Road'), 'Kings of the Road', null), null);
});
test('rtCount + letterboxdRating: số thật, sai năm hoặc < 10 lượt thì bỏ', () => {
 assert.equal(rtCount('<script type="application/ld+json">{"aggregateRating":{"@type":"AggregateRating","name":"Tomatometer","ratingCount":201,"ratingValue":"97"}}</script>'), 201);
 assert.equal(rtCount('<p>no</p>'), 0);
 const lb = (t, v, c) => `<meta property="og:title" content="${t}"><script>{"aggregateRating":{"ratingValue":${v},"ratingCount":${c}}}</script>`;
 assert.deepEqual(letterboxdRating(lb('Wildwood (2026)', 4.37, 5120), 2026), {avg: 4.4, count: 5120});
 assert.equal(letterboxdRating(lb('Wildwood (1990)', 4.37, 5120), 2026), null);
 assert.equal(letterboxdRating(lb('Wildwood (2026)', 4.37, 5), 2026), null);
});
test('moveekRating: 0% (Moveek chưa có điểm) không gắn', () => {
 assert.equal(moveekRating('<script type="application/ld+json">{"aggregateRating":{"@type":"AggregateRating","ratingValue":0,"ratingCount":3,"bestRating":100,"worstRating":0}}</script>'), null);
});
test('attachReviews phim: Moveek trước, thêm RT + Letterboxd; chỉ RT vẫn gắn', () => {
 const snap = {movieShowtimes: [{days: [{movies: [{title: 'WILDWOOD: LỜI TIÊN TRI CỦA KHU RỪNG'}, {title: 'TRẠI GIAM HẠNH PHÚC'}]}]}]};
 const led = {films: {
  [filmKey('WILDWOOD: LỜI TIÊN TRI CỦA KHU RỪNG')]: {observedAt: OBS, critic: {pct: 97, count: 201, url: 'https://www.rottentomatoes.com/m/wildwood'}, lb: {avg: 4.4, count: 5120, url: 'https://letterboxd.com/film/wildwood-2026/'}},
  [filmKey('TRẠI GIAM HẠNH PHÚC')]: {pct: 92, count: 87, url: 'https://moveek.com/phim/x/', observedAt: OBS}}};
 assert.equal(attachReviews(snap, led, {now: NOW}).films, 2);
 const [w, t] = snap.movieShowtimes[0].days[0].movies;
 assert.equal(w.review.provider, 'RT'); assert.equal(w.reviews.length, 2); assert.equal(w.reviews[1].provider, 'LETTERBOXD');
 assert.equal(t.review.provider, 'MOVEEK'); assert.equal(t.reviews, undefined);
});test('filmMatch: tên rạp viết khác Moveek; khác phim thì không', () => {
 assert.equal(filmMatch('(LỒNG TIẾNG) HEXE: THẾ GIỚI PHÉP THUẬT', 'Hexed: Thế Giới Phép Thuật', 'Hexed'), true);
 assert.equal(filmMatch('MẸ MÌN', 'Mẹ Mìn: Giao Kèo Với Quỷ', 'Mẹ Mìn'), true);
 assert.equal(filmMatch('(LỒNG TIẾNG) HEXE: THẾ GIỚI PHÉP THUẬT', 'Hexed Thế Giới Phép Thuật', 'Hexed'), true);
 assert.equal(filmMatch('X: THẾ GIỚI PHÉP THUẬT', 'Thế Giới Phép', null), false);
 assert.equal(filmMatch('VÙNG ĐẤT LINH HỒN', 'Vùng Đất Linh Hồn', 'Spirited Away'), true);
 assert.equal(filmMatch('NHỮNG ÔNG HOÀNG XA LỘ / KINGS OF THE ROAD (EUFF)', 'Những Ông Hoàng Xa Lộ', 'Kings of the Road'), true);
 assert.equal(filmMatch('CON MẮT THỨ BA', 'Bắt Cá Ba Tay', null), false);
 assert.equal(filmMatch('A: HAI BA', 'B: HAI BA', null), false);
});
test('moveekDanangSlugs: chỉ phim có lịch chiếu Đà Nẵng', () => {
 const xml = '<loc>https://moveek.com/phim/me-min/</loc><loc>https://moveek.com/phim/me-min/lich-chieu-da-nang/</loc><loc>https://moveek.com/phim/old/lich-chieu-ha-noi/</loc><loc>https://moveek.com/phim/me-min/lich-chieu-da-nang/</loc>';
 assert.deepEqual(moveekDanangSlugs(xml), ['/phim/me-min/']);
});test('moveekMeta đạo diễn + rtSameDirector: nhận phim chiếu lại khi trùng đạo diễn', () => {
 const mv = '<h1>Vùng Đất Linh Hồn</h1><p><span>Spirited Away · </span><span>2025 · </span><span>125 phút</span></p><script type="application/ld+json">{"@type":"Movie","director":[{"@type":"Person","name":"Hayao Miyazaki","url":"x"}]}</script>';
 const m = moveekMeta(mv);
 assert.equal(m.director, 'Hayao Miyazaki'); assert.equal(m.orig, 'Spirited Away');
 const rt = d => `<script type="application/ld+json">{"director":[{"@type":"Person","name":"${d}"}]}</script>`;
 assert.equal(rtSameDirector(rt('Hayao Miyazaki'), m.director), true);
 assert.equal(rtSameDirector(rt('Someone Else'), m.director), false);
 assert.equal(rtSameDirector(rt('Hayao Miyazaki'), null), false);
});test('moveekReviewPost + postMeta: bài review đúng phim, mới nhất trước', () => {
 const xml = '<loc>https://moveek.com/bai-viet/phim-chieu-rap-thang-12/34614</loc><loc>https://moveek.com/bai-viet/review-me-min/34613</loc><loc>https://moveek.com/bai-viet/review-me-minh-khac/34000</loc><loc>https://moveek.com/bai-viet/review-trai-giam-hanh-phuc-cuoi-ra-nuoc-mat/34606</loc>';
 assert.equal(moveekReviewPost(xml, '/phim/me-min/'), 'https://moveek.com/bai-viet/review-me-min/34613');
 assert.equal(moveekReviewPost(xml, '/phim/trai-giam-hanh-phuc/'), 'https://moveek.com/bai-viet/review-trai-giam-hanh-phuc-cuoi-ra-nuoc-mat/34606');
 assert.equal(moveekReviewPost(xml, '/phim/con-mat-thu-ba/'), null);
 assert.equal(moveekReviewPost(xml, '/phim/x/'), null);
 assert.deepEqual(postMeta('<meta property="og:title" content="Review Mẹ Mìn - Bộ phim đầu tay đầy triển vọng"><script>{"datePublished":"2026-11-30T11:20:29+07:00"}</script>'), {title: 'Review Mẹ Mìn - Bộ phim đầu tay đầy triển vọng', date: '2026-11-30T11:20:29+07:00'});
 assert.equal(postMeta('<p>x</p>'), null);
});
test('attachReviews: phim chỉ có bài review vẫn gắn', () => {
 const snap = {movieShowtimes: [{days: [{movies: [{title: 'MẸ MÌN'}]}]}]};
 const led = {films: {[filmKey('MẸ MÌN')]: {observedAt: OBS, post: {url: 'https://moveek.com/bai-viet/review-me-min/34613', title: 'Review Mẹ Mìn', date: null}}}};
 assert.equal(attachReviews(snap, led, {now: NOW}).films, 1);
 assert.equal(snap.movieShowtimes[0].days[0].movies[0].review.provider, 'MOVEEK_POST');
});