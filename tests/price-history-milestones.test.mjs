import assert from 'node:assert/strict';
import {test} from 'node:test';
import {priceMilestones, savedItemChange} from '../lib/price-history-milestones.mjs';

const now = Date.parse('2026-11-21T03:00:00Z'), DAY = 86400000;
const obs = (daysAgo, price, extra = {}) => ({observed_at: new Date(now - daysAgo * DAY).toISOString(), price_vnd: price, source_kind: 'ACCESSTRADE_DATAFEED', ...extra});
const series = prices => prices.map((price, index) => obs(prices.length - 1 - index, price));

test('a SKU with >= 7 days has all five milestones with the real values', () => {
 const out = priceMilestones(series([120, 110, 100, 105, 130, 125, 120, 118, 115, 112]), {now});
 assert.equal(out.days_observed, 10); assert.equal(out.low_30d.price_vnd, 100); assert.equal(out.high_30d.price_vnd, 130);
 assert.equal(out.first.price_vnd, 120); assert.equal(out.current_vnd, 112); assert.equal(out.price_7d_ago.price_vnd, 100);
});
test('a SKU under 7 days hides low_30d / high_30d (no 30-day claim) but keeps first and current', () => {
 const out = priceMilestones(series([120, 110, 100, 105, 130]), {now});
 assert.equal(out.days_observed, 5); assert.equal('low_30d' in out, false); assert.equal('high_30d' in out, false); assert.equal(out.current_vnd, 130);
});
test('candidate-source observations and invalid rows are ignored', () => {
 const rows = [...series([100, 100, 100, 100, 100, 100, 100]), obs(3, 1, {source_kind: 'CANDIDATE_TIKTOK'}), {observed_at: 'x', price_vnd: 5}, obs(2, -9), obs(1, 0.5)];
 const out = priceMilestones(rows, {now}); assert.equal(out.low_30d.price_vnd, 100);
});
test('one value per Vietnam calendar day: the latest capture of a day wins', () => {
 const day = [obs(1, 100, {observed_at: '2026-11-15T01:00:00Z'}), obs(1, 90, {observed_at: '2026-11-15T09:00:00Z'})];
 assert.equal(priceMilestones([...day, ...series([100, 100, 100, 100, 100, 100])], {now}).days_observed, 7);
 assert.equal(priceMilestones(day, {now}).current_vnd, 90);
});
test('observations older than 30 days or from the future do not count; nothing -> null', () => {
 assert.equal(priceMilestones([obs(31, 10), {...obs(0, 10), observed_at: new Date(now + DAY).toISOString()}], {now}), null);
 assert.equal(priceMilestones([], {now}), null); assert.equal(priceMilestones(null, {now}), null);
});
test('price_7d_ago is null when no capture sits 7-8 days before the latest one', () => {
 assert.equal(priceMilestones([obs(20, 100), obs(0, 90)], {now}).price_7d_ago, null);
});
test('savedItemChange: a real drop since saving is reported with the amount; a flat price is not a drop', () => {
 assert.deepEqual(savedItemChange({saved_price_vnd: 200000, current_vnd: 170000}), {dropped: true, drop_vnd: 30000, new_coupon_ids: []});
 assert.equal(savedItemChange({saved_price_vnd: 200000, current_vnd: 200000}).dropped, false);
 assert.equal(savedItemChange({saved_price_vnd: 200000, current_vnd: 199999}).dropped, false); // under 1%
 assert.equal(savedItemChange({saved_price_vnd: 200000, current_vnd: 230000}).dropped, false);
});
test('savedItemChange: only codes that were not there at save time are "new"', () => {
 assert.deepEqual(savedItemChange({saved_price_vnd: 100, current_vnd: 100, coupon_ids_at_save: ['a'], coupon_ids_now: ['a', 'b', 'b']}).new_coupon_ids, ['b']);
 assert.deepEqual(savedItemChange({}), {dropped: false, drop_vnd: 0, new_coupon_ids: []});
});
