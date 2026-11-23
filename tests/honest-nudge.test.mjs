import test from 'node:test';
import assert from 'node:assert/strict';
import {honestNudge, nudgeReport, NUDGE_LEVERS} from '../lib/honest-nudge.mjs';

const now = Date.parse('2026-11-21T03:00:00Z');
const deal = (extra = {}) => ({platform: 'shopee', observed_at: '2026-11-21T02:00:00Z', price: 200000, ...extra});

test('no real field -> no nudge', () => assert.equal(honestNudge(deal(), {now}), null));
test('lever 1: coupon ending within 24h', () => {
 const n = honestNudge(deal({coupon: {expiresInHours: 5.2}}), {now});
 assert.equal(n.lever, 'khan_hiem_that'); assert.equal(n.text, 'Mã hết hạn sau 6 giờ'); assert.equal(n.field, 'coupon.expiresInHours');
 assert.equal(honestNudge(deal({coupon: {expiresInHours: 30}}), {now}), null);
 assert.equal(honestNudge(deal({coupon: {expiresInHours: 0}}), {now}), null);
});
test('lever 2: platform sold / rating count verbatim and thresholds', () => {
 assert.equal(honestNudge(deal({sold: 1234}), {now}).text, 'Sàn ghi 1234 lượt bán');
 assert.equal(honestNudge(deal({rating_count: 50}), {now}).field, 'rating_count');
 assert.equal(honestNudge(deal({sold: 99, rating_count: 49}), {now}), null);
});
test('lever 3: price anchor only at lowest with >= 7 days', () => {
 assert.equal(honestNudge(deal({price_history_summary: {position: 'thap_nhat', days_observed: 12}}), {now}).text, 'Thấp nhất trong 12 ngày qua');
 assert.equal(honestNudge(deal({price_history_summary: {position: 'giua', days_observed: 12}}), {now}), null);
 assert.equal(honestNudge(deal({price_history_summary: {position: 'thap_nhat', days_observed: 3}}), {now}), null);
});
test('lever 4: cheapest of >= 2 platforms names the next one', () => {
 const n = honestNudge(deal({same_product_offers: [{platform: 'shopee', gap_vnd: 0}, {platform: 'lazada', gap_vnd: 45000}, {platform: 'tiki', gap_vnd: 20000}]}), {now});
 assert.equal(n.lever, 'so_sanh'); assert.equal(n.text, 'Rẻ hơn Tiki 20.000đ'); assert.equal(n.value, 20000);
 assert.equal(honestNudge(deal({same_product_offers: [{platform: 'shopee', gap_vnd: 0}]}), {now}), null);
 assert.equal(honestNudge(deal({same_product_offers: [{platform: 'shopee', gap_vnd: 5000}, {platform: 'lazada', gap_vnd: 0}]}), {now}), null);
});
test('lever 5: coupon saving must match the real difference', () => {
 const n = honestNudge(deal({price_after_coupon: 170000, saving_vnd: 30000}), {now});
 assert.equal(n.lever, 'tranh_mat'); assert.equal(n.text, 'Bớt 30.000đ khi dùng mã');
 assert.equal(honestNudge(deal({price_after_coupon: 170000, saving_vnd: 99}), {now}), null);
 assert.equal(honestNudge(deal({price_after_coupon: 200000}), {now}), null);
});
test('two levers fire -> fixed priority wins, only one nudge', () => {
 const n = honestNudge(deal({sold: 500, price_after_coupon: 150000, price_history_summary: {position: 'thap_nhat', days_observed: 10}}), {now});
 assert.equal(n.lever, 'bang_chung_xa_hoi');
 assert.equal(honestNudge(deal({coupon: {expiresInHours: 3}, sold: 500}), {now}).lever, 'khan_hiem_that');
});
test('expired nudge is dropped (observation older than 72h, coupon already ended)', () => {
 assert.equal(honestNudge(deal({observed_at: '2026-11-17T00:00:00Z', sold: 500}), {now}), null);
 assert.equal(honestNudge(deal({coupon: {expiresInHours: 3, expires_at: '2026-11-21T02:30:00Z'}}), {now}), null);
 assert.equal(honestNudge(deal({sold: 500}), {now: now}).valid_until, '2026-11-24T02:00:00.000Z');
});
test('never emits stock or countdown claims and needs observed_at', () => {
 for (const d of [deal({sold: 900}), deal({coupon: {expiresInHours: 2}}), deal({price_after_coupon: 100000})]) assert.doesNotMatch(honestNudge(d, {now}).text, /sắp hết hàng|đếm ngược|còn \d+ suất/iu);
 assert.equal(honestNudge({price: 1, sold: 500}, {now}), null);
});
test('report counts deals per lever and without nudge', () => {
 const r = nudgeReport([deal({sold: 500}), deal(), deal({price_after_coupon: 1}), deal({coupon: {expiresInHours: 5}})], {now});
 assert.deepEqual([r.total, r.none, r.byLever.bang_chung_xa_hoi, r.byLever.tranh_mat, r.byLever.khan_hiem_that], [4, 1, 1, 1, 1]);
 assert.deepEqual(Object.keys(r.byLever), [...NUDGE_LEVERS]);
});
