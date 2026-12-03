import test from 'node:test';
import assert from 'node:assert/strict';
import {attachReviews, filmKey, moveekRating, pickFoody, sameBranch} from '../lib/review-ledger.mjs';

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
 assert.deepEqual(r, {books: 1, venues: 1, films: 1});
 const [b1, b2, b3] = snap.shelves[0].items;
 assert.deepEqual([b1.rating_avg, b1.review_count, b1.units_sold, b1.ratingSource.provider], [4.7, 91, 300, 'TIKI_API']);
 assert.equal(b2.rating_avg, 4.1); assert.equal(b3.rating_avg, undefined);
 assert.equal(snap.shelves[1].items[0].review.count, 142); assert.equal(snap.shelves[1].items[1].review, undefined);
 assert.equal(snap.movieShowtimes[0].days[0].movies[0].review.pct, 92); assert.equal(snap.movieShowtimes[0].days[0].movies[1].review, undefined);
});
