import test from 'node:test';
import assert from 'node:assert/strict';
import {lengthGate, honestyGate} from '../lib/copy-gate.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';

const words = count => Array(count).fill('chọn').join(' ');
for (const [kind, limit] of [['hero.line', 22], ['lead', 14], ['tip', 22], ['card.evidence', 6], ['button', 3]]) {
 test(`lengthGate ${kind}: dưới ngưỡng -> nhận`, () => assert.equal(lengthGate(words(limit - 1), kind), true));
 test(`lengthGate ${kind}: thiếu chữ -> chặn`, () => {
  for (const value of [undefined, null, 0, {}, [], '', ' \n\t ', '...']) assert.equal(lengthGate(value, kind), false);
 });
 test(`lengthGate ${kind}: đúng ${limit} từ -> nhận, thêm một từ -> chặn`, () => {
  assert.equal(lengthGate(words(limit), kind), true);
  assert.equal(lengthGate(words(limit + 1), kind), false);
  assert.equal(lengthGate(words(limit).replaceAll(' ', ' \t\n '), kind), true);
  assert.equal(lengthGate(words(limit).normalize('NFD'), kind), true);
 });
 test(`lengthGate ${kind}: 20.000 từ -> chặn`, () => assert.equal(lengthGate(words(20000), kind), false));
}

test('lengthGate button: bốn từ có giá -> nhận', () => {
 for (const price of ['1.234.000đ', '20,5₫', '20000đ']) assert.equal(lengthGate(`Mở mua giá ${price}`, 'button'), true);
 assert.equal(lengthGate('Mở mua 20.000 VND', 'button'), true);
});
test('lengthGate button: bốn từ không có giá -> chặn', () => {
 for (const value of ['Mở món bạn chọn', 'Mở mã 20000 lần', 'Mở giá x20000đ này', 'Mở giá 20000đabc này'])
  assert.equal(lengthGate(value, 'button'), false, value);
});
test('lengthGate button: giá không miễn giới hạn năm từ -> chặn', () => {
 assert.equal(lengthGate('Mở mua món giá 20.000đ', 'button'), false);
});
test('lengthGate button: toàn bộ nút dài có giá -> chặn', () => {
 assert.equal(lengthGate(words(20000) + ' 20.000đ', 'button'), false);
});
test('lengthGate state: một câu hoặc hai câu -> nhận', () => {
 assert.equal(lengthGate('Chọn món đáng tiền.', 'state'), true);
 assert.equal(lengthGate('Món hôm nay đáng chọn. Ghé kệ khác.', 'state'), true);
});
test('lengthGate state: thiếu chữ hoặc ba câu -> chặn', () => {
 assert.equal(lengthGate('', 'state'), false);
 assert.equal(lengthGate('Ghé kệ khác. Chọn món. Lưu món.', 'state'), false);
});
test('lengthGate state: giá, dấu kết câu lặp và câu cuối thiếu dấu -> đếm đúng', () => {
 assert.equal(lengthGate('Giá 1.234.000đ. Ghé xem 20.000đ', 'state'), true);
 assert.equal(lengthGate('Chọn món... Ghé xem?!', 'state'), true);
 assert.equal(lengthGate('Chọn món. Ghé xem? Lưu món', 'state'), false);
});
test('lengthGate state: nhiều câu -> chặn', () => {
 assert.equal(lengthGate(Array(20000).fill('Chọn món.').join(' '), 'state'), false);
});
test('lengthGate: loại chữ không xác định -> chặn', () => {
 for (const kind of [undefined, null, 'unknown', 'toString', '__proto__']) assert.equal(lengthGate('Chọn món', kind), false);
});
test('honestyGate lead: đúng 14 từ -> nhận, 15 từ -> chặn dù khớp mẫu và đủ nguồn', () => {
 const now = Date.parse('2026-11-11T03:00:00Z'), checkedAt = new Date(now).toISOString();
 const expiresAt = new Date(now + 3600000).toISOString();
 const source = {label: 'fixture', checkedAt, goPath: '/go/snapshot-fixture'};
 const item = {id: 'fixture', status: 'AVAILABLE', source, goPath: source.goPath, expiresAt};
 const snapshot = {generatedAt: checkedAt, shelves: [{id: 'deals', items: [item]}]};
 const entry = count => ({id: 'lead:deals', template: 'lead:neutral', variant: 4, values: {block: words(count)},
  text: renderCopy('lead:neutral', 4, {block: words(count)}), sources: [{shelfId: 'deals', itemId: item.id, ...source}], checkedAt, expiresAt});
 assert.equal(honestyGate(entry(10), {snapshot, now}), true);
 assert.equal(honestyGate(entry(11), {snapshot, now}), false);
});
