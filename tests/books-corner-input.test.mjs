import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBooksCorner, inventoryRecords, BOOK_NEEDS} from '../lib/books-inventory.mjs';
import {cornerInput, now} from './fixtures/V2-11062/books.mjs';

const run = async counts => {
 const input = await cornerInput(counts), records = inventoryRecords(input.books, {now});
 return buildBooksCorner(records, {now, action: row => '/go/snapshot-' + String(row.id).replace(/[^A-Za-z0-9_-]/g, '')});
};
test('góc sách: không vượt 48 cuốn, mỗi cuốn có Đọc khi bạn và tác giả, không trùng id', async () => {
 const out = await run([12, 12, 12, 12, 12]);
 assert.ok(out.length <= 48);
 for (const book of out) { assert.match(book.read_when, /^Đọc khi bạn /u); assert.ok(book.author); }
 assert.equal(new Set(out.map(b => b.id)).size, out.length);
});
test('góc sách: không có đường /go hợp lệ thì không có cuốn nào', async () => {
 const input = await cornerInput([6, 6, 6, 6, 6]);
 assert.deepEqual(buildBooksCorner(inventoryRecords(input.books, {now}), {now, action: () => null}), []);
});
test('góc sách: kệ rỗng và đầu vào sai không lỗi', () => {
 assert.deepEqual(buildBooksCorner(undefined, {now}), []);
 assert.deepEqual(buildBooksCorner([], {now, limit: 0}), []);
 assert.ok(BOOK_NEEDS.length === 5);
});
