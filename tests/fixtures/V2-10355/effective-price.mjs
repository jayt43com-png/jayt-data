// Synthetic contract data only; never a publishable price or voucher.
import {finalPriceSample, sampleCoupon, now} from '../../../fixtures/final-price.sample.mjs';

export {now};
const sample = await finalPriceSample();
export const item = {...sample.records[0], shop_id: '800001', source: 'fixture',
 observed_at: sample.records[0].observedAt};
const base = sampleCoupon(item);
export const coupon = (patch = {}, classification = {}) => sampleCoupon(item, {
 source: 'fixture', ...patch, classification: {...base.classification, ...classification}
});
export const freeship = (patch = {}, classification = {}) => coupon({id: 'TESTONLY-SHIP', ...patch}, {
 kind: 'FREESHIP', discount_value: null, max_value: 20000, ...classification
});
