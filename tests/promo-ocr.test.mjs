import test from 'node:test';
import assert from 'node:assert/strict';
import {isPromoOcr, promoKeywordHits, normalizeOcr} from '../lib/promo-ocr.mjs';

test('ảnh banner ít chữ nhưng toàn chữ quảng cáo -> banner', () => {
 assert.equal(isPromoOcr(9, 'HANG CHiNH HÄNG 1 DOI TRONG 3 NGÄY FREESHIP TOÄN QU6c'), true);
 assert.equal(isPromoOcr(6, 'OHASAKI "c Cuöi NGAN DEAL HOT'), true);
});
test('bao bì có chữ thường, không từ khóa quảng cáo -> không', () => {
 assert.equal(isPromoOcr(8, 'Baseus USB C Cable 20W Fast Charging 1m'), false);
 assert.equal(isPromoOcr(0, ''), false);
});
test('biên: dưới 5 chữ hoặc chỉ 1 từ khóa -> không', () => {
 assert.equal(isPromoOcr(4, 'DEAL HOT SALE'), false);
 assert.equal(isPromoOcr(7, 'Kem chống nắng SPF50 HOT bảo vệ da'), false);
 assert.equal(promoKeywordHits('Giảm giá FREESHIP'), 2);
 assert.equal(normalizeOcr('Chính hãng'), 'CHINH HANG');
});