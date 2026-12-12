import test from 'node:test';
import assert from 'node:assert/strict';
import {attachSingleOfferFinalPriceViews} from '../lib/deals-final-price-view.mjs';

// 12/12 M1 (TĐH, T4): Lazada, TikTok là "lưu mã trong app trước khi thanh toán", không ghi "tự áp".
const mon = (platform, label) => ({id: 'x', platform, priceVnd: 200000, price_after_coupon: 180000,
  best_coupon: {label, save_vnd: 20000, auto_apply: true, expires_at: '2026-12-31T00:00:00Z', scope: 'platform'}});

test('T4: Lazada final_price_view ghi lưu mã trong app, không ghi tự áp', () => {
  const [o] = attachSingleOfferFinalPriceViews([mon('Lazada', 'Ưu đãi tự áp Lazada')], Date.parse('2026-12-12T00:00:00Z'));
  const s = JSON.stringify(o.final_price_view || {});
  assert.ok(o.final_price_view, 'phải có final_price_view');
  assert.doesNotMatch(s, /tự áp/u);
  assert.match(o.final_price_view.steps[0].label, /^Lưu mã trong app Lazada/u);
  assert.match(o.final_price_view.needsText, /lưu mã trước khi thanh toán/u);
});

test('T4: Tiki giữ nguyên tự áp', () => {
  const [o] = attachSingleOfferFinalPriceViews([mon('Tiki', 'Ưu đãi tự áp Tiki')], Date.parse('2026-12-12T00:00:00Z'));
  assert.match(JSON.stringify(o.final_price_view), /tự áp/u);
});