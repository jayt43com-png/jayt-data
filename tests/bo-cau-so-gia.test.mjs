import test from 'node:test';
import assert from 'node:assert/strict';
import {boCauSoGia} from '../scripts/build-snapshot.mjs';

test('14/12 mon thieu lich su gia: giu mon, bo moi cau so gia (luat 20d)', () => {
 const item = {id: 'tiki:1', title: 'Noi chien', priceVnd: 990000, goPath: '/go/x', price_original: 1990000, saving_vnd: 1000000, discountRate: 50, evidence_label: 'Giam 50%', price_min_30d: 900000, sparkline: [1]};
 boCauSoGia(item, {price_claim_status: 'INSUFFICIENT_HISTORY', days_observed: 5});
 assert.deepEqual([item.priceVnd, item.goPath, item.title], [990000, '/go/x', 'Noi chien']);
 for (const k of ['price_original', 'saving_vnd', 'discountRate', 'evidence_label', 'price_min_30d', 'sparkline']) assert.equal(item[k], undefined, k);
 assert.deepEqual([item.evidence_level, item.deal_tier, item.price_claim_status, item.unverifiedDiscount], ['none', undefined, undefined, undefined], 'schema goi khong nhan truong moi');
});
