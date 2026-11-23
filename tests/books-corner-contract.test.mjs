import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildBooksCorner, BOOK_NEEDS, BOOK_TTL} from '../lib/books-inventory.mjs';
import {READ_WHEN_NEEDS, matchNeed} from '../lib/book-read-when.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {cornerInput, now} from './fixtures/V2-11062/books.mjs';

const action = row => '/go/snapshot-' + row.id;
const select = (rows, options = {}) => buildBooksCorner(rows, {now, action, ...options});
const sentence = code => READ_WHEN_NEEDS.find(need => need.need_code === code).text;
const codes = ['tiet_kiem', 'lay_lai_dong_luc', 'lay_lai_dong_luc', 'bat_dau_kinh_doanh', 'doc_cung_con'];
const input = () => cornerInput();

test('snapshot books: đủ nguồn và 5 nhu cầu -> ít nhất 30 cuốn với đủ trường, schema và đường mua', async () => {
 const source = await input(), snapshot = buildSnapshot(source, {now, allowFixtures: true});
 assert.ok(snapshot.books.length >= 30);
 for (const need of BOOK_NEEDS) assert.ok(snapshot.books.filter(book => book.need === need).length >= 4, need);
 const shelf = snapshot.shelves.find(s => s.id === 'books');
 for (const book of snapshot.books) {
  const row = source.books.records.find(row => 'tiki:' + row.id === book.id);
  assert.equal(book.title, row.title); assert.equal(book.author, row.book.author);
  assert.equal(book.cover, row.image_url); assert.equal(book.price, row.price_vnd);
  assert.equal(book.observed_at, row.observed_at); assert.equal(book.source.checkedAt, row.observed_at);
  assert.equal(book.source.goPath, book.goPath);
  assert.equal(book.read_when, sentence(codes[BOOK_NEEDS.indexOf(book.need)]));
  assert.ok(source.links.some(link => link.goPath === book.goPath && link.aff_link === row.affiliate_url));
  assert.equal(shelf.items.find(item => item.id === book.id).read_when.text, book.read_when);
 }
 assert.deepEqual(schemaErrors(snapshot.books, schema.properties.books, schema), []);
});

for (const [index, need] of BOOK_NEEDS.entries()) {
 test(`${need}: tiêu đề nhắc thêm nhu cầu khác -> chỉ dùng câu đúng nhu cầu đã chọn`, async () => {
  const row = (await input()).books.records[index * 6];
  row.title += ' Tiết kiệm, kỹ năng sống, tâm lý, kinh doanh, truyện cho bé';
  const [book] = select([row]);
  assert.equal(book.need, need); assert.equal(book.read_when, sentence(codes[index]));
 });
 test(`${need}: thiếu từ khóa đúng nhu cầu -> loại, không mượn câu của nhu cầu khác`, async () => {
  const row = (await input()).books.records[index * 6];
  row.editorial = {need}; row.category = 'Sách';
  row.title = index === 0 ? 'Kỹ năng sống' : 'Tiết kiệm';
  assert.deepEqual(select([row]), []);
 });
 test(`${need}: Unicode và dấu phẩy -> giữ câu từ ngân hàng đúng nhu cầu`, async () => {
  const row = (await input()).books.records[index * 6];
  row.editorial = {need}; row.title = row.title.toLocaleUpperCase('vi').normalize('NFD') + ', tâm lý';
  const [book] = select([row]);
  assert.equal(book.need, need); assert.equal(book.read_when, sentence(codes[index]));
 });
 test(`${need}: nhiều cuốn cùng nhu cầu -> không giới hạn câu ở một cuốn`, async () => {
  const rows = (await input()).books.records.filter(row => row.category === need);
  const out = select(rows);
  assert.equal(out.length, rows.length);
  assert.ok(out.every(book => book.read_when === sentence(codes[index])));
 });
}

test('hợp đồng nguồn: thiếu từng trường bắt buộc -> chỉ loại bản ghi hỏng', async () => {
 const rows = (await input()).books.records;
 for (const mutate of [
  row => delete row.book.author, row => delete row.image_url,
  row => delete row.price_vnd, row => delete row.source_url,
  row => delete row.observed_at, row => delete row.confirmed_at,
  row => delete row.price_source, row => delete row.affiliate_url,
  row => { row.image_url = 'https://example.invalid/cover.jpg'; },
  row => { row.price_vnd = 0; }, row => { row.aiGenerated = true; },
  row => { row.price_source.observed_at = new Date(now).toISOString(); }
 ]) {
  const bad = structuredClone(rows[0]); mutate(bad);
  const out = select([bad, rows[1]]);
  assert.deepEqual(out.map(book => book.id), ['tiki:' + rows[1].id]);
 }
});

test('giá 72 giờ: sát hạn, đúng hạn, quá hạn và tương lai -> chỉ giữ sát hạn', async () => {
 const seed = (await input()).books.records[0];
 for (const [age, kept] of [[BOOK_TTL - 1, true], [BOOK_TTL, false], [BOOK_TTL + 1, false], [-1, false]]) {
  const row = structuredClone(seed), observed = new Date(now - age).toISOString();
  row.observed_at = row.confirmed_at = row.price_source.observed_at = observed;
  row.expires_at = new Date(now - age + BOOK_TTL).toISOString();
  assert.equal(select([row]).length, Number(kept), String(age));
 }
});

test('đường mua: null, URL thô và đường sai mẫu -> loại; đường snapshot -> giữ đúng', async () => {
 const [row] = (await input()).books.records;
 for (const path of [null, row.source_url, row.affiliate_url, '/go/discovery', '/go/snapshot-']) {
  assert.deepEqual(select([row], {action: () => path}), []);
 }
 assert.equal(select([row])[0].goPath, action(row));
 const source = await input(); source.links = [];
 assert.deepEqual(buildSnapshot(source, {now, allowFixtures: true}).books, []);
});

test('quota: nhóm xuất hiện sau hơn 48 cuốn -> vẫn giữ ít nhất 4 mỗi nhóm, tối đa 48', async () => {
 const source = await cornerInput([60, 8, 8, 8, 8]);
 const snapshot = buildSnapshot(source, {now, allowFixtures: true});
 assert.ok(snapshot.books.length >= 30 && snapshot.books.length <= 48);
 for (const need of BOOK_NEEDS) assert.ok(snapshot.books.filter(book => book.need === need).length >= 4, need);
 assert.equal(new Set(snapshot.books.map(book => book.id)).size, snapshot.books.length);
});

test('quota thiếu: nhóm ít hoặc rỗng -> giữ số thật, không lấp sách nhóm khác', async () => {
 const counts = [0, 2, 6, 1, 25], source = await cornerInput(counts);
 const snapshot = buildSnapshot(source, {now, allowFixtures: true});
 assert.deepEqual(BOOK_NEEDS.map(need => snapshot.books.filter(book => book.need === need).length), counts);
 assert.deepEqual(select([]), []); assert.deepEqual(select(undefined), []);
});

test('biên tải: 200 sách lỗi trước sách tốt và khóa trùng -> giữ sách tốt duy nhất', async () => {
 const [row] = (await input()).books.records;
 const invalid = Array.from({length: 200}, () => ({...row, price_vnd: 0}));
 const duplicate = {...row, id: row.id + '-duplicate', title: row.title.toLocaleUpperCase('vi').normalize('NFD')};
 assert.deepEqual(select([...invalid, row, row, duplicate]).map(book => book.id), ['tiki:' + row.id]);
 assert.deepEqual(select(invalid), []);
});

test('đột biến: bỏ ràng buộc câu theo nhu cầu -> phép kiểm bắt câu sai', async () => {
 const url = new URL('../lib/books-inventory.mjs', import.meta.url), original = await readFile(url, 'utf8');
 const changed = original.replace('readingCodes.get(need)?.includes(candidate.need_code) && ', '');
 assert.notEqual(changed, original);
 const module = changed.replace(/from (['"])(\.[^'"]+)\1/g,
  (_, quote, path) => 'from ' + quote + new URL(path, url).href + quote);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
 const row = (await input()).books.records[24]; row.title += ' Tiết kiệm';
 const check = build => assert.equal(build([row], {now, action})[0].read_when, sentence('doc_cung_con'));
 check(buildBooksCorner);
 assert.throws(() => check(mutant.buildBooksCorner), assert.AssertionError);
});
