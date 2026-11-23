import test from 'node:test';
import assert from 'node:assert/strict';
import {attachReadWhen, READ_WHEN_NEEDS} from '../lib/book-read-when.mjs';

const item = id => ({id, title: 'Sách ' + id});
const proof = (id, need) => ({id, read_when: READ_WHEN_NEEDS.find(n => n.need_code === need).text});
const shelf = n => Array.from({length: n}, (_, i) => item('b' + i));

test('dương: item có bằng chứng từ kệ sách nhận đúng nhu cầu và câu Đọc khi bạn', () => {
 const items = shelf(3), r = attachReadWhen(items, [proof('b0', 'tiet_kiem'), proof('b2', 'doc_cung_con')]);
 assert.deepEqual(items[0].read_when, {need_code: 'tiet_kiem', text: READ_WHEN_NEEDS[0].text});
 assert.equal(items[2].read_when.need_code, 'doc_cung_con');
 assert.equal(r.with_read_when, 2); assert.equal(r.by_need.tiet_kiem, 1);
});
test('âm: không có bằng chứng thì không có trường; câu lạ không thuộc 5 nhu cầu bị bỏ', () => {
 const items = shelf(2); attachReadWhen(items, [{id: 'b0', read_when: 'Đọc khi bạn tự bịa'}]);
 assert.ok(items.every(i => !('read_when' in i)));
});
test('biên: kệ 30 cuốn đủ 5 nhu cầu, số đếm theo nhu cầu cộng đúng 30', () => {
 const items = shelf(30), needs = READ_WHEN_NEEDS.map(n => n.need_code);
 const r = attachReadWhen(items, items.map((i, k) => proof(i.id, needs[k % 5])));
 assert.equal(r.with_read_when, 30); assert.ok(Object.values(r.by_need).every(n => n === 6));
});
test('đột biến: chạy lại xóa dòng cũ khi bằng chứng mất; thiếu danh sách thì không lỗi', () => {
 const items = shelf(1); attachReadWhen(items, [proof('b0', 'tiet_kiem')]); attachReadWhen(items, undefined);
 assert.equal('read_when' in items[0], false);
});
