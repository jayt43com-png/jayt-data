import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {cleanDanangShelves} from '../lib/danang-phrase-clean.mjs';

const config = JSON.parse((await readFile(new URL('../data/copy/danang-phrase-fixes.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
const shelves = () => [
 {id: 'danang-places', items: [
  {id: 'a', title: 'Bua No Nhau', title_short: 'Bua No Nhau', address: 'Số 58 Đường Hoàng Kế Viêm', rank: 1},
  {id: 'b', title: 'Quán Mới', address: 'Số 29 Mỹ An 5, Ngũ Hành Sơn, Da Nang', rank: 2},
  {id: 'c', title: 'Quán Hai', address: 'Hoàng Kế Viêm, Ngu Hanh Son', rank: 3},
  {id: 'd', title: 'Am Thuc Chay Da Nang', address: 'Số 1 Đường Hà Huy Tập, Da Nang', rank: 4}]},
 {id: 'deals', items: [{id: 'x', title: 'Da Nang', address: 'Da Nang'}]}];

test('địa chỉ có tên thành phố, quận ASCII được khôi phục từ bảng đã kiểm', () => {
 const list = shelves(); const out = cleanDanangShelves(list, config);
 const items = Object.fromEntries(list[0].items.map(item => [item.id, item]));
 assert.equal(items.b.address, 'Số 29 Mỹ An 5, Ngũ Hành Sơn, Đà Nẵng');
 assert.equal(items.c.address, 'Hoàng Kế Viêm, Ngũ Hành Sơn');
 assert.deepEqual(out.fixed.sort(), ['b', 'c', 'd']);
});
test('tên không có nguồn dấu bị giữ lại, không đoán dấu; xếp hạng liền mạch', () => {
 const list = shelves(); const out = cleanDanangShelves(list, config);
 assert.deepEqual(out.held, ['a']);
 assert.deepEqual(list[0].items.map(item => item.rank), [1, 2, 3]);
 assert.ok(list[0].items.every(item => item.title !== 'Bua No Nhau'));
});
test('chỉ sửa địa chỉ, không đụng tên; kệ không phải Đà Nẵng giữ nguyên', () => {
 const list = shelves(); cleanDanangShelves(list, config);
 assert.equal(list[0].items.find(item => item.id === 'd').title, 'Am Thuc Chay Da Nang');
 assert.equal(list[1].items[0].address, 'Da Nang');
});
test('bảng rỗng thì không đổi gì', () => {
 const list = shelves(); const out = cleanDanangShelves(list, {});
 assert.deepEqual(out, {held: [], fixed: []}); assert.equal(list[0].items.length, 4);
});
