// Soát chéo ff09ab17: biên của % sàn ghi và chữ khách thấy. Ca 100 trở lên cần bản vá chặn trên.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHighlightsForItem } from '../scripts/export-studio-bundle.mjs';

const base = { platform: 'lazada', title: 'Sạc dự phòng 20000mAh Gutek GT229', priceVnd: 275000, category: 'Phụ kiện', deal_tier: 'B' };
const hasPctLine = (hl) => hl.some(b => /giá gạch/.test(b));

test('biên: 9 không in, 10 in', () => {
 assert.ok(!hasPctLine(buildHighlightsForItem({ ...base, sale_pct_declared: 9 }, 'deals')));
 const hl = buildHighlightsForItem({ ...base, sale_pct_declared: 10 }, 'deals');
 assert.ok(hl.includes('Lazada ghi giảm sẵn 10% so với giá gạch, chưa tính mã.'), JSON.stringify(hl));
});

test('âm: rỗng, 0, âm, chuỗi, số lẻ, NaN không in câu %', () => {
 for (const v of [undefined, null, 0, -5, '44', 44.5, NaN]) {
  const hl = buildHighlightsForItem({ ...base, sale_pct_declared: v }, 'deals');
  assert.ok(!hasPctLine(hl), `${String(v)} -> ${JSON.stringify(hl)}`);
  assert.ok(hl.some(b => /Mức giá ghi nhận/.test(b)), `${String(v)} -> ${JSON.stringify(hl)}`);
 }
});

test('âm: 100 trở lên không in câu % (cần bản vá chặn trên)', () => {
 for (const v of [100, 150, 999]) {
  const hl = buildHighlightsForItem({ ...base, sale_pct_declared: v }, 'deals');
  assert.ok(!hasPctLine(hl), `${v} -> ${JSON.stringify(hl)}`);
 }
});

test('chữ khách thấy: không dấu chấm than, không có "hoa hồng"', () => {
 const hl = buildHighlightsForItem({ ...base, sale_pct_declared: 44 }, 'deals');
 const line = hl.find(b => /giá gạch/.test(b));
 assert.ok(line, JSON.stringify(hl));
 assert.ok(!/!/.test(line));
 assert.ok(!/hoa hồng/i.test(line));
});
