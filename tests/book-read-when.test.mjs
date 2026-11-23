import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {assignReadWhen, attachReadWhen, readWhenReport, matchNeed, READ_WHEN_NEEDS, fold} from '../lib/book-read-when.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {BOOK_NEEDS} from '../lib/books-inventory.mjs';
import {cornerInput, now} from './fixtures/V2-11062/books.mjs';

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

const proof = (id, need) => ({id, read_when: need.text});
const emptyCounts = () => Object.fromEntries(READ_WHEN_NEEDS.map(need => [need.need_code, 0]));

for (const need of READ_WHEN_NEEDS) {
 test(`gắn câu ${need.need_code}: đúng id và câu đã duyệt -> giữ nguyên câu và đếm đúng`, () => {
  const items = [book('b1', 'Sách'), book('b2', 'Sách khác')];
  const corner = [proof('b1', need)], before = structuredClone(corner);
  const report = attachReadWhen(items, corner);
  assert.deepEqual(items[0].read_when, {need_code: need.need_code, text: need.text});
  assert.equal('read_when' in items[1], false);
  assert.deepEqual(report, {books: items.length, with_read_when: 1, by_need: {...emptyCounts(), [need.need_code]: 1}});
  assert.deepEqual(corner, before);
 });
 test(`gắn câu ${need.need_code}: thiếu id hoặc câu bằng chứng -> xóa câu cũ`, () => {
  for (const missing of [{read_when: need.text}, {id: 'b1'}, proof('other', need)]) {
   const items = [book('b1', 'Sách', {read_when: {need_code: need.need_code, text: need.text}})];
   const report = attachReadWhen(items, [missing]);
   assert.equal('read_when' in items[0], false);
   assert.deepEqual(report, {books: 1, with_read_when: 0, by_need: emptyCounts()});
  }
 });
 test(`gắn câu ${need.need_code}: câu thêm dấu phẩy, đổi dấu hoặc thêm chữ -> không tự duyệt`, () => {
  for (const text of [need.text + ',', need.text.normalize('NFD'), need.text + ' hôm nay', '']) {
   const items = [book('b1', 'Sách')];
   const report = attachReadWhen(items, [{id: 'b1', read_when: text}]);
   assert.equal('read_when' in items[0], false);
   assert.equal(report.with_read_when, 0);
   assert.deepEqual(report.by_need, emptyCounts());
  }
 });
 test(`gắn câu ${need.need_code}: nhiều sách và bằng chứng trùng -> không cắt còn một cuốn hay đếm thừa`, () => {
  const items = Array.from({length: 60}, (_, i) => book('b' + i, 'Sách ' + i));
  const corner = items.flatMap(item => [proof(item.id, need), proof(item.id, need)]);
  const report = attachReadWhen(items, corner);
  assert.equal(report.with_read_when, items.length);
  assert.deepEqual(report.by_need, {...emptyCounts(), [need.need_code]: items.length});
  for (const item of items) assert.deepEqual(item.read_when, {need_code: need.need_code, text: need.text});
 });
}

test('gắn câu: dựng lại khi mất bằng chứng -> bỏ câu cũ, giữ nguyên hành động và thông tin sách', () => {
 const items = [book('b1', 'Sách', {goPath: '/go/snapshot-book', price: 12000, author: 'Tác giả', source: {label: 'fixture', checkedAt: new Date(now).toISOString()}})];
 const before = structuredClone(items);
 attachReadWhen(items, [proof('b1', READ_WHEN_NEEDS[0])]);
 const report = attachReadWhen(items, []);
 assert.deepEqual(items, before);
 assert.deepEqual(report, {books: 1, with_read_when: 0, by_need: emptyCounts()});
});

test('gắn câu: danh sách rỗng hoặc vắng -> báo số thật bằng không', () => {
 for (const items of [[], undefined, null]) {
  for (const corner of [[], undefined, null]) {
   assert.deepEqual(attachReadWhen(items, corner), {books: 0, with_read_when: 0, by_need: emptyCounts()});
  }
 }
});

test('nối snapshot: đủ nguồn 5 nhu cầu -> ít nhất 30 câu đúng ngân hàng, giữ sách ngoài nhóm', async () => {
 const input = await cornerInput(), other = structuredClone(input.books.records[0]);
 other.id += '-other'; other.title = 'Cuốn ngoài nhóm'; other.category = 'Văn học';
 input.books.records.push(other);
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const shelf = snapshot.shelves.find(shelf => shelf.id === 'books');
 assert.ok(snapshot.books.length >= 30);
 for (const need of BOOK_NEEDS) assert.ok(snapshot.books.filter(book => book.need === need).length >= 4, need);
 for (const book of snapshot.books) {
  const item = shelf.items.find(item => item.id === book.id);
  const approved = READ_WHEN_NEEDS.find(need => need.text === book.read_when);
  assert.ok(approved);
  assert.deepEqual(item.read_when, {need_code: approved.need_code, text: approved.text});
  assert.equal(item.goPath, book.goPath);
  assert.equal(item.source.goPath, book.goPath);
  assert.ok(input.links.some(link => link.goPath === book.goPath));
 }
 const kept = shelf.items.find(item => item.id === 'tiki:' + other.id);
 assert.ok(kept); assert.match(kept.goPath, /^\/go\/snapshot-/);
 assert.equal('read_when' in kept, false);
});

test('đột biến gắn câu: sửa một ký tự trong câu được chép -> phép kiểm bắt lỗi', async () => {
 const url = new URL('../lib/book-read-when.mjs', import.meta.url), original = await readFile(url, 'utf8');
 const changed = original.replace('text: need.text}; by_need', 'text: need.text + "!"}; by_need');
 assert.notEqual(changed, original);
 const module = changed.replace("new URL('../data/copy/read-when-v1.json', import.meta.url)",
  'new URL(' + JSON.stringify(new URL('../data/copy/read-when-v1.json', url).href) + ')');
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
 const check = attach => {
  const items = [book('b1', 'Sách')], need = READ_WHEN_NEEDS[0];
  attach(items, [proof('b1', need)]);
  assert.deepEqual(items[0].read_when, {need_code: need.need_code, text: need.text});
 };
 check(attachReadWhen);
 assert.throws(() => check(mutant.attachReadWhen), assert.AssertionError);
});
