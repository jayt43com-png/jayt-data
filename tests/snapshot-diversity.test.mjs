import test from 'node:test';
import assert from 'node:assert/strict';
import {shelfDiversityErrors} from '../lib/site-snapshot.mjs';

const item = (id, title = 'Món khác') => ({id, title, source: 'fixture', observed_at: '2026-11-13T00:00:00Z'});
const shelf = (id, items) => ({id, items});
const cap = rows => shelfDiversityErrors([shelf('deals', rows)]);

test('tiểu mục: hai món cùng loại -> không vi phạm', () => {
 assert.deepEqual(cap([item('a', 'Tai nghe A'), item('b', 'Tai nghe B')]), []);
});
test('tiểu mục: ba món cùng loại -> báo đủ id', () => {
 assert.deepEqual(cap(['a', 'b', 'c'].map(id => item(id, 'Tai nghe ' + id))), ['DEAL_SUBTYPE_CAP:tai nghe:a|b|c']);
});
test('tiểu mục: thiếu loại và tên -> không tự đặt loại', () => {
 assert.deepEqual(cap([item('a', ''), item('b', ''), item('c', '')]), []);
});
test('tiểu mục: loại từ nguồn không có trên thẻ -> báo đúng id', () => {
 const rows = ['a', 'b', 'c'].map(id => item(id));
 const sources = new Map(rows.map(row => [row.id, {sub_type: 'Đồ dùng bếp'}]));
 assert.deepEqual(shelfDiversityErrors([shelf('deals', rows)], sources), ['DEAL_SUBTYPE_CAP:do dung bep:a|b|c']);
});
test('tiểu mục: món thứ chín cùng loại -> không tính', () => {
 assert.deepEqual(cap([item('a', 'Tai nghe A'), item('b', 'Tai nghe B'), ...Array.from({length: 6}, (_, i) => item('x' + i)), item('c', 'Tai nghe C')]), []);
});
test('trùng kệ: id khác nhau -> không vi phạm', () => {
 assert.deepEqual(shelfDiversityErrors([shelf('deals', [item('a')]), shelf('books', [item('b')])]), []);
});
test('trùng kệ: cùng id ở hai kệ -> báo id và kệ', () => {
 assert.deepEqual(shelfDiversityErrors([shelf('deals', [item('a')]), shelf('books', [item('a')])]), ['CROSS_SHELF_DUPLICATE:a:deals:books']);
});
test('trùng kệ: hero chia sẻ id -> được phép', () => {
 assert.deepEqual(shelfDiversityErrors([shelf('hero', [item('a')]), shelf('deals', [item('a')])]), []);
});
test('trùng kệ: nhiều kệ rỗng và nhiều id trùng -> báo từng id', () => {
 const errors = shelfDiversityErrors([shelf('deals', [item('a'), item('b')]), shelf('empty', []), shelf('books', [item('a'), item('b')])]);
 assert.deepEqual(errors, ['CROSS_SHELF_DUPLICATE:a:deals:books', 'CROSS_SHELF_DUPLICATE:b:deals:books']);
});
