// 04/12 TĐH: hộp chi tiết ghi "Tiết kiệm 50.000đ (18%)" cạnh "đang treo mức giảm 44%" làm khách tưởng số lệch.
// Câu % sàn tự ghi (hạng B) phải nói rõ là giảm sẵn so với giá gạch, chưa tính mã.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHighlightsForItem } from '../scripts/export-studio-bundle.mjs';

const base = { platform: 'lazada', title: 'Sạc dự phòng 20000mAh Gutek GT229', priceVnd: 275000, category: 'Phụ kiện' };

test('dương: hạng B có % sàn ghi -> câu giảm sẵn so với giá gạch, chưa tính mã', () => {
 const hl = buildHighlightsForItem({ ...base, deal_tier: 'B', sale_pct_declared: 44 }, 'deals');
 assert.ok(hl.includes('Lazada ghi giảm sẵn 44% so với giá gạch, chưa tính mã.'), JSON.stringify(hl));
 assert.ok(!hl.some(b => /đang treo mức giảm/.test(b)));
});

test('âm: % dưới 10 hoặc không phải hạng B -> không có câu %', () => {
 for (const it of [{ ...base, deal_tier: 'B', sale_pct_declared: 8 }, { ...base, deal_tier: 'A', sale_pct_declared: 44 }]) {
  const hl = buildHighlightsForItem(it, 'deals');
  assert.ok(!hl.some(b => /giá gạch/.test(b)), JSON.stringify(hl));
 }
});

test('biên: có giá niêm yết thật thì vẫn dùng câu bớt tiền, không dùng câu %', () => {
 const hl = buildHighlightsForItem({ ...base, deal_tier: 'B', sale_pct_declared: 44, price_original: 491000, saving_vnd: 216000 }, 'deals');
 assert.ok(hl.some(b => /^Đang bớt 216\.000đ/.test(b)), JSON.stringify(hl));
 assert.ok(!hl.some(b => /giá gạch/.test(b)));
});
