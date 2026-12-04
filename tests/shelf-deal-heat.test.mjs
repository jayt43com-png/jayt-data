// 04/12 TĐH: món kệ deals (trường sold/review_count/rating_avg/discountEvidence) được tính nhãn được săn bằng đúng dealHeat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shelfDealHeat, capShelfHeat } from '../scripts/export-studio-bundle.mjs';

test('trần 30% mỗi sàn: giữ cuc-hot trước rồi nhiều lượt bán + đánh giá; sàn khác tính riêng', () => {
 const mk = (platform, hotLevel, sold) => ({ platform, hotLevel, hotWhy: ['Giảm 30%', 'Đã bán ' + sold], sold });
 const items = [mk('lazada', 'hot', 900), mk('lazada', 'hot', 300), mk('lazada', 'cuc-hot', 200), mk('lazada', 'hot', 100), { platform: 'lazada' }, { platform: 'lazada' }, { platform: 'lazada' }, { platform: 'lazada' }, { platform: 'lazada' }, { platform: 'lazada' }, mk('tiki', 'hot', 50)];
 const dropped = capShelfHeat(items, 0.3);
 const kept = items.filter(it => it.platform === 'lazada' && it.hotLevel).map(it => it.hotLevel + ':' + it.sold);
 assert.deepEqual(kept.sort(), ['cuc-hot:200', 'hot:300', 'hot:900']);
 assert.equal(dropped, 1);
 assert.equal(items[3].hotWhy, undefined);
 assert.equal(items[10].hotLevel, 'hot');
 assert.equal(capShelfHeat(null), 0);
});

const ev = (lp, sp) => ({ listingPrice: lp, salePrice: sp, sourceUrl: 'https://tiki.vn/x' });

test('dương: giảm 52%, bán 10k, 4,6 sao -> cuc-hot, lý do có "Đã bán"', () => {
 const r = shelfDealHeat({ discountEvidence: ev(1111000, 533280), sold: 10218, review_count: 1256, rating_avg: 4.6 });
 assert.equal(r.hotLevel, 'cuc-hot');
 assert.ok(r.hotWhy.some(w => /Đã bán/.test(w)));
});

test('dương: giảm 25%, 300 đánh giá, 4,4 sao -> hot (lấy trường rating_count/rating_value khi thiếu trường chính)', () => {
 const r = shelfDealHeat({ discountEvidence: ev(400000, 300000), rating_count: 300, rating_value: 4.4 });
 assert.equal(r.hotLevel, 'hot');
 assert.ok(r.hotWhy.some(w => /đánh giá/.test(w)));
});

test('âm: không có bằng chứng giá gạch -> không nhãn (không tin % tự khai)', () => {
 assert.deepEqual(shelfDealHeat({ price_original: 1000000, priceVnd: 400000, sold: 5000, rating_avg: 4.8 }), {});
});

test('âm: sao thấp 4,0 hoặc ít lượt bán -> không nhãn', () => {
 assert.deepEqual(shelfDealHeat({ discountEvidence: ev(1000000, 500000), sold: 5000, rating_avg: 4.0 }), {});
 assert.deepEqual(shelfDealHeat({ discountEvidence: ev(1000000, 500000), sold: 50, review_count: 10 }), {});
});

test('biên: không suy "Thấp nhất N ngày"; món đã có hotLevel giữ nguyên; dữ liệu hỏng không lỗi', () => {
 const r = shelfDealHeat({ discountEvidence: ev(1000000, 500000), sold: 2000, rating_avg: 4.7, price_min_30d: 500000 });
 assert.ok(!r.hotWhy.some(w => /Thấp nhất/.test(w)));
 assert.deepEqual(shelfDealHeat({ hotLevel: 'hot', discountEvidence: ev(1000000, 500000), sold: 9999 }), {});
 assert.deepEqual(shelfDealHeat(null), {});
 assert.deepEqual(shelfDealHeat({ discountEvidence: ev(100, 200), sold: 9999 }), {});
});
