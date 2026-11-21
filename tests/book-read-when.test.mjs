import test from 'node:test';
import assert from 'node:assert/strict';
import {assignReadWhen, readWhenReport, matchNeed, READ_WHEN_NEEDS, fold} from '../lib/book-read-when.mjs';

const book = (id, title, extra = {}) => ({id, title, ...extra});

test('data file holds exactly 5 needs, each "Đọc khi bạn ..." with keywords', () => {
 assert.equal(READ_WHEN_NEEDS.length, 5);
 for (const n of READ_WHEN_NEEDS) { assert.match(n.text, /^Đọc khi bạn /u); assert.ok(n.keywords.length >= 3 && n.need_code); }
});
test('matches category_path and reports the real field and keyword found in it', () => {
 const m = assignReadWhen([book('b1', 'Tâm Lý Học Về Tiền', {category_path: 'Sách tiếng Việt > Tài chính cá nhân > Tiết kiệm'})]);
 const r = m.get('b1'); assert.equal(r.need_code, 'tiet_kiem'); assert.equal(r.field, 'category_path');
 assert.ok(fold('Sách tiếng Việt > Tài chính cá nhân > Tiết kiệm').includes(r.matched_keyword));
});
test('matches title when the path says nothing', () => {
 const r = assignReadWhen([book('b2', 'Đắc Nhân Tâm - Nghệ thuật giao tiếp')]).get('b2');
 assert.equal(r.need_code, 'hieu_nguoi_khac'); assert.equal(r.field, 'title'); assert.equal(r.matched_keyword, 'giao tiep');
});
test('no keyword in any source field -> no read_when (no guessing)', () => {
 assert.equal(assignReadWhen([book('b3', 'Sophie Quire Và Người Gác Truyện Cuối Cùng', {category_path: 'Văn học'})]).size, 0);
 assert.equal(matchNeed(book('b3', 'Văn học nước ngoài'), READ_WHEN_NEEDS[0]), null);
});
test('keyword needs word boundary (no match inside another word)', () => {
 assert.equal(assignReadWhen([book('b4', 'Marketingx cơ bản')]).size, 0);
 assert.equal(assignReadWhen([book('b4', 'Marketing cơ bản')]).get('b4').need_code, 'bat_dau_kinh_doanh');
});
test('two books of the same need: only the top-of-shelf one is labelled', () => {
 const m = assignReadWhen([book('top', 'Quản lý tiền thông minh'), book('second', 'Tiết kiệm mỗi ngày')]);
 assert.deepEqual([...m.keys()], ['top']);
});
test('five needs -> five different books, never more than 5', () => {
 const books = [book('a', 'Tiết kiệm cho người trẻ'), book('b', 'Tạo động lực mỗi sáng'), book('c', 'Tâm lý học đám đông'), book('d', 'Khởi nghiệp tinh gọn'), book('e', 'Truyện cổ cho bé'), book('f', 'Quản lý tiền 2')];
 const m = assignReadWhen(books);
 assert.equal(m.size, 5); assert.equal(new Set([...m.values()].map(v => v.need_code)).size, 5); assert.ok(!m.has('f'));
});
test('report lists (book, need_code, field, matched_keyword) pairs and counts', () => {
 const r = readWhenReport([book('a', 'Tiết kiệm cho người trẻ'), book('x', 'Sách khác')]);
 assert.equal(r.with_read_when, 1); assert.equal(r.target, 5); assert.deepEqual(r.pairs[0], {book: 'Tiết kiệm cho người trẻ', need_code: 'tiet_kiem', field: 'title', matched_keyword: 'tiet kiem'});
});
test('feed description is read only if present; invalid input is empty', () => {
 assert.equal(assignReadWhen([book('d', 'Sách', {description: 'Hướng dẫn nuôi dạy con tích cực'})]).get('d').field, 'description');
 assert.equal(assignReadWhen(null).size, 0);
});
