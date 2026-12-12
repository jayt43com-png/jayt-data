import test from 'node:test';
import assert from 'node:assert/strict';
import {attachReviews, clipQuote, foodyReviewQuotes, moveekCommunityQuotes, tikiReviewQuotes} from '../lib/review-ledger.mjs';

test('clipQuote: ngắn quá thì bỏ, dài thì cắt ở câu hoặc từ, bỏ link và số điện thoại', () => {
 assert.equal(clipQuote('ok'), '');
 assert.equal(clipQuote('Xem tại https://abc.vn rất là ngon luôn nha mọi người'), '');
 assert.equal(clipQuote('Gọi 0905123456 để đặt bàn sớm, quán đông lắm'), '');
 const long = 'Sách in đẹp, giấy dày và thơm. ' + 'Nội dung dễ đọc cho người mới bắt đầu tìm hiểu về chủ đề này '.repeat(4);
 const q = clipQuote(long);
 assert.ok(q.length <= 161, q);
 assert.ok(q.endsWith('.') || q.endsWith('…'), q);
 assert.equal(clipQuote('Mì ngon&amp;rẻ, nhân viên dễ thương lắm ...Xem thêm'), 'Mì ngon&rẻ, nhân viên dễ thương lắm');
});

test('tikiReviewQuotes: ưu tiên người đã mua, tối đa 2, kèm phân bố sao', () => {
 const j = {stars: {1: {count: 1}, 2: {count: 0}, 3: {count: 0}, 4: {count: 1}, 5: {count: 18}}, data: [
  {rating: 5, content: 'Khách chưa mua viết dài dòng một chút cho đủ độ dài', created_by: {purchased: false, name: 'A'}},
  {rating: 4, content: 'Sách bọc kỹ nhưng vẫn móp góc do vận chuyển, nội dung hay', created_by: {purchased: true, name: 'B'}},
  {rating: 1, content: 'Giao hai lần vẫn bị vết bẩn ở bìa sau, hơi thất vọng', created_by: {purchased: true}},
  {rating: 5, content: 'ngắn', created_by: {purchased: true}}]};
 const r = tikiReviewQuotes(j);
 assert.equal(r.items.length, 2);
 assert.ok(r.items.every(x => x.bought));
 assert.equal(r.items[0].stars, 4);
 assert.ok(!JSON.stringify(r).includes('"B"'));
 assert.deepEqual(r.dist, {5: 18, 4: 1, 3: 0, 2: 0, 1: 1});
 assert.equal(tikiReviewQuotes({data: []}), null);
 assert.equal(tikiReviewQuotes(null), null);
});

test('foodyReviewQuotes: đọc khối rd-des', () => {
 const html = '<div class="rd-des toggle-height"> Lần đầu ăn thử mì Ý ở đây không như mong đợi, sốt hơi lỏng. ...Xem thêm</div><div class="rd-des">Gà giòn, phục vụ nhanh, chỗ ngồi rộng rãi sạch sẽ</div><div class="rd-des">x</div>';
 const r = foodyReviewQuotes(html);
 assert.equal(r.items.length, 2);
 assert.match(r.items[0].text, /^Lần đầu ăn thử/);
 assert.equal(foodyReviewQuotes('<p>không có</p>'), null);
});

test('moveekCommunityQuotes: bỏ review hé lộ tình tiết, giữ Thích/Không thích', () => {
 const html = '<section id="danh-gia"><ul><li><div><p><b>baokhang</b> <span class="x">Thích</span> · <a><time>07:43</time></a></p><p class="y">Hay nên xem thử nha</p></div></li>'
  + '<li><div><p><b>Anh</b> <span>Không thích</span></p><details><summary>Review có hé lộ</summary><p>quá chán, nội dung đơn điệu</p></details></div></li>'
  + '<li><div><p><b>C</b> <span>Không thích</span></p><p>Phim dài lê thê, đoạn giữa buồn ngủ</p></div></li></ul></section>';
 const r = moveekCommunityQuotes(html);
 assert.deepEqual(r.items.map(x => x.verdict), ['Thích', 'Không thích']);
 assert.ok(!r.items.some(x => /quá chán/.test(x.text)));
 assert.ok(!r.items.some(x => /baokhang/.test(x.text)));
 assert.equal(moveekCommunityQuotes('<section id="khac"></section>'), null);
});

test('attachReviews: gắn lời review cho sách, quán, phim; bản cũ quá 7 ngày thì bỏ', () => {
 const now = Date.parse('2026-12-04T03:00:00Z'), ob = '2026-12-04T02:00:00Z', old = '2026-11-20T02:00:00Z';
 const snap = {shelves: [
  {id: 'books', items: [{id: 'tiki:book-1', rating_avg: 4.8, review_count: 20}, {id: 'tiki:book-2'}]},
  {id: 'danang-places', items: [{id: 'p1'}]}],
  movieShowtimes: [{days: [{movies: [{title: '(LỒNG TIẾNG) HEXE: THẾ GIỚI PHÉP THUẬT'}]}]}]};
 const ledger = {
  books: {'tiki:book-1': {rating_avg: 4.8, review_count: 20, url: 'https://tiki.vn/p1.html', observedAt: ob, quotes: {items: [{text: 'Sách hay, giấy đẹp, giao nhanh trong ngày', stars: 5, bought: true}], dist: {5: 1, 4: 0, 3: 0, 2: 0, 1: 0}}},
   'tiki:book-2': {rating_avg: 0, review_count: 0, url: 'https://tiki.vn/p2.html', observedAt: old, quotes: {items: [{text: 'Bản cũ quá hạn không được hiện lên web', bought: true}]}}},
  venues: {p1: {provider: 'FOODY', score: 7.2, scale: 10, count: 142, url: 'https://www.foody.vn/da-nang/x', observedAt: ob, quotes: {items: [{text: 'Gà giòn, phục vụ nhanh, chỗ ngồi rộng'}]}}},
  films: {'hexe the gioi phep thuat': {observedAt: ob, quotes: {items: [{text: 'Hay nên xem thử nha', verdict: 'Thích'}]}, quotesUrl: 'https://moveek.com/phim/hexed/'}}};
 attachReviews(snap, ledger, {now});
 const [b1, b2] = snap.shelves[0].items;
 assert.equal(b1.review.provider, 'TIKI');
 assert.equal(b1.review.quotes[0].stars, 5);
 assert.equal(b2.review, undefined);
 assert.equal(snap.shelves[1].items[0].review, undefined); // 12/12 TDH: diem Foody khong vao goi production
 assert.equal(snap.movieShowtimes[0].days[0].movies[0].quotes.items[0].verdict, 'Thích');
});
