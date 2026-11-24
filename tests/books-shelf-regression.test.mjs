import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const options = {now, allowFixtures: true};
const booksShelf = snapshot => snapshot.shelves.find(shelf => shelf.id === 'books');
async function booksInput(count) {
 const fixture = await snapshotSample(), seed = fixture.books.records[0];
 // Only synthetic titles/ids change; retain the existing offline /go evidence.
 return {fixtureOnly: true, links: fixture.links, books: {records: Array.from({length: count}, (_, index) => ({
  ...structuredClone(seed), id: `TESTONLY-book-${index}`, title: `Sách mãkiểm${index}`,
  subType: 'sách', source: 'fixture'
 }))}};
}
function assertFullShelf(snapshot, input, count) {
 const shelf = booksShelf(snapshot);
 assert.equal(shelf.items.length, count);
 assert.equal(shelf.status, 'READY');
 assert.deepEqual(shelf.items.map(item => item.id), input.books.records.slice(0, count).map(row => `tiki:${row.id}`));
 assert.deepEqual(shelf.items.map(item => item.rank), Array.from({length: count}, (_, index) => index + 1));
 for (const item of shelf.items) {
  assert.equal(item.status, 'AVAILABLE');
  assert.match(item.goPath, /^\/go\/snapshot-/);
  assert.ok(input.links.some(link => link.goPath === item.goPath && link.status === 'verified'));
 }
}

test('kệ Sách: 60 cuốn AVAILABLE khác tiêu đề cùng tiểu mục -> giữ 48, không bị cắt còn 11', async () => {
 const input = await booksInput(60);
 assert.equal(new Set(input.books.records.map(row => row.title)).size, 60);
 assert.ok(input.books.records.every(row => row.status === 'AVAILABLE' && row.subType === 'sách'));
 assertFullShelf(buildSnapshot(input, options), input, 48);
});

test('kệ Sách: năm cuốn đã kiểm -> giữ đủ năm cuốn', async () => {
 const input = await booksInput(5);
 assertFullShelf(buildSnapshot(input, options), input, 5);
});

test('kệ Sách: hai id cùng tiêu đề -> chỉ giữ cuốn đầu', async () => {
 const input = await booksInput(2);
 input.books.records[1].title = input.books.records[0].title;
 assertFullShelf(buildSnapshot(input, options), input, 1);
});

test('kệ Sách: đúng 40 cuốn đã kiểm -> giữ đủ 40 cuốn', async () => {
 const input = await booksInput(40);
 assertFullShelf(buildSnapshot(input, options), input, 40);
});

test('kệ Sách: đúng trần 48 cuốn -> không cắt bớt', async () => {
 const input = await booksInput(48);
 assertFullShelf(buildSnapshot(input, options), input, 48);
});

test('kệ Sách: thiếu nguồn bắt buộc -> loại cuốn thiếu nguồn, giữ cuốn hợp lệ', async () => {
 const input = await booksInput(2);
 delete input.books.records[1].source_url;
 assertFullShelf(buildSnapshot(input, options), input, 1);
});

test('kệ Sách: không có ứng viên -> kệ rỗng có lý do', async () => {
 const shelf = booksShelf(buildSnapshot(await booksInput(0), options));
 assert.equal(shelf.items.length, 0);
 assert.equal(shelf.status, 'EMPTY');
 assert.ok(shelf.emptyReason);
});

test('kệ Sách: bật lại trần đa dạng hoặc hạ trần xuống 11 -> kiểm tra hồi quy bắt lỗi', async () => {
 const input = await booksInput(60), url = new URL('../scripts/build-snapshot.mjs', import.meta.url);
 const original = await readFile(url, 'utf8');
 assertFullShelf(buildSnapshot(input, options), input, 48);
 for (const [before, after] of [
  ["diversity: id !== 'books'", 'diversity: true'],
  ['const BOOKS_SHELF_CAP = 48;', 'const BOOKS_SHELF_CAP = 11;']
 ]) {
  const changed = original.replace(before, after);
  assert.notEqual(changed, original);
  // Mutate in memory only, following the existing card-data regression tests.
  const module = changed.replace(/from (['"])(\.[^'"]+)\1/g,
   (_, quote, path) => 'from ' + quote + new URL(path, url).href + quote);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
  assert.throws(() => assertFullShelf(mutant.buildSnapshot(input, options), input, 48),
   error => error instanceof assert.AssertionError && error.actual < 48 && error.expected === 48);
 }
});
