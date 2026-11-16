import test from 'node:test';
import assert from 'node:assert/strict';
import {couponMultiSample, sampleNow as now} from '../fixtures/coupon-multi.sample.mjs';
import {collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';
import {bestCouponForBasket} from '../lib/coupon-benefits.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');

test('Tiki conflicting minimums keep the stricter content or structured condition', () => {
 for (const merchant of ['tiki', 'tikivn']) {
  for (const field of ['minimum_spend', 'min_spend']) {
   for (const level of ['row', 'coupon']) {
    for (const structured of [100000, 700000]) {
     const snapshot = couponMultiSample().snapshots.find(row => row.merchant === 'tiki');
     const row = {...snapshot.data[0], merchant, minimum_spend: undefined,
      content: 'Đơn từ 500K. Mọi khách hàng. Áp dụng mọi ngành.',
      coupons: [{...snapshot.data[0].coupons[0]}]};
     (level === 'row' ? row : row.coupons[0])[field] = structured;
     snapshot.data = [row];
     const result = collectMultiCoupons({fixtureOnly: true, snapshots: [snapshot]}, {jobs: ['coupon-tiki'], now});
     assert.deepEqual(result.held, []);
     assert.equal(result.records.length, 1);
     const record = result.records[0], expected = Math.max(500000, structured);
     assert.equal(record.minimum_spend, expected);
     assert.equal(record.classification.minimum_spend, expected);
     const choose = amount => bestCouponForBasket({coupons: [record], amount, now}, 'tiki');
     assert.equal(choose(100000).coupon, null);
     assert.equal(choose(expected - 1).coupon, null);
     assert.equal(choose(expected).discount_vnd, 20000);
    }
   }
  }
 }
});
