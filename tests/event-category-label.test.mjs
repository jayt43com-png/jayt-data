import test from 'node:test';
import assert from 'node:assert/strict';
import { eventCategoryLabel } from '../lib/event-category-label.mjs';

test('loại sự kiện: từ khóa rõ ràng -> nhãn tương ứng', () => {
  for (const [title, label] of [
    ['Lễ hội biển', 'Lễ hội'], ['Triển lãm ảnh', 'Triển lãm'],
    ['Ngày hội ẩm thực', 'Ẩm thực'], ['Đêm hòa nhạc', 'Âm nhạc'],
    ['Đêm âm nhạc', 'Âm nhạc'],
    ['Giải thể thao', 'Thể thao'], ['Ngày văn hóa', 'Văn hóa'],
  ]) assert.equal(eventCategoryLabel(title), label);
});

test('loại sự kiện: thiếu từ khóa hoặc đầu vào -> null', () => {
  for (const title of ['', null, undefined, 42, 'Ngày hội biển', 'le hoi']) {
    assert.equal(eventCategoryLabel(title), null);
  }
});

test('loại sự kiện: nguyên từ có dấu và chuẩn Unicode -> đúng nhãn', () => {
  assert.equal(eventCategoryLabel('(ÂM NHẠC)!'), 'Âm nhạc');
  assert.equal(eventCategoryLabel('Lễ hội'.normalize('NFD')), 'Lễ hội');
  assert.equal(eventCategoryLabel('siêuâm nhạc'), null);
  assert.equal(eventCategoryLabel('âm nhạc2026'), null);
  assert.equal(eventCategoryLabel('lễ hội_2026'), 'Lễ hội');
  assert.equal(eventCategoryLabel('lễ hội' + 'x'.repeat(10000)), null);
});

test('loại sự kiện: nhiều loại -> ưu tiên theo bảng', () => {
  assert.equal(eventCategoryLabel('Âm nhạc tại lễ hội'), 'Lễ hội');
  assert.equal(eventCategoryLabel('Văn hóa và triển lãm'), 'Triển lãm');
  assert.equal(eventCategoryLabel('Văn hóa, thể thao, âm nhạc, ẩm thực, triển lãm, lễ hội'), 'Lễ hội');
});
