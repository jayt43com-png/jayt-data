import test from 'node:test';
import assert from 'node:assert/strict';
import {copyGate} from '../lib/copy-gate.mjs';
import {LEAD_BANK, TIP_BANK, renderCopy} from '../lib/copy-bank.mjs';
import {rollingJourney} from '../lib/sale-calendar.mjs';

const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const banned = ['đối tác', 'nhà tài trợ', 'niêm yết nguồn', 'tiền hàng', 'phân loại', 'cập nhật', 'dữ liệu',
 'hệ thống', 'snapshot', 'kiểm toán', 'chưa xác định', 'chưa thể', 'sốc', 'hot', 'siêu', 'khủng',
 'đừng bỏ lỡ', 'cơ hội cuối', 'nhé', 'ạ', 'nha'];
for (const word of banned) {
 test(`${word}: nguyên từ có dấu và không dấu -> chặn`, () => {
  for (const text of [word, fold(word), word.toUpperCase(), fold(word).toUpperCase()]) assert.equal(copyGate(text), false, text);
 });
 test(`${word}: chuỗi con trong từ dài hơn -> cho qua`, () => {
  for (const text of [word, fold(word)]) {
   assert.equal(copyGate('x' + text), true, text);
   if (word !== 'nhà tài trợ') assert.equal(copyGate(text + 'z'), true, text);
  }
 });
 test(`${word}: dấu câu và khoảng trắng Unicode -> chặn`, () => {
  assert.equal(copyGate('Chọn (' + word.replaceAll(' ', '\u00a0') + '), bạn.'), false);
  assert.equal(copyGate('Chọn ' + fold(word).replaceAll(' ', '  ') + '.'), false);
  assert.equal(copyGate(word.normalize('NFD')), false);
 });
 test(`${word}: lặp nhiều lần trong giới hạn đầu vào -> chặn`, () => {
  assert.equal(copyGate(Array(20).fill(word).join(', ')), false);
 });
}

const prices = {price_by_platform: [{platform: 'shopee', price_vnd: 100000}, {platform: 'lazada', price_vnd: 120000}]};
test('rẻ nhất: đúng số sàn có giá -> cho qua', () => {
 assert.equal(copyGate('Rẻ nhất trong 2 sàn.', prices), true);
 assert.equal(copyGate('RE NHAT TRONG 2 SAN', prices), true);
});
test('rẻ nhất: thiếu giá hoặc số sàn không khớp -> chặn', () => {
 for (const context of [{}, {price_by_platform: true}, {price_by_platform: []},
  {price_by_platform: [prices.price_by_platform[0]]}, {price_by_platform: [{platform: 'shopee'}, prices.price_by_platform[1]]}]) {
  assert.equal(copyGate('Rẻ nhất trong 2 sàn', context), false);
 }
 assert.equal(copyGate('Rẻ nhất trong 3 sàn', prices), false);
 assert.equal(copyGate('Rẻ nhất', prices), false);
});
test('rẻ nhất: giá không hợp lệ, sàn trùng, số 0 và hậu tố -> chặn', () => {
 for (const price_vnd of [0, -1, NaN, Infinity, '100000']) {
  assert.equal(copyGate('Rẻ nhất trong 2 sàn', {price_by_platform: [{platform: 'shopee', price_vnd}, prices.price_by_platform[1]]}), false);
 }
 assert.equal(copyGate('Rẻ nhất trong 2 sàn', {price_by_platform: [prices.price_by_platform[0], {...prices.price_by_platform[1], platform: ' SHOPEE '}]}), false);
 for (const text of ['Rẻ nhất trong 0 sàn', 'Rẻ nhất trong 02 sàn', 'Rẻ nhất trong 2 sànz', 'Rẻ nhất trong 2 sàn, sốc']) assert.equal(copyGate(text, prices), false);
});
test('rẻ nhất: một khẳng định thiếu căn cứ trong nhiều câu -> chặn', () => {
 assert.equal(copyGate('Rẻ nhất trong 2 sàn. Rẻ nhất trong 3 sàn.', prices), false);
});
test('copyGate: đầu vào sai và chuỗi con vô hại -> giữ hợp đồng cũ', () => {
 for (const value of [null, undefined, 0, {}, '', ' ', 'x'.repeat(651)]) assert.equal(copyGate(value), false);
 for (const text of ['Khách chọn khách sạn.', 'Mở Photoshop.', 'Bạn xem socola.', 'x'.repeat(650)]) assert.equal(copyGate(text), true, text);
});
test('kho mẫu: mọi mẫu hiện hành qua cổng mở rộng -> giữ luồng sinh chữ', () => {
 for (const [template, bank] of Object.entries({...TIP_BANK, ...Object.fromEntries(Object.entries(LEAD_BANK).map(([key, value]) => ['lead:' + key, value]))})) {
  for (const [variant, pattern] of bank.entries()) {
   const values = Object.fromEntries([...pattern.matchAll(/\{(\w+)\}/g)].map(match => [match[1], 'món']));
   assert.equal(copyGate(renderCopy(template, variant, values)), true, template + ':' + variant);
  }
 }
 assert.equal(copyGate(renderCopy('swipe:price', 0, {price: '100.000đ'})), true);
});
test('lịch: tên nguồn có từ cấm -> dùng chủ đề trung tính và giữ hành động', () => {
 const now = Date.parse('2026-11-11T03:00:00Z');
 const event = {id: 'fixture', status: 'verified', verifiedAt: '2026-11-11T00:00:00Z',
  start: '2026-11-11T01:00:00Z', end: '2026-11-12T01:00:00Z', title: 'HOT', platform: 'lazada'};
 for (const title of ['HOT', '', null, 'SIÊU SALE']) {
  const day = rollingJourney([{...event, title}], {now})[0];
  assert.equal(day.theme, 'Chọn món đáng tiền');
  assert.equal(day.action, 'CHECK_PRICE');
  assert.deepEqual(day.eventIds, ['fixture']);
 }
 assert.equal(rollingJourney([{...event, title: 'Chọn món vừa túi tiền'}], {now})[0].theme, 'Chọn món vừa túi tiền');
 assert.equal(rollingJourney([], {now})[0].theme, 'Chọn món đáng tiền');
 assert.ok(rollingJourney(Array(100).fill(event), {now}).every(day => copyGate(day.theme)));
});
