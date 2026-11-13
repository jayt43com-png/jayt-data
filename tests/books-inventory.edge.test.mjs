import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Readable} from 'node:stream';
import {importTikiCsvStream} from '../lib/importers/tiki-csv-stream.mjs';
import {inventoryRecords, inventoryStatus, BOOK_TTL, BOOK_NEEDS} from '../lib/books-inventory.mjs';
import {refreshBooks} from '../scripts/books-price-refresh.mjs';
import {fixtureHttp} from '../lib/fixture-http.mjs';
import {tikiBooksCsv, tikiBooksBundle, fixtureNow} from '../fixtures/tiki-books.sample.mjs';

const now = Date.parse(fixtureNow);
globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const bundle = tikiBooksBundle();
const inventory = await refreshBooks({inventory: await importTikiCsvStream(Readable.from(tikiBooksCsv()), {fixtureOnly: true}),
 http: fixtureHttp(bundle.responses), ...bundle, now});
const sample = inventoryRecords(inventory, {now})[0];
const select = candidates => inventoryRecords({candidates}, {now});

test('thông tin sách: đủ dữ liệu -> giữ đúng bản ghi', () => {
 const [row] = select([sample]);
 assert.equal(row.id, sample.id);
 assert.equal(row.book.isbn, sample.book.isbn);
 assert.equal(row.price_vnd, sample.price_vnd);
});

test('thông tin sách: thiếu từng trường bắt buộc -> loại bản ghi', () => {
 for (const field of ['isbn', 'author', 'publisher', 'pageCount', 'coverType']) {
  const row = structuredClone(sample); delete row.book[field];
  assert.deepEqual(select([row]), [], field);
 }
 assert.deepEqual(select([{...sample, image_url: ''}]), []);
});

test('thời gian xác nhận: sát hạn, đúng hạn và tương lai -> chỉ giữ sát hạn', () => {
 const checked = Date.parse(sample.confirmed_at);
 assert.equal(inventoryRecords({candidates: [sample]}, {now: checked + BOOK_TTL - 1}).length, 1);
 assert.equal(inventoryRecords({candidates: [sample]}, {now: checked + BOOK_TTL}).length, 0);
 assert.equal(inventoryRecords({candidates: [sample]}, {now: checked - 1}).length, 0);
 assert.deepEqual(select([{...sample, confirmed_at: new Date(checked - 1).toISOString()}]), []);
});

test('tải hỗn hợp: nhiều bản ghi lỗi và một bản hợp lệ -> giữ bản hợp lệ', () => {
 const invalid = Array.from({length: 100}, () => ({...sample, book: {...sample.book, pageCount: 0}}));
 const result = select([...invalid, sample]);
 assert.deepEqual(result.map(row => row.id), [sample.id]);
 assert.deepEqual(select([]), []);
});

test('biên tập: bỏ duyệt và nhóm không hợp lệ -> không xuất câu cũ', () => {
 const row = {...sample, blurb: 'câu cũ', category: 'không thuộc nhóm'};
 assert.deepEqual(select([row]), []);
 const [approved] = inventoryRecords({candidates: [row]}, {now, curated: {[row.book.isbn]: {need: BOOK_NEEDS[0]}}});
 assert.equal(approved.editorial.need, BOOK_NEEDS[0]);
 assert.equal(Object.hasOwn(approved, 'blurb'), false);
 assert.equal(Object.hasOwn(approved.editorial, 'blurb'), false);
});

test('trạng thái: fixture hoặc không có dữ liệu -> không xuất trang chủ', () => {
 const held = inventoryStatus({fixtureOnly: true, candidates: [sample], stats: {}}, {now});
 assert.equal(held.publication, 'HELD_FIXTURE');
 assert.equal(held.homepage_count, 0);
 const empty = inventoryStatus({fixtureOnly: false, candidates: [], stats: {}}, {now});
 assert.equal(empty.truthGuard.status, 'NO_DATA');
 assert.equal(empty.homepage_count, 0);
});
