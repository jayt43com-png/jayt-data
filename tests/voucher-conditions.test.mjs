import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeVoucherConditions, bestPriceForDeal, voucherConditionCoverage} from '../lib/voucher-conditions.mjs';
import {parsePortalVoucherRow} from '../scripts/platform-coupons-job.mjs';

const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const completeVoucher = (overrides = {}) => ({id: 'V-1', platform: 'tiki', min_spend: 250000,
 max_discount: 50000, discount_type: 'percent', discount_percentage: 20,
 start_at: '2026-12-01T00:00:00.000Z', end_at: '2026-12-31T23:59:00.000Z', usage_left: 2,
 applies_to_type: 'platform_wide', new_user_only: false, payment_method: 'ANY',
 stackable_with: {platform: false, shop: false, freeship: false}, ...overrides});

test('condition adapter: source fields produce typed facts and do not rewrite a real platform voucher', () => {
 const source = {id: 70001, status: 'publish', voucherCode: 'TIKITOANSAN25', voucherType: 'value',
  voucherAmount: 25000, minSpend: '250000', startAt: '2026-12-01T00:00:00.000Z',
  expiredAt: '2026-12-31T16:59:00.000Z', title: 'Giảm 25K đơn từ 250K toàn sàn Tiki',
  note: 'Áp toàn sàn Tiki cho mọi đơn hàng từ 250.000đ.', detailLink: 'https://tiki.vn/khuyen-mai/ma-giam-gia',
  supplier: {id: 33, name: 'Tiki', slug: 'tiki'}, voucherCategory: {id: 213, title: 'Toàn Sàn', slug: 'toan-san'}};
 const parsed = parsePortalVoucherRow(source, {now: NOW}).offer;
 assert.equal(parsed.code, 'TIKITOANSAN25');
 assert.deepEqual(parsed.conditions.discount, {type: 'amount', value: 25000});
 assert.equal(parsed.conditions.min_spend, 250000);
 assert.deepEqual(parsed.conditions.applies_to, {type: 'platform', ids: null});
 assert.equal(parsed.conditions.platform, 'tiki');
 assert.equal(parsed.unknown_condition_reasons.usage_left, 'Nguồn không ghi số lượt còn lại.');
});

test('condition adapter: absent source values remain null with a reason, never false or zero', () => {
 const result = normalizeVoucherConditions({platform: 'tiki', discount_value: 10000});
 assert.equal(result.conditions.min_spend, null);
 assert.equal(result.conditions.new_user_only, null);
 assert.equal(result.conditions.usage_left, null);
 assert.equal(result.conditions.stackable_with, null);
 for (const key of ['min_spend', 'new_user_only', 'usage_left', 'stackable_with', 'applies_to']) assert.ok(result.unknown_reasons[key]);
});

test('deal price: exact minimum spend boundary applies, one đồng below does not', () => {
 const voucher = completeVoucher();
 const deal = {id: 'D1', price: 250000, platform: 'tiki', is_new_user: false};
 assert.equal(bestPriceForDeal(deal, [voucher], {now: NOW}).final_price, 200000);
 const below = bestPriceForDeal({...deal, price: 249999}, [voucher], {now: NOW});
 assert.equal(below.final_price, 249999);
 assert.ok(below.blocked[0].reasons.includes('MIN_SPEND_NOT_MET'));
});

test('deal price: shop and item restrictions reject a different deal and expired code', () => {
 const base = completeVoucher({applies_to: {type: 'shop', ids: ['shop-7']}});
 const wrongShop = bestPriceForDeal({price: 300000, platform: 'tiki', shop_id: 'shop-8', is_new_user: false}, [base], {now: NOW});
 assert.ok(wrongShop.blocked[0].reasons.includes('SHOP_MISMATCH'));
 const expired = bestPriceForDeal({price: 300000, platform: 'tiki', shop_id: 'shop-7', is_new_user: false},
  [completeVoucher({end_at: '2026-12-05T11:59:59.000Z', applies_to: {type: 'shop', ids: ['shop-7']}})], {now: NOW});
 assert.ok(expired.blocked[0].reasons.includes('OUTSIDE_TIME_WINDOW'));
});

test('deal price: stacks only mutually confirmed platform and shop vouchers, then chooses lowest final price', () => {
 const platform = completeVoucher({id: 'platform', discount_percentage: 10, max_discount: 50000,
  stackable_with: {platform: false, shop: true, freeship: false}});
 const shop = completeVoucher({id: 'shop', discount_value: 30000, discount_type: 'amount', discount_percentage: null,
  applies_to: {type: 'shop', ids: ['s1']}, stackable_with: {platform: true, shop: false, freeship: false}});
 const deal = {price: 300000, platform: 'tiki', shop_id: 's1', is_new_user: false};
 const result = bestPriceForDeal(deal, [platform, shop], {now: NOW});
 assert.equal(result.total_discount, 60000);
 assert.equal(result.final_price, 240000);
 assert.deepEqual(result.vouchers.map(row => row.id), ['platform', 'shop']);
});

test('deal price: usage, unsupported payment and missing scope block rather than guess', () => {
 const row = completeVoucher({usage_left: 0, payment_method: 'VNPAY', applies_to_type: undefined});
 const result = bestPriceForDeal({price: 300000, platform: 'tiki', is_new_user: false, payment_method: 'CASH'}, [row], {now: NOW});
 assert.ok(result.blocked[0].reasons.includes('NO_USES_LEFT'));
 assert.ok(result.blocked[0].reasons.includes('PAYMENT_METHOD_MISMATCH'));
 assert.ok(result.blocked[0].reasons.includes('SCOPE_UNKNOWN'));
 assert.equal(result.final_price, 300000);
});

test('coverage audit: reports known and missing fields by source row', () => {
 const coverage = voucherConditionCoverage([completeVoucher(), {min_spend: null, platform: 'tiki'}]);
 assert.deepEqual(coverage.fields.min_spend, {known: 1, missing: 1, reason: 'Nguồn không ghi ngưỡng đơn tối thiểu.'});
 assert.deepEqual(coverage.fields.platform, {known: 2, missing: 0, reason: 'Nguồn không xác định sàn áp dụng.'});
});
