import test from 'node:test';
import assert from 'node:assert/strict';
import {checkBlocks} from '../lib/golive-blocks.mjs';

const names = ['hero', 'deals', 'ma', 'da-nang', 'sach', 'phim', 'ca-phe'];
const shelf = (id, count) => ({id, items: Array.from({length: count}, () => ({}))});
const full = () => ({shelves: ['deals', 'vouchers-shopee', 'danang-places', 'books', 'danang-cinemas', 'danang-coffee'].map(id => shelf(id, 1))});

test('các khối: đủ dữ liệu -> đều đạt đúng số lượng', () => {
 assert.deepEqual(checkBlocks(full()).map(({count, min, ok}) => [count, min, ok]), names.map(() => [1, 1, true]));
});
test('khối: không có dữ liệu -> không đạt và có lý do', () => {
 const result = checkBlocks({shelves: full().shelves.filter(s => s.id !== 'books')});
 assert.deepEqual(result.find(r => r.block === 'sach'), {block: 'sach', count: 0, min: 1, ok: false, reason: 'Không có dữ liệu'});
});
test('khối: dưới mức -> không đạt và có lý do', () => {
 assert.deepEqual(checkBlocks(full(), {phim: 2}).find(r => r.block === 'phim'), {block: 'phim', count: 1, min: 2, ok: false, reason: 'Dưới mức tối thiểu'});
});
test('khối: thiếu khóa shelves hoặc items -> đếm bằng không', () => {
 assert.ok(checkBlocks({}).every(r => r.count === 0 && !r.ok));
 assert.equal(checkBlocks({shelves: [{id: 'books'}]}).find(r => r.block === 'sach').count, 0);
});
test('khối: snapshot rỗng -> giữ đủ bảy kết quả', () => {
 assert.deepEqual(checkBlocks(null).map(r => [r.block, r.count, r.ok]), names.map(name => [name, 0, false]));
});
test('ngưỡng: tùy chỉnh và bằng ranh giới -> đạt', () => {
 assert.equal(checkBlocks(full(), {deals: 1}).find(r => r.block === 'deals').ok, true);
 assert.equal(checkBlocks({shelves: []}, {deals: 0}).find(r => r.block === 'deals').ok, false);
});
test('thứ tự: kệ đảo và có kệ lạ -> thứ tự khối ổn định', () => {
 assert.deepEqual(checkBlocks({shelves: [...full().shelves.reverse(), shelf('unknown', 9)]}).map(r => r.block), names);
});
test('nhóm kệ: cộng các sàn và địa điểm -> đúng số lượng', () => {
 const result = checkBlocks({shelves: [shelf('vouchers-shopee', 2), shelf('vouchers-tiki', 3), shelf('danang-events', 2), shelf('danang-places', 1)]});
 assert.equal(result.find(r => r.block === 'ma').count, 5);
 assert.equal(result.find(r => r.block === 'da-nang').count, 3);
});
